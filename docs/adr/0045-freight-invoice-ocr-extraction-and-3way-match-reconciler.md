# 0045. Layout-Aware Freight Invoice OCR Extraction, Line-Item Normalization & 3-Way Match Reconciler

- **Status**: Accepted
- **Date**: 2026-11-29
- **Context**: Atlas Logistics Architecture, Financial Settlement, Freight Costing, 3-Way Match, Accounts Payable, WMS / Carrier Operations
- **Quadrant**: Explanation & Architectural Decisions (`docs/adr/`)
- **See Also**: [ADR 0004](0004-zero-cost-local-architecture.md), [ADR 0009](0009-sqlite-wal-mandatory-foreign-keys.md), [ADR 0010](0010-zero-mock-live-persistence-standard.md), [ADR 0025](0025-commercial-pricing-tariff-engine-and-gl-sync.md), [ADR 0026](0026-equipment-control-and-demurrage-engine.md), [ADR 0040](0040-financial-settlement-automated-clearing-and-outbox-event-bus.md), [ADR 0041](0041-intelligent-document-processing-and-ruggedized-wms.md)

---

## 1. Context & Problem Statement

Global freight forwarders receive hundreds of carrier freight invoices daily from shipping lines (Maersk, MSC, CMA CGM, Hapag-Lloyd), airlines (IATA cargo), hauliers, and railway operators. Historically, reconciling vendor bills against operational files has been manual, error-prone, and slow:

1. **Unstructured & Heterogeneous Vendor Bills**: Multi-page PDF invoices feature divergent layouts, cryptic charge codes (e.g. `BAS`, `BAF`, `THC`, `ISPS`, `DEMURRAGE`, `DETENTION`, `DOC FEE`), multiple currencies (USD, EUR, GBP), and varying VAT rates.
2. **The Mandatory 3-Way Match Invariant**:
   - **Leg 1 (Commercial Agreement)**: Booked purchase tariff rates, agreed surcharges, and customer quotations (`pricing_tariffs`, `quotes`).
   - **Leg 2 (Operational Reality & Equipment Milestones)**: Actual container movements, gate-in/gate-out timestamps, bills of lading, and calculated demurrage/detention accruals (`equipment_lifecycle`, `containers`, `shipments`).
   - **Leg 3 (Incurred Vendor Invoice)**: Billed lines, unit rates, currency conversions, and statutory taxes on the vendor invoice.
3. **Financial Leakage & Overcharge Risk**: Discrepancies exceeding authorized tolerance margins (e.g. invalid demurrage billed during agreed carrier free days, arbitrary fuel surcharge inflation, duplicate container charges) must be automatically isolated, blocked from automated AP disbursement, and routed to automated dispute debit note workflows.

Under Atlas Logistics' **$0.00 zero-cost infrastructure mandate**, the extraction, normalization, and reconciliation engine must operate in-process without paid external OCR APIs or SaaS services.

---

## 2. Decision Drivers

- **Zero-Mocks Standard (ADR 0010)**: All extractions, lines, and match audits must be backed by live SQLite WAL tables.
- **Penny-Perfect Financial Precision**: All amounts represented as scaled integers / double-precision floats in EUR, tracking currency exchange rates and exact variance deltas.
- **Automated Discrepancy Isolation**: Transparent categorization of line discrepancies (`MATCH_EXACT`, `MATCH_WITHIN_TOLERANCE`, `RATE_DISCREPANCY`, `UNEXPECTED_CHARGE`, `CONTAINER_MISMATCH`).
- **Seamless Financial Ledger Integration**: Once verified, approved invoices automatically emit financial outbox events (`FREIGHT_ACCRUAL_RECONCILED`) to sync with corporate ERPs (SAP, Dynamics 365, NetSuite) as established in [ADR 0025](0025-commercial-pricing-tariff-engine-and-gl-sync.md) and [ADR 0040](0040-financial-settlement-automated-clearing-and-outbox-event-bus.md).

---

## 3. Considered Options

- **Option 1: Commercial Cloud AI Document Extraction (AWS Textract / Google Cloud Document AI)**:
  - *Pros*: Off-the-shelf document parsing models.
  - *Cons*: Violates the $0.00 zero-cost mandate and incurs per-page billing costs.
- **Option 2: Manual Line-Item Entry**:
  - *Pros*: Zero external software dependencies.
  - *Cons*: High labor cost, human entry errors, and unscalable operational bottlenecks.
- **Option 3: Pure Layout-Aware Heuristic Regex & Token Parser with SQLite 3-Way Match Reconciler (Chosen)**:
  - *Pros*: 100% in-house, zero infrastructure cost, deterministic execution, fully testable with Vitest, and instantaneous local processing.

---

## 4. Architectural Decision & System Design

```mermaid
flowchart TD
    PDF["Carrier PDF Freight Invoice"] -->|Upload / Ingest| Parser["Pure Domain Extraction Engine (freight-ocr-matcher.engine.ts)"]
    Parser -->|Heuristic Token Extraction| Normalized["freight_ocr_extractions & freight_invoice_lines"]
    
    Normalized -->|3-Way Reconciliation| Reconciler["ThreeWayMatchReconcilerService"]
    
    Reconciler -->|Leg 1: Booked Tariff Quote| Quote["quotes / pricing_tariffs"]
    Reconciler -->|Leg 2: Equipment Demurrage & Milestones| Ops["equipment_lifecycle / shipments"]
    
    Reconciler -->|Evaluate Tolerances| Verdict["three_way_match_audits"]
    
    Verdict -->|Variance <= Tolerance| Approved["APPROVED_AUTO -> Financial Outbox Journal Event"]
    Verdict -->|Variance > Tolerance| Disputed["DISPUTED -> Debit Note / Discrepancy Queue"]
```

### A. Data Modeling (`src/db/schema/freight_matching.ts`)

1. **`freight_ocr_extractions`**:
   - Master extraction header storing invoice reference, carrier address reference, invoice date, due date, currency, total amounts, extraction confidence, and matching summary.
2. **`freight_invoice_lines`**:
   - Granular itemized lines with standard charge classification (`BAS_FREIGHT`, `BAF_FUEL`, `THC_ORIGIN`, `THC_DESTINATION`, `DEMURRAGE`, `DETENTION`, `CUSTOMS_DUTY`, `SECURITY`), container references, exchange rates, and line matching status.
3. **`three_way_match_audits`**:
   - Audit trail capturing carrier invoice total, operational quote/demurrage benchmark, net variance in EUR, tolerance evaluation, and final audit verdict (`APPROVED_AUTO`, `APPROVED_MANUAL`, `DISPUTE_REJECTED`).

### B. Pure Domain Calculation Engine (`src/scm/engines/freight-ocr-matcher.engine.ts`)

- **`parseFreightInvoiceText`**: Scans raw document text, extracting carrier invoice numbers, VAT IDs, voyage references, ISO 6346 container numbers, dates, and itemized monetary lines.
- **`normalizeChargeCode`**: Standardizes diverse carrier nomenclature into canonical charges.
- **`reconcileThreeWayMatch`**: Computes line-by-line and aggregate financial variance against booked quotes and demurrage accruals, applying configurable tolerance thresholds (e.g. ±1.5% or €25.00).

---

## 5. Consequences & Compliance

### Positive:
- **Cost Elimination**: Delivers automated freight invoice verification at $0.00 SaaS cost.
- **Financial Leakage Prevention**: Automatically intercepts unauthorized demurrage or inflated fuel surcharges before payment release.
- **Audit Parity**: Immutable audit logs substantiate claims, vendor disputes, and corporate ERP journal entries.

### Negative / Trade-Offs:
- Highly non-standard or severely degraded scanned PDFs may require manual line-item correction through the cockpit interface.
