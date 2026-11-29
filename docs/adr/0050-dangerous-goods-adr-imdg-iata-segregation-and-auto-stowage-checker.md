# ADR 0050: Dangerous Goods (ADR / IMDG / IATA DGR) Segregation & Auto-Stowage Checker

## Status
Accepted

## Context
Multimodal dangerous goods transportation requires strict adherence to international regulatory frameworks:
- **IMO IMDG Code (Amendment 41-22)**: Mandates pair-wise chemical segregation tables (IMDG 7.2.4) across Classes 1 through 9, assigning segregation codes `0` (compatible), `1` ("Away from"), `2` ("Separated from"), `3` ("Separated by a complete compartment or hold from"), `4` ("Separated longitudinally by an intervening complete compartment or hold from"), and `X` (incompatible / prohibited in same container or hold). Furthermore, IMDG defines vessel Stowage Categories A through E dictating whether goods may be loaded on-deck or under-deck depending on cargo ship vs passenger ship configuration.
- **UNECE ADR (2025/2026)**: Establishes section 1.1.3.6 (1,000-point exemption threshold based on transport categories 0, 1, 2, 3, 4 with multipliers 50, 20, 3, 1, 0), tunnel restriction codes (B, B/D, C/D, D/E, E), and Kemler hazard identification numbers.
- **IATA Dangerous Goods Regulations (DGR 66th/67th Ed.)**: Regulates passenger vs Cargo Aircraft Only (CAO) net quantity limitations, packing instructions, and lithium battery sections (Section IA, IB, II under UN 3480 / UN 3481 / UN 3090 / UN 3091) with maximum 30% state-of-charge (SoC).

Freight forwarders, vessel planners, and warehouse managers frequently suffer from manual compliance errors, leading to container rejections at seaport gates, port captaincy fines, or catastrophic maritime casualties (e.g. onboard container fires).

Atlas-Logistics mandates a $0.00 cost, sovereign calculation engine that automates multimodal dangerous goods validation, pair-wise matrix segregation, vessel stowage positioning verification, and statutory Shipper's Declaration for Dangerous Goods (IMO DGD / IATA DGD / ADR Carta de Porte) synthesis.

## Decision
We implement a sovereign, pure calculation and compliance engine:

1. **Pure Calculation & Stowage Engine (`src/scm/engines/dangerous-goods-segregation.engine.ts`)**:
   - Implements full IMDG 7.2.4 segregation matrix across all hazard classes (1.1-1.6, 2.1-2.3, 3, 4.1-4.3, 5.1-5.2, 6.1-6.2, 7, 8, 9).
   - Evaluates vessel Stowage Categories:
     - **Category A**: On deck or under deck on cargo and passenger ships.
     - **Category B**: On deck or under deck on cargo ships, but ONLY on deck on passenger ships carrying passengers.
     - **Category C**: On deck only on cargo and passenger ships.
     - **Category D**: On deck only on cargo ships; prohibited on passenger ships.
     - **Category E**: On deck or under deck on cargo ships; prohibited on passenger ships.
   - Calculates ADR 1.1.3.6 point sums ($S = \sum Q_i \times M_i$) and determines whether orange plate / driver ADR license exemptions apply ($S \le 1000$).
   - Validates IATA DGR air cargo restrictions (Passenger aircraft net limit vs CAO limit, and lithium battery 30% SoC).
   - Generates compliant multimodal dangerous goods consignment assessments with automated resolution advice.

2. **Fastify REST API Integration (`src/modules/dangerous-goods/dangerous-goods.routes.ts`)**:
   - `POST /api/dangerous-goods/audit-stowage-segregation`: Audits an arbitrary set of UN substances or container loading plans against IMDG, ADR, and IATA rules.
   - `POST /api/dangerous-goods/shipments/:id/verify-compliance`: Executes an end-to-end regulatory check on a dangerous goods shipment consignment.

3. **Frontend Operations Cockpit Tab (`packages/frontend/src/components/DangerousGoods/Tab/SegregationStowage.tsx`)**:
   - Interactive pair-wise compatibility matrix visualization.
   - Vessel stowage category simulator (Cargo vessel vs Passenger ship, On-deck vs Under-deck).
   - ADR 1,000-point gauge and IATA CAO restriction inspector.
   - Zero-innerHTML DOM safety and strict compliance with ADR 0020.

## Consequences
- **Positive**:
  - Eliminates container rejections and safety hazards at terminals through pre-gate automated auditing.
  - 100% sovereign calculation without paid third-party maritime compliance software (e.g. Hazcheck / DGOffice).
  - Guarantees strict cross-modal regulatory compliance (IMO IMDG, UNECE ADR, IATA DGR).
- **Negative / Trade-offs**:
  - Complex secondary hazard combinations (e.g., subsidiary Class 8 acids vs subsidiary Class 5.1 oxidizers) require continuous catalog maintenance for new UN additions.
