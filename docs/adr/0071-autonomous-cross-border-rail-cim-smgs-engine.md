# ADR 0071: Autonomous Cross-Border Rail CIM/SMGS Common Consignment Note & Simplified Transit Engine

## Status
Accepted

## Date
2026-12-01

## Context
Cross-border rail transport connecting Western/Central Europe with Eastern Europe, the Caucasus, and Central Asia operates across two fundamentally distinct legal regimes:
1. **COTIF / CIM (Convention concerning International Carriage by Rail)**:
   - Governs rail transport in Western and Central Europe (administered by the International Rail Transport Committee - CIT).
   - Standard CIM Consignment Note with strict carrier liability limits (17 SDR per kg of gross weight).
2. **SMGS (Agreement on International Goods Transport by Rail)**:
   - Governs rail transport in Eastern Europe, the Baltic States, Central Asia, and China (administered by the Organization for Cooperation between Railways - OSJD).
   - Distinct contract of carriage liability principles, Russian/Chinese bilingual requirements, and NHM (Nomenclature Harmonisée Marchandises) commodity coding.
3. **CIT/OSJD CIM/SMGS Consignment Note (CIM/SMGS Common Consignment Note)**:
   - Provides a unified contract of carriage recognized by both CIT and OSJD.
   - Eliminates the need to issue a new contract at border interchange points (e.g., Małaszewicze / Brest, Čierna nad Tisou / Chop).
   - Serves simultaneously as a customs transit declaration under European Union customs law (EU UCC Regulation 952/2013, simplified rail transit procedure, and electronic NCTS Phase 5 integration).

Prior to ADR 0071, operators manually re-keyed rail bills of lading at border transshipment hubs, creating 24–48 hour dwell times and customs declaration discrepancies.

## Decision
We implement the **Autonomous Cross-Border Rail CIM/SMGS Common Consignment Note & Simplified Transit Engine** within the core SCM domain (`src/scm/engines/cross-border-rail-cim-smgs.engine.ts`), backed by Fastify API routes (`src/modules/rail/cim-smgs.routes.ts`) and an interactive dispatcher tab (`packages/frontend/src/components/RailFreight/Tab/CimSmgsConsignment.tsx`).

### Architectural Workflow
```mermaid
flowchart TD
    subgraph Input ["Rail Consignment & Train Manifest"]
        CIM["CIM Consignment Data (Forwarder, Consignee, Departure Station, Wagon IDs)"]
        CARGO["Cargo Payload (NHM/HS Code, Gross Weight, Wagon Sealing Record)"]
        ROUTE["Route & Interchange Station (e.g., Malaszewicze/Brest Gauge Break)"]
    end

    subgraph Engine ["CIT/OSJD CIM/SMGS Engine"]
        HAR["Legal Regime Harmonization (CIM Liability -> SMGS Liability Mapping)"]
        NHM["NHM to Harmonized System (HS) Commodity Code Correlation"]
        SEAL["Wagon Seal Integrity & Wheelset Bogie Gauge Change Verification"]
        NCTS["NCTS Phase 5 Simplified Rail Transit (IE015 / IE029) Generation"]
    end

    subgraph Output ["Operations & Customs Dispatch"]
        DOC["Unified CIM/SMGS 5-Copy Printable Electronic Consignment Note"]
        TRANS["Border Interchange Transshipment Protocol"]
        OUT["NCTS Phase 5 Electronic Customs Transit Outbox Dispatch"]
    end

    CIM --> HAR
    CARGO --> NHM
    ROUTE --> HAR
    HAR --> SEAL
    NHM --> SEAL
    SEAL --> DOC
    SEAL --> NCTS
    NCTS --> OUT
    DOC --> TRANS
```

1. **Deterministic CIT/OSJD Dual-Regime Translation**:
   - Manages rail interchange border points: `MALASZEWICZE_BREST` (Poland/Belarus), `CHOP_CIERNA` (Slovakia/Ukraine), `MEDYKA_MOSHCHYSKA` (Poland/Ukraine).
   - Maps wagon technical parameters, UIC 1,435 mm standard gauge to 1,520 mm broad gauge bogie exchange or container crane transshipment.
   - Converts carrier liability from CIM (17 SDR/kg) to SMGS rules based on the point of transit.

2. **Automated NCTS Phase 5 Simplified Rail Transit Generator**:
   - Synthesizes `IE015` transit declarations directly from CIM/SMGS wagon manifests.
   - Enforces electronic seal validation (`ISO 17712` High Security Bolt Seals) per wagon.

3. **Fastify Backend API**:
   - `GET /api/v1/rail/cim-smgs/interchange-stations`: Lists recognized border exchange points and operational parameters.
   - `POST /api/v1/rail/cim-smgs/generate-consignment`: Generates unified CIM/SMGS note and liability structure.
   - `POST /api/v1/rail/cim-smgs/convert-to-ncts`: Converts CIM/SMGS payload to NCTS Phase 5 `IE015` electronic transit message.

4. **Frontend Operations UI**:
   - Dedicated tab within Rail Freight module featuring wagon manifest editor, border interchange selector, and exportable CIM/SMGS consignment note preview.

## Consequences

### Positive
- Eliminates 24-48h border re-consignment dwell times at Małaszewicze and other Eurasian rail corridor hubs.
- Generates 100% compliant unified CIT/OSJD documentation.
- Integrates NCTS Phase 5 electronic rail transit with zero manual data entry.

### Negative
- Requires maintaining up-to-date NHM-to-HS commodity correlation tables.
