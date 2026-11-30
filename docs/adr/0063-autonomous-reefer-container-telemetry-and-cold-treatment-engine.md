# ADR 0063: Autonomous Reefer Container Telemetry & Cold Treatment (CT / USDA APHIS) Compliance Engine

## Status
Accepted

## Context
International ocean and multimodal transport of fresh agricultural commodities (e.g., citrus fruits, table grapes, stone fruits, apples) is subject to strict phytosanitary quarantine regulations to prevent the transcontinental introduction of invasive agricultural pests (such as Mediterranean fruit fly *Ceratitis capitata*, False codling moth *Thaumatotibia leucotreta*, or Queensland fruit fly).

To bypass toxic chemical fumigation (methyl bromide), importing authorities like the United States Department of Agriculture (USDA APHIS PPQ Treatment Manual), the European Union (Regulation (EU) 2016/2031 & Implementing Regulation (EU) 2019/2072), and China GACC (General Administration of Customs China) mandate in-transit **Cold Treatment (CT)**:
1. **Mandatory Probe Calibration & Placement**:
   - Every reefer container must be fitted with certified pulp temperature sensors (typically USDA 1, USDA 2, USDA 3, and USDA 4 located in the return air and deeply inserted into fruit pulp at top, middle, and bottom cargo locations).
   - Sensors must be calibrated prior to departure with ice-water slurry to verify reading accuracy within $\pm 0.3^\circ\text{C}$ ($\pm 0.5^\circ\text{F}$).
2. **Strict Temperature & Duration Thresholds**:
   - USDA Treatment Schedule T107-a requires pulp temperatures to remain continuously below statutory limits:
     - Schedule T107-a-1: Maximum $1.11^\circ\text{C}$ ($34^\circ\text{F}$) for 14 continuous days.
     - Schedule T107-a-2: Maximum $1.67^\circ\text{C}$ ($35^\circ\text{F}$) for 16 continuous days.
     - Schedule T107-a-3: Maximum $2.22^\circ\text{C}$ ($36^\circ\text{F}$) for 18 continuous days.
   - Any single probe excursion exceeding the threshold immediately breaks the continuous treatment clock, resetting the protocol to Day 0 or forcing expensive onshore quarantine holds, fruit spoilage, or total rejection at the discharge port.
3. **Telemetric Automation & Early Warning**:
   - Modern smart reefers (Daikin, Carrier Transicold, Thermo King, Star Cool) stream hourly IoT telemetric readings (supply air, return air, pulp probes 1–4, defrost cycles, compressor status).
   - Without real-time autonomous validation, probe drift, defrost spikes, or power outages during voyage legs are discovered only upon vessel discharge, making mitigation impossible.

## Decision
We implement the **Autonomous Reefer Container Telemetry & Cold Treatment (CT / USDA APHIS) Compliance Engine** in the Atlas-Logistics sovereign monorepo:

1. **Pure Domain SCM Engine (`src/scm/engines/reefer-cold-treatment.engine.ts`)**:
   - Zero framework dependencies (no Fastify, no Drizzle, no external SaaS).
   - Evaluates multi-probe pulp telemetry time-series against statutory USDA APHIS / EU phytosanitary schedules.
   - Detects temperature spikes, probe calibration drift ($\Delta T > 0.3^\circ\text{C}$), and defrost cycle interference.
   - Computes continuous compliance days, remaining days to certification, cold treatment status (`IN_PROGRESS`, `SUCCESSFUL`, `FAILED_EXCURSION`, `PROBE_MALFUNCTION`), and protocol completion projections.
   - Generates official cryptographic Phytosanitary Cold Treatment Certificate packets (JSON/Hash) for port customs and quarantine release.

2. **Fastify REST API (`src/modules/reefer/reefer-cold-treatment.routes.ts`)**:
   - `POST /api/reefer/cold-treatment/audit`: Analyzes hourly telemetry logs for a reefer container against selected treatment schedules.
   - `GET /api/reefer/cold-treatment/schedules`: Returns USDA APHIS and EU phytosanitary regulatory schedules and temperature thresholds.
   - `POST /api/reefer/cold-treatment/certificate`: Generates an immutable phytosanitary cold treatment completion record with verification hash.

3. **Frontend Operational View (`packages/frontend/src/components/ColdChain/Tab/ReeferColdTreatment.tsx`)**:
   - Dedicated Cold Treatment Cockpit within the Cold Chain module.
   - Multi-probe temperature chart (USDA 1-4 vs. statutory threshold), treatment clock progress ring, probe drift diagnostic alert panel, and USDA phytosanitary compliance certificate export.
   - Strict Zero-innerHTML DOM construction standard (CWE-79) and ADR 0020 compliant (<1,000 lines).

## Architecture & Flow

```mermaid
flowchart TD
    A["Reefer IoT Telemetry (Hourly USDA 1-4, Supply/Return Air)"] --> B["Reefer Cold Treatment Engine"]
    B --> C["Probe Calibration & Drift Audit (Delta <= 0.3 C)"]
    B --> D["Statutory Threshold Verification (e.g., USDA T107-a <= 1.11 C)"]
    C & D --> E{"Excursion or Probe Failure?"}
    E -- Yes --> F["Trigger Alarm & Reset Continuous Treatment Clock"]
    E -- No --> G["Advance Consecutive Qualified Treatment Hours"]
    G --> H{"Required Continuous Days Reached?"}
    H -- Yes --> I["Cold Treatment Successful & Phytosanitary Certificate Issued"]
    H -- No --> J["In Progress & Projected Completion ETA"]
```

## Consequences
### Positive
- **Guaranteed Quarantine Clearance**: Eliminates surprise rejection or forced fumigation at discharge ports by detecting and mitigating cold treatment anomalies in real time during the sea voyage.
- **Zero-Cost Telemetric Compliance**: Pure client/server deterministic calculation without paid third-party cold-chain SaaS.
- **USDA APHIS Compliance**: Full alignment with PPQ Treatment Manual and international phytosanitary standards.

### Negative / Trade-Offs
- Requires continuous IoT telemetry stream from smart reefers or vessel cellular/satellite gateways.
