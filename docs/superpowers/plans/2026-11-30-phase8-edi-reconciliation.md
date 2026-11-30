# Phase 8: B2B EDI 310/315/214 Ocean & Motor Carrier Gateway & Automated Discrepancy Reconciliation (ADR 0058 / T-86)

## Overview & Architecture Consensus

This plan formalizes **ADR 0058** to establish an enterprise-grade, sovereign B2B Electronic Data Interchange (EDI) processing, parsing, and automated financial/operational reconciliation pipeline:

1. **Pure Domain Calculation Engine (`src/scm/engines/edi-reconciliation.engine.ts`)**:
   - High-precision scaled integer financial arithmetic for line-item fee normalization.
   - Dual-threshold tolerance model: auto-approves carrier invoice differences $\le 1.0\%$ or $\le \$25.00$ USD; flags unexpected or non-contracted accessorials (BAF, demurrage, chassis splits).
   - Milestone sequence validator: verifies chronological integrity of 315/214 status transitions (e.g. `GATE_IN` $\to$ `LOADED` $\to$ `DEPARTED` $\to$ `ARRIVED` $\to$ `DISCHARGED` $\to$ `OUT_GATE`).
2. **Drizzle ORM SQLite Persistence (`src/db/schema/edi_reconciliation.ts`)**:
   - `edi_status_milestones`: Ingested operational tracking events from 315 (Ocean) and 214 (Motor carrier) messages with geo-coordinates, SCAC codes, and exception triggers.
   - `edi_carrier_invoices`: Parsed 310 Ocean Freight and 210 Motor Freight invoices with header metadata, currency, and payment terms.
   - `edi_carrier_invoice_lines`: Itemized line items mapped to the canonical 25-code charge taxonomy.
   - `edi_charge_discrepancies`: Audit discrepancies comparing invoiced buy-rates against contracted quotes and demurrage calculations.
3. **Fastify REST Service & Routes (`src/routes/edi-reconciliation.routes.ts`)**:
   - `POST /api/edi-reconciliation/ingest-315` & `POST /api/edi-reconciliation/ingest-214`: Ingest raw EDI segments or parsed AST into milestone telemetry.
   - `POST /api/edi-reconciliation/reconcile-310`: Reconciles 310 invoices against operational shipments and contracted rate sheets.
   - `GET /api/edi-reconciliation/milestones/:shipmentId`: Returns milestone sequence audit.
   - `GET /api/edi-reconciliation/discrepancies`: Lists active billing discrepancies with one-click resolution.
4. **Interactive Frontend Cockpit (`packages/frontend/src/components/edi/Tab/CarrierReconciliation.tsx`)**:
   - Real-time milestone tracker with chronological sanity badges.
   - 310 Invoice fee comparator with itemized variance highlighting.
   - One-click dispute and adjustment generator conforming to Zero-`innerHTML` and ADR 0020 line limits.

---

## Tasks Breakdown

### Task 1: Formalize ADR 0058 & Drizzle Schema (`edi_reconciliation.ts`)
- [ ] Create `docs/adr/0058-b2b-edi-310-315-214-gateway-and-discrepancy-reconciliation.md`.
- [ ] Update `docs/README.md` catalog with ADR 0058.
- [ ] Create `src/db/schema/edi_reconciliation.ts` with 4 tables:
  - `edi_status_milestones`
  - `edi_carrier_invoices`
  - `edi_carrier_invoice_lines`
  - `edi_charge_discrepancies`
- [ ] Export in `src/db/schema/index.ts`.
- [ ] Generate migration with `pnpm run db:generate`.
- [ ] Apply migration with `pnpm run db:migrate`.
- [ ] Update `tests/db-reproducibility-and-integrity.test.ts` (table count: from 298 to 302 domain tables).
- [ ] Run `node scripts/check-ddl-drift.mjs` to ensure 100% parity.

### Task 2: Pure Domain Engine (`edi-reconciliation.engine.ts`)
- [ ] Write failing unit test `tests/engines/edi-reconciliation.engine.test.ts`.
- [ ] Implement `src/scm/engines/edi-reconciliation.engine.ts`:
  - `reconcileCarrierInvoice()`: Compares line-by-line charges using dual-threshold tolerance.
  - `validateMilestoneSequence()`: Verifies event timestamps and logical order.
  - `normalizeEdiChargeCode()`: Maps ANSI X12 charge codes to canonical 25-code taxonomy.
- [ ] Run vitest to ensure 100% test pass.

### Task 3: Fastify Service & REST Routes
- [ ] Create `src/services/edi/edi-reconciliation.service.ts`:
  - `ingestStatusMilestone()`
  - `processCarrierInvoice310()`
  - `resolveDiscrepancy()`
- [ ] Create `src/routes/edi-reconciliation.routes.ts` with Zod/TypeBox schemas.
- [ ] Register routes in `src/routes/index.ts` under `/api/edi/reconciliation`.
- [ ] Write integration test `tests/routes/edi-reconciliation-routes.test.ts` and verify.

### Task 4: Frontend Tab (`CarrierReconciliation.tsx`)
- [ ] Create `packages/frontend/src/components/edi/Tab/CarrierReconciliation.tsx`.
- [ ] Export in `packages/frontend/src/components/edi/index.ts`.
- [ ] Ensure DRY naming and Zero-`innerHTML` compliance.

### Task 5: Governance Audits & Project #4 Sincronization
- [ ] Run `pnpm run type-check`.
- [ ] Run `node scripts/check-zero-innerhtml.mjs`, `check-file-sizes.mjs`, `check-naming-conventions.mjs`.
- [ ] Run `pwsh -File C:\PowerShell\tests\Run-AllTests.ps1`.
- [ ] Create GitHub Issue #72 (`[T-86] ADR 0058`), add to Project #4 and sync with Antigravity-IPC SharedBoard.
