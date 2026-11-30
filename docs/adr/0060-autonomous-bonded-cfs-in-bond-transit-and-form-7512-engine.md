# ADR 0060: Autonomous Bonded CFS In-Bond Transit & Electronic CBP Form 7512 / IT / T&E / IE Auto-Generation Engine

## Status
Accepted

## Context
Cross-border freight forwarders, container freight stations (CFS), and non-vessel-operating common carriers (NVOCCs) handle import cargo arriving at maritime ports of entry (e.g. US Los Angeles/Long Beach, New York/New Jersey) that must move inland or transit to foreign destinations prior to formal customs duty liquidation. Under US customs law (19 CFR Part 18) and international transit conventions, these goods move under customs custody using **In-Bond** authorizations:

1. **Immediate Transportation without Appraisement (IT - Entry Type 61)**: Cargo moves from the port of arrival to an interior port of entry (e.g., Chicago, Dallas) for customs clearance and entry liquidation.
2. **Transportation and Exportation (T&E - Entry Type 62)**: Cargo transits the United States from the port of arrival directly to a foreign destination (e.g., Canadian or Mexican transshipment) without payment of US duties.
3. **Immediate Exportation (IE - Entry Type 63)**: Merchandise is exported directly from the original port of arrival without moving inland.

Under 19 CFR § 18.1 and the CBP ACE In-Bond Mandate:
- Standard paper **CBP Form 7512** (*Transportation Entry and Manifest of Goods Subject to CBP Inspection and Permit*) has been superseded by mandatory electronic in-bond filing via ACE ABI / CAMIR / EDI 7512.
- Carriers and bonded warehouses must track strict **Transit Clocks**:
  - Maximum **30 days** to arrive at the destination port from the departure authorization date.
  - Maximum **15 days** from arrival at the port of destination to export (for T&E and IE) or lodge formal consumption entry (for IT).
  - Unreported or overdue in-bonds trigger liquidated damages of up to 3x merchandise value or the full custodial bond penalty under 19 CFR § 113.63.
- **Continuous Custodial Bond Accounting (Activity Code 2 / 3)**: CFS operators must continuously monitor aggregate in-bond liability exposure against their active customs bond limit ($50,000 to $500,000+).

## Decision
We implement the **Autonomous Bonded CFS In-Bond Transit & Electronic CBP Form 7512 / IT / T&E / IE Auto-Generation Engine** in the Atlas-Logistics sovereign monorepo:

1. **Pure Domain SCM Engine (`src/scm/engines/in-bond-cfs-transit.engine.ts`)**:
   - Zero framework dependencies (no Fastify, no Drizzle, no external SaaS).
   - Generates compliant 9-digit In-Bond numbers with Modulo-7 / CBP validation algorithms.
   - Computes bonded cargo values, duty liability reserves, and statutory transit clocks (30-day transit window, 15-day export/entry window).
   - Validates custodial bond limits and calculates dynamic bond utilization ratios.
   - Synthesizes electronic CBP Form 7512 manifests, CAMIR record representations (TI/TC records), and EDI 7512 message envelopes.
   - Detects transit clock violations, overdue arrivals, and calculates liquidated damages liabilities.

2. **Fastify REST API (`src/modules/customs/in-bond.routes.ts`)**:
   - `POST /api/customs/in-bond/create`: Creates an in-bond movement (IT 61, T&E 62, IE 63) and generates Form 7512 electronic payload.
   - `POST /api/customs/in-bond/arrive`: Records arrival at the destination port/CFS, stopping the transit clock.
   - `POST /api/customs/in-bond/export`: Records foreign export confirmation for T&E / IE entries, releasing custodial bond liability.
   - `GET /api/customs/in-bond/ledger`: Retrieves the active custodial bond utilization ledger and active in-bond movements.

3. **Frontend Operational View (`packages/frontend/src/components/CustomsWarehouse/Tab/InBondTransit.tsx`)**:
   - Real-time in-bond monitor, statutory transit clock countdown badges, bond liability gauge, Form 7512 document viewer, and CAMIR electronic export.
   - Strict Zero-innerHTML DOM construction and ADR 0020 compliant (<1,000 lines).

## Architecture & Flow

```mermaid
flowchart TD
    A["Arriving Ocean/Air Bill of Lading (MBL/HBL)"] --> B["In-Bond Rules Engine (19 CFR Part 18)"]
    B --> C["Entry Type Classifier (IT 61 / T&E 62 / IE 63)"]
    C --> D["Custodial Bond Limit & Liability Valuation"]
    D --> E["Electronic CBP Form 7512 & CAMIR Envelope Generator"]
    E --> F["ACE In-Bond Departure Authorization & 30-Day Clock"]
    F --> G["Destination Arrival Check (15-Day Clock to Entry/Export)"]
    G --> H["Bond Liability Release & Archived Audit Record"]
```

## Consequences
### Positive
- **Elimination of Liquidated Damages**: Real-time 30-day and 15-day transit countdown timers prevent statutory CBP late-arrival penalties.
- **Sovereign In-Bond Generation**: Automates electronic Form 7512 CAMIR records without reliance on third-party customs EDI brokers.
- **Custodial Bond Risk Control**: Real-time tracking of active in-bond liability avoids exceeding bonded carrier/warehouse limits.
- **High-Performance**: Pure mathematical and text transformation with zero ReDoS risk and deterministic $O(N)$ execution.

### Negative / Trade-Offs
- Requires accurate CBP Port Code catalogs (e.g. 2704 Los Angeles, 3901 Chicago) and bonded carrier IRS/EIN numbers.
