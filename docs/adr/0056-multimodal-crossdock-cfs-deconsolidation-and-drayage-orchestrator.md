# ADR 0056: Multimodal Cross-Dock Cross-Border CFS Deconsolidation & Drayage Hub Orchestrator

## Status
Accepted (Phase 14 / T-84)

## Context
International containerized logistics involves multi-tier consolidation hierarchies where Full Container Load (FCL) import ocean boxes, intermodal rail cars, or consolidated cross-border trailers arrive at maritime ports and inland border gateways (e.g. US/MX Laredo, US/CA Detroit, Port of Rotterdam, Port of Los Angeles/Long Beach). 

Upon arrival, Container Freight Stations (CFS) and Cross-Dock facilities must rapidly orchestrate:
1. **Container Stripping & House Bill Deconsolidation**: Master Bill of Lading (MBL) containers contain multiple individual Less-than-Container Load (LCL) House Bills of Lading (HBL). Stripping must verify piece counts, package integrity, and Over, Short & Damaged (OS&D) exceptions against electronic advance manifests (U.S. CBP Automated Manifest System - AMS 19 CFR § 4.7a, CBSA Advance Commercial Information - ACI eManifest).
2. **Dynamic Inbound-to-Outbound Cross-Dock Staging**: In fast-turnaround cross-docking, inventory dwell time must be minimized (<4-8 hours). Freight stripped at inbound dock doors must be dynamically sorted directly into outbound doors and assigned to pre-allocated linehaul trailers, regional delivery drayage hauls, or bonded customs warehouses without long-term pallet racking.
3. **Port Terminal Drayage & Appointment Scheduling**: Demurrage clocks tick aggressively (often only 4-5 free calendar days post-vessel discharge). Drayage motor carriers must coordinate dual-mission gate runs (inbound loaded box pick-up + empty return or outbound loaded drop-off) aligned with marine terminal appointment systems (e.g. eModal, PierPass, TermPoint).
4. **Customs Hold Propagation & Bonded Transit (IT/T&E)**: Individual HBLs under customs hold (e.g., CBP 1H/2H holds, intensive physical examination, or phytosanitary inspections) must freeze cargo movement at the pallet/piece level while allowing customs-cleared portions of the container to cross-dock and depart on outbound runs.
5. **Sovereign Zero-SaaS Mandate**: According to the Atlas Logistics Architecture Guidelines (AGENTS.md), this cross-dock and CFS orchestrator must operate autonomously on-premise without third-party WMS SaaS subscriptions, maintaining deterministic execution in TypeScript and SQLite WAL.

## Decision
We implement the **Multimodal Cross-Dock Cross-Border CFS Deconsolidation & Drayage Hub Orchestrator** directly within Atlas Logistics:

1. **Sovereign Cross-Dock & CFS Deconsolidation Pure Engine (`src/scm/engines/crossdock-cfs-deconsolidation.engine.ts`)**:
   - Stripping and HBL manifest reconciliation: validates received package counts, gross weight, and volume ($m^3$) against MBL manifests and flags OS&D variances.
   - Dynamic Cross-Dock Door Assignment: optimizes inbound container stripping doors (Dock In 1-12) to outbound trailer staging doors (Dock Out 1-24) based on final destination postal codes, carrier delivery route schedules, and pallet cube utilization.
   - Customs Hold Propagation Matrix: isolates individual bonded HBLs requiring in-bond transit (Immediate Transportation - IT 61, Transportation & Exportation - T&E 62) or physical examination, preventing unauthorized domestic gate release.
   - Drayage Dual-Mission Round-Trip Optimizer: calculates optimal drayage moves between marine/rail terminals and the CFS hub, minimizing bobtail runs, waiting time, and terminal gate fee surcharges.
2. **Fastify REST API Routes (`src/modules/operations/crossdock-cfs.routes.ts`)**:
   - `GET /api/operations/crossdock-cfs/health` — Verifies engine operational readiness and CFS compliance capabilities.
   - `POST /api/operations/crossdock-cfs/plan-deconsolidation` — Orchestrates stripping, HBL sorting, and outbound cross-dock door assignments.
   - `POST /api/operations/crossdock-cfs/optimize-drayage-mission` — Optimizes terminal drayage dispatch appointments and dual-transaction runs.
   - `POST /api/operations/crossdock-cfs/generate-stripping-tally` — Produces cryptographically sealed Stripping Tally Sheets and OS&D inspection manifests.
3. **Interactive Frontend Operations Tab (`packages/frontend/src/components/Warehouse/Tab/CrossDockCfsOrchestrator.tsx`)**:
   - Visual Cross-Dock Dock Door Matrix: inbound container unloading bays paired with outbound truck bays.
   - HBL Deconsolidation Ledger: live status tracking per LCL consignment with customs clearance flags, OS&D tagging, and destination routing.
   - Drayage Dispatch & Appointment Scheduler: dual-mission turn-around planner with terminal demurrage clock-stopping monitors.

## Consequences

### Positive
- **Rapid CFS Turnaround**: Reduces container dwell time from days to under 6 hours, eliminating port demurrage and equipment detention accruals.
- **Granular Customs Control**: Prevents inadvertent release of uncleared cargo through automated HBL-level hold propagation.
- **Dual-Mission Drayage Efficiency**: Maximizes truck turnaround and driver hours-of-service (HOS) utilization while avoiding empty bobtail miles.
- **Sovereign $0.00 Cost**: Zero dependency on paid external WMS or yard management SaaS platforms.

### Compliance & Security
- **Strict AGENTS.md Guardrails**: Deterministic $O(N)$ text parsing, Zero-innerHTML DOM safety, and ADR 0020 file size limits (<1,000 lines).
- **Auditability**: Generates standardized, immutable stripping tally records with SHA-256 seals for claims settlement and carrier liability defense under CMR/Hague-Visby.
