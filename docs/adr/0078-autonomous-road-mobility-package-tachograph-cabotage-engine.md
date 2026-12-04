# ADR 0078: Autonomous Road Freight EU Mobility Package I Tachograph, Cabotage Cooling-Off & ERRU Compliance Engine

## Status
Accepted

## Date
2026-12-04

## Context
European cross-border road freight operators must comply simultaneously with three interlocking regulatory frameworks under the **EU Mobility Package I**:
1. **Regulation (EC) No 561/2006 (amended by Regulation (EU) 2020/1054) — Driving Times, Breaks & Rest Periods**:
   - Maximum **4.5 hours** continuous driving followed by an uninterrupted **45-minute break** OR a qualifying **split break of at least 15 minutes followed by at least 30 minutes** (order-strict; `30 + 15` is invalid).
   - Daily driving capped at **9.0 hours**, extendable to **10.0 hours** at most **twice per fixed calendar week**.
   - Weekly driving capped at **56.0 hours** and fortnightly (two consecutive weeks) capped at **90.0 hours**.
   - Daily rest requires **11.0 hours** regular (`3h + 9h` split allowed) or **9.0 hours** reduced (maximum **3 reduced daily rests** between two weekly rest periods).
   - Weekly rest requires **45.0 hours** regular or **24.0 hours** reduced, and **Article 8(8) explicitly prohibits taking 45h regular weekly rests inside the vehicle cab**.
2. **Regulation (EC) No 1072/2009 (amended by Regulation (EU) 2020/1055) — Cabotage & 8-Week Vehicle Return**:
   - After an incoming laden international carriage (proven via e-CMR/CMR), hauliers may perform up to **3 cabotage operations within 7 calendar days** in the host Member State.
   - Upon completion of cabotage operations, a mandatory **4-day (96-hour) cooling-off period** blocks the same vehicle from executing further cabotage in that host Member State.
   - Vehicles engaged in international road transport must return to an operational center in the Member State of establishment at least once every **8 weeks (56 days)**.
3. **Regulation (EU) 2016/403 (ERRU), Directive (EU) 2020/1057 (IMI Posting) & Smart Tachograph Version 2 (G2V2)**:
   - Roadside enforcement and national ERRU registries classify breaches into **MI** (Minor, 1 pt), **SI** (Serious, 3 pts), **VSI** (Very Serious, 9 pts), and **MSI** (Most Serious Infringement, 27 pts).
   - Cross-border non-bilateral/cabotage transport requires an active **IMI Posting Declaration** and automated/manual **G2V2 Smart Tachograph border-crossing symbols**.

Previously, [RoadRouteOptimizerService](../../src/modules/road-freight/route-optimizer.service.ts) only performed simple single-trip `distance / 75` break estimates with zero multi-day tachograph, cabotage, cooling-off, or ERRU risk governance.

## Decision
We implement the **Autonomous Road Freight EU Mobility Package I Compliance Engine** in `src/scm/engines/mobility-package-compliance.engine.ts`, exposed via Zod-validated Fastify OpenAPI routes in `src/modules/road-freight/mobility-package.routes.ts` (prefix `/api/road-freight/mobility`) with hybrid SQLite WAL ledger persistence (`engine_evaluations`, domain `MOBILITY_PACKAGE`, [ADR 0077](0077-unified-engine-evaluation-persistence-and-live-entity-binding.md)) and surfaced through a modular React cockpit tab (`packages/frontend/src/components/RoadFreight/Tab/MobilityCompliance.tsx`) bound via `<EngineContextBar />` inside [RoadFreightModule](../../packages/frontend/src/pages/RoadFreightModule.tsx).

### Architectural Workflow
```mermaid
flowchart TD
    subgraph Inputs ["Driver, Vehicle & Trip Inputs"]
        TACHO["Tachograph Activity Blocks (Driving, Split 15+30 Breaks, Rest, In-Cab Flag, Border Crossings)"]
        CABOTAGE["Cabotage Roster + Incoming Int'l e-CMR + Prior 4-Day Cooling-Off History"]
        FLEET["Vehicle Return Timestamp (8-Week Cap), G2V2 Hardware & IMI Posting ID"]
    end

    subgraph Engine ["MobilityPackageComplianceEngine (Stateless Pure Engine)"]
        DRIVE["EC 561/2006 Chronological Auditor (4.5h / 9h-10h 2x / 56h / 90h / Weekly Rest Ban)"]
        CAB["Reg 1072/2009 Cabotage Solver (3-in-7 Window + 96h Host State Lockout)"]
        RET["8-Week Home Return & G2V2 / IMI Validator"]
        ERRU["Reg 2016/403 ERRU Risk Scorer (MI=1, SI=3, VSI=9, MSI=27)"]
    end

    subgraph Outputs ["Persistence, Outbox & Operational UI"]
        VERDICT["Verdict: COMPLIANT | WARNING | CABOTAGE_PROHIBITED | VEHICLE_IMMOBILIZED"]
        LEDGER["SQLite WAL engine_evaluations (MOBILITY_PACKAGE) + Outbox Event"]
        UI["RoadFreightModule Tab: MobilityCompliance.tsx + EngineContextBar"]
    end

    TACHO --> DRIVE
    CABOTAGE --> CAB
    FLEET --> RET
    DRIVE --> ERRU
    CAB --> ERRU
    RET --> ERRU
    ERRU --> VERDICT
    VERDICT --> LEDGER
    LEDGER --> UI
```

### API Surface (`/api/road-freight/mobility`)
- `GET /api/road-freight/mobility/presets`: Returns canonical regulatory thresholds (`EC 561/2006`, `Reg 1072/2009`, `Reg 2016/403` ERRU weights) and sample audit scenarios (clean corridor, 4-day cooling-off breach, fortnightly & in-cab weekly rest breach).
- `POST /api/road-freight/mobility/audit`: Validates input via strict Zod schemas (with optional `shipmentId` and `dryRun`), executes a complete Mobility Package I audit across tachograph blocks, cabotage quota & cooling-off lockouts, 8-week return, G2V2 border crossings, and IMI posting, and persists to `engine_evaluations`.
- `POST /api/road-freight/mobility/cabotage-check`: Validates and evaluates Reg 1072/2009 cabotage & 4-day cooling-off eligibility prior to load dispatch and persists the evaluation to `engine_evaluations`.

### Frontend Modularity (ADR 0020 Guardrail)
`RoadFreightModule.tsx` stood at 973 lines (near the 1,000-line ceiling). To keep the page orchestrator clean and modular:
1. Extracted the inline Route/ADR simulator modal into `packages/frontend/src/components/RoadFreight/Modal/RouteAdrSimulator.tsx` (using cookie-backed `authFetch`).
2. Introduced view tabs (`Expediciones & e-CMR` | `Mobility Package I (ADR 0078)`) in `RoadFreightModule.tsx`.
3. Created `packages/frontend/src/components/RoadFreight/Tab/MobilityCompliance.tsx` wired to `authFetch`, `useEngineEvaluations({ engineDomain: "MOBILITY_PACKAGE" })`, and `<EngineContextBar />`, exported through the canonical `packages/frontend/src/components/RoadFreight/index.ts` barrel.

## Consequences
- Dispatchers gain pre-dispatch deterministic enforcement blocking illegal cabotage within 96h cooling-off periods, preventing VSI/MSI roadside fines, persisting tamper-evident SHA-256 audit trails linked to shipments (`sh_demo_01` or active loads), and visualizing remaining 9h/10h, 56h, and 90h driver hour budgets.
- `RoadFreightModule.tsx` drops safely below the 1,000-line ADR 0020 limit with clear component isolation.
- Backend endpoints adhere 100% to Fastify v5 OpenAPI schemas, Zod zero-`any` validation, ADR 0076 tenant scoping, and `tsc --noEmit` constraints.
