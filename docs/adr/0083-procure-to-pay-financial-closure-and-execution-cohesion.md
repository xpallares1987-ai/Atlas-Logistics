# 0083. Procure-to-Pay (AP) Financial Closure, Safe-Draft 3-Way Match, and Operational Cost Cohesion

Date: 2026-12-12

## Status

Accepted

## Context

[ADR 0082](0082-unified-operational-cohesion-event-backbone.md) unified the **Order-to-Cash (AR)** operational spine across Quote, Booking, Shipment, Customs, Exceptions, Customer Portal, POD, AR Draft Invoicing, and ISO 20022 `camt.053` credit settlement on a single `TransactionalOutboxBus` (`outboxBus`).

However, the **Procure-to-Pay (AP)** and operational cost side still exhibits four architectural seams that prevent true end-to-end Job P&L closure:

1. **Disconnected 3-Way Match & hardcoded baseline rates:**
   - `src/services/financial/three-way-match.service.ts` previously reconciled carrier OCR extractions (`freight_ocr_extractions`) against hardcoded placeholder amounts (`2400`, `360`, `210`) instead of persisted shipment cost accruals (`costs`), frozen quote buy rates (`quotes.locked_rate_snapshot_json.buyRateTotalCents`), and `demurrage_accruals`.
   - Reconciliation did not materialize or link a corresponding AP `invoices` record (`type = 'AP'`), did not emit domain events onto `outboxBus`, and did not auto-open a blocking operational variance exception or structured carrier dispute draft when tolerances were exceeded.
2. **Missing additive relational correlation columns for AP payouts, D&D accruals, and WMS/CFS costs:**
   - `invoices` lacked AP matching state (`match_status`), extraction linkage (`source_extraction_id`), integer-cents benchmark/variance snapshots (`expected_accrual_cents`, `variance_cents`), `ACCOUNTING` approval audit fields (`approved_by_user_id`, `approved_at`), and ISO 20022 `pain.001` payout correlation (`payout_transmission_id`).
   - `costs` lacked structured category/source correlation (`cost_category`, `source_type`, `source_entity_id`) and AP reconciliation linkage (`reconciled_ap_invoice_id`) needed for idempotent Demurrage & Detention and WMS/CFS accruals plus Accrual-vs-Actual Job P&L.
3. **Unreconciled operational cost triggers and legacy bus seams:**
   - Demurrage & Detention alerts/accruals and WMS/CFS cargo receipts/stuffing were not emitting unified `outboxBus` events into `Shipment360` and `costs`.
   - Legacy event buses (`src/events/outbox-stream.bus.ts`, `src/services/pubsub.service.ts`) and a stubbed development route (`src/routes/exceptions.routes.ts`) remained alongside the canonical `outboxBus` spine.
4. **No unified Accrual-vs-Actual Job P&L closure view:**
   - `GET /api/shipments/:id/lifecycle` tracked AR closure only, without surfacing AP 3-way match state, GL `600000` actuals vs `700000` freight revenue and `475000` zero-markup `SUPLIDO` pass-throughs, or verifying that both AR and AP sides are settled before declaring true financial closure.

## Decision Drivers

- Preserve the single-host SQLite WAL architecture (ADR 0004, ADR 0009, ADR 0037) with integer-cents financial precision (`atlas-finance-job-costing`) and zero mandatory Redis dependency.
- Budget **at most one** additive, backward-compatible Drizzle migration in Phase 1 (`audit:ddl-drift` 100% parity), leaving Phases 2 and 3 strictly zero-DDL so parallel worktrees never serialize on schema locks.
- Enforce **Safe-Draft Financial Control**: automated 3-way match never posts GL journals or releases bank payouts unilaterally. Within-tolerance bills move to `MATCHED_PENDING_APPROVAL` requiring explicit `ACCOUNTING`/`ADMIN` approval; over-tolerance bills move to `VARIANCE_DISPUTED` and automatically open a blocking operational exception + carrier dispute draft.
- Maintain strict tenant isolation (ADR 0076), Zero-Leak external portal redaction (ADR 0082 §6), ADR 0020 file-size discipline (<900 lines warning / <1,000 limit), and SPA modulepreload headroom (`< 420 KB`).

## Decision Outcome

Adopt a **3-Phase Parallel Procure-to-Pay & Execution Financial Closure Architecture (`v1.44.0`)** anchored on `outboxBus`:

### Core Invariants

1. **Single Additive Schema Foundation (Phase 1A):**
   - `invoices`: additive nullable `match_status`, `source_extraction_id -> freight_ocr_extractions.id`, `expected_accrual_cents`, `variance_cents`, `approved_by_user_id -> users.id`, `approved_at`, `payout_transmission_id` (indexed).
   - `costs`: additive nullable `cost_category`, `source_type`, `source_entity_id`, `reconciled_ap_invoice_id -> invoices.id` (indexed).
   - `three_way_match_audits`: additive `ap_invoice_id`, `tolerance_percent`, `variance_percent`, `blocking_exception_id`, `dispute_draft_json`.
   - Strict one-way FK direction (`invoices.source_extraction_id -> freight_ocr_extractions.id`, `costs.reconciled_ap_invoice_id -> invoices.id`) to prevent SQLite circular FK deadlocks.
2. **Safe-Draft 3-Way Match Tolerance & Variance Escalation (Phase 1A):**
   - Reconcile carrier AP invoices against live DB benchmarks (`quotes.locked_rate_snapshot_json.buyRateTotalCents` / `costs` accruals + `demurrage_accruals`), eliminating hardcoded fallback rates.
   - Dual tolerance threshold: **`|variance| <= 2%` OR `|variance| <= 25.00 EUR` (2,500 cents)** (configurable per reconciliation call, integer-cents evaluated).
   - **Within tolerance**: materialize/update linked AP `invoices` row (`type = 'AP'`, `status = 'Draft'`, `matchStatus = 'MATCHED_PENDING_APPROVAL'`), persist `three_way_match_audits`, and publish `ap.invoice.matched` on `outboxBus`.
   - **Over tolerance**: set `matchStatus = 'VARIANCE_DISPUTED'`, generate structured `disputeDraftJson`, atomically open a blocking exception in `op_intelligence_exceptions_v2` (`isBlocking = 1`, `category = 'DOCUMENTATION_ERROR'`), and publish `ap.invoice.variance_detected` on `outboxBus`.
3. **Platform Hygiene & Legacy Seam Retirement (Phase 1B):**
   - Retire `outbox-stream.bus.ts`, `pubsub.service.ts`, and stubbed `exceptions.routes.ts` onto canonical `outboxBus` and operational exception routes.
   - Bring SPA initial modulepreload budget under `420 KB` and keep 0 files over ADR 0020's 900-line early warning threshold.
4. **Role-Gated AP Payouts & Operational Cost Triggers (Phase 2 — Zero-DDL):**
   - **Track 2A**: `ACCOUNTING`/`ADMIN` approval (`MATCHED_PENDING_APPROVAL -> APPROVED_FOR_PAYMENT`), GL `600000`/`475000` posting (`ap.invoice.approved`), ISO 20022 `pain.001` vendor payout (`ap.payment.initiated`), `camt.053` `DBIT` Tier-4 AP auto-settlement (`ap.invoice.settled` + `payments` row), and Agent Network Clearing outbox alignment.
   - **Track 2B**: Idempotent Demurrage & Detention accruals (`demurrage.accrued`, `demurrage.dispute_opened`) and WMS/CFS & LCL outbox wiring (`warehouse.cargo_received`, `warehouse.cfs_stuffed`) populating `costs` and sanitized `portal_po_projections` with strict Zero-Leak redaction.
5. **Unified Job P&L Financial Closure & Golden-Path P2P E2E (Phase 3 — Zero-DDL):**
   - **Track 3A**: Expand `GET /api/shipments/:id/lifecycle` and add `GET /api/shipments/:id/job-pnl` with full Accrual vs Actual AR+AP Job P&L (`700000` revenue, `600000` AP cost, `475000` Suplidos, D&D/CFS actuals, variance deltas, strict `isFinanciallyClosed`).
   - **Track 3B**: Modular AP 3-Way Match & Payout Workbench (`InvoicingModule`), Shipment 360° Unified Job P&L Closure panel, `sse-query-invalidation.ts` (`ap.*`, `demurrage.*`, `warehouse.*`), and real-DB Playwright Golden-Path E2E (`tests/e2e/procure-to-pay-closure.spec.ts`) + `@axe-core/playwright` WCAG 2.1 AA verification.

## Consequences

**Positive:**

- Closes both AR and AP financial loops on one observable, idempotent `TransactionalOutboxBus` with true Accrual-vs-Actual shipment profitability.
- Enforces explicit human financial sign-off (`ACCOUNTING`/`ADMIN`) before any GL `600000` posting or ISO 20022 `pain.001` disbursement, preventing unreviewed vendor overpayments.
- Zero schema migrations needed after Phase 1A, enabling fast, conflict-free parallel execution across both terminals.

**Negative / Trade-offs:**

- Legacy AP invoices created outside OCR/3-way-match workflows carry `NULL` `match_status` and `source_extraction_id` until reconciled.
- Blocking variance exceptions pause automated payout release until `ACCOUNTING` resolves the variance or approves a revised carrier credit note.
