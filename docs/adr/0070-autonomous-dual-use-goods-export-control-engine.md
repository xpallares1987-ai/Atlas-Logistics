# ADR 0070: Autonomous Dual-Use Goods & Military Export Control Licensing Engine

## Status
Accepted

## Date
2026-12-01

## Context
International trade in dual-use technologies (items, software, and technology capable of both civilian and military or proliferation applications) is strictly governed by multilateral export control regimes:
1. **EU Dual-Use Regulation (EU) 2021/821 Annex I**: Classifies controlled items across 10 distinct categories (Category 0 Nuclear to Category 9 Aerospace & Propulsion). Each item code (e.g., `5A002.a` information security/cryptography, `7A003` inertial navigation, `3A001` electronic components, `9A012` unmanned aerial vehicles) specifies precise technical threshold parameters (frequency, floating-point capacity, encryption key length).
2. **US Export Administration Regulations (EAR) & Commerce Control List (CCL)**: Enforces Export Control Classification Numbers (ECCN, e.g., `5A002`, `3A090` AI microprocessors) and Reason for Control flags (National Security `NS`, Anti-Terrorism `AT`, Non-Proliferation `NP`).
3. **Catch-All Clause (UGEA / Art. 4 & 5)**: Unlisted goods destined for countries subject to arms embargoes, military end-users, or chemical/biological/nuclear proliferation programs require mandatory export licensing even if not specifically enumerated in Annex I.
4. **Licensing Framework**:
   - **Union General Export Authorisations (UGEA EU001 to EU008)**: Low-risk destinations (e.g., EU001 to Australia, Canada, Japan, New Zealand, Norway, Switzerland, UK, USA).
   - **National General Export Authorisations (NGEA)**.
   - **Global Export Authorisations**: Multi-shipment framework licenses for trusted exporters.
   - **Individual Export Authorisations**: Specific single-consignment authorization issued by competent national export control authorities (e.g., Spanish Subdirección General de Comercio Internacional de Material de Defensa y Doble Uso - JIMDDU, German BAFA, US BIS).

Prior to ADR 0070, dual-use screening relied on manual compliance reviews of technical datasheets and external consultant verifications, causing shipment release delays and regulatory sanction exposure.

## Decision
We implement the **Autonomous Dual-Use Goods & Military Export Control Licensing Engine** within the core SCM domain (`src/scm/engines/dual-use-export-control.engine.ts`), backed by Fastify API routes (`src/modules/customs/dual-use-control.routes.ts`) and an interactive compliance workbench (`packages/frontend/src/components/AeoSecurity/Tab/DualUseExportControl.tsx`).

### Architectural Workflow
```mermaid
flowchart TD
    subgraph Input ["Export Order & Consignment Data"]
        ITEM["Line Item (HS Code, ECCN / Annex I Code, Technical Specs, End-Use Description)"]
        DEST["Consignee & Destination (Country ISO, End-User Type: CIVIL / MILITARY / EMBARGOED)"]
        LIC["Existing Authorizations (License Ref, Type: UGEA / GLOBAL / INDIVIDUAL, Expiry)"]
    end

    subgraph Engine ["Dual-Use & Export Control Engine"]
        CAT["Dual-Use Annex I & ECCN Code Classifier"]
        EMB["Arms Embargo & Proliferation Sanctions Screener"]
        CA["Catch-All Clause Evaluator (Art. 4/5 Military End-Use Risk)"]
        DET["License Requirement Determinator (EXEMPT / UGEA / INDIVIDUAL_REQUIRED)"]
    end

    subgraph Output ["Compliance Gate & Customs Outbox"]
        STATUS["Clearance Gate (APPROVED_FOR_EXPORT / HOLD_LICENSE_REQUIRED / BLOCKED_PROHIBITED)"]
        LICKIT["License Application Data Package (Technical Summary, End-User Undertaking - EUU)"]
        OUT["Customs Electronic Export Declaration Outbox Dispatch"]
    end

    ITEM --> CAT
    DEST --> EMB
    CAT --> CA
    EMB --> CA
    CA --> DET
    LIC --> DET
    DET --> STATUS
    STATUS --> LICKIT
    STATUS --> OUT
```

1. **Deterministic Dual-Use & ECCN Technical Catalog**:
   - Maps canonical items across Categories: `0` (Nuclear), `1` (Materials/Chemicals), `2` (Materials Processing), `3` (Electronics), `4` (Computers), `5` (Telecommunications & Encryption), `6` (Sensors & Lasers), `7` (Navigation & Avionics), `8` (Marine), `9` (Aerospace).
   - Evaluates whether item requires control under Annex I or whether it qualifies for mass-market cryptographic exemptions (Note 3 Cryptography Note).

2. **Automated Catch-All & Destination Sanctions Gate**:
   - Cross-checks destination against arms-embargoed countries (UN, EU, OSCE list).
   - Flags mandatory Individual License if declared end-use or buyer profile contains military/defense indicators.
   - Evaluates Union General Export Authorisations (`EU001` to `EU008`) eligibility for friendly allied jurisdictions.

3. **Fastify Backend API**:
   - `GET /api/v1/customs/dual-use/categories`: Lists controlled categories and sample ECCN / Annex I codes.
   - `POST /api/v1/customs/dual-use/evaluate-item`: Evaluates single export item and destination for dual-use control.
   - `POST /api/v1/customs/dual-use/audit-consignment`: Full consignment audit returning clearance gate status, required license type, and customs outbox directives.

4. **Frontend Operations UI**:
   - Dedicated cockpit tab within AeoSecurity / Customs module providing real-time technical parameter assessment, destination embargo badges, and export clearance gate status.

## Consequences

### Positive
- Prevents illegal export of restricted dual-use technologies and unauthorized military end-use diversions.
- Automates UGEA general license eligibility checks with instantaneous customs clearance clearance.
- Fully aligns with EU 2021/821, US EAR, and AEO-S (Authorized Economic Operator Security) standards.

### Negative
- Requires periodic synchronization with annual updates of Annex I to Regulation (EU) 2021/821.
