# ADR 0089: Zero-Trust Customer Portal Delivery Proof, Customs/CBAM Badge & Live AR Visibility

- **Status**: Accepted
- **Date**: 2026-12-13
- **Deciders**: Atlas Logistics Customer Experience, Security & Finance Engineering
- **Supersedes**: None
- **Related**: [ADR 0035](0035-b2b-customer-and-vendor-portal-architecture.md), [ADR 0076](0076-central-tenant-isolation-guard.md), [ADR 0085](0085-order-to-cash-ar-collections-dunning-and-credit-hold.md), [ADR 0086](0086-customs-cbam-duty-accrual-and-cargo-release-cohesion.md), [ADR 0087](0087-tms-road-dispatch-epod-billing-and-delivery-closure.md)

---

## 1. Context

ADRs 0085–0088 connected internal O2C AR collections, Customs/EU CBAM release readiness, TMS e-POD delivery closure, and bonded warehouse release. External B2B customers using `CustomerPortalModule.tsx` still lacked a unified, real-time view of their shipment's:

1. **Cryptographic e-POD Delivery Proof (ADR 0087)**: verified delivery timestamp, consignee signatory, SHA-256 signature chain digest, and Box 24 reservation remarks.
2. **Customs & EU CBAM Clearance Status (ADR 0086)**: MRN clearance status and Annex I CBAM verification badges without exposing internal customs broker disbursements or vendor AP costs.
3. **Live Customer AR Invoices (ADR 0085)**: `ISSUED`, `PARTIAL`, `PAID`, and `OVERDUE` customer invoices without ever leaking unreviewed `DRAFT` invoices, internal `AP` invoices, `costs`, buy rates, gross margins, or internal credit-hold notes.

---

## 2. Decision (Zero-DDL Zero-Trust Projection)

All underlying relational records already exist in SQLite WAL (307 canonical operational tables). ADR 0089 introduces **zero DDL changes** and enforces strict **Zero-Trust Financial Masking**:

1. **Pure Customer Portal Dossier Engine (`src/scm/engines/portal-customer-dossier.engine.ts`)**:
   - Framework-independent (zero Drizzle, libSQL, or Fastify imports).
   - Projects raw operational inputs into a strictly whitelisted `CustomerShipmentDossier` contract:
     - **e-POD Delivery Proof**: `VERIFIED_DELIVERED` | `DELIVERED_WITH_RESERVATIONS` | `PENDING`, with `consignmentNumber`, `deliveredAt`, `signatoryName`, `deliveryProofSha256`, and `consigneeRemarks`.
     - **Customs & EU CBAM Compliance**: `CLEARED` | `IN_PROGRESS` | `NOT_REQUIRED`, active `mrns`, `cbamApplicable`, and `cbamVerified`.
     - **AR Billing Summary**: filters strictly to `type === "AR"` and `status IN ("ISSUED", "PARTIAL", "PAID", "OVERDUE")`, excluding `DRAFT` and `AP` records, and maps `companies.credit_hold_status` to a sanitized customer-safe `billingStanding` (`CLEAR` | `ACTION_REQUIRED`) without exposing internal hold notes or dunning logs.
2. **Orchestrator Service & Fastify v5 Route (`src/services/portal/portal-customer-dossier.service.ts`, `src/modules/portal/customer-dossier.routes.ts`)**:
   - Mounted under `/api/portal/customer` in `src/routes/index.ts`:
     - `GET /api/portal/customer/shipments/:shipmentId/dossier` — enforces `authMiddleware`, ADR 0076 `assertTenantAccess(shipment.companyId)` (`403` on cross-tenant access), and 100% OpenAPI schema parity.
3. **Frontend Panel & SSE Sync**:
   - Modular `packages/frontend/src/features/portal/Panel/ShipmentDossier.tsx` wired into `CustomerPortalModule.tsx` with a per-shipment collapsible dossier panel.
   - Extended `sse-query-invalidation.ts` so `shipment.delivered_pod`, `customs.*`, and `invoice`/`o2c.*` SSE events invalidate `["portal-shipment-dossier"]`.

---

## 3. Flow

```mermaid
flowchart LR
    Ship["shipments + road_consignments"] --> Mask["Zero-Trust Customer Dossier Engine"]
    Clr["customs_clearances + cbam_declaration_lines"] --> Mask
    Inv["invoices (AR only, status != DRAFT)"] --> Mask
    Mask -->|"Strict Whitelist (Zero AP/Costs/Margins/Drafts)"| Api["GET /api/portal/customer/shipments/:id/dossier"]
    Api -->|"ADR 0076 assertTenantAccess"| Portal["CustomerPortalModule -> ShipmentDossier"]
```
