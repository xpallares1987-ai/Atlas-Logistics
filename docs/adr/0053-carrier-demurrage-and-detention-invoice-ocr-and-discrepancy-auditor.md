# ADR 0053: Automated Carrier Demurrage & Detention Invoice OCR & Discrepancy Auditor

## Status
Accepted

## Context
Global container shipping carriers (e.g., Maersk, MSC, CMA CGM, Hapag-Lloyd, COSCO, ONE, Evergreen) issue thousands of demurrage and detention (D&D) invoices annually to freight forwarders, BCOs, and intermodal draymen. Because these invoices are delivered as heterogeneous PDFs, image scans, or disparate electronic invoices, manual auditing of itemized container charges is slow, costly, and error-prone.

Furthermore, ocean carriers routinely commit systematic billing discrepancies:

1. **Free Time Truncation**:
   - Commencing the free time clock before the container was discharged from the vessel, mounted on a chassis, or made physically available in the container yard.
   - Counting days before the terminal issued formal container availability notifications.

2. **Incentive Principle & Clock-Stopping Omissions**:
   - Assessing demurrage charges across calendar days when the merchant was legally or physically prevented from retrieving cargo (e.g., terminal gate closures, holiday shutdowns, labor strikes, unfillable appointment slots, chassis shortages, or government customs holds). Under the Ocean Shipping Reform Act of 2022 (OSRA-22, 46 U.S.C. § 41102(c)) and 46 CFR § 545.5, demurrage is lawful only to promote freight fluidity; charging when retrievement is impossible violates federal law.

3. **Post-Gate-In Detention Overbilling**:
   - Continuing to accrue equipment detention days after the empty container has been safely gated-in at the carrier's designated marine terminal or inland depot.

4. **Tariff Tier Inflation & Surcharge Distortion**:
   - Applying rates exceeding contractual service contract terms or published FMC tariff tier tables (e.g., applying Tier 3 penalty rates of $350/day instead of Tier 1 rates of $150/day).

5. **Statutory Non-Compliance under 46 CFR Part 541**:
   - Omission of any of the 13 mandatory statutory invoice elements (46 CFR § 541.6), which eliminates the merchant's obligation to pay the entire invoice under 46 CFR § 541.4.
   - Invoices issued past the strict 30-calendar-day statutory deadline from the last incurred charge date (46 CFR § 541.5).

Atlas-Logistics requires an autonomous, sovereign, zero-external-SaaS ($0.00 cost) engine to parse unstructured carrier D&D invoice text, cross-reference itemized billing lines directly against terminal gate telemetry and equipment lifecycle events, calculate financial discrepancies, and generate itemized dispute notices and formal FMC Part 502 complaint filings.

## Decision
We implement the Automated Carrier Demurrage & Detention Invoice OCR & Discrepancy Auditor across the monorepo:

1. **Pure Domain Calculation Engine (`src/scm/engines/demurrage-ocr-auditor.engine.ts`)**:
   - `parseDemurrageInvoiceText()`: Extracts invoice metadata (carrier name, SCAC, invoice number, issue date, due date, B/L number), container numbers, container type/size, free time parameters, and itemized billing periods and tariff tiers from unstructured OCR text.
   - `auditDemurrageDiscrepancies()`: Ingests parsed carrier invoices alongside actual operational terminal telemetry (vessel discharge timestamp, physical availability date, terminal gate-in / gate-out events, terminal closure intervals, and customs hold periods). Evaluates daily billing validity, classifies discrepancies (Free Time Truncation, Clock-Stopping Violation, Post-Return Overcharge, Tariff Inflation, Untimely Invoice, Missing Statutory Elements), and computes legitimate charge vs disputed overcharge.
   - `generateCarrierDisputePackage()`: Formulates a structured dispute package with chronological container timelines, legal citations under OSRA-22 and 46 CFR Part 541, itemized audit tables, and formal demand for billing cancellation or refund.

2. **Fastify REST API Integration (`src/modules/demurrage-dispute/demurrage-ocr-auditor.routes.ts`)**:
   - `POST /api/demurrage/ocr-auditor/parse`: Ingests raw OCR invoice text and returns structured carrier billing records.
   - `POST /api/demurrage/ocr-auditor/audit`: Cross-references invoice lines against terminal events and outputs itemized discrepancy ledgers.
   - `POST /api/demurrage/ocr-auditor/generate-dispute`: Synthesizes official dispute letters and evidentiary claim dossiers.

3. **Frontend Control Tower Integration (`packages/frontend/src/components/Demurrage/Tab/OcrDisputeAuditor.tsx`)**:
   - Interactive OCR Invoice Text Ingestion & Parsing Workbench.
   - Operational Event Timeline Cross-Referencing Matrix (Billed Days vs Verified Gate Events).
   - Real-Time Discrepancy Breakdown & Overcharge Savings Calculator.
   - One-click Carrier Dispute Notice & FMC Claim Dossier generation.
   - Fully zero-innerHTML compliant and adhering to ADR 0020 file size boundaries.

## Consequences
- **Positive**:
  - Eliminates manual review of complex multi-container ocean carrier demurrage invoices.
  - Automatically recovers illegitimate D&D charges by detecting clock-stopping overlaps and post-return overbilling.
  - Enforces OSRA-22 statutory compliance (46 CFR § 541.4 discharge of payment obligation).
  - 100% sovereign execution with zero paid cloud OCR or legal review SaaS fees.
- **Negative / Trade-offs**:
  - Accurate terminal gate logs and container tracking milestones are required to perform automated operational cross-referencing.