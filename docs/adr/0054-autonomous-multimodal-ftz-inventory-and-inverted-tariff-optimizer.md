# ADR 0054: Autonomous Multimodal Free-Trade-Zone (FTZ) Inventory & Inverted Tariff Optimizer

## Status
Accepted

## Context
Foreign-Trade Zones (FTZs in the United States under the Foreign-Trade Zones Act of 1934, 19 U.S.C. § 81c and 19 CFR Part 146) and Free Zones / Customs Warehouses in the European Union (under the Union Customs Code, Regulation (EU) No 952/2013 Articles 240–249) provide secure, bonded geographic areas outside standard customs territory. Merchandise admitted into an FTZ is considered outside the commerce of the importing country for customs duty assessment.

Modern industrial manufacturers, assemblers, and logistics orchestrators operate complex multi-component assembly supply chains inside FTZs to achieve five major financial and regulatory optimizations:

1. **Statutory Customs Status Lifecycle (19 CFR § 146.41–44)**:
   Merchandise admitted to an FTZ must be categorized into one of four statutory statuses:
   - **Privileged Foreign (PF)**: The tariff classification, value, and duty rate are permanently locked at the date of zone admission (e.g., via CBP Form 214 or EU Entry Summary Declaration). Useful when component tariff rates are scheduled to escalate (e.g., Section 301 / trade remedy tariffs) or when finished goods face higher duties.
   - **Non-Privileged Foreign (NPF)**: Duties and classification are appraised in the condition and at the tariff rate applicable to the finished product at the time of formal customs entry for domestic consumption (CBP Form 7501 or EU DUA/H1).
   - **Domestic Status (D)**: Domestic or previously duty-paid components; no duty applies upon withdrawal.
   - **Zone-Restricted (ZR)**: Admitted strictly for exportation or destruction; barred from domestic entry.

2. **Inverted Tariff (Inverted Duty Relief) Arbitrage**:
   In high-tech, automotive, aerospace, and chemical manufacturing, the duty rate on raw components or sub-assemblies (e.g., 5.0% to 9.0%) frequently exceeds the statutory duty rate on the finished product (e.g., 0.0% to 2.5%).
   By electing NPF status on foreign components transformed via an authorized Bill of Materials (BOM), the importer pays duty strictly on the lower finished-product tariff rate when the goods are withdrawn for domestic consumption.

3. **Production Scrap, Yield Loss & Defectives Elimination**:
   Industrial production generates scrap, offcuts, and defective parts (typically 2%–10% of input materials). Outside an FTZ, full customs duties are paid on 100% of imported raw inputs at border clearance. Inside an FTZ, duty is assessed only on goods actually entered for domestic consumption; scrap destroyed or recycled within the zone incurs zero customs duty.

4. **Direct Re-Exportation Exemption (Zero Drawback Friction)**:
   Goods manufactured or assembled in the zone and subsequently shipped to third countries are completely exempt from import customs duties and excise taxes, bypassing the costly delays and administrative burdens of filing post-facto duty drawback refund claims.

5. **Duty Deferral Cash Flow & Weekly Entry MPF Caps**:
   - **Duty Deferral**: Capital is preserved by deferring duty remittance until goods are removed for domestic commerce, generating measurable Net Present Value (NPV) working capital benefits.
   - **Weekly Entry Consolidation (19 U.S.C. § 1484)**: FTZ operators can consolidate multiple daily physical shipments into a single weekly customs entry, capping ad valorem Merchandise Processing Fees (MPF, statutory cap of $614.35 per entry in the US), generating massive annual administrative fee savings.

Atlas-Logistics requires an autonomous, sovereign, zero-external-SaaS ($0.00 cost) calculation and optimization engine to evaluate BOM component transformations, compute inverted tariff arbitrage savings, optimize PF vs NPF elections, track scrap duty deductions, and calculate consolidated weekly entry MPF savings.

## Decision
We implement the Autonomous Multimodal Free-Trade-Zone (FTZ) Inventory & Inverted Tariff Optimizer across the monorepo:

1. **Pure Domain Calculation Engine (`src/scm/engines/ftz-inventory-tariff-optimizer.engine.ts`)**:
   - `evaluateInvertedTariffArbitrage()`: Ingests finished product definitions and multi-tier Bill-of-Materials (BOM) components with statutory customs statuses (PF, NPF, Domestic). Computes component duty liabilities vs finished product duty liabilities and establishes net inverted tariff duty relief.
   - `calculateScrapAndYieldExemption()`: Quantifies production yield loss and defective scrap rates, determining exact duty eliminated under FTZ destruction rules.
   - `calculateWeeklyEntryMpfSavings()`: Evaluates shipment frequency (e.g., multiple daily dispatches) vs single consolidated weekly entry under 19 U.S.C. § 1484, computing exact MPF cost savings against statutory fee caps.
   - `calculateDutyDeferralNpv()`: Computes working capital cash-flow benefits based on inventory dwell time and weighted average cost of capital (WACC).
   - `synthesizeFtzOptimizationDossier()`: Formulates a complete financial and customs filing packet (CBP Form 214/7501 or EU DUA/H1) with itemized BOM allocations.

2. **Fastify REST API Integration (`src/modules/customs/ftz-optimizer.routes.ts`)**:
   - `GET /api/customs/ftz/status`: Returns engine status and statutory legal frameworks.
   - `POST /api/customs/ftz/optimize`: Evaluates inverted tariff arbitrage, scrap duty elimination, and duty deferral for a given BOM.
   - `POST /api/customs/ftz/weekly-entry-savings`: Calculates MPF consolidation savings for daily vs weekly entries.
   - `POST /api/customs/ftz/generate-dossier`: Synthesizes regulatory filing packets and audit reports.

3. **Frontend Control Tower Integration (`packages/frontend/src/components/CustomsWarehouse/Tab/FtzOptimizer.tsx`)**:
   - Interactive Bill of Materials (BOM) Editor & Status Tag Selector (PF, NPF, D, ZR).
   - Inverted Tariff vs Component Duty Comparison Visualizer.
   - Scrap Elimination & Duty Deferral NPV Financial Summary.
   - Weekly Entry Consolidation MPF Savings Calculator.
   - Full compliance with Zero-innerHTML (CWE-79) and ADR 0020 line limits (<1,000 lines).

## Consequences
- **Positive**:
  - Sovereign mathematical quantification of inverted tariff savings, scrap exemptions, and MPF fee caps.
  - Automatically recommends optimal customs status elections (PF vs NPF) on admitted components based on tariff spreads.
  - Generates verifiable regulatory dossiers for customs authorities (CBP / EU Customs).
  - Operates with zero paid cloud compute or third-party FTZ software licensing fees ($0.00 cost).
- **Negative / Trade-offs**:
  - Requires accurate Bill-of-Materials (BOM) component mapping, HS classification codes, and manufacturing yield loss rates.