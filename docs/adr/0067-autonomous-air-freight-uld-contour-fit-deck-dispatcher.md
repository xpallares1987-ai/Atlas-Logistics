# ADR 0067: Autonomous Air Freight Unit Load Device (ULD) Contour Fit & Deck Position Dispatcher

## Status
Accepted

## Date
2026-12-01

## Context
Air cargo transportation requires rigorous geometric and structural validation before loading Unit Load Devices (ULDs) onto aircraft. Cargo configurations must strictly adhere to:
1. **IATA ULD Regulations (ULDR)**: Standardized contour classifications (e.g., standard contour A, contour C, contour D) and container/pallet specifications such as `AKE` (LD3), `DPE` (LD2), `ALF` (LD11), `AAP` (LD9), `PMC` (96x125 in pallet with net/igloo), and `PGA` (10ft/20ft heavy-duty pallet).
2. **Aircraft Weight & Balance Manual (WBM) & Floor Load Envelope**: Aircraft types (e.g., Airbus A321P2F, Boeing 777F, Boeing 747-8F) dictate structural limits including Maximum Gross Weight per compartment, cumulative running load ($kg/m$ or $lbs/in$), and area load limits ($kg/m^2$). Exceeding floor running limits risks structural fatigue or catastrophic deck failure under turbulence.
3. **Deck Position Compatibility & Door Clearance**: Lower Deck (LD) compartments feature belly contours requiring chamfered or winged ULD bases, whereas Main Deck (MD) positions in freighters accommodate rectangular or curved ceiling contours (up to 118 inches / 300 cm in height). Overhang tolerances and door dimension restrictions must be verified before tarmac staging.
4. **Loading Instruction Report (LIR) & Loadsheet Dispatch**: Ramp operations require an authoritative, deterministic Loading Instruction Report (LIR) specifying exact position codes (e.g., `11L`, `12R`, `31P`, `41P`), gross weights, restraint lock status, and dangerous goods notification flags (NOTOC linkage).

Prior to ADR 0067, ULD contour checks and deck assignments were performed either manually using paper load plans or semi-digitally via isolated third-party ramp software, leading to communication delays, late tarmac re-packing, and aircraft weight balance adjustments.

## Decision
We implement the **Autonomous Air Freight Unit Load Device (ULD) Contour Fit & Deck Position Dispatcher** within the core SCM domain (`src/scm/engines/uld-contour-deck-dispatcher.engine.ts`), backed by Fastify API routes (`src/modules/air-freight/uld-dispatch.routes.ts`) and a responsive frontend cockpit tab (`packages/frontend/src/components/AirFreight/Tab/UldContourDispatch.tsx`).

### Architectural Components
```mermaid
flowchart TD
    subgraph Input ["ULD & Flight Manifest"]
        ULD["ULD Data (Code, Tare, Net Weight, Contour Profile, Dimensions)"]
        AC["Aircraft Configuration (Type, Main Deck / Lower Deck Positions, Floor Limits)"]
    end

    subgraph Engine ["ULD Contour & Position Engine"]
        CF["Contour & Door Clearance Check (IATA ULDR Envelopes)"]
        FL["Floor Running & Area Load Validation (WBM Limits kg/m2)"]
        CG["Longitudinal CoG & Compartment Balance Calculation"]
        RE["Restraint & Lock Engagement Rule Check"]
    end

    subgraph Output ["Dispatch & Operational Output"]
        VER["Position Assignment & Safety Status (APPROVED / OVERLOAD / REJECTED)"]
        LIR["Standard IATA Loading Instruction Report (LIR)"]
        OUT["Ramp Outbox Alert (NOTOC Linkage, Shoring Directives)"]
    end

    ULD --> CF
    AC --> CF
    CF --> FL
    FL --> CG
    CG --> RE
    RE --> VER
    VER --> LIR
    VER --> OUT
```

1. **Deterministic ULD & Aircraft Parameter Engine**:
   - Evaluates IATA ULD types: `AKE` (LD3), `DPE` (LD2), `ALF` (LD11), `AAP` (LD9), `PMC` (96x125 pallet), `PGA` (20ft main deck).
   - Validates supported aircraft deck configurations: `B777F` (Boeing 777 Freighter), `B747-8F` (Boeing 747-8 Freighter), `A321P2F` (Airbus A321 Passenger-to-Freighter).
   - Computes base area ($m^2$), volumetric envelope ($m^3$), area floor load ($kg/m^2$), and verifies against compartment structural ratings.
   - Computes vertical center of gravity ($V_{CoG}$) and verifies tipping restraint when net angle exceeds safety margins.
   - Enforces shoring spreader requirements whenever area load exceeds maximum floor rating.

2. **Standardized IATA Loading Instruction Report (LIR)**:
   - Formats deterministic LIR lines comprising: Position, ULD Number, Gross Weight (kg), Contour Code, Destination Airport, Special Handling Codes (e.g., `PER`, `DGR`, `VAL`), and Lock Verification Status.

3. **Fastify Backend API**:
   - `POST /api/v1/air-freight/uld/validate-fit`: Validates contour fit, weight, and floor load for a specific ULD and assigned deck position.
   - `POST /api/v1/air-freight/uld/generate-lir`: Generates complete Loading Instruction Report and load distribution matrix for an aircraft flight manifest.

4. **Frontend Operations UI**:
   - Dedicated tab in Air Freight workspace providing interactive ULD contour visualization, weight balance heatmaps, door envelope cross-checks, and exportable LIR.

## Consequences

### Positive
- Prevents structural airframe overloading and ramp rejections by ensuring 100% pre-manifest compliance.
- Automates IATA LIR generation with zero manual data entry errors.
- Fully adheres to monorepo guardrails: Zero external SaaS, strict TypeScript zero-`any`, and safe DOM manipulation.

### Negative
- Requires maintaining up-to-date aircraft weight and balance manual (WBM) structural limit tables when new aircraft models are leased or added.
