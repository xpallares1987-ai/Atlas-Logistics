# ADR 0069: Autonomous Cross-Border Pipeline & Bulk Liquid Ullage Telemetry Engine

## Status
Accepted

## Date
2026-12-01

## Context
Liquid bulk freight (crude petroleum, refined hydrocarbons, biofuels, edible oils, chemical feedstocks) moving through maritime chemical tankers, cross-border pipeline pumping stations, and customs-bonded shore tank terminals requires rigorous fiscal and thermodynamic volumetric accounting.
Key regulatory and physical engineering standards include:
1. **API MPMS (Manual of Petroleum Measurement Standards) & ASTM D1250**:
   - Total Observed Volume ($TOV$) measured via radar tank ullage gauging or physical dip tape.
   - Gross Observed Volume ($GOV$) correcting for bottom sediment and free water interface ($FW$).
   - Gross Standard Volume ($GSV$) at reference temperature (15°C / 60°F) via the Volume Correction Factor ($VCF$ / $CTL$ - Correction for the effect of Temperature on Liquid).
   - Metric Tons in Air ($W_{air}$) calculated using standard liquid density at 15°C and apparent air buoyancy factors ($WCF$).
2. **Customs Bonded Tank Reconciliations**:
   - Customs authorities (e.g., EU Excise & Customs, US CBP bonded terminal operators) mandate daily fiscal reconciliations between Bill of Lading (B/L) figures, pipeline meter prover tallies, and shore tank opening/closing gauges.
3. **Statutory Transit Evaporation & Meter Tolerances**:
   - Liquid hydrocarbon transit inevitably exhibits physical losses (line packing, volatile organic compound vapor evaporation, wall clingage).
   - Statutory tolerance thresholds (typically $\pm 0.5\%$ of discharged volume) demarcate acceptable natural physical shrinkage from fiscal customs non-compliance, pipeline tap leakage, or unmanifested diversion.
   - Losses exceeding $\pm 0.5\%$ require mandatory discrepancy notification, fiscal excise duty assessment, or customs investigation filing.

Prior to ADR 0069, liquid bulk reconciliations relied on manual spreadsheet entry of ASTM 54B tables, exposing operators to calculation latency, transcription errors, and excise penalty assessments.

## Decision
We implement the **Autonomous Cross-Border Pipeline & Bulk Liquid Ullage Telemetry Engine** within the core SCM domain (`src/scm/engines/pipeline-liquid-bulk-ullage.engine.ts`), supported by Fastify API routes (`src/modules/bulk-operations/liquid-ullage.routes.ts`) and an interactive terminal cockpit (`packages/frontend/src/components/BulkOperations/Tab/LiquidUllageTelemetry.tsx`).

### Architectural Workflow
```mermaid
flowchart TD
    subgraph Input ["Radar / Dip Telemetry & Inbound Manifest"]
        DIP["Tank Dip / Ullage Measurement (Sounding Depth, Reference Height, Free Water)"]
        TEMP["Thermodynamic Telemetry (Observed Temp °C, Density @ 15°C kg/m3)"]
        BL["Inbound Bill of Lading / Pipeline Batch (B/L Volume, Expected Density)"]
    end

    subgraph Engine ["API MPMS / ASTM D1250 Engine"]
        TOV["TOV & GOV Calculation (Gross Observed Volume m3)"]
        VCF["Volume Correction Factor VCF (ASTM D1250 / 54B Thermal Expansion)"]
        GSV["Gross Standard Volume GSV @ 15°C & Metric Tons in Air"]
        REC["Variance Reconciliation vs. B/L / Pipeline Meter"]
        TOL["Statutory Loss Threshold Check (±0.5% Allowance)"]
    end

    subgraph Output ["Operations & Customs Outbox"]
        STATUS["Reconciliation Status (WITHIN_TOLERANCE / EXCESS_LOSS_AUDIT)"]
        REP["Official Tank Gauging Inspection Report"]
        OUT["Customs Excise Outbox Dispatch Payload"]
    end

    DIP --> TOV
    TEMP --> VCF
    TOV --> GSV
    VCF --> GSV
    BL --> REC
    GSV --> REC
    REC --> TOL
    TOL --> STATUS
    STATUS --> REP
    STATUS --> OUT
```

1. **Deterministic ASTM D1250 Thermal Expansion Model**:
   - Calculates thermal expansion coefficient $\alpha_{15}$ from standard density $\rho_{15}$ ($kg/m^3$):
     $$\alpha_{15} = \frac{K_0}{\rho_{15}^2} + \frac{K_1}{\rho_{15}}$$
     where $K_0, K_1$ are ASTM 54B petroleum generalized coefficients.
   - Computes Volume Correction Factor:
     $$VCF = \exp\left(-\alpha_{15} \times \Delta T \times (1 + 0.8 \times \alpha_{15} \times \Delta T)\right)$$
     with $\Delta T = T_{obs} - 15.0^\circ\text{C}$.
   - Determines Gross Standard Volume ($GSV = GOV \times VCF$) and mass in vacuum and air.

2. **Automated Tolerance & Discrepancy Gate**:
   - Evaluates volume variance $\Delta V = GSV_{received} - GSV_{manifested}$.
   - Compares variance percentage against statutory limit ($\pm 0.5\%$).
   - Flags discrepancies exceeding threshold as `EXCESS_LOSS_AUDIT`, automatically routing to the excise outbox.

3. **Fastify Backend API**:
   - `GET /api/v1/bulk-operations/liquid-ullage/tanks`: Returns list of monitored bonded shore tanks and current sensor readings.
   - `POST /api/v1/bulk-operations/liquid-ullage/calculate-gsv`: Evaluates tank dip telemetry and calculates GSV and mass.
   - `POST /api/v1/bulk-operations/liquid-ullage/reconcile-batch`: Reconciles discharged batch against pipeline/B/L figures.

4. **Frontend Operations UI**:
   - Cockpit tab within Bulk Operations workspace providing tank cross-section visualizer, ASTM calculation breakdown, variance gauges, and exportable inspection reports.

## Consequences

### Positive
- Automates high-precision ASTM D1250 calculations with zero manual interpolation errors.
- Provides immediate detection of pipeline leaks, tap diversions, or cargo theft.
- Ensures full compliance with customs bonded tank accounting and statutory excise loss limits.

### Negative
- Requires calibrated tank strapping tables (capacity per mm of depth) for specific shore tank geometries.
