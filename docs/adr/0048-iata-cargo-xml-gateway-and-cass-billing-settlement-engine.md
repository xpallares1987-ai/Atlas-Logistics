# ADR 0048: IATA Cargo-XML (XFWB/XFHL/XFSU) Gateway & CASS Billing Settlement Engine

- **Status**: Accepted
- **Deciders**: Architecture Team, Air Freight Operations, Financial Controlling, Airline Relations
- **Date**: 2026-11-29

## Context and Problem Statement

International air cargo operations require high-velocity electronic interchange between freight forwarders, commercial airlines, ground handling agents (GHAs), and financial settlement bureaus:

1. **Evolution from Cargo-IMP to IATA Cargo-XML**: While legacy teletype Cargo-IMP (FWB, FHL, FSU) is widely used, modern air carriers (Lufthansa Cargo, Air France KLM, Emirates SkyCargo, IAG Cargo) mandate IATA Cargo-XML (Resolution 670 / Resolution 600b: XFWB v3, XFHL v2, XFSU v3). Cargo-XML standardizes data semantics using ISO 19157 geographic coordinates, W3C XML Schema, UN/CEFACT Core Components, and precise rate-per-kg breakdowns.
2. **Modulo-7 AWB Check-Digit Integrity**: Standard 11-digit Master Air Waybills (`PPP-NNNNNNNC`) require strict Modulo-7 validation where the 8th digit ($C$) must exactly equal the 7-digit serial number modulo 7 ($S \pmod 7 === C$). Submitting invalid check digits triggers instant carrier gateway rejection (MSJ messages) and carrier re-booking fines.
3. **TACT Volumetric Chargeable Weight Standard**: In air transport, chargeable weight is calculated on the higher of actual gross mass or volumetric mass based on the IATA TACT rule ($1 \text{ CBM} \equiv 166.6667 \text{ kg}$, or $\frac{L \times W \times H \text{ (cm)}}{6000}$).
4. **IATA CASS Billing Settlement & 3-Way Variance Reconciliation**: Airlines submit fortnightly or monthly billing statements through the Cargo Accounts Settlement System (CASS). A typical CASS statement contains hundreds of AWB lines with billed weight, rate, valuation charge, fuel surcharge (FSC/MYC), security surcharge (SCC), and commission. Discrepancies exceeding $\pm €1.00$ must be systematically identified, audited, and flagged for airline dispute before CASS direct-debit cutoff.

## Decision Drivers

- **Zero-Cost Sovereign Infrastructure**: $0.00 external cost mandate. Zero third-party EDI VAN subscriptions or SaaS messaging brokers.
- **IATA Resolution 670 / 600b Schema Compliance**: Deterministic XML serialization for XFWB (Waybill), XFHL (Consolidation House Manifest), and XFSU (Status Update).
- **Automated 3-Way CASS Reconciliation**: Match operational AWB booking accruals against airline CASS statement lines across weight, baseline freight, and surcharges.
- **SQLite Concurrency & WAL Parity**: Preserving referential integrity and strict table counts across regression test suites.
- **ADR 0020 Modularity**: Component files strictly under 1,000 lines.
- **Strict Zero-innerHTML**: Preventing CWE-79 DOM injection vulnerabilities.

## Decision Outcome

Adopted a unified IATA Cargo-XML Gateway & CASS Billing Settlement Architecture:

```mermaid
flowchart TD
    A["AirwayBill (MAWB + HAWBs)"] --> B["validateIataAwbNumber (Modulo-7 Rule)"]
    B --> C["calculateAirChargeableWeight (TACT 1:6000)"]
    C --> D["generateIataCargoXmlFwb (XFWB v3.0 XML)"]
    D --> E["air_cargo_messages (CARGO_XML Outbox)"]
    A --> F["generateIataCargoXmlFhl (XFHL v2.0 XML)"]
    F --> E
    G["Inbound Airline Flight Status Update"] --> H["parseIataCargoXmlFsu (XFSU v3.0 XML)"]
    H --> I["Update cargoIqMilestones & Shipment Status"]
    J["IATA CASS Billing Statement (XML / EDI)"] --> K["reconcileCassStatementLines (3-Way Match Reconciler)"]
    K --> L{"Variance <= 1.00 EUR?"}
    L -- "Yes" --> M["Status: MATCHED / APPROVED_FOR_PAYMENT"]
    L -- "No" --> N["Status: DISCREPANCY_FLAGGED (Dispute Raised)"]
```

### 1. Pure Calculation Engine (`src/scm/engines/air-cargo-xml.engine.ts`)

- `validateIataAwbNumber`: Validates 8-digit and 11-digit AWBs against IATA Resolution 600a Modulo-7 checksum rules.
- `calculateAirChargeableWeight`: Computes TACT volumetric vs gross weight comparison with metric and imperial inputs.
- `generateIataCargoXmlFwb`: Synthesizes W3C-compliant XML for IATA XFWB v3.0 messages.
- `generateIataCargoXmlFhl`: Synthesizes W3C-compliant XML for IATA XFHL v2.0 house airway bill consolidations.
- `generateIataCargoXmlFsu`: Synthesizes and parses IATA XFSU v3.0 operational status messages (`RCS`, `DEP`, `ARR`, `RCF`, `NFD`, `AWD`, `DLV`, `DIS`).
- `reconcileCassStatementLines`: Evaluates billed vs accrued weight, freight rate, fuel/security surcharges, and commissions, computing line-by-line variances.

### 2. Fastify REST API Routes (`src/routes/air-cargo/`)

- Mounted under `/api/air/messaging` and `/api/air/clearing/cass`:
  - `POST /api/air/messaging/cargo-xml/xfwb`: Generates and logs XFWB XML messages.
  - `POST /api/air/messaging/cargo-xml/xfhl`: Generates and logs XFHL consolidation messages.
  - `POST /api/air/messaging/cargo-xml/xfsu`: Ingests XFSU XML and updates milestone tracking.
  - `POST /api/air/clearing/cass/reconcile`: Reconciles CASS statement lines against operational accruals.
  - `GET /api/air/clearing/cass/statements`: Lists historical CASS reconciliation batches.

### 3. Frontend Operations Cockpit Tab

- `packages/frontend/src/components/AirCargo/Tab/CassAndCargoXml.tsx`:
  - Interactive CASS statement batch reconciler with variance highlighting and dispute export.
  - IATA Cargo-XML generator and preview inspector (XFWB, XFHL, XFSU).
  - Modulo-7 live AWB check-digit calculator and TACT volumetric density estimator.
  - Exported via `packages/frontend/src/components/AirCargo/index.ts` and mounted in `packages/frontend/src/pages/AirCargoModule.tsx`.

## Verification & Guardrails

- Pure domain unit tests: `tests/air-cargo/air-cargo-xml-cass.engine.test.ts`.
- Fastify route integration tests: `tests/air-cargo/air-cargo-cass.routes.test.ts`.
- Database DDL parity: verified in `tests/db-reproducibility-and-integrity.test.ts`.
- Zero-innerHTML AST check: verified via `node scripts/check-zero-innerhtml.mjs`.
- ADR 0020 file size check: verified via `node scripts/check-file-sizes.mjs`.
- Markdown link audit: verified via `node scripts/check-markdown-links.mjs`.
- Sensitive leak audit: verified via `pnpm run audit:leaks:staged`.
