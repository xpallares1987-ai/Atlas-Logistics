# ADR 0049: Cold Chain Telemetry IoT & Temperature Excursion Auto-Claims Engine

## Status
Accepted

## Context
Pharmaceutical biologics, vaccines, active pharmaceutical ingredients (APIs), and high-value perishables require continuous, uninterrupted thermal tracking across international multimodal transit chains. Compliance mandates—such as EU Good Distribution Practice (GDP 2013/C 343/01), USP <1079>, WHO Technical Report Series Annex 5, and EN 12830—dictate that any temperature excursion outside qualified stability envelopes must be rigorously logged, quantified using Arrhenius kinetics (Mean Kinetic Temperature - MKT), and evaluated by a designated Responsible Person (RP) or Qualified Person (QP).

Historically, logistics software relied on disparate SaaS portals (Sensitech, Elpro, Tive, Roambee) that locked thermal datalogger files behind recurring subscription fees, delayed thermal breach reporting, and manually routed survey damage notices to marine insurers days or weeks after delivery.

Atlas-Logistics mandates a $0.00 cost sovereign architecture that ingests raw datalogger telemetry streams (NFC/BLE/Cellular GPS loggers), evaluates Arrhenius MKT degradation deterministically, and automatically synthesizes structured cargo insurance claims with statutory SDR limitations and survey damage dossiers upon critical thermal failure.

## Decision
We implement a zero-external-SaaS, sovereign cold chain telemetry and insurance claim orchestration engine:

1. **Pure Calculation & Stability Engine (`src/scm/engines/cold-chain-excursion.engine.ts`)**:
   - Evaluates standard thermodynamic thermal envelopes:
     - `PHARMA_COLD_2_8` ($+2.0^\circ\text{C}$ to $+8.0^\circ\text{C}$, target $+5.0^\circ\text{C}$)
     - `CONTROLLED_ROOM_15_25` ($+15.0^\circ\text{C}$ to $+25.0^\circ\text{C}$, target $+20.0^\circ\text{C}$)
     - `FROZEN_MINUS_20` ($-25.0^\circ\text{C}$ to $-15.0^\circ\text{C}$, target $-20.0^\circ\text{C}$)
     - `ULTRA_COLD_MINUS_80` ($-85.0^\circ\text{C}$ to $-65.0^\circ\text{C}$, target $-75.0^\circ\text{C}$)
     - `FRESH_PERISHABLE_0_4` ($0.0^\circ\text{C}$ to $+4.0^\circ\text{C}$, target $+2.0^\circ\text{C}$)
   - Implements Arrhenius kinetics for Mean Kinetic Temperature:
     $$T_K = \frac{\Delta H / R}{-\ln \left( \frac{1}{n} \sum_{i=1}^n e^{-\frac{\Delta H}{R \cdot T_i}} \right)}$$
     with standard pharma activation energy $\Delta H = 83.14472\text{ kJ/mol}$ and gas constant $R = 8.314472\text{ J/(mol}\cdot\text{K)}$.
   - Calculates cumulative excursion duration, maximum thermal breach delta ($\Delta T_{\max}$), excursion severity (`COMPLIANT`, `MINOR_EXCURSION`, `CRITICAL_EXCURSION`), and GDP release verdict recommendation (`RELEASED_FOR_DISTRIBUTION`, `QUARANTINE_INVESTIGATION`, `REJECTED_DISPOSAL`).
   - Automatically synthesizes an insurance claim dossier if `CRITICAL_EXCURSION` or `REJECTED_DISPOSAL` conditions are met, calculating statutory carrier limits (Montreal 1999 @ 22 SDR/kg for air, Hague-Visby @ 2 SDR/kg for ocean, CMR @ 8.33 SDR/kg for road) and policy payout reconciliation.

2. **Fastify REST API Ingestion & Claim Routes (`src/routes/cold-chain.routes.ts` & `src/modules/cold-chain/`)**:
   - `POST /api/cold-chain/telemetry/ingest`: Ingests datalogger telemetry streams, persists raw readings into SQLite `temperature_readings`, recalculates MKT and excursion duration on `cold_chain_shipments`.
   - `POST /api/cold-chain/shipments/:id/auto-claim`: Evaluates current thermal telemetry, and if critical excursion occurs, automatically inserts a formal `cargo_claims` record with incident type `TEMPERATURE_EXCURSION`, links surveyor dossier, and dispatches an outbox domain event.
   - `GET /api/cold-chain/shipments/:id/excursion-summary`: Retrieves telemetry audit metrics, MKT, temperature timeline, and any linked insurance claim.

3. **Frontend Operations Cockpit Tab (`packages/frontend/src/components/ColdChain/Tab/ExcursionClaims.tsx`)**:
   - Real-time temperature probe telemetry graph and KPI strip.
   - Live MKT calculator and thermal breach timeline.
   - Instant "Evaluate & Auto-Claim" action with simulated logger ingestion and automated claim verification.
   - Strict Zero-innerHTML DOM construction and ADR 0020 modular file size compliance.

## Consequences
- **Positive**:
  - $0.00 cost sovereign datalogger ingestion with zero external telemetry SaaS dependencies.
  - Mathematical Arrhenius stability verification guaranteeing EU GDP and USP <1079> compliance.
  - Immediate, automated insurer notification and claim generation reducing claim settlement cycle times from weeks to seconds.
- **Negative / Trade-offs**:
  - Requires raw logger temperature readings to be provided in standard ISO-8601 timestamped arrays.
  - Offline datalogger downloads must be parsed and uploaded via HTTP batch ingestion.
