# ADR 0059: Autonomous Customs Post-Clearance Audit (PCA), Prior Disclosure & Statutory Penalty Mitigation Engine

## Status
Accepted

## Context
Cross-border logistics operators and customs brokers face severe financial liabilities under global customs enforcement regimes—specifically US CBP 19 U.S.C. § 1592 (Penalties for Fraud, Gross Negligence, and Negligence) and European Union Union Customs Code (EU UCC Art. 42 / national sanction frameworks). Standard customs clearance is expedited through automated green-lane processing, but customs administrations conduct intensive post-clearance audits (PCA) up to five years retroactively.

Audited infractions include:
1. **Harmonized Tariff Schedule (HTS / TARIC) Misclassification**: Erroneous 6-to-10-digit tariff code assignment resulting in underpaid basic customs duty (BCD).
2. **Customs Valuation Discrepancies (WTO Agreement on Customs Valuation Art. 1-8)**: Failure to declare statutory assists, design royalties, packing costs, or freight adjustments (DAP/DDP conversion omissions).
3. **Rules of Origin (RoO) & Preferential Tariff Deficiencies**: Non-qualifying regional value content (RVC) or insufficient transformation claims under free trade agreements (USMCA, EU-UK TCA).
4. **Anti-Dumping / Countervailing Duty (AD/CVD) Evasion**: Undetected circumvention or misdeclared manufacturer IDs.

Without automated post-clearance auditing, retrospective customs enforcement exposes enterprises to statutory maximum penalties:
- **Fraud**: Up to 100% of the domestic value of the merchandise.
- **Gross Negligence**: Up to the lesser of the domestic value or 4x lawful duty loss (or 40% of entered value if non-revenue).
- **Negligence**: Up to the lesser of the domestic value or 2x lawful duty loss (or 20% of entered value if non-revenue).

Under 19 U.S.C. § 1592(c)(4) and UCC voluntary correction guidelines, submission of a verified **Prior Disclosure (PD)** *before* customs commences a formal investigation drastically reduces or mitigates statutory penalties:
- Prior disclosure for negligence/gross negligence reduces penalties to **interest only** on the underpaid duties (or 10% of revenue loss).
- Transparent audit trails demonstrate "Reasonable Care" (19 U.S.C. § 1484), insulating brokers and importers against negligence findings.

## Decision
We implement the **Autonomous Customs Post-Clearance Audit (PCA), Prior Disclosure & Statutory Penalty Mitigation Engine** in the Atlas-Logistics sovereign monorepo:

1. **Pure Domain SCM Engine (`src/scm/engines/customs-pca-penalty-mitigation.engine.ts`)**:
   - Zero framework dependencies (no Fastify, no Drizzle, no external SaaS).
   - High-precision financial and penalty calculus conforming to 19 U.S.C. § 1592 and UCC Art. 42.
   - Evaluates multi-entry audit scopes across tariff classification, customs valuation assists, preferential rules of origin, and AD/CVD.
   - Calculates duty/tax shortfall, applicable commercial interest, baseline non-disclosed exposure (Fraud, Gross Negligence, Negligence), and mitigated prior disclosure exposure.
   - Computes Net Savings and Reasonable Care Compliance Score.
   - Generates standardized Prior Disclosure filings, corrective entry summaries (CBP Form 7501 equivalents), and automated corrective action items.

2. **Fastify REST API (`src/modules/customs/customs-pca.routes.ts`)**:
   - `POST /api/customs/pca/audit`: Runs an automated post-clearance audit across provided customs declaration entries.
   - `POST /api/customs/pca/prior-disclosure`: Generates formal prior disclosure filing packages and calculates statutory mitigation savings.
   - `GET /api/customs/pca/rules`: Retrieves active statutory audit rules, penalty schedules, and interest rates.

3. **Frontend Operational View (`packages/frontend/src/components/Customs/Tab/PostClearanceAudit.tsx`)**:
   - Real-time audit dashboard, discrepancy triage breakdown, penalty comparison matrix (Non-Disclosed vs Prior Disclosure Mitigated), and prior disclosure export.
   - Strict Zero-innerHTML DOM construction and ADR 0020 compliant (<1,000 lines).

## Architecture & Flow

```mermaid
flowchart TD
    A["Customs Declaration Entries (CBP 7501 / SAD / CDS)"] --> B["PCA Rules Evaluator"]
    B --> C["Discrepancy Classifier (HTS, Valuation, Origin, AD/CVD)"]
    C --> D["Statutory Penalty Calculus (19 U.S.C. § 1592 / UCC Art. 42)"]
    D --> E["Baseline Exposure (Negligence 2x, Gross Negligence 4x, Fraud 100%)"]
    D --> F["Prior Disclosure Mitigated Exposure (Interest Only / 10%)"]
    E & F --> G["Mitigation Savings & Reasonable Care Scoring"]
    G --> H["Prior Disclosure Package & Corrective Journal Generation"]
```

## Consequences
### Positive
- **Drastic Risk Reduction**: Identifies duty shortfalls preemptively and quantifies prior disclosure savings before official customs audits.
- **Audit Defense**: Generates immutable audit records evidencing Reasonable Care under 19 U.S.C. § 1484.
- **Zero-Cost & Sovereign**: 100% in-engine mathematical evaluation without paid third-party trade compliance APIs.
- **Deterministic**: $O(N)$ audit evaluation with zero ReDoS risk and reproducible arithmetic.

### Negative / Trade-Offs
- Requires up-to-date statutory interest rates (e.g. IRS § 6621 underpayment rates for customs) and tariff schedule reference catalogs.
