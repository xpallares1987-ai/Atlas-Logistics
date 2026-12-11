# 0082. Unified Operational Cohesion: Outbox Backbone, Live SSE Sync, and Safe-Draft Lifecycle Handoffs

Date: 2026-12-11

## Status

Accepted

## Context

Atlas-Logistics ships 70+ domain modules and 81 ADRs covering commercial quoting, purchase orders, ocean/air/road/rail bookings, customs clearance, compliance, disruption resolution, job costing, invoicing, and external portals. However, runtime inspection revealed four structural seams that kept modules operating in silos:

1. **Fragmented event emission and dual outbox buses:**
   - The SCM V1 CQRS kernel (`src/scm/`) publishes to `outboxBus` (`src/scm/kernel/outbox-bus.ts`) and manually calls `relayPendingEvents()` inside `/api/scm/v1/*` handlers.
   - Standalone domain routes (`src/routes/quotes.routes.ts`, `src/routes/operations/bookings.routes.ts`, `src/routes/customs/customs-brokerage.routes.ts`, `src/routes/exceptions.routes.ts`, `src/routes/financial/invoices.routes.ts`) persist directly to SQLite without emitting domain events—or enqueue events without triggering relay, leaving rows stuck in `PENDING` until an unrelated `/api/scm/v1/*` request arrives.
   - `src/services/swift-iso20022.service.ts` published through a second, disconnected bus (`src/events/outbox-stream.bus.ts`).
2. **No automatic Outbox-to-SSE bridge or live frontend cache sync:**
   - `src/routes/events.routes.ts` broadcasts over an in-memory `EventEmitter` that was not subscribed to `outboxBus`.
   - `packages/frontend/src/contexts/ApiStatusContext.tsx` maintains an authenticated `/api/events` `EventSource` (ADR 0074), but only forwarded messages to toast notifications without invalidating TanStack Query caches across open views.
3. **Missing relational FK seam at the commercial-to-execution boundary:**
   - `shipments` already anchors `route_segments`, `shipment_containers`, `cargo_items`, `customs_declarations`, `demurrage_alerts`, `invoices`, `costs`, and `revenues`, and `po_line_items` already links to `bookings`.
   - `bookings` lacked `quote_id` and `shipment_id` foreign keys, and `quotes` lacked `converted_booking_id`, `converted_at`, and `locked_rate_snapshot_json`.
4. **No in-process background relay or operator DLQ recovery UI:**
   - Neither `src/server.ts` nor `src/worker-node.ts` ran an automatic outbox relay loop, and dead-lettered `scm_outbox_messages` (`status = 'FAILED'`) had no operator inspection/replay surface in `SystemPanel`.

## Decision Drivers

- Keep the zero-cost, single-host SQLite WAL architecture (ADR 0004, ADR 0009, ADR 0037) with zero mandatory Redis dependency for local dev, Playwright E2E, or single-host Docker Compose.
- Preserve backward compatibility with existing tables, seeds, `audit:ddl-drift`, and ADR 0080 (no runtime demo data) invariants.
- Enforce strict tenant isolation (`companyId`, ADR 0076) across internal SSE streams and sanitize all data projected to external Customer/Vendor portals.
- Prevent unreviewed regulatory or financial mutations by separating safe draft creation from role-gated binding sign-offs (`SALES`, `OPERATIONS`, `CUSTOMS`, `COMPLIANCE`, `ACCOUNTING`).
- Ensure every stage of the Quote-to-Cash + Exception Loop is verifiable end-to-end in Playwright with zero mocks (ADR 0010).

## Considered Options

1. **Unified SCM `TransactionalOutboxBus` + In-Process `server.ts` Relay + Additive FKs + Safe-Draft Dual-Surface UX (chosen).**
   - Unify all event emission on `outboxBus` (migrating `swift-iso20022` and turning `outboxStreamBus` into a compatible bridge).
   - Run the outbox relay inside `server.ts` (post-commit immediate nudge + 2s fallback timer + graceful shutdown) using existing atomic `PENDING -> PROCESSING` SQLite claims.
   - Subscribe a wildcard `'*'` tenant-scoped SSE bridge and a sanitized `portal_projections` projector to `outboxBus`.
   - Close the schema seam via additive nullable FKs on `bookings` and `quotes` + an idempotent `OperationalLifecycleGuard`.
2. **Synchronous cross-module handoff endpoints without outbox/SSE unification.**
   - Simpler initially, but leaves CQRS projections (`Shipment360`, `OperationsCockpit`), portal sync, and multi-tab live UI out of date.
3. **External outbox worker in `worker-node.ts` + Redis Pub/Sub fan-out.**
   - Breaks zero-Redis dev/E2E parity and adds infrastructure failure modes unnecessary for single-host SQLite WAL deployments.
4. **Breaking v2.0 schema merge of `bookings` into `shipments` with full Straight-Through Processing (STP).**
   - High migration risk across 70+ modules and unacceptable regulatory/financial risk from unreviewed customs filings and invoice postings.

## Decision Outcome

Chosen option: **1 — Unified SCM `TransactionalOutboxBus` + In-Process `server.ts` Relay + Additive FKs + Safe-Draft Dual-Surface UX**.

### Core Invariants

1. **Single Event Backbone (`outboxBus`):**
   - `src/scm/kernel/outbox-bus.ts` is the sole transactional outbox publisher and relay across all backend routes and services.
   - `src/services/swift-iso20022.service.ts` publishes through `outboxBus` so settlement events participate in the unified relay, SSE bridge, and DLQ lifecycle.
2. **In-Process Relay & DLQ Recovery:**
   - `server.ts` starts an in-process `OutboxRelayScheduler` on boot (immediate `nudge()` after any `outboxBus.publish`/`enqueueEvents` commit + 2-second fallback poll + `onClose` graceful drain).
   - Failed deliveries retry up to `maxRetries` (3) before moving to `status = 'FAILED'` (DLQ).
   - Admin endpoints (`GET /api/admin/outbox/dlq`, `POST /api/admin/outbox/:eventId/replay`) and a `SystemPanel` Outbox DLQ tab allow administrators to inspect errors and replay dead-lettered events safely via Consumer Inbox idempotency.
3. **Tenant-Scoped Wildcard SSE Bridge & Live Query Sync:**
   - A registered wildcard `'*'` subscriber (`src/scm/kernel/sse-outbox-bridge.ts`) resolves `companyId` (strictly skipping unscoped events rather than leaking across tenants) and emits typed `OperationalEvent` messages through `src/routes/events.routes.ts`.
   - `ApiStatusContext.tsx` routes incoming SSE messages through `sseQueryInvalidationMap` to invalidate affected TanStack Query keys selectively across open views.
4. **Additive Referential Continuity & Idempotent State Guard:**
   - Drizzle migration adds nullable FKs and correlation fields (strictly one-way FK direction to avoid SQLite mutual-FK insert deadlocks and circular ESM schema imports):
     - `bookings.quote_id -> quotes.id` (`ON DELETE RESTRICT`, indexed)
     - `bookings.shipment_id -> shipments.id` (`ON DELETE RESTRICT`, indexed)
     - `quotes.converted_booking_id` (indexed correlation column), `quotes.converted_at`, `quotes.locked_rate_snapshot_json`
   - Lifecycle handoffs validate legal transitions and enforce idempotent conversion checks across repeated calls.
5. **Safe-Draft Automation Boundary & RBAC Enforcement:**
   - Outbox subscribers may **only** auto-create non-binding records (`DRAFT` customs clearance, initial cost accruals, `DRAFT` AR invoice on POD, `OPEN` exception + SLA timer + proposed mitigation plan).
   - Binding regulatory or financial transitions require explicit human approval gated by `requireRole(...)` (`SALES`, `OPERATIONS`, `CUSTOMS`, `COMPLIANCE`, `ACCOUNTING`).
6. **Sanitized External Portal Projection:**
   - Customer and Vendor portal projections expose strictly whitelisted operational fields (milestone status, ETA, customer-safe alerts), redacting buy-rates, AP vendor costs, internal margins, and internal exception root-cause notes.
7. **Dual-Surface Operator UX:**
   - Standalone modules expose 1-click next-stage handoff actions and deep-links to `ShipmentWorkspace360`, while `OperationsCockpit` and `ShipmentWorkspace360` provide unified cross-stage controls.

## Consequences

**Positive:**

- Eliminates silent `PENDING` outbox pile-ups and unifies all domain modules around one observable, idempotent event spine.
- Multi-tab and multi-role users receive live status refreshes automatically without manual reloads.
- Full traceability from commercial Quote / PO through Booking, Shipment, Customs, Exceptions, and GL Settlement via SQLite foreign keys.
- Zero additional runtime infrastructure (no mandatory Redis) while staying safe for single-host Docker Compose.

**Negative:**

- In-process relay inside `server.ts` shares the API event loop; subscribers must remain bounded and non-blocking (heavy OCR/AI workloads stay in `worker-node.ts`).
- Legacy standalone bookings/quotes created prior to this migration carry `NULL` linkage columns until explicitly associated.
