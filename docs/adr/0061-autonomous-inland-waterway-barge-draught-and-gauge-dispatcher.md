# ADR 0061: Autonomous Inland Waterway Barge Draught & River Gauge Congestion Dispatcher (Rhine/Danube Corridor)

## Status
Accepted

## Context
Inland waterway transport (IWT) along major European corridors (Rhine river corridor: Rotterdam/Antwerp to Duisburg, Cologne, Mainz, Karlsruhe, Basel; Danube corridor: Regensburg to Vienna, Budapest, Constanța) represents a core decarbonization pillar for European hinterland intermodal freight, yielding up to 80% lower CO2 emissions per ton-km than road transport.

However, inland container barges face severe physical and hydrologic constraints dictated by dynamic river water levels (Pegelstände):
1. **Critical Bottlenecks & Critical Gauges (Pegel Kaub, Duisburg-Ruhrort, Oestrich, Pfelling)**:
   - River depth fluctuates dynamically with Alpine snowmelt, rainfall, and summer droughts.
   - At Pegel Kaub (Middle Rhine), when the water level drops below critical thresholds (e.g. Kaub < 150 cm down to < 70 cm extreme low water):
     - Maximum permissible vessel draught ($T_{\max}$) is strictly restricted (Channel depth = Gauge reading + channel equivalent bed depth).
     - Vessel payload capacity drops from 100% (208 TEU / 2,500 tons) down to 25–40% (short-loading / Ablandung).
2. **Statutory Low-Water Surcharges (Kleinwasserzuschlag - KWZ)**:
   - River shipping conferences and barge operators enforce tiered KWZ scales based on official 05:00 AM daily gauge readings.
   - Example KWZ tiers at Kaub:
     - Level 150–131 cm: +€35/TEU.
     - Level 130–111 cm: +€70/TEU.
     - Level 110–91 cm: +€125/TEU.
     - Level 90–81 cm: +€210/TEU.
     - Level 80–71 cm: +€340/TEU.
     - Level < 71 cm: Free navigation suspended or bilateral force-majeure dispatch negotiation.
3. **Multi-Drop Convoy Balancing & Lock Congestion**:
   - Barge convoys (Koppelverbände) transiting multi-drop inland container terminals (e.g. DeCeTe Duisburg, Am Zehnhoff-Söns Bonn, Frankenbach Heilbronn) must balance container stack heights against bridge clearance heights (Durchfahrtshöhe) during high-water marks (Hochwassermarke I & II) and optimize draught distribution to prevent grounding.

Without automated hydrologic dispatching, freight forwarders incur unexpected catastrophic KWZ billing variances, missed deepsea terminal feeder cutoffs at Rotterdam/Antwerp, and grounding risks.

## Decision
We implement the **Autonomous Inland Waterway Barge Draught & River Gauge Congestion Dispatcher (Rhine/Danube Corridor)** in the Atlas-Logistics sovereign monorepo:

1. **Pure Domain SCM Engine (`src/scm/engines/inland-barge-waterway-dispatch.engine.ts`)**:
   - Zero framework dependencies (no Fastify, no Drizzle, no external SaaS).
   - Real-time gauge level evaluator covering critical Rhine and Danube Pegel stations (Kaub, Duisburg-Ruhrort, Cologne, Mannheim, Oestrich, Pfelling).
   - Calculates effective fairway depth ($D_{\text{fairway}}$), safety under-keel clearance (UKC, standard 30–40 cm), and maximum permissible vessel draught ($T_{\max}$).
   - Computes vessel deadweight capacity utilization percentage and maximum allowable TEU loading under low-water restrictions.
   - Evaluates standardized tiered Kleinwasserzuschlag (KWZ) surcharges for 20ft, 40ft, and reefer containers.
   - Detects bridge clearance limitations during high water (Marke I / Marke II navigation halts).
   - Simulates modal diversion trigger thresholds: recommends automated rail or road split-drayage when barge payload drops below critical economic viability.

2. **Fastify REST API (`src/modules/intermodal/inland-barge.routes.ts`)**:
   - `POST /api/intermodal/barge/evaluate-voyage`: Evaluates a prospective inland barge voyage against active gauge levels, computing maximum draught, permissible TEU load, and total KWZ surcharges.
   - `POST /api/intermodal/barge/kwz-tariff`: Resolves applicable Kleinwasserzuschlag surcharge by gauge and container specification.
   - `GET /api/intermodal/barge/gauges`: Retrieves monitored river gauge stations, current reference readings, and navigation status.

3. **Frontend Operational View (`packages/frontend/src/components/Intermodal/Tab/InlandBargeWaterway.tsx`)**:
   - High-contrast river corridor cockpit, live Pegel Kaub / Ruhrort water level telemetry gauges, interactive draught vs payload slider, KWZ financial matrix, and modal diversion recommendations.
   - Strict Zero-innerHTML DOM construction and ADR 0020 compliant (<1,000 lines).

## Architecture & Flow

```mermaid
flowchart TD
    A["River Gauge Readings (Kaub, Duisburg, Pfelling)"] --> B["Barge Waterway Dispatch Engine"]
    B --> C["Fairway Depth & Under-Keel Clearance (UKC) Math"]
    B --> D["Statutory Low-Water Surcharge (KWZ) Resolver"]
    C --> E{"Gauge < 80cm or Navigation Marke II?"}
    E -- "Yes" --> F["Automated Modal Diversion Trigger (Barge -> Rail/Road Drayage)"]
    E -- "No" --> G["Permissible Draught & TEU Payload Limit Approved"]
    D & G --> H["Barge Voyage Stowage Manifest & Voyage Cost Breakdown"]
```

## Consequences
### Positive
- **Predictable Voyage Economics**: Eliminates surprise KWZ billing variances by calculating low-water surcharges deterministically at booking time.
- **Vessel Grounding Prevention**: Enforces strict statutory under-keel clearance (UKC) safety margins.
- **Decarbonization Resilience**: Automatically triggers intermodal rail diversion when low water renders barge transport physically or economically unviable.
- **High-Performance**: Pure mathematical calculation with zero ReDoS and $100\%$ test reproducibility.

### Negative / Trade-Offs
- Requires daily synchronization of river water level readings (official Pegelstände).
