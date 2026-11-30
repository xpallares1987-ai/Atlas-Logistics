# Autonomous Multimodal Freight Marketplace & Dynamic Spot Quotation Engine (ADR 0056 / T-84) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Implement an autonomous, sovereign, zero-external-SaaS Freight Marketplace & Spot Rate Quotation Engine supporting instant tariff calculations, dynamic layered surcharges (BAF/PSS/ECA), reverse-auction spot RFQ bidding, atomic rate validity locks, and one-click shipment booking conversion with financial accruals.

**Architecture:** Hybrid commercial pricing model that resolves instant rates from active contract tariffs or automatically escalates to a reverse-auction carrier bidding window. Built with a pure calculation engine (`decimal.js`), SQLite WAL persistence via Drizzle ORM (`src/db/schema/spot_marketplace.ts`), TypeBox OpenAPI Fastify routes, and a modular semantic React cockpit (`packages/frontend/src/components/SpotMarketplace/`).

**Tech Stack:** TypeScript 5.8+, Fastify 5.2+, Drizzle ORM 1.0.0-rc.5 (SQLite WAL mode), TypeBox, decimal.js, React 19, Tailwind CSS, Vitest.

**Spec:** ADR 0056 & Consensus Architecture from `/grill-me` interview.

---

## Global Constraints

- **Repository Policies:** Strict TypeScript strict mode, zero `any`, zero innerHTML sinks (DOM safety).
- **File Size Limits (ADR 0020):** Every component `< 500` lines, every page `< 1000` lines.
- **Monetary Precision:** Exact fixed-point text columns (4-decimal scale), tripartite currency storage (`original_amount`, `original_currency`, `exchange_rate` 6-decimal), and `decimal.js` calculations.
- **Rate Temporality:** Strict ISO-8601 `effective_date` and `expiration_date` validity ranges; append-only rate archiving.
- **Multitenancy & Station Scoping:** Enforce `companyId`/`tenantId` and `stationCode` in all queries and schema models.
- **Zero Mock Regressions:** 100% backed by real SQLite WAL queries; parity with 291 canonical domain tables.

---

## Review Focus

1. **Floating-point rounding errors on currency conversion:** Handled by strictly using `decimal.js` for all multi-currency operations and fixed-point 4-decimal string conversions.
2. **Overlapping active rate intervals for identical lanes:** Prevented by SQLite unique partial indices and service-level collision checks.
3. **Expired quote acceptance attempt:** Hard reject (`QUOTE_EXPIRED`) if current UTC timestamp > `valid_until`.
4. **Sub-target margin hazard:** Rejection (`UNACCEPTABLE_PROFIT_MARGIN`) if buy-rate exceeds sell-rate or falls below `min_margin_pct`.
5. **Double booking or race condition on spot bid award:** Atomic SQLite WAL transaction (`BEGIN IMMEDIATE`) locking the request state to `AWARDED`.

---

## File Structure & Responsibilities

| File Path | Responsibility |
|---|---|
| `docs/adr/0056-autonomous-multimodal-freight-marketplace-and-dynamic-spot-surcharges.md` | Authoritative ADR 0056 specification and architectural decisions |
| `src/db/schema/spot_marketplace.ts` | Drizzle ORM SQLite schemas for `spot_rate_requests`, `spot_carrier_bids`, `dynamic_fuel_indexes`, `spot_rate_surcharges` |
| `src/scm/engines/spot-rate-marketplace.engine.ts` | Pure functional pricing engine: layered surcharge evaluation, reverse-auction scoring, margin validation |
| `src/services/commercial/spot-marketplace.service.ts` | Fastify service orchestrating SQLite WAL transactions, booking cloning, and `financial_job_costing` accruals |
| `src/routes/commercial/spot-marketplace.routes.ts` | Fastify REST endpoints at `/api/spot-marketplace/*` with strict TypeBox validation |
| `packages/frontend/src/components/SpotMarketplace/Tab/SpotRequestsList.tsx` | Cockpit tab listing active RFQs, bidding timers, and received carrier offers |
| `packages/frontend/src/components/SpotMarketplace/Tab/SpotCalculator.tsx` | Interactive calculator for instant spot rates, BAF/fuel rules, and margin simulations |
| `packages/frontend/src/components/SpotMarketplace/Modal/CreateRfqModal.tsx` | Modal form to publish new spot RFQ requests with container equipment & ETD windows |
| `packages/frontend/src/components/SpotMarketplace/Modal/SubmitBidModal.tsx` | Modal form for carriers/operators to submit itemized spot bids |
| `packages/frontend/src/components/SpotMarketplace/index.ts` | Canonical barrel export conforming to DRY naming conventions |
| `tests/engines/spot-rate-marketplace.engine.test.ts` | Unit tests for pure engine calculations, BAF formulas, and bid scoring |
| `tests/routes/spot-marketplace-routes.test.ts` | Integration tests for Fastify endpoints, TypeBox schemas, and SQLite transactions |

---

## Tasks Breakdown

### Task 1: Formalize ADR 0056 & Drizzle Schema (`spot_marketplace.ts`)
- [ ] Create `docs/adr/0056-autonomous-multimodal-freight-marketplace-and-dynamic-spot-surcharges.md`.
- [ ] Create `src/db/schema/spot_marketplace.ts` with:
  - `spot_rate_requests` (id, organizationId, stationCode, originUnlocode, destinationUnlocode, mode, equipmentType, cargoWeightKg, cargoVolumeCbm, etdWindowStart, etdWindowEnd, biddingExpiresAt, targetRate, maxBudget, currency, status, createdAt, updatedAt).
  - `spot_carrier_bids` (id, requestId, carrierId, totalBuyAmount, currency, exchangeRate, transitTimeHours, reliabilityScore, dynamicSurchargesJson, status, submittedAt, validUntil).
  - `dynamic_fuel_indexes` (id, indexCode, indexName, fuelType, effectiveDate, indexValue, currency, sourceBenchmark, createdAt).
  - `spot_rate_surcharges` (id, parentType, parentId, chargeCode, calculationMethod, rateAmount, currency, dynamicRulesJson).
- [ ] Export schema in `src/db/schema/index.ts`.
- [ ] Update table count test assertion in `tests/db/schema-integrity.test.ts` (from 287 to 291 domain tables).
- [ ] Run `pnpm run audit:ddl-drift` to verify clean schema parity.

### Task 2: Pure Domain Engine (`spot-rate-marketplace.engine.ts`)
- [ ] Write failing unit test `tests/engines/spot-rate-marketplace.engine.test.ts` covering:
  - Base freight + layered surcharges calculation (Base -> Fuel BAF -> Port THC -> Security).
  - Reverse-auction bid scoring algorithm: `Score = (PriceWeight * (1 - Price/MaxPrice)) + (TransitWeight * (1 - Transit/MaxTransit)) + (ReliabilityWeight * Score)`.
  - Profit margin validation guardrails (`min_margin_pct` enforcement).
- [ ] Implement `src/scm/engines/spot-rate-marketplace.engine.ts` using `decimal.js` with 100% pure functions (0 I/O).
- [ ] Verify unit tests pass with 0 failures and 0 type errors.

### Task 3: Fastify Commercial Service & REST Routes
- [ ] Create Fastify service `src/services/commercial/spot-marketplace.service.ts`:
  - `createRfqRequest()`
  - `submitCarrierBid()`
  - `evaluateAndAwardBid()`: Executes inside atomic SQLite WAL transaction; verifies quote TTL and margin; clones quote into `bookings` and creates AP/AR accruals in `financial_job_costing`.
  - `calculateInstantQuote()`
  - `ingestFuelIndexFeed()`
- [ ] Create TypeBox route contracts in `src/routes/commercial/spot-marketplace.routes.ts`:
  - `POST /api/spot-marketplace/rfq`
  - `GET /api/spot-marketplace/rfq`
  - `POST /api/spot-marketplace/rfq/:id/bid`
  - `POST /api/spot-marketplace/rfq/:id/award`
  - `POST /api/spot-marketplace/calculate-instant`
  - `GET /api/spot-marketplace/fuel-indexes`
- [ ] Register routes in Fastify server entry point.
- [ ] Write integration test `tests/routes/spot-marketplace-routes.test.ts` verifying all endpoints, auth tokens, station scoping, and error states.

### Task 4: Frontend UI Cockpit (`SpotMarketplace/`)
- [ ] Create directory `packages/frontend/src/components/SpotMarketplace/`:
  - `Tab/SpotRequestsList.tsx`: Data table with active RFQs, countdown timers, carrier bid counts, and one-click award action.
  - `Tab/SpotCalculator.tsx`: Instant rate estimator with origin/destination selector, container picker, BAF/THC breakdown, and margin gauge.
  - `Modal/CreateRfqModal.tsx`: Accessible dialog form to publish new RFQs.
  - `Modal/SubmitBidModal.tsx`: Carrier quote submission modal with itemized fee rows.
  - `index.ts`: Barrel export.
- [ ] Ensure all components strictly enforce:
  - Zero `innerHTML` sinks (use safe DOM properties / JSX).
  - ADR 0020 file size guardrail (`< 500` lines per component).
  - ADR 0010 live SQLite data binding (zero mock data).
- [ ] Add navigation tab in commercial workspace sidebar.

### Task 5: Governance, Linters & Parity Certification
- [ ] Run `pnpm run audit:file-sizes` (verify all files `< 500` lines).
- [ ] Run `pnpm run audit:zero-innerhtml` (verify 0 innerHTML violations).
- [ ] Run `pnpm run audit:naming` (verify DRY conventions).
- [ ] Run `pnpm run audit:ddl-drift` (verify 0 unmigrated schema drift and 291 canonical tables).
- [ ] Run full test suite `pnpm test` (verify 100% pass across all unit and route tests).

### Task 6: GitHub Project #4 & SharedBoard v2 Alignment
- [ ] Create GitHub Issue #70: `[T-84] ADR 0056: Autonomous Multimodal Freight Marketplace & Dynamic Spot Quotation Engine`.
- [ ] Assign Issue #70 to Milestone `v1.0.0` (or `v0.9.0`).
- [ ] Populate Project #4 custom fields: `Start date`, `End date`, `Priority: Urgent`, `Effort: High`.
- [ ] Synchronize with local SharedBoard (`T-84` in `shared-board-Atlas-Logistics.json`).
- [ ] Run `node sync-engine.mjs reconcile` to achieve clean 0-delta synchronization.
