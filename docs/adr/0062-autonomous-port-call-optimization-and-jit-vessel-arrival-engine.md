# ADR 0062: Autonomous Port Call Optimization & Just-In-Time (JIT) Vessel Arrival Engine (DCSA Port Call 2.0 / IMO JIT)

## Status
Accepted

## Context
In commercial maritime liner shipping, container vessels typically steam at full planned sea speed between ports, only to anchor at the destination anchorage for hours or days because the assigned berth, nautical service providers (pilots, tugs, linesmen), or terminal container cranes are unavailable. This practice—known as "hurry up and wait"—causes severe inefficiencies:
1. **Catastrophic Bunker Waste & Scope 1 Emissions**:
   - Bunker fuel consumption follows a cubic power curve with vessel speed:
     $$P \propto V^3 \quad \implies \quad F = k \cdot V^3 \cdot \Delta t$$
   - Steaming at 19 knots and waiting 24 hours at anchorage burns tens of thousands of dollars in excess VLSFO/MGO fuel compared to slow steaming at 14.5 knots to arrive exactly when the berth is ready.
   - IMO Resolution MEPC.323(74) encourages voluntary Just-In-Time (JIT) arrival cooperation between ports and shipowners to cut GHG emissions by up to 15–20% per voyage leg.
2. **DCSA Just-in-Time Port Call Standards v2.0**:
   - The Digital Container Shipping Association (DCSA) formalizes standard timestamp definitions across nautical milestones:
     - **PBP**: Pilot Boarding Place.
     - **PBG**: Passage of Breakwater / Harbor Entrance.
     - **BERTH**: Berth Arrival / All Fast.
     - **START_OPS / END_OPS**: Cargo operations start / end.
   - For each milestone, three canonical timestamp types are tracked:
     - `ETA / ETD`: Estimated Time of Arrival / Departure.
     - `RTA / RTD`: Requested / Recommended Time of Arrival (terminal or port authority target).
     - `ATA / ATD`: Actual Time of Arrival / Departure.
3. **EU ETS & FuelEU Maritime Financial Penalties**:
   - Unnecessary bunker burning directly inflates surrender liabilities under Directive (EU) 2023/959 (EU ETS maritime allowances) and penalties under Regulation (EU) 2023/1805 (FuelEU Maritime GHG intensity limits).

Without automated JIT synchronization between port terminal schedules and vessel voyage speeds, ocean carriers and shippers suffer severe demurrage, wasted bunker expenditures, and inflated carbon penalties.

## Decision
We implement the **Autonomous Port Call Optimization & Just-In-Time (JIT) Vessel Arrival Engine** in the Atlas-Logistics sovereign monorepo:

1. **Pure Domain SCM Engine (`src/scm/engines/port-call-jit-optimization.engine.ts`)**:
   - Zero framework dependencies (no Fastify, no Drizzle, no external SaaS).
   - High-precision Admiralty fuel consumption calculus based on the cubic propulsion equation:
     $$F_{\text{bunker}} = F_{\text{design}} \cdot \left(\frac{V_{\text{actual}}}{V_{\text{design}}}\right)^3 \cdot \left(\frac{D}{V_{\text{actual}} \cdot 24}\right)$$
   - Resolves target Requested Time of Arrival (RTA) at the Pilot Boarding Place (PBP) and Berth based on live terminal availability.
   - Calculates optimal speed reduction ($\Delta V$), arrival time delta, bunker fuel savings (metric tons of VLSFO/MGO), and monetary savings.
   - Computes GHG emission reductions: CO2 ($3.114\text{ t CO}_2\text{ / t VLSFO}$), SOx, NOx, and EU ETS allowance monetary savings.
   - Validates DCSA Port Call 2.0 nautical milestone sequence integrity (`PBP` $\to$ `BERTH` $\to$ `CARGO_OPS` $\to$ `UNBERTH`).

2. **Fastify REST API (`src/modules/maritime/port-call-jit.routes.ts`)**:
   - `POST /api/maritime/jit/optimize-voyage`: Calculates JIT optimal steaming speed, fuel savings, and arrival timestamps given terminal RTA and voyage distance.
   - `POST /api/maritime/jit/milestones`: Ingests and validates DCSA Port Call 2.0 milestone events (ETA, RTA, ATA).
   - `GET /api/maritime/jit/benchmarks`: Retrieves IMO JIT fuel curve constants and EU ETS carbon pricing coefficients.

3. **Frontend Operational View (`packages/frontend/src/components/ControlTower/Tab/PortCallJit.tsx`)**:
   - High-contrast port call cockpit, live voyage speed vs. bunker consumption curves, RTA berth window countdown, DCSA timestamp milestone timeline, and carbon savings badge.
   - Strict Zero-innerHTML DOM construction and ADR 0020 compliant (<1,000 lines).

## Architecture & Flow

```mermaid
flowchart TD
    A["Voyage Parameters (Distance, Design Speed, Berth RTA)"] --> B["Port Call JIT Optimization Engine"]
    B --> C["Cubic Bunker Propulsion Equation (F ~ V^3)"]
    B --> D["DCSA Port Call 2.0 Milestone Synchronizer"]
    C --> E["JIT Optimal Speed & Anchorage Wait Time Elimination"]
    E --> F["Bunker Savings (MT) & Monetary Value ($)"]
    E --> G["CO2 Reduction & EU ETS Surrender Savings (€)"]
    D & F & G --> H["Vessel Voyage Order Amendment & DCSA Event Log"]
```

## Consequences
### Positive
- **Dramatic Fuel & Cost Reductions**: Eliminates 10–25% of voyage leg fuel by substituting anchorage idling with slow steaming.
- **DCSA Standard Alignment**: Conforms directly to DCSA JIT Port Call v2.0 and IMO MEPC.323(74).
- **Carbon Compliance Savings**: Directly lowers EU ETS allowance surrender requirements and FuelEU Maritime compliance balances.
- **High Performance**: Pure deterministic cubic root calculation with zero ReDoS and $100\%$ test reproducibility.

### Negative / Trade-Offs
- Requires reliable communication of Berth RTA from terminal operating systems (TOS).
