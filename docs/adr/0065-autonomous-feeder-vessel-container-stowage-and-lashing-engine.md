# ADR 0065: Autonomous Feeder Vessel Container Stowage & Stack Lashing Force Calculator (IMO CSS / DNV)

## Status
Accepted

## Context
Short-sea shipping and regional container feeder vessels (typically 500 to 2,500 TEU operating along coastal routes such as the Bay of Biscay, English Channel, Baltic Sea, and Western Mediterranean) experience severe wave-induced dynamic motion. Parametric rolling, synchronous rolling, and steep beam seas generate violent multi-axis accelerations:
1. **Dynamic Forces & Accelerations (IMO CSS Code Annex 13)**:
   - Roll period $T_r$ and transverse acceleration $a_y$ are heavily influenced by the vessel's transverse metacentric height ($GM$):
     $$T_r = \frac{2 \cdot C \cdot B}{\sqrt{GM}}$$
     $$a_y = c_1 \cdot c_2 \cdot c_3 \cdot \left(1 + f \cdot \left(\frac{x}{L} - 0.45\right)\right) \cdot g$$
   - A stiff vessel with excessive $GM$ ($GM > 2.5\text{ m}$) undergoes violent snap rolls with short roll periods ($< 8\text{ s}$), drastically multiplying transverse acceleration forces ($a_y > 0.6\text{ g}$) on top tiers of deck container stacks.
2. **Container Stack Structural Failure Modes (ISO 1496-1 / DNV-GL)**:
   - When container stacks are exposed to transverse and vertical accelerations, four catastrophic failure modes can occur:
     - **Corner Post Compression**: Bottom container corner posts collapse if total compressive load exceeds standard structural limits ($840\text{ kN}$ per corner post for ISO 40ft containers).
     - **Racking Force**: Transverse shear force on end frames exceeding statutory limits ($150\text{ kN}$ at bottom tier).
     - **Tipping / Uplift**: Wind and roll moment causing tensile uplift on the windward corner castings, snapping twistlocks ($> 250\text{ kN}$).
     - **Lashing Rod Tension**: Excessive load on diagonal lashing rods ($> 230\text{ kN}$ SWL), causing lashing failure and stack collapse into the sea.
3. **Operational Feeder Reality**:
   - In regional feeder hubs, tight port turnaround times (<12 hours) often lead to suboptimal stowage planning where heavy 40ft containers ($>28\text{ t}$) are stowed on top of lighter units, or lashing rod patterns are configured inadequately for projected sea state wave heights ($H_s > 4.5\text{ m}$).

## Decision
We implement the **Autonomous Feeder Vessel Container Stowage & Stack Lashing Force Calculator** in the Atlas-Logistics sovereign monorepo:

1. **Pure Domain SCM Engine (`src/scm/engines/feeder-stowage-lashing.engine.ts`)**:
   - Zero framework dependencies (no Fastify, no Drizzle, no external SaaS).
   - High-precision IMO CSS Code Annex 13 acceleration calculus based on vessel length ($L$), beam ($B$), service speed ($V$), and metacentric height ($GM$).
   - Calculates 3D stack physics for on-deck bays (Bay-Row-Tier coordinate system):
     - Corner post compression load per corner ($F_c \le 840\text{ kN}$).
     - Transverse racking forces ($F_r \le 150\text{ kN}$).
     - Tipping uplift moment ($M_{\text{tip}}$).
     - Diagonal rod lashing tensile loads ($F_{\text{lash}} \le 230\text{ kN}$).
   - Evaluates lashing arrangements: Unlashed (tier 1-2 only), Internal Cross Lashing, External Cross Lashing, and High Bridge Lashing.
   - Detects inverse weight distribution (heavy over light) and outputs stack safety factors ($SF \ge 1.35$).

2. **Fastify REST API (`src/modules/maritime/feeder-stowage-lashing.routes.ts`)**:
   - `POST /api/maritime/feeder-stowage/audit-stack`: Audits on-deck container stack structural forces, corner compression, racking, and lashing tensions.
   - `GET /api/maritime/feeder-stowage/vessel-profiles`: Returns standard feeder vessel parameters (1,000 TEU feeder, 1,800 TEU regional feeder, 2,500 TEU sub-panamax).

3. **Frontend Operational View (`packages/frontend/src/components/ContainerPlanner/Tab/FeederStowageLashing.tsx`)**:
   - High-contrast visual stack cross-section (Bay-Row-Tier 82, 84, 86, 88), dynamic weight sliders, visual lashing rod overlays, and real-time stress gauges for compression, racking, and rod tension.
   - Strict Zero-innerHTML DOM construction standard (CWE-79) and ADR 0020 compliant (<1,000 lines).

## Architecture & Flow

```mermaid
flowchart TD
    A["Vessel Dynamics (L, B, Speed, GM Metacentric Height)"] --> B["Feeder Stowage & Lashing Force Engine"]
    C["Stack Formation (Bay-Row-Tier, Container Weights, Lashing Pattern)"] --> B
    B --> D["IMO CSS Code Annex 13 Acceleration Vector (ax, ay, az)"]
    D --> E["Corner Post Compression Calculation (<= 840 kN)"]
    D --> F["End Frame Racking Force Calculation (<= 150 kN)"]
    D --> G["Diagonal Rod Lashing Tensile Force (<= 230 kN SWL)"]
    D --> H["Tipping Uplift & Twistlock Tension (< 250 kN)"]
    E & F & G & H --> I{"All Safety Factors >= 1.35?"}
    I -- Yes --> J["Stowage Approved & Safe for Sea Passage"]
    I -- No --> K["Alarm: Stack Collapse Risk / Rebalance Heavy-Low"]
```

## Consequences
### Positive
- **Container Loss Prevention**: Eliminates catastrophic stack collapse at sea by mathematically enforcing IMO CSS Code and classification society (DNV) limits.
- **Port Turnaround Acceleration**: Automates pre-departure lashing calculation in milliseconds without third-party proprietary loading computers.
- **High Performance**: Pure deterministic calculus with $100\%$ reproducible unit tests.

### Negative / Trade-Offs
- Requires accurate Container Verified Gross Mass (VGM) per SOLAS Chapter VI Regulation 2.
