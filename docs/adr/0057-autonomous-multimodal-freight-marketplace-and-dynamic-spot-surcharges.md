# ADR 0057: Autonomous Multimodal Freight Marketplace, Spot Bidding & Dynamic Surcharges Engine

## Status
Accepted (Phase 7 / T-85)

## Context
Global freight forwarding operations require agility in pricing volatile container and transport capacity. Conventional freight rate management suffers from:
1. **Latency and Manual Friction**: Quotations often take hours or days to resolve due to fragmented carrier rate sheets, opaque bunker adjustments, and manual email correspondence.
2. **Rate Volatility and Surcharge Proliferation**: Maritime and overland transport costs fluctuate rapidly due to fuel indices (Bunker Adjustment Factor - BAF, Low Sulphur Fuel - LSF), seasonal surges (Peak Season Surcharge - PSS), regulatory zones (Emission Control Area - ECA), and terminal handling charges (THC). Formulas for these variable surcharges require flexible, typed dynamic calculations rather than brittle hardcoded fields.
3. **Capacity Imbalance and Lack of Spot Price Discovery**: When contracted buy-rates are unavailable, expired, or capacity is constrained, freight forwarders need an automated mechanism to solicit competitive bids from trusted carriers (Reverse-Auction RFQs) with strict time-to-live (TTL) expiration windows.
4. **Margin Erosion and Financial Leakage**: Without automated profit guardrails (`min_margin_pct`), operators risk locking in spot sell-rates that yield negative margins or fail to capture sudden fuel spikes. Furthermore, approved quotations must seamlessly transfer to active bookings and create accurate financial accruals in job costing.
5. **Sovereign $0.00 Cost Mandate**: In accordance with the Atlas Logistics Architecture Guidelines (AGENTS.md), this commercial pricing and bidding capability must operate purely on-premise/self-contained using SQLite WAL, TypeScript pure calculation engines, and Fastify, without paying recurring subscriptions to third-party freight rate indexing SaaS platforms.

## Decision
We implement the **Autonomous Multimodal Freight Marketplace, Spot Bidding & Dynamic Surcharges Engine** directly within Atlas Logistics:

1. **Hybrid Commercial Rating & Reverse-Auction Engine (`src/scm/engines/spot-rate-marketplace.engine.ts`)**:
   - Evaluates instant contract buy/sell tariffs when active contracts exist for the requested lane and equipment.
   - Automatically escalates to a time-bounded Reverse-Auction spot RFQ window when contract tariffs are missing or capacity is constrained.
   - Computes multi-criteria carrier bid scores combining normalized cost, transit duration, and carrier reliability metrics:
     $$\text{Score} = (w_p \cdot (1 - \frac{P}{P_{\max}})) + (w_t \cdot (1 - \frac{T}{T_{\max}})) + (w_r \cdot R)$$
   - Evaluates layered dynamic freight surcharges (Base Freight $\to$ Fuel/Bunker Adjustments $\to$ Terminal Port Fees $\to$ Customs/Security Surcharges) using `decimal.js` for exact 4-decimal precision.
   - Enforces minimum acceptable profit margin guardrails (`min_margin_pct`) before locking quotes.

2. **Drizzle ORM Domain Persistence (`src/db/schema/spot_marketplace.ts`)**:
   - `spot_rate_requests`: Core RFQ entity with origin/destination UN/LOCODEs, transport mode, equipment code, cargo specifications, departure windows, target budget, and expiration timestamps.
   - `spot_carrier_bids`: Carrier submissions capturing total buy rate, tripartite currency values, itemized surcharges, transit time hours, and carrier score snapshot.
   - `dynamic_fuel_indexes`: Sovereign reference table tracking benchmark bunker and fuel prices (VLSFO, MGO, US Gulf Coast Diesel, EU Brent).
   - `spot_rate_surcharges`: Detailed surcharge lines mapping to canonical 25-code charge categories with typed JSON dynamic formulas.

3. **Fastify Commercial REST Service & Routes (`src/routes/commercial/spot-marketplace.routes.ts`)**:
   - `POST /api/spot-marketplace/rfq` — Publishes a new spot rate request with bidding window.
   - `GET /api/spot-marketplace/rfq` — Lists active and archived RFQs filtered by station context and status.
   - `POST /api/spot-marketplace/rfq/:id/bid` — Records carrier bid submissions.
   - `POST /api/spot-marketplace/rfq/:id/award` — Atomically locks the winning bid, clones the quote into `bookings`/`shipments`, and generates financial accruals in `financial_job_costing`.
   - `POST /api/spot-marketplace/calculate-instant` — Resolves instantaneous spot price and surcharge breakdown for a lane.
   - `GET /api/spot-marketplace/fuel-indexes` — Queries active fuel index values.

4. **Modular Frontend Cockpit (`packages/frontend/src/components/SpotMarketplace/`)**:
   - `Tab/SpotRequestsList.tsx`: Visual dashboard displaying active RFQ cards, live countdown timers, received bids, and one-click award action.
   - `Tab/SpotCalculator.tsx`: Interactive spot rate estimator with instant margin gauges and surcharge waterfalls.
   - `Modal/CreateRfqModal.tsx` & `Modal/SubmitBidModal.tsx`: Accessible, Zero-`innerHTML` modal dialogs for publishing RFQs and submitting carrier bids.

## Consequences

### Positive
- **Instantaneous Commercial Agility**: Reduces quotation turnaround from days to seconds with algorithmic instant pricing and structured carrier bidding.
- **Protected Profit Margins**: Automated guardrails prevent booking spot cargo below acceptable margin thresholds.
- **Accurate Financial Accruals**: Immediate atomic cloning to `financial_job_costing` ensures full AP/AR visibility before vessel departure.
- **Zero-Cost Sovereign Infrastructure**: Fully self-contained on SQLite WAL and Fastify with $0.00 external SaaS dependencies.

### Compliance & Security
- **AGENTS.md Alignment**: Strict TypeScript mode, zero `any`, Zero-innerHTML DOM safety, and ADR 0020 file size limits (<500 lines per component).
- **Multitenancy & Station Isolation**: All requests and bids are strictly scoped to `organizationId` and active `stationCode`.
- **Referential Integrity**: All monetary values stored with 4-decimal fixed-point precision and tripartite currency snapshots.
