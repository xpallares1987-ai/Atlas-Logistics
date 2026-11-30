# ADR 0058: B2B EDI 310/315/214 Ocean & Motor Carrier Status Gateway & Automated Discrepancy Reconciliation

## Status
Accepted (Phase 8 / T-86)

## Context
Global freight forwarding requires automated, real-time interoperability with ocean shipping lines (e.g., Maersk, MSC, CMA CGM, Hapag-Lloyd) and motor freight carriers (drayage, FTL, LTL). Operational execution and financial settlement suffer from key structural challenges:
1. **Asynchronous & Opaque Carrier Milestones**: Status events transmitted via ANSI X12 315 (Ocean Status Details) and 214 (Transportation Carrier Shipment Status) frequently arrive out of order, with missing location qualifiers, or conflicting timestamps, making it difficult to maintain authoritative shipment milestones without manual intervention.
2. **Freight Invoice Discrepancies (EDI 310 / 210)**: Carrier freight invoices (X12 310 for Ocean Freight and 210 for Motor Freight) frequently deviate from negotiated contract buy-rates due to volatile bunker adjustments (BAF), unexpected port terminal charges (THC), chassis split fees, and unvetted demurrage/detention assessments.
3. **Manual AP Processing Overhead**: Accounts Payable teams manually compare PDFs or raw EDI lines against operational bookings, creating multi-week reconciliation backlogs and missing carrier early-payment discount windows.
4. **Sovereign $0.00 Cost Mandate**: In accordance with the Atlas Logistics Architecture Guidelines (AGENTS.md), this carrier EDI gateway and automated reconciliation pipeline must run purely on-premise/self-contained using SQLite WAL, TypeScript pure calculation engines, and Fastify, with zero external SaaS subscription dependencies (e.g. Cleo, SPS Commerce, project44).

## Decision
We implement the **B2B EDI 310/315/214 Ocean & Motor Carrier Status Gateway & Automated Discrepancy Reconciliation Engine** natively within Atlas Logistics:

1. **Pure Domain Calculation Engine (`src/scm/engines/edi-reconciliation.engine.ts`)**:
   - Implements high-precision financial comparisons using scaled micro-cent integer arithmetic ($1,000,000\times$) to prevent IEEE-754 floating-point drift.
   - Dual-threshold tolerance model: automatically approves invoice variances $\le 1.0\%$ or $\le \$25.00\text{ USD}$ per container; flags and isolates non-contracted accessorials and unexpected surcharges.
   - Milestone sequence validator: verifies chronological sanity of container lifecycles (`GATE_IN` $\to$ `LOADED` $\to$ `DEPARTED` $\to$ `ARRIVED` $\to$ `DISCHARGED` $\to$ `OUT_GATE`).
   - Normalizes ANSI X12 charge codes into the canonical Atlas 25-code freight charge taxonomy.

2. **Drizzle ORM Domain Persistence (`src/db/schema/edi_reconciliation.ts`)**:
   - `edi_status_milestones`: Ingested tracking events from 315 (Ocean) and 214 (Motor carrier) messages with geo-coordinates, SCAC codes, and exception triggers.
   - `edi_carrier_invoices`: Parsed 310 Ocean Freight and 210 Motor Freight invoices with header metadata, currency, and payment terms.
   - `edi_carrier_invoice_lines`: Itemized fee lines mapped to canonical 25-code charge categories.
   - `edi_charge_discrepancies`: Audit discrepancies comparing invoiced buy-rates against contracted quotes and demurrage calculations.

3. **Fastify REST Service & Routes (`src/routes/edi-reconciliation.routes.ts`)**:
   - `POST /api/edi/reconciliation/ingest-315` & `POST /api/edi/reconciliation/ingest-214`: Ingest raw EDI segments or parsed AST into milestone telemetry.
   - `POST /api/edi/reconciliation/reconcile-310`: Reconciles 310 invoices against operational shipments and contracted rate sheets.
   - `GET /api/edi/reconciliation/milestones/:shipmentId`: Returns milestone sequence audit.
   - `GET /api/edi/reconciliation/discrepancies`: Lists active billing discrepancies with one-click resolution.

4. **Modular Frontend Cockpit (`packages/frontend/src/components/edi/Tab/CarrierReconciliation.tsx`)**:
   - Real-time milestone tracker with chronological sanity badges.
   - 310 Invoice fee comparator with itemized variance highlighting.
   - One-click dispute and adjustment generator conforming to Zero-`innerHTML` and ADR 0020 line limits.

## Consequences
- **Positive**:
  - Eliminates reliance on third-party EDI integration brokers, achieving zero SaaS operating costs.
  - Automated 3-way line item match for freight invoices reduces manual AP validation by >90%.
  - Chronological validation of container events catches tracking anomalies before customer escalation.
- **Negative / Trade-offs**:
  - Requires maintaining carrier-specific SCAC and EDI segment mapping dictionaries in the codebase.
