# ADR 0088: WMS/CFS Bonded Warehouse Release -> ADR 0086 Customs Release Gate & 3PL Storage Billing Accruals

- **Status**: Accepted
- **Date**: 2026-12-13
- **Deciders**: Atlas Logistics WMS/CFS, Customs & Finance Engineering
- **Supersedes**: None
- **Related**: [ADR 0082](0082-unified-operational-cohesion-event-backbone.md), [ADR 0083](0083-procure-to-pay-financial-closure-and-execution-cohesion.md), [ADR 0085](0085-order-to-cash-ar-collections-dunning-and-credit-hold.md), [ADR 0086](0086-customs-cbam-duty-accrual-and-cargo-release-cohesion.md), [ADR 0087](0087-tms-road-dispatch-epod-billing-and-delivery-closure.md)

---

## 1. Context

Atlas Logistics maintains authorized customs warehousing (`customs_facilities`, `customs_guarantees`, `customs_inventory_lots`, `customs_stock_ledger_entries`, `customs_discharge_declarations`) alongside ADR 0086's 4-gate Customs & EU CBAM Cargo Release engine and Job P&L `costs`. However, physical outbound discharge from bonded storage (DA 7100, DDA 7600, ADT temporary storage, Free Zone ZF) lacked automated cross-domain enforcement:

1. Outbound free-circulation releases (`4071`, `DOMESTIC_COMMERCE_DDA`) were not gated by ADR 0086's Customs Levante, EU CBAM Annex I CN verification, zero-markup disbursement, and ADR 0085 credit-hold checks.
2. Re-exports (`3171`) and bonded transfers (`7171`, `5171`) needed regime-aware rules requiring a valid `dischargeDuaMrn` while bypassing domestic free-circulation tax settlement.
3. Discharging bonded stock did not atomically release prorated suspended customs debt back to `customs_guarantees.available_credit_eur`, record sequential AEAT/CAU stock ledger entries, or accrue 3PL storage & CFS handling fees (`WMS_STORAGE` / `CFS_HANDLING`) into shipment Job P&L `costs`.

---

## 2. Decision (Zero-DDL Cohesion)

All required tables already exist in SQLite WAL (307 canonical operational tables). ADR 0088 introduces **zero DDL changes**:

1. **Pure Bonded Release & 3PL Storage Billing Engine (`src/scm/engines/wms-bonded-release.engine.ts`)**:
   - Framework-independent (zero Drizzle, libSQL, or Fastify imports).
   - Evaluates regime-aware discharge gates (`LOT_STATUS_AND_BALANCE`, `ADT_STAY_DEADLINE`, `CUSTOMS_CBAM_GATE`, `GUARANTEE_AND_LEDGER`).
   - Enforces ADR 0086 `canAuthorizeRelease` on free-circulation regimes (`4071`, `DOMESTIC_COMMERCE_DDA`), while allowing re-export/bonded transfer (`3171`, `7171`, `5171`) with a valid `dischargeDuaMrn`.
   - Computes prorated suspended duty/VAT release (for `customs_guarantees` credit restoration) and integer-cent 3PL storage + CFS handling accruals (`billableDays = max(0, stayDays - freeStorageDays)`).
2. **Orchestrator Service & Fastify v5 Routes (`src/services/warehouse/wms-bonded-release.service.ts`, `src/modules/warehouse/bonded-release.routes.ts`)**:
   - Mounted under `/api/customs-warehouse/bonded-release` in `src/routes/index.ts`:
     - `GET /api/customs-warehouse/bonded-release/:lotId/readiness` — evaluates regime-aware release gates, guarantee credit release, and 3PL storage billing preview.
     - `POST /api/customs-warehouse/bonded-release/:lotId/authorize-discharge` — enforces all gates (`409 BONDED_RELEASE_BLOCKED` if blocked), updates `customs_inventory_lots` balance/status, appends a sequential `customs_stock_ledger_entries` row, records `customs_discharge_declarations`, restores prorated `customs_guarantees.available_credit_eur`, idempotently posts `WMS_STORAGE` + `CFS_HANDLING` accruals (`sourceType = "WMS_CFS"`) to `costs` when linked to a `shipmentId`, and publishes `warehouse.bonded_lot_discharged` on `outboxBus`.
   - Enforces ADR 0076 tenant scoping (`assertTenantAccess`), 100% OpenAPI schema parity, and zero explicit `any`.
3. **Frontend Panel & SSE Sync**:
   - Modular `packages/frontend/src/components/CustomsWarehouse/Panel/BondedRelease.tsx` wired into `CustomsWarehouseModule.tsx` (`Bonded Release & 3PL Billing (ADR 0088)` tab).
   - Extended `sse-query-invalidation.ts` so `warehouse.bonded_lot_discharged` invalidates `["customs-warehouse"]`, `["bonded-release-readiness"]`, and `["shipment-job-pnl"]`.

---

## 3. Flow

```mermaid
flowchart LR
    Lot["customs_inventory_lots (DA / DDA / ADT)"] --> Eval["WMS Bonded Release Engine"]
    Adr86["ADR 0086 Customs & CBAM Gate (4071 / DDA)"] --> Eval
    Eval -->|"Any gate BLOCKED"| Deny["409 BONDED_RELEASE_BLOCKED"]
    Eval -->|"All gates PASS"| Auth["Authorize Bonded Discharge"]
    Auth --> Ledger["customs_stock_ledger_entries + customs_discharge_declarations"]
    Auth --> Grn["customs_guarantees (Restore Available Credit)"]
    Auth --> Costs["costs (WMS_STORAGE + CFS_HANDLING)"]
    Auth --> Bus["outboxBus (warehouse.bonded_lot_discharged) -> SSE"]
```
