# 0076. Central Tenant Isolation Guard

- **Status**: Accepted
- **Deciders**: Atlas Logistics Core Architecture Team
- **Date**: 2026-12-03

## Context and Problem Statement

Atlas treats the caller's company (`users.company_id`) as the tenant. `scopeByTenant` and `assertTenantAccess` (`src/lib/tenancy/tenancy-context.ts`) already enforce that boundary, but only 5 of about 108 route files call them. Most of the roughly 900 API routes therefore never compare the caller's company with the owner of the shipment, booking, quote, invoice, document or claim they read or change, so one customer can read or modify another customer's data by guessing or replaying an id.

Retrofitting a check into every handler by hand is slow, easy to forget on new routes, and leaves no single place to audit.

## Decision Drivers

- Close the cross-tenant read and write paths on every existing route at once, not route by route.
- Make the rule hold for routes added later without the author remembering it.
- Keep the company as the tenant, let the people who run the platform work across customers, and fail closed for a tenant-bound caller without a company.
- Do not reveal which company owns a refused resource.

## Considered Options

1. Add `assertTenantAccess` to each handler by hand.
2. A per-route `config.tenantResource` declaration that a hook enforces.
3. A global `preHandler` that recognises the identifiers a request carries and checks their owner, plus query helpers for list endpoints.

## Decision Outcome

Chosen option: **3**, because it protects every route that names a tenant-owned entity on the day it ships, including routes nobody has reviewed yet, and keeps the ownership rules in one file.

`src/lib/tenancy/tenant-guard.ts` registers a root-level `preHandler` after `tenancyPlugin`:

1. It runs only for authenticated requests; public routes and signed webhooks carry no tenant identity and are untouched.
2. It collects references from route params, the querystring and the top-level body: `shipmentId`, `bookingId`, `quoteId`, `invoiceId`, `documentId` and `claimId` (and their `snake_case` forms), plus the generic `:id` on the registered resource routes `/api/shipments/:id`, `/api/bookings/:id`, `/api/operations/bookings/:id`, `/api/quotes/:id`, `/api/invoices/:id`, `/api/documents/:id` and `/api/claims/:id`. Prefixes match the registered route pattern, never the raw URL.
3. It resolves each owner (`shipments.company_id`, `bookings.customer_id`, `quotes.customer_id`, `invoices.company_id`, and the parent shipment's company for documents and claims). An id that does not exist is skipped so the route still answers 404.
4. A mismatch answers `403 { error: "Forbidden", code: "TENANT_ACCESS_DENIED" }` with a generic message and logs the refused route and user.

`TenantAccessDeniedError` now carries `statusCode = 403`, so an `assertTenantAccess` that escapes a handler's `try/catch` returns 403 instead of 500, and its message no longer includes the owning organization id.

Who crosses tenants: `ADMIN`, `SUPER_ADMIN`, and every user of the company that operates the instance (`ATLAS_OPERATOR_COMPANY_ID`, default `c-1`). Before this ADR only `ADMIN` and `SUPER_ADMIN` did, which left the operator's own operations and finance staff unable to see the customers' shipments they handle. Users of any other company, whatever their role, see only their own company's records.

List endpoints cannot be protected by a hook, because the rows are chosen inside the handler. They use `scopeByTenant(column)` for tables with a company column and the new `scopeToTenantShipments(column)` for tables that hang off `shipments.id`. `tests/security/tenant-scope-inventory.test.ts` lists every route file that still has unscoped list endpoints; the list may only shrink, and a new route file fails CI until it is classified.

### Consequences

- **Good**: Cross-tenant reads and writes by id are refused on every current and future route that uses the shared identifier names, with one indexed lookup per referenced id.
- **Good**: The remaining work (list endpoints) is explicit and tracked by a failing-when-stale inventory instead of tribal knowledge.
- **Bad**: Every user of the operator company sees all tenants, whatever their role; finer limits for operator staff still rely on role checks (`requireRole`).
- **Bad**: Entities named under other field names (for example `ref`, `containerId`, `customsCaseId`) are not covered by the guard and must be scoped in their handlers.
