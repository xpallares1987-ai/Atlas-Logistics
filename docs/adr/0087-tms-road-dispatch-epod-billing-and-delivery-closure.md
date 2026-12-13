# ADR 0087: TMS Road Dispatch & e-POD -> Safe-Draft AR Billing, Job P&L Closure & Delivery Proof Cohesion

- **Status**: Accepted
- **Date**: 2026-12-13
- **Deciders**: Atlas Logistics Road Freight (TMS), Finance & Visibility Engineering
- **Supersedes**: None
- **Related**: [ADR 0082](0082-unified-operational-cohesion-event-backbone.md), [ADR 0083](0083-procure-to-pay-financial-closure-and-execution-cohesion.md), [ADR 0084](0084-carrier-tracking-edi-dcsa-webhooks-and-eta-slip-cohesion.md), [ADR 0085](0085-order-to-cash-ar-collections-dunning-and-credit-hold.md), [ADR 0086](0086-customs-cbam-duty-accrual-and-cargo-release-cohesion.md)

---

## 1. Context

With ADRs 0082–0086 in place, Atlas Logistics now closes Procure-to-Pay (AP), Carrier Telemetry/ETA-Slip, Order-to-Cash (AR Collections/Dunning/Credit Hold), and Customs/EU CBAM Cargo Release into a unified SQLite WAL backbone. However, the **last-mile physical-to-financial handoff** remained disconnected:

1. Signing an e-CMR / e-POD on `road_consignments` did not atomically transition the linked `shipments` row to `DELIVERED` or append a verified delivery-proof entry to `shipment_event_logs`.
2. Clean deliveries did not automatically prepare a **Safe-Draft AR invoice** (`status = 'DRAFT'`) backed by the shipment's live Job P&L landed `costs` (freight buy, D&D, WMS/CFS, customs duties, CBAM liability).
3. Deliveries with **Box 24 consignee damage/shortage reservations** (`consignee_remarks` or explicit OS&D flag) had no automated billing hold or operational OS&D exception trigger, risking premature invoicing of damaged cargo.

---

## 2. Decision (Zero-DDL Cohesion)

All required persistence structures already exist in SQLite WAL (307 canonical operational tables: `road_consignments`, `shipments`, `shipment_event_logs`, `costs`, `invoices`, `invoice_items`, `exception_mgmt_exceptions`, and `scm_outbox_messages`). ADR 0087 introduces **zero DDL changes**:

1. **Pure e-POD Delivery & Billing Closure Engine (`src/scm/engines/epod-delivery-closure.engine.ts`)**:
   - Framework-independent (zero Drizzle, libSQL, or Fastify imports).
   - Evaluates consignment eligibility (blocks `CANCELLED` consignments), validates e-CMR / e-POD consignee sign-off, and detects Box 24 OS&D damage/shortage reservations using deterministic linear token scanning (O(N), zero ReDoS).
   - Computes integer-cent **Job P&L** (`totalLandedCostsCents`, `plannedRevenueCents`, `grossMarginCents`, `grossMarginPct`) from linked `costs` and optional contracted revenue (falling back to configurable cost-plus margin, default 15%).
   - Produces one of two deterministic closure verdicts:
     - `READY_TO_DRAFT_AR`: clean e-POD -> authorizes idempotent `DRAFT` AR invoice generation (Safe-Draft boundary: Accounting still reviews and issues the invoice).
     - `BILLING_HOLD_OSD`: Box 24 damage/shortage reservation -> marks shipment `DELIVERED`, withholds AR auto-drafting, and plans a deduplicated `OSD_DAMAGE_CLAIM` exception in `exception_mgmt_exceptions`.
2. **Orchestrator Service & Fastify v5 Routes (`src/services/road-freight/epod-delivery-closure.service.ts`, `src/modules/road-freight/epod-closure.routes.ts`)**:
   - Mounted under `/api/road-freight/epod-closure` in `src/routes/index.ts`:
     - `GET /api/road-freight/epod-closure/:consignmentId/summary` — live Job P&L, e-POD sign-off status, existing AR invoice check, and closure preview.
     - `POST /api/road-freight/epod-closure/:consignmentId/confirm-epod` — records consignee e-POD sign-off & SHA-256 signature chain digest on `road_consignments`, updates `shipments.status = 'DELIVERED'`, appends a `DELIVERED_POD` milestone to `shipment_event_logs`, either idempotently creates a `DRAFT` AR invoice (`invoices` + `invoice_items`) or opens a deduplicated `OSD_DAMAGE_CLAIM` exception, and publishes `shipment.delivered_pod` on `outboxBus`.
   - Enforces ADR 0076 tenant isolation (`assertTenantAccess`), 100% OpenAPI schema parity, and zero explicit `any`.
3. **Frontend Panel & Live SSE Sync**:
   - Modular `packages/frontend/src/components/RoadFreight/Panel/EpodClosure.tsx` wired into `RoadFreightModule.tsx` (`e-POD & AR Closure (ADR 0087)` tab) with live consignment selector, consignee sign-off form, Box 24 OS&D toggle, Job P&L breakdown, and instant Draft AR Invoice / OS&D Hold confirmation.
   - `sse-query-invalidation.ts` already invalidates `["invoices"]`, `["/api/invoices"]`, `["shipments"]`, and `["clientShipments"]` on `shipment.delivered_pod` events, updating both Operations and Customer Portal views automatically.

---

## 3. Flow

```mermaid
flowchart LR
    Cmr["road_consignments (e-CMR)"] --> Eval["e-POD Delivery Closure Engine"]
    Costs["costs (Landed Job P&L)"] --> Eval
    Eval -->|"Clean e-POD"| Draft["Idempotent DRAFT AR Invoice"]
    Eval -->|"Box 24 OS&D Remark"| Hold["BILLING_HOLD_OSD + exception_mgmt_exceptions"]
    Draft --> Ship["shipments (DELIVERED) + shipment_event_logs"]
    Hold --> Ship
    Ship --> Bus["outboxBus (shipment.delivered_pod) -> SSE"]
```
