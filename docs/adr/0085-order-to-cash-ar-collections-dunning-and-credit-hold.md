# ADR 0085: Order-to-Cash (O2C) AR Collections, Automated Dunning & Credit-Hold Cohesion

- **Status**: Accepted
- **Date**: 2026-12-13
- **Deciders**: Atlas Logistics Architecture & Finance Engineering
- **Supersedes**: None
- **Related**: [ADR 0082](0082-unified-operational-cohesion-event-backbone.md), [ADR 0083](0083-procure-to-pay-financial-closure-and-execution-cohesion.md), [ADR 0084](0084-carrier-tracking-edi-dcsa-webhooks-and-eta-slip-cohesion.md)

---

## 1. Context

ADR 0083 closed the **Procure-to-Pay (AP)** financial loop (`3-way match -> GL 600000 -> ISO 20022 DBIT payout -> Job P&L`), and ADR 0084 unified live carrier telemetry and ETA-slip escalation. On the **Accounts Receivable (AR)** side, `invoices` (`type = 'AR'`), `payments`, and `companies.creditLimit` already exist in SQLite WAL, but lack:

1. **AR Aging & Exposure Ledger**: No deterministic bucketed aging engine (`CURRENT`, `1-30`, `31-60`, `61-90`, `90+`) using integer minor units (`amountCents`) to compute open receivable exposure per customer.
2. **Automated Dunning Escalation**: No persistent `ar_dunning_notices` ledger tracking multi-tier overdue reminders (`L1` 15+ days, `L2` 30+ days, `L3` 60+ days) without duplicate spam.
3. **ISO 20022 `CRDT` Receipt Application & GL Cohesion**: Applying partial or full customer payments against AR invoices needs atomic integer-cent reconciliation (`ISSUED -> PARTIAL -> PAID`), balanced GL postings (`101000` Cash Debit / `120000` Accounts Receivable Credit), and outbox event propagation (`o2c.receipt_applied`).
4. **Soft-Gate Credit-Hold Enforcement**: Customers breaching `companies.creditLimit` or reaching Dunning Level 3 (`60+` days overdue) must be placed on `ON_HOLD` automatically, gating shipment release / new booking operations with `409 CREDIT_HOLD_ACTIVE` unless an `ADMIN` or `FINANCE_MANAGER` records an audited time-bounded override.

---

## 2. Decision

We implement **Order-to-Cash (O2C) Cohesion** in two phased Pull Requests:

- **Phase 1 (Backend, Schema, Pure Engine & Tests)**:
  1. **Additive Drizzle Migration**:
     - New table `ar_dunning_notices` (`id`, `invoice_id`, `company_id`, `dunning_level` 1..3, `overdue_days`, `outstanding_cents`, `currency`, `status`, `sent_at`, `created_by`, audit timestamps).
     - Additive columns on `companies`: `credit_hold_status` (`CLEAR | ON_HOLD | OVERRIDE`), `credit_hold_reason`, `credit_hold_override_by`, `credit_hold_override_until`.
     - Additive columns on `payments`: `amount_cents`, `iso20022_ref`, `reconciliation_status` (`PENDING | APPLIED | REVERSED`).
  2. **Pure Domain Engine (`src/scm/engines/o2c-collections.engine.ts`)**:
     - Zero Drizzle, libSQL, or Fastify imports.
     - Pure deterministic evaluators for AR aging buckets, dunning tier eligibility (`15d / 30d / 60d`), integer-cent receipt allocation (`PARTIAL` vs `PAID`), and credit-hold state transitions (respecting active override TTL).
  3. **Fastify O2C Routes & Outbox Backbone (`src/modules/finance/o2c.routes.ts`)**:
     - `GET /api/v1/finance/o2c/aging` — Customer & bucketed AR aging summary.
     - `POST /api/v1/finance/o2c/receipts` — Apply customer receipt / ISO 20022 `CRDT`, update invoice status, post balanced GL `101000`/`120000` journal entries, re-evaluate credit hold, and emit `o2c.receipt_applied`.
     - `POST /api/v1/finance/o2c/dunning/run` — Scan overdue AR invoices, emit non-duplicate `ar_dunning_notices` rows, trigger `ON_HOLD` at Level 3, and publish `o2c.dunning_escalated`.
     - `GET /api/v1/finance/o2c/credit-hold/:companyId` & `POST /api/v1/finance/o2c/credit-hold/:companyId/override` — Inspect credit-hold status and allow audited `ADMIN`/`FINANCE_MANAGER` overrides (`reason`, `expiresInHours`), publishing `o2c.credit_hold_changed`.
  4. **Operational Soft-Gate Helper**:
     - `assertCompanyNotOnCreditHold(companyId)` checks live `companies` credit-hold state (auto-expiring stale overrides) and returns a structured `409 CREDIT_HOLD_ACTIVE` denial when `ON_HOLD`.
- **Phase 2 (Frontend AR Collections Workbench & E2E)**:
  - Dedicated AR Collections & Dunning Workbench tab in the Finance UI with live SSE query invalidation and Playwright golden-path E2E coverage.

---

## 3. Event & Data Flow

```mermaid
flowchart LR
    Inv["AR Invoice (ISSUED / OVERDUE)"] --> Aging["O2C Pure Engine (Aging & Dunning)"]
    Aging -->|"15d / 30d / 60d"| Dun["ar_dunning_notices + o2c.dunning_escalated"]
    Aging -->|"Exposure > creditLimit or L3"| Hold["companies.credit_hold_status = ON_HOLD"]
    Hold -->|"409 CREDIT_HOLD_ACTIVE"| Gate["Shipment Booking / Release Gate"]
    Admin["ADMIN / FINANCE_MANAGER Override"] -->|"Audited TTL"| Hold
    Pay["POST /api/v1/finance/o2c/receipts (CRDT)"] --> GL["GL 101000 Cash DR / 120000 AR CR"]
    Pay -->|"PARTIAL / PAID"| Inv
    Pay -->|"Re-evaluate exposure"| Hold
```

---

## 4. Consequences

### Positive
- Achieves full **P2P (AP) + O2C (AR)** financial symmetry in integer minor units (`cents`) with zero floating-point drift.
- Pure O2C engine stays 100% framework-independent and deterministically unit-testable.
- Soft-gate credit hold prevents uncollected revenue leakage while preserving operational continuity via audited, time-bounded Finance Manager overrides.

### Trade-offs & Guardrails
- Legacy `payments.amount` (`real`) is retained alongside `payments.amount_cents` (`integer`) for backwards compatibility; all new O2C receipt mutations write both fields atomically.
- All new routes enforce **100% OpenAPI schema parity**, **zero `z.any()`**, and full `SecurityActorContext` on outbox events.
