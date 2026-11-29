# ADR 0046: Intermodal Rail & Barge Corridor Dispatch & Capacity Allocation Engine

- **Status**: Accepted
- **Date**: 2026-11-29
- **Deciders**: Architecture Council, Logistics Operations Lead, Sustainability Working Group
- **Tags**: `intermodal`, `rail-freight`, `inland-waterway`, `barge`, `glec-framework`, `corridor-dispatch`, `zero-cost`

---

## 1. Context and Problem Statement

Global supply chains and European logistics corridors increasingly mandate multimodal freight shifts from pure long-haul road drayage to electrified rail freight (TEN-T Rail Freight Corridors) and inland waterway container barges (Rhine-Alpine, Danube, Seine-Scheldt). However, freight forwarders encounter substantial friction when orchestrating intermodal moves:

1. **Complex Modal Decomposition**: A single shipment involves three distinct legs (origin pre-carriage drayage, long-haul rail/barge trunk line, and destination on-carriage drayage), requiring synchronized terminal gate appointments, dry port interchange slots, and transshipment dwell time control.
2. **Environmental & Commercial Trade-Offs**: Shippers require transparent evaluations of transit time, operational costs, and Scope 3 carbon footprints (GLEC Framework) to substantiate ESG commitments and avoid FuelEU / EU ETS surcharges.
3. **Physical Capacity & Environmental Constraints**: Rail trains face length and axle load limits (e.g., 750m, 22.5t axle load Category D), while inland barges face seasonal river gauge water depth fluctuations (such as the Rhine Kaub or Duisburg-Ruhrort gauges), where shallow draught drastically reduces allowable TEU payload and triggers low-water surcharges (Kleinwasserzuschlag / KWZ).
4. **SaaS Cost Prohibitions**: Existing commercial multimodal dispatch and routing platforms (e.g., PTV, Transporeon, RailNetEurope) demand recurring monthly SaaS subscriptions, violating Atlas-Logistics' zero-cost sovereign infrastructure mandate.

Atlas-Logistics requires an integrated, sovereign Intermodal Rail & Barge Corridor Dispatch and Capacity Allocation Engine that automates route evaluation, low-water draught adjustments, and terminal slot reservations using local SQLite WAL storage and deterministic TypeScript engines.

---

## 2. Decision Drivers

- **Zero-Cost Sovereign Infrastructure**: Must operate with $0.00 external API subscriptions or cloud mapping fees.
- **Multimodal Leg Synchronization**: Seamlessly decompose and track shipments across drayage, rail corridors, and inland waterway rotations.
- **Physical Capacity Realism**: Accurately model TEN-T rail train length/axle constraints and river gauge draught restrictions.
- **Scientific Carbon Modeling**: Compute GLEC Framework-compliant Scope 3 emissions across road (~62 g/t-km), electric rail (~18 g/t-km), and inland barge (~22 g/t-km).
- **SQLite Concurrency & WAL Integrity**: Maintain strict referential integrity (`PRAGMA foreign_keys = ON;`) and reproducible schema migrations.

---

## 3. Considered Options

- **Option 1**: External Multimodal SaaS Integration (Transporeon / PTV Intermodal API).
  - *Rejected*: Incurs per-transaction API fees, violates the zero-cost mandate, and creates vendor lock-in.
- **Option 2**: Pure Rail-Only Dispatch Extension.
  - *Rejected*: Omits inland waterway container barge corridors, failing European multimodal networks (Rotterdam/Antwerp into Germany, Switzerland, and France).
- **Option 3 (Selected)**: Sovereign Intermodal Rail & Barge Corridor Dispatch & Capacity Allocation Engine.
  - *Accepted*: Implements native SQLite WAL schemas, a pure TypeScript routing and GLEC trade-off engine, and Fastify REST routes integrated directly into the operations cockpit.

---

## 4. Decision Outcome

We implement a sovereign, zero-cost **Intermodal Rail & Barge Corridor Dispatch & Capacity Allocation Engine** comprising:
1. **Drizzle Relational Schema (`src/db/schema/intermodal_barge.ts`)**: Models inland waterway corridors, river gauge stations, inland motor/push barges, barge rotations, and multi-leg intermodal dispatch orders.
2. **Pure Domain Routing & GLEC Engine (`src/scm/engines/intermodal-dispatch.engine.ts`)**: Evaluates multimodal routes, calculates transit time and costs, applies Rhine Kaub low-water draught payload reductions, and computes GLEC Scope 3 carbon abatement.
3. **Backend Service & Fastify REST API (`src/services/operations/intermodal-dispatch.service.ts` & `src/routes/operations/intermodal.routes.ts`)**: Provides endpoints for route evaluation, corridor lookup, barge rotations, and dispatch order generation.
4. **Frontend Operations Cockpit Tab (`packages/frontend/src/components/RailFreight/Tab/IntermodalDispatch.tsx`)**: High-contrast operations tab with route comparisons, Pareto trade-off visualizations, and live dispatch booking.

```mermaid
flowchart TD
    Shipment["Master Shipment (BK-2026-67116 / sh_demo_01)"] --> Reconciler["IntermodalDispatchService"]
    Reconciler --> Engine["Pure Intermodal Engine (intermodal-dispatch.engine.ts)"]
    
    subgraph Multi-Modal Corridor Options
        M1["Mode 1: Pure Road Freight (Direct Drayage)"]
        M2["Mode 2: Rail-Drayage Corridor (RFC4 / RFC6)"]
        M3["Mode 3: Inland Barge Corridor (Rhine-Alpine / Danube)"]
    end
    
    Engine --> M1
    Engine --> M2
    Engine --> M3
    
    Engine --> Draught["River Gauge Low-Water Adjuster (e.g. Kaub Draught)"]
    Engine --> GLEC["GLEC Scope 3 Carbon Calculator (g CO2e/t-km)"]
    
    Engine --> Matrix["Pareto Trade-Off Matrix (Cost vs Hours vs Emissions)"]
    Matrix --> Order["intermodal_dispatch_orders (Pre-Carriage, Trunk, On-Carriage)"]
    Order --> Slots["rail_terminal_slots & barge_slot_allocations"]
```

---

## 5. Data Modeling & System Architecture

### A. Data Schema (`src/db/schema/intermodal_barge.ts`)

1. **`inland_waterway_corridors`**:
   - Master inland waterways (e.g., `CORR_RHINE_ALPINE`, `CORR_DANUBE_EAST`, `CORR_SEINE_NORD`).
   - Stores river gauge station identifiers (e.g., Kaub, Duisburg), minimum normal draught, lock maximum width/length, and air draft clearance.
2. **`inland_barges`**:
   - Inland vessels identified by 8-digit European Vessel Identification Number (ENI, e.g. `02325411`).
   - Barge type: `MOTOR_CARGO_VESSEL`, `PUSH_CONVOY_4_BARGES`, `CONTAINER_BARGE`.
   - Max TEU capacity (e.g., 90 to 500 TEU), summer deadweight tonnes, empty vessel draught, and max laden draught.
3. **`barge_rotations` & `barge_slot_allocations`**:
   - Inland voyage rotations linking seaports (Rotterdam, Antwerp, Valencia) to dry port terminals (Duisburg, Basel, Zaragoza, Strasbourg).
   - Container slot allocations with reefer plug status, ADN dangerous goods classification, and weight allocations.
4. **`intermodal_dispatch_orders`**:
   - Multi-leg journey decomposition linking master shipment (`shipment_id`) to modal segments:
     - `PRE_CARRIAGE_DRAYAGE`
     - `MAIN_RAIL_HAUL` or `MAIN_BARGE_HAUL`
     - `ON_CARRIAGE_DRAYAGE`
   - Stores calculated transit hours, GLEC CO2e emissions (kg), estimated freight cost (EUR), and dispatch status (`PLANNED`, `DISPATCHED`, `IN_TRANSIT`, `DELIVERED`, `CANCELLED`).

### B. Pure Domain Calculation Engine (`src/scm/engines/intermodal-dispatch.engine.ts`)

- **`evaluateMultimodalCorridors`**:
  - Compares pure road, rail-drayage, and barge-drayage alternatives for any origin/destination pair.
  - Dynamically computes distance segments, total transit time (incorporating rail shunting and dry port transshipment dwell times).
- **`calculateGlecCarbonFootprint`**:
  - Road: `62.0 g CO2e / tonne-km`
  - Rail (electric): `18.0 g CO2e / tonne-km`
  - Inland Waterway: `22.0 g CO2e / tonne-km`
- **`calculateLowWaterDraughtPenalty`**:
  - Adjusts barge capacity and applies Kleinwasserzuschlag (KWZ) when water levels drop below standard gauge thresholds (e.g. Kaub gauge < 150 cm reduces capacity by up to 50%).

---

## 6. Consequences & Compliance

### Positive:
- **Zero Ongoing Cost**: Zero dependencies on commercial intermodal routing SaaS.
- **Accurate ESG Reporting**: Enables real-time carbon reduction quantification for client sustainability reports.
- **Operational Resilience**: Proactively intercepts river draught limitations and rail axle-overload risks prior to dispatch.
- **Monorepo Parity**: Fully complies with ADR 0020 file size limits, zero `innerHTML` policies, and Drizzle SQLite WAL standards.

### Negative / Trade-Offs:
- Requires maintaining static European corridor distance and terminal coordinate benchmarks within the pure domain engine.

---

## 7. References
- [AGENTS.md: Development Guidelines and Repository Guardrails](../../AGENTS.md)
- [ADR 0020: Modular Frontend Architecture & File Size Guardrails](0020-frontend-modular-decomposition-and-file-size-guardrails.md)
- [ADR 0038: Customs Filings & DCSA v3.0 Container Lifecycles](0038-customs-mtls-and-regulatory-filing-gateway.md)
- [ADR 0044: Sovereign NCTS Phase 5 Transit Gateway & Guarantee Ledger](0044-ncts-phase-5-transit-gateway-and-guarantee-ledger.md)
