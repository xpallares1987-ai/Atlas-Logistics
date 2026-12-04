# ADR 0077: Unified Engine Evaluation Persistence & Live Entity Binding

## Status
Accepted (Phase 28 / Wave 1: T-101)

## Context
Between ADRs 0050 and 0072, Atlas Logistics delivered over twenty sovereign pure calculation engines covering WTO Customs Valuation & Transfer Pricing (ADR 0052), Carrier Demurrage OCR Auditing (ADR 0053), FTZ Inverted Tariff Optimization (ADR 0054), GLEC v3 Carbon Insetting (ADR 0055), Cross-Dock CFS Deconsolidation (ADR 0056), Customs Post-Clearance Audit (ADR 0059), Customs Transit Guarantees (ADR 0068), FMC Demurrage Arbitration (ADR 0051), and multimodal dispatch/telemetry modules.

While each engine implements strict mathematical compliance and pure Fastify OpenAPI contracts, an audit revealed three architectural gaps against `AGENTS.md §4` ("Live Data Binding & Zero Mocks Standard"):
1. **Stateless Route Execution**: Approximately 20 domain Fastify route plugins executed calculations and synthesized formal regulatory dossiers/XML envelopes in memory without persisting inputs, outcomes, or cryptographic SHA-256 audit seals to SQLite WAL (`data/dev.db`).
2. **Client-Side Local Calculation Tabs**: Eleven frontend operational tabs performed calculations purely in React `useState` hooks rather than invoking their corresponding Fastify endpoints.
3. **Missing Relational Entity Context**: Twenty-six operational tabs lacked dynamic SQLite shipment selectors (with `sh_demo_01` fallback) and historical evaluation inspection drawers.

At the same time, Atlas Logistics already maintains normalized relational Drizzle tables for mutable operational lifecycles (`demurrage_invoices`, `demurrage_disputes`, `customs_guarantees`, `rail_terminal_slots`, `rail_consignments`, `intermodal_dispatch_orders`, `carbon_calculations`, `spot_rate_requests`, `edi_carrier_invoices`).

## Decision
We adopt a **Hybrid SQLite WAL Persistence & Live Entity Binding Architecture** rolled out across three independent vertical waves:

### 1. Unified Polymorphic Evaluation Ledger (`engine_evaluations`)
- Introduce `src/db/schema/engine_evaluations.ts` storing every evaluation, audit, dossier, and XML/certificate envelope across all sovereign engines:
  - Nullable `shipmentId` foreign key referencing `shipments.id` (preserving `PRAGMA foreign_keys = ON` compatibility for standalone/batch calculations while binding shipment-level runs to `sh_demo_01` or any active shipment).
  - Typed JSON columns (`{ mode: "json" }`) for `inputPayload` and `resultPayload` (storing raw JavaScript objects without double-serialization).
  - Explicit `xmlEnvelope`, `auditSealSha256`, `engineDomain`, `engineAction`, `referenceCode`, and `status` (`EVALUATED`, `DRAFT_DOSSIER`, `FILED`, `DISPUTED`, `APPROVED`, `ARCHIVED`).
  - Bidirectional soft-linkage (`linkedEntityTable`, `linkedEntityId`) to existing normalized lifecycle tables (`demurrage_disputes`, `customs_guarantees`, etc.).
- Add composite SQLite indexes on `(tenant_id, engine_domain, created_at)` and `(shipment_id, engine_domain)`.

### 2. Hybrid Normalized Domain Synchronization & SCM Outbox Integration
- `src/services/engine-evaluation.service.ts` provides a centralized transactional repository (`recordEvaluation`, `listEvaluations`, `getEvaluationById`, `updateEvaluationStatus`, `deleteEvaluation`) with defensive check/fallback for nullable `shipmentId` under active `PRAGMA foreign_keys = ON`.
- Formal dossiers, prior disclosures, FMC complaints, and guarantee mutations publish typed `ENGINE_EVALUATION_RECORDED` domain events via `outboxBus.publish()` using full `SecurityActorContext` (`DEFAULT_OPERATOR_ACTOR` or request actor).
- Domain routes continue returning 100% backwards-compatible response payloads while automatically persisting by default and appending `evaluationId` and `persistedAt` metadata (supporting optional `dryRun: true` or `X-Dry-Run: true` to skip DB writes during dry simulations).

### 3. Centralized History API & Shared Frontend Context Bar
- Expose `/api/engine-evaluations` (`GET /`, `GET /:id`, `PATCH /:id/status`, `DELETE /:id`) with complete Fastify v5 OpenAPI 3.x schemas and Zod zero-`any` validation.
- Provide `packages/frontend/src/hooks/useEngineEvaluations.ts` and `<EngineContextBar />` (`packages/frontend/src/components/shared/EngineContextBar.tsx`) giving every engine tab:
  - A dynamic SQLite shipment selector populated via `useShipments()` (defaulting to `sh_demo_01`).
  - A collapsible **Saved Audit History Drawer** to inspect, reload inputs/results, verify SHA-256 seals, or transition workflow statuses on prior runs.

### 4. Three-Wave Rollout Plan
- **Wave 1 (`T-101`)**: Foundation (`engine_evaluations` schema, Drizzle folder migration, deterministic `sh_demo_01` seeder, service, `/api/engine-evaluations` routes, `<EngineContextBar />`) + 6 Customs & Demurrage engines (`FTZ Optimizer`, `Customs Valuation & TP`, `Customs PCA`, `Transit Guarantee Monitor`, `FMC Demurrage Arbitrator`, `Demurrage OCR Auditor`).
- **Wave 2 (`T-102`)**: Intermodal, Rail, Maritime & CFS engines (`Dry Port Slot Allocator`, `CIM/SMGS Consignment`, `Rail Gauge/Axle`, `Inland Barge`, `Port Call JIT`, `Feeder Stowage & Lashing`, `Cross-Dock CFS`, `In-Bond Transit`).
- **Wave 3 (`T-103`)**: Carbon, Air, Bulk, Reefer, Dangerous Goods, Dual-Use, Spot Marketplace & EDI Reconciliation engines.

## Consequences

### Positive
- Eliminates ephemeral client-side calculations and stateless route execution across ADRs 0050–0072 without breaking existing route contracts or unit tests.
- Unifies shipment-level compliance & financial audit trails across all 20+ specialized engines while preserving normalized lifecycle tables where needed.
- Enforces `AGENTS.md §1–§4` invariants (SQLite WAL foreign keys, raw JSON mode, deterministic `sh_demo_01` seeding, Zero-`innerHTML`, Zero-`any`, and DR parity).

### Trade-offs & Mitigations
- Polymorphic JSON columns trade strict relational column constraints per engine for rapid cross-domain extensibility; mitigated via strict Zod validation at route entry, composite indexes, and dual writes into normalized domain tables where lifecycle state machines exist.
