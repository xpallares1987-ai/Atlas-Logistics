# ADR 0055: Autonomous Multimodal Rail/Road Carbon Insetting & Scope 3 GLEC Framework Engine

## Status
Accepted (Phase 13 / T-83)

## Context
Decarbonization in global logistics has transitioned from voluntary CSR disclosures to strict regulatory mandates (EU Corporate Sustainability Due Diligence Directive - CSDDD, EU Corporate Sustainability Reporting Directive - CSRD, SEC Climate Disclosures, and California SB 253). 

Shippers, BCOs, and freight forwarders face acute challenges in measuring, allocating, and mitigating transportation emissions:
1. **Methodological Fragmentation**: Conventional emissions calculators rely on rough distance approximations or unverified averages. The Global Logistics Emissions Council (GLEC) Framework v3.0 and ISO 14083:2023 provide the definitive international standard for calculating Well-to-Wheel (WTW), Well-to-Tank (WTT), and Tank-to-Wheel (TTW) greenhouse gas emissions across all transport chains and logistics hubs.
2. **Carbon Insetting vs. Offsetting**: Traditional carbon offsetting (purchasing generic forestry or renewable energy credits) fails to decarbonize the underlying freight supply chain and faces severe greenwashing scrutiny. In contrast, **Carbon Insetting** directly finances and introduces low-carbon fuels (such as HVO100 Hydrotreated Vegetable Oil for heavy-duty trucking, Sustainable Aviation Fuel - SAF for air cargo, and bio-LNG or e-methanol for maritime/intermodal transport) into the actual logistics operational network.
3. **Book-and-Claim Chain-of-Custody**: In multimodal supply chains, physical mass-balancing of biofuels into every single freight vehicle is physically impossible. The Smart Freight Centre (SFC) Book-and-Claim Accounting Framework enables companies to decouple the environmental attributes of low-carbon fuels from the physical energy molecule. This allows purchasing verified biofuel volumes inserted into the freight system and retiring certified Scope 3 GHG emission reductions to specific cargo owners.
4. **Sovereign $0.00 Cost Mandate**: In accordance with the Atlas Logistics Architecture Guidelines (AGENTS.md), this capability must run purely on-premise/self-contained using SQLite WAL, TypeScript pure engines, and Fastify, without paying recurring subscriptions to third-party carbon accounting SaaS platforms.

## Decision
We implement the **Autonomous Multimodal Rail/Road Carbon Insetting & Scope 3 GLEC Framework Engine** directly within Atlas Logistics:

1. **GLEC Framework v3.0 / ISO 14083 Pure Engine (`src/scm/engines/carbon-insetting-glec.engine.ts`)**:
   - Computes WTW (Well-to-Wheel), WTT (Well-to-Tank), and TTW (Tank-to-Wheel) CO2e emissions across multimodal legs (Ocean Container, Air Cargo, Intermodal Rail, and Heavy-Duty Road Freight).
   - Incorporates primary operational variables: tonne-kilometers ($t \cdot km$), transport mode, fuel/traction type (Diesel, HVO100, Bio-LNG, Electric Rail, Heavy Fuel Oil, Jet-A1, SAF), vehicle payload capacity utilization factor, and empty running factor.
   - Computes baseline fossil emissions vs. low-carbon alternative fuel emissions to quantify exact net avoided emissions ($\Delta \text{CO}_2\text{e}$).
2. **Book-and-Claim Insetting Ledger & Retirement Certificates**:
   - Manages biofuel batch allocations: fuel batch certification (ISCC EU / RED II compliant), feedstock sustainability criteria (e.g., used cooking oil waste, agricultural residue), and greenhouse gas saving intensity percentage (e.g., 85% to 92% GHG reduction for HVO100).
   - Implements atomic retirement of insetting credits against specific House Bill of Lading (HBL), Air Waybill (AWB), or Road Consignment Note (e-CMR) shipments.
   - Generates cryptographically verifiable Scope 3 Decarbonization Certificates with SHA-256 digital seals and canonical XML attestations.
3. **Fastify REST API (`src/modules/carbon/carbon-insetting-glec.routes.ts`)**:
   - `GET /api/carbon/insetting/health` — Returns engine operational readiness and ISO 14083 / GLEC v3.0 compliance metadata.
   - `POST /api/carbon/insetting/calculate-journey` — Calculates granular WTW/WTT/TTW emissions for multimodal journey legs.
   - `POST /api/carbon/insetting/evaluate-insetting` — Evaluates fuel insetting options (HVO100, SAF, Bio-LNG), volumetric fuel requirements, and net CO2e savings.
   - `POST /api/carbon/insetting/retire-certificate` — Issues a verified Scope 3 retirement certificate under the SFC Book-and-Claim framework.
4. **Interactive Operations UI (`packages/frontend/src/components/CarbonInsetting/Tab/Scope3GlecEngine.tsx`)**:
   - Visual multimodal journey emissions builder with leg-by-leg mode selection (Road, Rail, Ocean, Air).
   - Biofuel insetting comparator with real-time slider for insetting blending percentage (0% to 100%).
   - Verified book-and-claim certificate generator with cryptographic hash verification and exportable XML envelope.

## Consequences

### Positive
- **Auditable Scope 3 Precision**: Fully compliant with ISO 14083:2023 and GLEC Framework v3.0, meeting all CSRD ESRS E1 and GHG Protocol Corporate Value Chain standards.
- **Defensible Decarbonization**: Replaces questionable carbon offsets with auditable, fuel-based insetting credits backed by RED II / ISCC certification data.
- **Zero-Cost Sovereign Infrastructure**: Operates with $0.00 external SaaS dependency, executing high-throughput emission calculations locally with zero external network latency.
- **Enterprise Differentiation**: Equips shippers and freight forwarders with automated, verifiable green logistics claims and reduction certificates directly within the Atlas Logistics ERP.

### Compliance & Security
- **AGENTS.md Alignment**: Zero external SaaS (no paid carbon APIs), strict TypeScript typing, Zero-innerHTML DOM safety, and ADR 0020 file size limits (<1,000 lines).
- **Auditability**: Every generated insetting certificate produces a deterministic SHA-256 seal guaranteeing immutability across sustainability audit cycles.
