# ADR 0052: Autonomous Customs Valuation & Transfer Pricing Reconciler (WTO Valuation / OECD True-Up)

## Status
Accepted

## Context
International customs duties are calculated on the customs value of imported merchandise. The World Trade Organization (WTO) Agreement on Implementation of Article VII of the General Agreement on Tariffs and Trade 1994 (the WTO Customs Valuation Agreement) establishes an international legal framework governing how customs administrations determine the customs value of goods. Simultaneously, multinational enterprises (MNEs) establish cross-border intercompany transfer prices subject to the OECD Transfer Pricing Guidelines and the Arm's Length Principle (ALP). 

These two frameworks often create severe financial, tax, and compliance friction:

1. **Strict WTO Valuation Hierarchy (Articles 1 through 7)**:
   - **Article 1 (Transaction Value)**: The primary valuation basis is the "price actually paid or payable" for goods when sold for export to the country of importation, adjusted under Article 8. Article 1 can only be rejected under specific statutory conditions:
     - Restrictions on disposition or use of the goods (beyond geographic/legal limits).
     - Sale or price is subject to non-quantifiable conditions or considerations.
     - Proceeds of subsequent resale accrue to the seller and cannot be adjusted under Article 8.
     - Buyer and seller are related parties under Article 4.5, and an examination of circumstances indicates the relationship influenced the price (unless the importer demonstrates the price closely approximates statutory "test values" under Article 1.2(b)).
   - **Secondary Hierarchical Methods**:
     - **Article 2 (Identical Goods)**: Transaction value of identical goods exported at or about the same time to the same country of importation.
     - **Article 3 (Similar Goods)**: Transaction value of similar goods exported at or about the same time.
     - **Article 5 (Deductive Value)**: Price of imported, identical, or similar goods sold in greatest aggregate quantity to unrelated buyers in the importing country, minus post-importation markups, commissions, general expenses, domestic transport, and customs duties.
     - **Article 6 (Computed Value)**: Production cost of materials and fabrication + usual profit and general expenses of exporting producers. (Note: Importers can request reversal of order between Articles 5 and 6 per Article 4).
     - **Article 7 (Fallback / Residual Method)**: Reasonable means consistent with GATT principles. Strictly prohibits arbitrary, fictitious, minimum, or exporting-market domestic prices.

2. **Mandatory Statutory Additions & Deductions (WTO Article 8)**:
   - Customs value must include:
     - Commissions and brokerage (except buying commissions).
     - Containers and packing costs.
     - **Assists**: Tangible and intangible contributions supplied directly or indirectly by the buyer free of charge or at reduced cost for use in production (tools, dies, molds, and engineering/design undertaken outside the country of importation).
     - **Royalties and License Fees**: Paid by the buyer related to the goods as a condition of sale.
     - **Subsequent Resale Proceeds**: Any proceeds of subsequent resale accruing directly or indirectly to the seller.
   - **Freight & Insurance Geographic Terms**: Proration of international transport and insurance costs according to jurisdiction (e.g., CIF basis in EU/UK/Asia vs. FOB/FAS port-of-export basis in the United States under 19 U.S.C. § 1401a).

3. **OECD Transfer Pricing vs. Customs Valuation Friction (Year-End Compensating Adjustments)**:
   - Under OECD Transfer Pricing Guidelines (e.g., Transactional Net Margin Method - TNMM or Cost Plus Method), multinational subsidiaries frequently execute year-end compensating adjustments ("true-ups") to align annual operating margins with agreed Advance Pricing Agreements (APAs) or target arm's length interquartile ranges.
   - **Downward Adjustment (Reduction in Price)**: If the importer was overcharged by the foreign parent/affiliate, the cost of goods sold decreases. This represents an overpayment of customs duties at the border. Importers are entitled to retroactive customs duty refunds (e.g., UCC Art 116 / 19 U.S.C. § 1520), provided adjustments are directly linked to previously imported declarations.
   - **Upward Adjustment (Increase in Price)**: If the importer's operating margin exceeded the target range, the foreign affiliate issues a debit note or retroactive price increase. For customs authorities, this means goods were entered at an undervalued price. Failure to report upward transfer pricing adjustments constitutes customs fraud, exposing the importer to retroactive duty assessments, compound interest, and severe administrative penalties.

Atlas-Logistics requires a sovereign, zero-external-SaaS, pure mathematical engine to evaluate customs valuation methods, allocate statutory assists/royalties, and automatically reconcile OECD transfer pricing year-end true-ups across historical customs declarations.

## Decision
We implement the Autonomous Customs Valuation & Transfer Pricing Reconciler across the monorepo:

1. **Pure Domain Calculation Engine (`src/scm/engines/customs-valuation-transfer-pricing.engine.ts`)**:
   - `evaluateValuationHierarchy()`: Sequentially assesses WTO Articles 1 through 7, checking buyer-seller relationship influences, test value parity, and data availability to determine the lawful valuation method and computed customs value.
   - `calculateArticle8Adjustments()`: Itemizes and prorates statutory assists (tooling, molds, foreign R&D), royalties, commissions, container costs, and freight/insurance (CIF vs FOB adjustments).
   - `reconcileTransferPricingTrueUp()`: Ingests annual lump-sum transfer pricing adjustments (upward debit or downward credit), allocates them proportionally across historical customs entry declarations using transaction or value weighting, recalculates adjusted customs values and duty liabilities, and identifies duty refund entitlements or supplementary payment obligations.
   - `generateValuationDossier()`: Produces a verifiable regulatory audit dossier formatted for customs administration review (e.g., CBP Reconciliation Prototype / EU Post-Clearance Recovery / Refund application).

2. **Fastify REST API Integration (`src/modules/customs/customs-valuation.routes.ts`)**:
   - `POST /api/customs/valuation/evaluate`: Evaluates WTO valuation methods, tests buyer-seller relationship pricing, and applies Article 8 adjustments.
   - `POST /api/customs/valuation/transfer-pricing-reconcile`: Reconciles OECD transfer pricing adjustments against historical declarations and generates itemized duty deltas.
   - `POST /api/customs/valuation/generate-dossier`: Generates structured evidentiary compliance filings and audit packages.

3. **Frontend Control Tower Integration (`packages/frontend/src/components/Customs/Tab/ValuationTransferPricing.tsx`)**:
   - Interactive WTO Valuation Method Selector & Article 8 Assist/Royalty Calculator.
   - OECD Transfer Pricing Compensating Adjustment True-Up Ledger.
   - Historical Customs Declaration Allocation Matrix with instant Duty Refund / Supplementary Duty breakdown.
   - One-click regulatory audit dossier export.
   - Adheres strictly to Zero-innerHTML (CWE-79) and ADR 0020 file size boundaries.

## Consequences
- **Positive**:
  - Sovereign, mathematical compliance with WTO Customs Valuation Agreement and WCO Technical Committee on Customs Valuation guidelines (including Commentary 23.1).
  - Automates recovery of overpaid customs duties resulting from downward transfer pricing true-ups.
  - Mitigates audit risks and severe statutory penalties by automatically flagging and calculating supplementary duty liabilities for upward transfer pricing adjustments.
  - Zero external SaaS licensing cost ($0.00 infrastructure cost).
- **Negative / Trade-offs**:
  - Requires accurate historical customs entry declarations (entry number, declared customs value, duty rate, date) to correctly allocate lump-sum transfer pricing adjustments across past shipments.