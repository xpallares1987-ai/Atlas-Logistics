# ADR 0086: Customs & EU CBAM Automated Duty Accrual, CN Verification & Cargo Release Cohesion

- **Status**: Accepted
- **Date**: 2026-12-13
- **Deciders**: Atlas Logistics Customs, ESG & Finance Engineering
- **Supersedes**: None
- **Related**: [ADR 0082](0082-unified-operational-cohesion-event-backbone.md), [ADR 0083](0083-procure-to-pay-financial-closure-and-execution-cohesion.md), [ADR 0084](0084-carrier-tracking-edi-dcsa-webhooks-and-eta-slip-cohesion.md), [ADR 0085](0085-order-to-cash-ar-collections-dunning-and-credit-hold.md)

---

## 1. Context

Atlas Logistics already persists customs brokerage declarations (`customs_clearances`, `customs_clearance_shipments`, `customs_disbursements`), EU CBAM Annex I catalogs and declaration lines (`cbam_goods_catalog`, `cbam_declaration_lines`, `cbam_eex_quotes`), shipment Job P&L accruals (`costs`), and customer credit holds (`companies.credit_hold_status`). However, these bounded contexts lacked a unified **Cargo Release Readiness Gate** that:

1. Verifies customs clearance status (`LEVANTE_RELEASED` / `DISCHARGED` + valid MRN) before cargo release.
2. Automatically detects EU CBAM Annex I applicability from declared TARIC/CN codes (`cbam_goods_catalog`) and blocks release when embedded emissions (`cbam_declaration_lines`) are missing.
3. Enforces ADR 0085 customer credit holds (`ON_HOLD` without active Finance override) prior to cargo release.
4. Idempotently posts landed customs duty/VAT disbursements and CBAM certificate liabilities into `costs` (`cost_category = 'CUSTOMS_DUTY' | 'CBAM_LIABILITY'`, `source_type = 'CUSTOMS_CLEARANCE'`) so Job P&L reflects 100% landed compliance cost.

---

## 2. Decision (Zero-DDL Cohesion)

Because all underlying tables and columns already exist in SQLite WAL (307 operational domain tables), ADR 0086 introduces **zero DDL changes**:

1. **Pure Release Readiness Engine (`src/scm/engines/customs-cbam-release.engine.ts`)**:
   - Framework-independent (zero Drizzle, libSQL, or Fastify imports).
   - Evaluates 4 deterministic gates: `CUSTOMS_CLEARANCE`, `CBAM_CN_VERIFICATION`, `ZERO_MARKUP_DISBURSEMENTS`, and `CREDIT_HOLD`.
   - Implements the statutory **EU Reg. 2023/956 Annex I & II** sector classifier (`resolveCbamAnnexISector`) and certificate formula (`calculateCbamCertificatesAndLiability`):
     - **Cement** (`2507 00 80`, `2523*`) & **Fertilizers** (`2808 00 00`, `2814`, `2834 21 00`, `3102`, `3105` excluding `3105 60 00`): Direct + Indirect emissions (`EE_dir + EE_ind`); Fertilizers apply a 1% default-value mark-up when default factors are used.
     - **Electricity** (`2716 00 00`): Energy flow measured in MWh (`EF_elec × MWh`); excluded from 50 t/year de minimis.
     - **Iron & Steel** (`2601 12 00`, `7201–7229`, `7301–7311`, `7318`, `7326`), **Aluminium** (`7601`, `7603–7616`), and **Hydrogen** (`2804 10 00`): Direct emissions only (`EE_dir`); Hydrogen is excluded from the 50 t/year de minimis exemption.
     - **Formula**: `Cert = max(0, SpecificEmissions - FAA - CP_origin) × Quantity`, with EU ETS Free Allocation Adjustment (`FAA`) tapering from `97.5%` (2026) to `0%` (2034) and `CP_origin = foreignCarbonPricePaidEurPerUnit / cbamCertPriceEur`.
   - Computes integer-cent duty/VAT (`CUSTOMS_DUTY`) and CBAM certificate (`CBAM_LIABILITY`) accrual items for idempotent Job P&L posting.
2. **Orchestrator Service & Fastify Routes (`src/services/customs/customs-cbam-release.service.ts`, `src/modules/customs/customs-release.routes.ts`)**:
   - `GET /api/customs/release-readiness/:shipmentId` — live 4-gate readiness assessment & accrual preview.
   - `POST /api/customs/release-readiness/:shipmentId/authorize-release` — enforces all 4 gates (`409 CARGO_RELEASE_BLOCKED` with structured gate failures if blocked), idempotently inserts missing `costs` rows (`sourceType = "CUSTOMS_CLEARANCE"`), and publishes `customs.duty_accrued` + `customs.cargo_released` on `outboxBus`.
   - 100% OpenAPI schema parity, zero explicit `any`, and ADR 0076 tenant scoping (`assertTenantAccess`).
3. **Frontend Release Readiness Panel & SSE Sync**:
   - Modular `packages/frontend/src/components/CustomsClearance/Panel/ReleaseReadiness.tsx` wired into `CustomsClearanceModule.tsx` (`Release Readiness & CBAM (ADR 0086)` tab) with dynamic shipment selection (`sh_demo_01` default), 4-gate status cards, itemized landed accruals, and **Authorize Cargo Release & Post Accruals**.
   - `sse-query-invalidation.ts` invalidates `["customs-release-readiness"]`, `["shipment-job-pnl"]`, and `["shipments"]` on `customs.duty_accrued` and `customs.cargo_released`.

---

## 3. Flow

```mermaid
flowchart LR
    Ship["Shipment (sh_demo_01)"] --> Eval["Customs & CBAM Release Engine"]
    Clr["customs_clearances + disbursements"] --> Eval
    Cbam["cbam_goods_catalog + declaration_lines"] --> Eval
    Hold["ADR 0085 Credit Hold"] --> Eval
    Eval -->|"Any gate BLOCKED"| Deny["409 CARGO_RELEASE_BLOCKED"]
    Eval -->|"All 4 gates READY"| Auth["Authorize Release"]
    Auth --> Costs["costs (CUSTOMS_DUTY + CBAM_LIABILITY)"]
    Auth --> Bus["outboxBus (customs.duty_accrued + customs.cargo_released)"]
```
