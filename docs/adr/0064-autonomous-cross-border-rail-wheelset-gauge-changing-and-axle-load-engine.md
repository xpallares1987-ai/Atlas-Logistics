# ADR 0064: Autonomous Cross-Border Rail Wheelset Gauge-Changing & Axle Load Dispatch Engine

## Status
Accepted

## Context
In European rail freight transport between the Iberian Peninsula (Spain and Portugal) and Central/Northern Europe (France, Germany, Benelux, Italy), intermodal supply chains face an acute infrastructural bottleneck: the track gauge break.
1. **The Gauge Discontinuity Problem**:
   - The Iberian rail network operates predominantly on **Iberian Broad Gauge** ($1,668\text{ mm}$ / $5\text{ ft } 5\frac{21}{32}\text{ in}$), whereas the rest of Europe uses **UIC Standard Gauge** ($1,435\text{ mm}$ / $4\text{ ft } 8\frac{1}{2}\text{ in}$).
   - Cross-border transit points (Portbou/Cerbère in the Mediterranean corridor, Irún/Hendaye in the Atlantic corridor) traditionally mandate either:
     - **Container/swap-body transshipment** by gantry crane between Iberian and standard-gauge flat wagons.
     - **Bogie exchange** (physically hoisting wagons and swapping broad-gauge bogies for standard-gauge bogies).
     - **Automatic Variable Gauge Axles** (such as OGI - *Eje de Ancho Variable Mercancías* or Talgo RD), where the train passes slowly over a gauge-change facility (*cambiador de ancho*) that automatically unlocks the wheelset, slides wheels laterally, and relocks them.
2. **UIC Axle Load & Line Categories (EN 15528)**:
   - Rail lines and bridges impose maximum permissible axle loads:
     - **Category A**: $16.0\text{ t/axle}$ ($5.0\text{ t/m}$)
     - **Category B2**: $18.0\text{ t/axle}$ ($6.4\text{ t/m}$)
     - **Category C2/C3**: $20.0\text{ t/axle}$ ($6.4\text{ t/m}$ / $7.2\text{ t/m}$)
     - **Category D4**: $22.5\text{ t/axle}$ ($8.0\text{ t/m}$ - Trans-European standard for main freight corridors)
     - **Category E5**: $25.0\text{ t/axle}$ (Heavy haul / specialized corridors)
   - When loading intermodal wagons (2-axle, 4-axle, or articulated 6-axle pocket wagons), cargo tare + container payload must never exceed the weakest corridor line category along the entire international route.
3. **Dispatch Complexity**:
   - If an automated gauge-changing facility is congested, experiencing maintenance, or if wagons lack variable-gauge wheelsets, the system must autonomously dispatch a gantry crane transshipment order at the border terminal without human intervention or stranded cargo.

## Decision
We implement the **Autonomous Cross-Border Rail Wheelset Gauge-Changing & Axle Load Dispatch Engine** in the Atlas-Logistics sovereign monorepo:

1. **Pure Domain SCM Engine (`src/scm/engines/rail-gauge-axle-load.engine.ts`)**:
   - Zero framework dependencies (no Fastify, no Drizzle, no external SaaS).
   - Validates total wagon gross weight, axle count, and calculated axle load against EN 15528 line category limits (A, B2, C2, C3, D4, E5).
   - Verifies train composition length, trailing load (tonnage), and braking percentage.
   - Evaluates cross-border transition modes:
     - `AUTOMATIC_VARIABLE_GAUGE`: Automated passage through OGI/Talgo trackside changer (<15 min).
     - `CRANE_TRANSSHIPMENT`: Gantry crane container lift between wagons (2-4 hours).
     - `BOGIE_EXCHANGE`: Mechanical bogie swap (4-8 hours).
   - Detects axle overload violations, asymmetrical weight distribution between bogies, and corridor line category incompatibilities.

2. **Fastify REST API (`src/modules/rail/rail-gauge-axle.routes.ts`)**:
   - `POST /api/rail/gauge-axle/dispatch-train`: Evaluates train formation, audits axle load compliance, and generates border transition dispatch instructions.
   - `GET /api/rail/gauge-axle/corridors`: Returns European rail freight corridor line categories (RFC 4 Atlantic, RFC 6 Mediterranean) and border gauge-change facilities.

3. **Frontend Operational View (`packages/frontend/src/components/RailFreight/Tab/RailGaugeAxleDispatch.tsx`)**:
   - Cross-Border Rail Cockpit inside Rail Freight.
   - Interactive wagon composition builder (2-axle, 4-axle, 6-axle pocket wagons), visual axle load heatmap vs. corridor limits (e.g. 22.5t D4), and border gauge change method selector.
   - Strict Zero-innerHTML DOM construction standard (CWE-79) and ADR 0020 compliant (<1,000 lines).

## Architecture & Flow

```mermaid
flowchart TD
    A["Train Formation (Wagons, Tare, Container Payloads, Axles)"] --> B["Rail Gauge & Axle Load Dispatch Engine"]
    B --> C["Axle Load Calculus (Gross Weight / Axle Count)"]
    B --> D["EN 15528 Line Category Verification (A, B2, C2, D4)"]
    C & D --> E{"Axle Overload or Asymmetry?"}
    E -- Yes --> F["Reject Formation / Rebalance Payload"]
    E -- No --> G["Evaluate Gauge Transition (1668mm -> 1435mm)"]
    G --> H{"Wagons Variable Gauge (OGI) & Changer Operational?"}
    H -- Yes --> I["Dispatch Automated Gauge Change Pass (Slot Booking)"]
    H -- No --> J["Dispatch Border Gantry Crane Transshipment (Lift Order)"]
```

## Consequences
### Positive
- **Guaranteed Infrastructure Compliance**: Eliminates track and bridge structural damage risks by mathematically enforcing EN 15528 axle load constraints before departure.
- **Autonomous Cross-Border Routing**: Seamlessly resolves whether a freight train can run through automatic gauge changers or requires border crane transshipment.
- **High Performance**: Deterministic arithmetic and O(N) single-pass wagon evaluation.

### Negative / Trade-Offs
- Requires accurate payload manifests from shippers or container VGM weighings.
