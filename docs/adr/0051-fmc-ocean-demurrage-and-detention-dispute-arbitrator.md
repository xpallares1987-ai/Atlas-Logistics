# ADR 0051: FMC Ocean Demurrage & Detention Dispute Arbitrator (OSRA-22 / 46 CFR § 541)

## Status
Accepted

## Context
Under the Ocean Shipping Reform Act of 2022 (OSRA-22, 46 U.S.C. §§ 41102, 41104) and the Federal Maritime Commission (FMC) Final Rule on Demurrage and Detention Billing Requirements (Docket No. 22-04, 46 CFR Part 541, effective May 28, 2024), ocean common carriers and marine terminal operators (MTOs) are subject to strict statutory requirements when issuing demurrage and detention invoices:

1. **Mandatory 13 Statutory Data Elements (46 CFR § 541.6)**:
   Any demurrage or detention invoice must contain 13 mandatory data elements:
   - Identifying Information: (1) Bill of Lading (B/L) number, (2) Container number, (3) Vessel and voyage number, (4) Port of discharge or inland intermodal destination point.
   - Timing Milestones: (5) Container availability date (prior to which free time cannot lawfully commence), (6) Earliest return date (ERD) for empty containers or export loads, (7) Invoiced date, (8) Invoice payment due date (minimum 30 calendar days).
   - Free Time Quantification: (9) Free time start date, (10) Free time end date, (11) Number of free time days allowed.
   - Pricing & Calculation: (12) Daily rate breakdown / tiered tariff schedule applied.
   - Certifications & Contacts: (13) Designated carrier dispute contact information and an explicit statement certifying compliance with 46 CFR Part 541.

2. **Statutory Discharge of Payment Obligation (46 CFR § 541.4)**:
   "Failure to include any required information on a demurrage or detention invoice eliminates any obligation of the billed party to pay the applicable charge."
   If an invoice omits even a single required statutory element, the invoice is void by operation of federal law, and the billed forwarder, BCO, or trucker has zero legal liability.

3. **Strict 30-Calendar-Day Timeliness Rule (46 CFR § 541.5)**:
   Carriers and MTOs must issue demurrage or detention invoices within **30 calendar days** from the day on which the charge was last incurred. Invoices issued past the 30-day window are untimely and permanently barred.

4. **The Incentive Principle & Clock-Stopping Events**:
   Per the FMC's Interpretive Rule (46 CFR § 545.5) and OSRA-22, demurrage and detention charges are lawful only as financial incentives to promote freight fluidity. When cargo or equipment cannot be retrieved or returned due to events outside the merchant's control (e.g., terminal gate closures, dual-transaction mandates, chassis shortages, unfillable appointment slots, or government/customs holds), the clock must stop. Assessing charges during clock-stopped intervals violates 46 U.S.C. § 41102(c).

Atlas-Logistics requires a sovereign, zero-external-SaaS pure engine to audit carrier invoices, evaluate terminal clock-stopping timelines, calculate illegitimate charges, and auto-generate formal FMC Part 502 Charge Complaint dossiers.

## Decision
We implement the FMC Ocean Demurrage & Detention Dispute Arbitrator across the monorepo:

1. **Pure Calculation & Audit Engine (`src/scm/engines/fmc-demurrage-dispute.engine.ts`)**:
   - `auditInvoiceCompliance()`: Evaluates carrier invoices against the 13 statutory elements under 46 CFR § 541.6 and verifies the 30-day issuance deadline under 46 CFR § 541.5. Flags `isStatutoryVoid`, identifies missing mandatory fields, and specifies the exact federal regulation citation.
   - `evaluateClockStoppage()`: Ingests container tracking milestones, terminal operating hours, gate status logs, appointment logs, and government hold intervals. Identifies clock-stopping intervals and calculates lawful vs. unlawful demurrage days and refund amounts.
   - `generateFmcChargeComplaint()`: Compiles an evidentiary dossier formatted for FMC Part 502 informal/formal complaints, complete with statutory legal citations, chronological timeline, and itemized refund demand ledger.

2. **Fastify REST API Integration (`src/modules/demurrage/fmc-demurrage.routes.ts`)**:
   - `POST /api/demurrage/fmc/audit-invoice`: Audits arbitrary or persisted carrier invoices for statutory compliance under 46 CFR Part 541.
   - `POST /api/demurrage/fmc/evaluate-clock-stoppage`: Ingests terminal events and recalculates legitimate charges versus disputed amounts.
   - `POST /api/demurrage/fmc/generate-charge-complaint`: Generates complete XML/JSON FMC dispute packets and updates persisted invoice dispute records.

3. **Frontend Control Tower Integration (`packages/frontend/src/components/Demurrage/Tab/FmcArbitrator.tsx`)**:
   - Real-time statutory compliance audit card with 13-point checklist indicator.
   - Clock-stopping interval visualizer showing gate closures, customs holds, and appointment outages.
   - Interactive FMC Part 502 Complaint dossier preview and one-click submission generator.
   - Fully zero-innerHTML compliant and adhering to ADR 0020 file size boundaries.

## Consequences
- **Positive**:
  - Automatically identifies unlawful carrier demurrage/detention invoices and relieves merchants of payment obligations under 46 CFR § 541.4.
  - Recovers disputed charges through automated, legally substantiated FMC Part 502 charge complaints.
  - 100% sovereign calculation without paid third-party logistics legal software or manual maritime attorney review.
- **Negative / Trade-offs**:
  - Terminal operating schedules and appointment availability logs must be accurately ingested or recorded to substantiate clock-stopping claims during FMC administrative proceedings.
