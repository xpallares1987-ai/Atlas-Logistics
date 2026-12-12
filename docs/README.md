# 📚 Atlas Logistics — Technical Documentation Hub

The central hub for software architecture, domain specifications, operational runbooks, and engineering guides for **Atlas Logistics**.

Structured strictly according to the 4 quadrants of the **Diátaxis Documentation Framework** (*Tutorials, How-To Guides, Technical Reference, and Architecture & Explanation*).

> [!NOTE]
> **Root Directory Hygiene**: The repository root contains only six canonical documentation files (`README.md`, `AGENTS.md`, `CONTRIBUTING.md`, `SECURITY.md`, `CHANGELOG.md`, `CODE_OF_CONDUCT.md`); operational and tool configuration files remain at the root where required.

---

## 🗂️ Documentation Hub Directory Layout

```text
docs/
├── README.md                  # Master documentation index and navigation hub
├── architecture/              # [Explanation] SCM domain aggregates, outbox runtime, event blueprints
├── adr/                       # [Decisions] Architectural Decision Records (0001 through 0078; 77 accepted)
├── setup-guides/              # [How-To Guides] Development, container verification, DDL migrations, security
├── runbooks/                  # [Runbooks] Operational procedures, branch governance, incident response
├── deployment/                # [How-To Guides] Production deployment, Docker Compose, runner matrices
│   └── docker/                # Multi-profile container configurations
├── api/                       # [Reference] API reference and Fastify endpoint contracts
├── reference/                 # [Reference] Schema inventories, DDL exports, project structure, audit closures
├── superpowers/               # [Traceability] Domain design specifications and execution plans
│   ├── specs/                 # Architectural design specifications
│   └── plans/                 # Step-by-step phased execution plans
└── reports/                   # [Historical] Audit scorecards, technical packages, and archived reviews
    └── archive/               # Legacy checklists, audit logs, and diagnostic reports
```

---

## 🧭 Navigation by Diátaxis Quadrants

### 1. 🎓 Tutorials (*Learning-Oriented*)
- [**Local Development & Quick-Start Guide**](setup-guides/development-guide.md) — Walkthrough for environment initialization with `pnpm`, `.env.local` configuration, Fastify backend and Vite frontend startup, and test execution.
- [**Database Migration & Seeding Tutorial**](setup-guides/database-migration-workflow.md) — Guide to generating, inspecting, and executing SQLite migrations with Drizzle ORM and verifying referential integrity.

---

### 2. 🛠️ How-To Guides & Runbooks (*Task- & Problem-Oriented*)
- [**Container Provenance Verification (SLSA v1.0)**](setup-guides/container-provenance-verification.md) — Cryptographic verification of published GHCR container images (`atlas-frontend`, `atlas-backend`, `atlas-worker`) using `gh attestation verify` with `--repo` and `--signer-workflow`.
- [**Docker & Multi-Container Infrastructure**](setup-guides/docker-setup.md) — Execution profiles (default, observability, worker), CI caching strategies, and Compose orchestration.
- [**Station Context & Navigation Cockpit Guide**](setup-guides/station-context-cockpit-guide.md) — Managing multi-station operational switches, role-based station filtering, and live SQLite persistence.
- [**GitHub Branch Protection & Ruleset Governance**](runbooks/github-branch-governance.md) — Branch rulesets, mandatory CI status checks, and administrative bypass procedures.
- [**Comprehensive Observability & Monitoring**](setup-guides/observability-monitoring.md) — Prometheus metrics (`/metrics`), Grafana dashboards, structured Pino logs, and telemetry benchmarking.
- [**Troubleshooting & Preventative Maintenance**](setup-guides/troubleshooting-maintenance.md) — Port freeing on Windows, SQLite WAL lock resolution, and background daemon hygiene.
- [**Security, Backup & Leak Prevention Policy**](setup-guides/security-backup-policy.md) — Pre-commit leak scanning, secrets rotation, and SQLite online backup routines.
- [**Production Deployment Handbook**](deployment/DEPLOYMENT_HANDBOOK.md) — Production Compose rollout, load testing, and operational verification.
- [**GitHub Pages SPA Continuous Deployment Guide**](deployment/pages-spa-deployment.md) — Gated production deployment, ephemeral PR preview environments, and SPA client routing 404 fallback.
- [**Public Backend via Tailscale Funnel**](runbooks/public-backend-tailscale-funnel.md) — Zero-cost HTTPS exposure of the workstation backend for the Vercel SPA (Funnel, CORS, cross-site session cookie, logon task).
- [**SQLite WAL Disaster Recovery & Rollback Runbook**](runbooks/DISASTER_RECOVERY.md) — Online `VACUUM INTO` snapshot recovery, corruption remediation, and emergency rollback procedures.
- [**GitHub Secrets & CI/CD Pipeline Setup Guide**](setup-guides/GITHUB_SETUP.md) — Encrypted repository secrets, container registries, and workflow configuration.

---

### 3. 📖 Technical Reference (*Information-Oriented*)
- [**SCM Architecture Blueprint v1**](architecture/SCM_ARCHITECTURE_BLUEPRINT_V1.md) — Complete inventory of 25 Bounded Contexts, Outbox event contracts, and reactive projection engines.
- [**SCM Logical Model SQLite Design**](architecture/SCM_LOGICAL_MODEL_V1_SQLITE_DESIGN.md) — Relational table schemas, foreign key cascade policies, and index layout.
- [**Database Schema Inventory & Relational Map**](reference/database-schema-full-inventory-and-relational-map.md) — Full relational map of all domain tables across SQLite schema modules.
- [**Authoritative Dev DDL Export**](reference/dev-database-schema-ddl-export.sql) — Clean DDL export snapshot of the active development database schema.
- [**Project Structure & Module Layout**](reference/PROJECT_STRUCTURE.md) — Monorepo workspace hierarchy, package contracts, and directory conventions.
- [**Docker & Monorepo Build Optimization Reference**](reference/BUILD_OPTIMIZATION.md) — Multi-stage BuildKit caching, layer ordering, and bundle optimization benchmarks.
- [**Improvement Plan Traceability Matrix & Dependency Graph (P0–P2)**](reference/improvement-plan-traceability-matrix.md) — Complete P0.1–P2.5 verification matrix, monorepo package dependency graph, bounded context maturity table, and performance budgets.
- [**Technical Audit Executive Closure**](reference/technical-audit-executive-closure-2026-11-14.md) — Authoritative audit scorecard, risk closure verification, and platform maturity summary.
- **Regulatory & Domain Standards**:
  - *FMC 46 CFR Part 541*: Mandatory demurrage/detention billing rules and legal dispute parameters.
  - *DCSA 2026 Standards*: Cut-off milestone events, Shipping Instructions (SI), and Verified Gross Mass (VGM).
  - *SAT CFDI 4.0 / Carta Porte 3.1*: Mexican digital tax receipt stamping and IdCCP cargo transport attributes.
  - *UNCITRAL MLETR*: Decentralized cryptographic endorsements for electronic Bills of Lading.

---

### 4. 🏛️ Architecture & Architectural Decision Records (*Understanding-Oriented*)
- [**Joint Platform & Skills Improvement Plan (Terminal A + Terminal B)**](architecture/atlas-joint-improvement-plan.md) — Empirical baseline audit, closed P0 security/hygiene remediations (`T-3`/`T-4`), and phased P1–P2 roadmap for backend OpenAPI/type safety, RBAC enforcement, and 72 `atlas-*` skills alignment.
- [**SCM Platform Architecture**](architecture/SCM_PLATFORM_ARCHITECTURE.md) — Domain aggregates, Transactional Outbox pattern, DAG cycle validation, and CQRS BFF projections.
- [**EU CBAM Definitive Regime Architecture Specification**](architecture/CBAM_DEFINITIVE_REGIME_SPEC.md) — Regulation (EU) 2023/956, EEX EUA auction benchmarking, FIFO certificate accounting, Article 8 accredited verifier non-repudiation seals, and ISO 20022 `pain.001` financial settlement.
- [**FuelEU Maritime & EU ETS Architecture Specification**](architecture/FUELEU_MARITIME_SPEC.md) — Regulation (EU) 2023/1805 Well-to-Wake (WtW) greenhouse gas intensity modeling, Compliance Balance (CB), Fleet Pooling (Art. 21), and Onshore Power Supply (OPS).
- [**Trade Finance & SWIFT ISO 20022 Architecture Specification**](architecture/TRADE_FINANCE_ISO20022_SPEC.md) — Institutional ISO 20022 messaging (`pain.001`, `camt.053`, `pacs.008`), UNCITRAL MLETR electronic Bill of Lading (eBL) transfer chains, and UCP 600 discrepancy auditing.
- [**Enterprise Evolution Plan**](architecture/enterprise_evolution_plan.md) — Strategic roadmap for scaling freight forwarding domains and external integrations.
- [**Comprehensive System Architecture**](architecture/ARCHITECTURE.md) — Monorepo micro-frontends, Fastify backend architecture, and data isolation.

#### 📋 Consolidated Architectural Decision Records Catalog (ADR 0001 – ADR 0081)

| ADR | Title | Status | Date | Domain / Bounded Context | Notes / Scope |
| :--- | :--- | :--- | :--- | :--- | :--- |
| [**0001**](adr/0001-standardization-on-pnpm.md) | Standardization on pnpm | `Accepted` | 2026-10-15 | Monorepo / Tooling | Workspace dependency management & strict symlink isolation |
| [**0002**](adr/0002-independent-hybrid-architecture.md) | Independent Hybrid Architecture | `Accepted` | 2026-10-18 | System Architecture | Decoupled hybrid micro-frontend & modular backend |
| [**0003**](adr/0003-transition-to-internal-monorepo-workspace.md) | Transition to Internal Monorepo Workspace | `Accepted` | 2026-10-20 | Workspace Management | Consolidated multi-package Turborepo workspace |
| [**0004**](adr/0004-zero-cost-local-architecture.md) | Zero-Cost Local Architecture | `Accepted` | 2026-10-22 | Infrastructure / Persistence | Standardized on embedded SQLite & local zero-cloud runtime |
| [**0005**](adr/0005-fastify-websockets-for-realtime.md) | Fastify WebSockets for Realtime Telemetry | `Accepted` | 2026-10-24 | Communications / IoT | High-throughput native WebSocket streaming for cargo telemetry |
| [**0006**](adr/0006-bullmq-for-background-jobs.md) | BullMQ for Background Job Orchestration | `Accepted` | 2026-10-26 | Async Processing | Redis-backed queues with transparent in-memory fallback |
| [**0007**](adr/0007-micro-frontends-for-scale.md) | Micro-Frontends for Scale | `Accepted` | 2026-10-28 | Frontend Architecture | Dynamic Module Federation across specialized domain apps |
| [**0008**](adr/0008-scm-sqlite-cqrs-workflow-engine.md) | SCM Embedded SQLite, Outbox & CQRS BFF | `Accepted` | 2026-10-30 | SCM Core / Kernel | Domain Outbox pattern, DAG cycle checks & CQRS read models |
| [**0009**](adr/0009-sqlite-wal-mandatory-foreign-keys.md) | SQLite WAL Mode & Mandatory Foreign Keys | `Accepted` | 2026-11-01 | Database Governance | Strict `PRAGMA foreign_keys = ON;` and WAL concurrency |
| [**0010**](adr/0010-zero-mock-live-persistence-standard.md) | Zero-Mock Live Enterprise Data Standard | `Accepted` | 2026-11-03 | Frontend / Integration | Elimination of mock buttons; 100% live Fastify/Drizzle queries |
| [**0011**](adr/0011-webcrypto-sat-efirma-and-mletr-blockchain.md) | WebCrypto SAT e-Firma & MLETR Ledger | `Accepted` | 2026-11-05 | Customs / Trade Finance | Native client-side PKI e-Firma signing & MLETR e-BL registry |
| [**0012**](adr/0012-dcsa-booking-and-fmc-demurrage-resolution.md) | DCSA Ocean Booking & FMC Part 541 Resolution | `Accepted` | 2026-11-07 | Maritime / Billing | DCSA milestone state machines & FMC demurrage audit rules |
| [**0013**](adr/0013-gemini-free-tier-on-demand-gateway-and-env-unification.md) | Gemini Free-Tier On-Demand Gateway | `Accepted` | 2026-11-08 | AI / Platform Integration | Zero-cost local Gemini free-tier gateway & unified `.env` |
| [**0014**](adr/0014-rate-comparer-port-drayage-booking-dispatch.md) | Rate Comparer Port Drayage Dispatch | `Accepted` | 2026-11-09 | Freight Rating / Dispatch | Drayage rate engine integration & instant dispatch command |
| [**0015**](adr/0015-production-release-v1.0.0-ci-cd-governance.md) | Production Release v1.0.0 CI/CD Governance | `Accepted` | 2026-11-10 | CI/CD & Security | Release automation, signed commits & multi-stage Docker builds |
| [**0016**](adr/0016-b2b-edi-dcsa-ebl-iata-one-record.md) | B2B EDI, DCSA eBL & IATA ONE Record | `Accepted` | 2026-11-11 | Interoperability / EDI | Multi-standard EDI parser (EDIFACT/X12) & ONE Record JSON-LD |
| [**0017**](adr/0017-fueleu-maritime-ets-carbon-insetting.md) | FuelEU Maritime, EU ETS & Carbon Insetting | `Accepted` | 2026-11-11 | Decarbonization / ESG | FuelEU WtW greenhouse compliance balance & Green BAF pricing |
| [**0018**](adr/0018-repository-hygiene-architectural-simplification-modular-refactoring.md) | Repository Hygiene & Modular Refactoring | `Accepted` | 2026-11-11 | Code Quality / Hygiene | Root file hygiene, Diátaxis quadrant enforcement & cleanup |
| [**0019**](adr/0019-booking-management-modular-decomposition.md) | Booking Management Modular Decomposition | `Accepted` | 2026-11-12 | Frontend Refactoring | Atomic separation of booking wizard tabs, drawers, and state |
| [**0020**](adr/0020-frontend-modular-decomposition-and-file-size-guardrails.md) | Frontend Modularity & File Size Limits | `Accepted` | 2026-11-12 | Frontend Quality | Mandatory <1,000 line limit per page module (`check:file-sizes`) |
| [**0021**](adr/0021-external-data-governance-and-licensing.md) | External Data Governance & Licensing | `Accepted` | 2026-11-13 | Data Governance / UNLOCODE| Lean 3-table model, memory Trie cache & document GC |
| [**0022**](adr/0022-enterprise-freight-forwarding-organization-schema-and-governance.md) | Forwarding Organization Schema & Governance | `Accepted` | 2026-11-13 | Master Data / Organization| Forwarding station hierarchy, station RBAC & active context |
| [**0023**](adr/0023-native-web-crypto-session-migration.md) | Native Web Crypto Session & Scrypt Auth | `Accepted` | 2026-11-15 | Security / Authentication | Native Web Crypto session engine replacing deprecated Lucia/Oslo |
| [**0024**](adr/0024-github-pages-spa-continuous-deployment.md) | GitHub Pages SPA Continuous Deployment & PR Previews | `Accepted` | 2026-11-15 | CI/CD & Deployment | Gated deployment, ephemeral PR previews & SPA 404 fallback |
| [**0025**](adr/0025-commercial-pricing-tariff-engine-and-gl-sync.md) | Commercial Pricing, Tariff Engine & GL Sync | `Accepted` | 2026-11-18 | Commercial / Finance | Dynamic formula surcharges, penny-perfect CW prorating & SAP/NetSuite GL outbox sync |
| [**0026**](adr/0026-equipment-control-and-demurrage-engine.md) | Equipment Control & Demurrage Engine | `Accepted` | 2026-11-18 | Equipment / Operations | Decoupled equipment lifecycle state machine, D&D clock engine, idempotent daily accruals & SOLAS VGM |
| [**0027**](adr/0027-carrier-integrations-ocean-schedules-ebl-lifecycle.md) | Carrier Integrations, Ocean Schedules & eBL Lifecycle | `Accepted` | 2026-11-19 | Carrier Integration / Gateways | Master carrier schedules & rotations, outbox EDI 301/DCSA dispatch, M365 DLQ alert & UNCITRAL MLETR eBL ledger |
| [**0028**](adr/0028-customs-brokerage-dua-mrn-disbursements-and-cbam-compliance.md) | Customs Brokerage, DUA/MRN, Disbursements & CBAM | `Accepted` | 2026-11-19 | Customs / Compliance / ESG | 18-char MRN validation, 1:N shipment grouping, zero-markup suplidos, T1 guarantees & EU CBAM transitional XML |
| [**0029**](adr/0029-air-cargo-messaging-cass-and-agent-network-clearing.md) | Air Cargo Messaging, CASS & Agent Clearing | `Accepted` | 2026-11-19 | Air Freight / Clearing | IATA Res 600a Mod-7, TACT weight, Cargo-IMP FWB/FHL/FSU, CASS reconciliation & partner clearing ledger |
| [**0030**](adr/0030-logistics-entity-taxonomy-and-unece-standards-integration.md) | 25-Code Logistics Taxonomy & UNECE / UN/CEFACT Standards | `Accepted` | 2026-11-19 | Master Data / UNECE / EDI | Strict 25-code taxonomy, Noatum real-world master data, UN/LOCODE 2022-2 (115,841), UN/EDIFACT (212), UN/CEFACT XML (CII/MMT-RDM) & STAT__40-TRTRANS |
| [**0031**](adr/0031-sovereign-native-identity-and-authentication-engine.md) | Sovereign Native Identity, WebAuthn Passkeys & GDPR At-Rest Encryption | `Accepted` | 2026-11-21 | Security / RGPD / Identity | Zero-SaaS self-hosted identity, FIDO2/WebAuthn Passkeys, TOTP MFA, AES-256-GCM PII encryption & HttpOnly session isolation |
| [**0032**](adr/0032-supply-chain-purchase-order-and-booking-allocation-engine.md) | Supply Chain PO Management & Booking Allocation Engine | `Accepted` | 2026-11-21 | SCM / FMS / Production | Commercial PO headers, granular SKU line items, factory milestones, split shipments & pure domain booking allocation engine |
| [**0033**](adr/0033-supply-chain-visibility-and-predictive-milestone-tracking.md) | Supply Chain Visibility & Predictive Milestone Tracking Engine | `Accepted` | 2026-11-22 | SCM / Visibility / Control Tower | CQRS visibility ledger, deterministic delay math, contextual AI mitigation & transactional outbox |
| [**0034**](adr/0034-carrier-track-and-trace-async-ingestion-and-predictive-resolution.md) | Carrier Track & Trace Async Ingestion & Predictive Resolution | `Accepted` | 2026-11-22 | SCM / Carrier Gateways / Telemetry | Multi-modal normalization (DCSA/FSU/AIS), 2-tier SQLite WAL buffer (<25ms), multi-key resolver & exception auto-resolution |
| [**0035**](adr/0035-b2b-customer-and-vendor-portal-architecture.md) | Zero-Trust Customer & Vendor Portal Experience & CQRS Projections | `Accepted` | 2026-11-23 | SCM / External Portals / Zero-Trust | Segregated /portal/ routes, read-only CQRS projections, financial masking, factory milestones & Magic Tokens |
| [**0036**](adr/0036-autonomous-disruption-resolution-and-automated-rerouting-engine.md) | Autonomous Disruption Resolution & Automated Rerouting Engine | `Accepted` | 2026-11-23 | SCM / Carrier Operations / Optimization | Deterministic candidate plans, autonomous policy thresholds, GLEC carbon delta, atomic rerouting legs & execution logs |
| [**0037**](adr/0037-sqlite-wal-concurrency-and-monorepo-invariants.md) | SQLite WAL Concurrency, Monorepo Boundaries & Zero-Cost Architecture | `Accepted` | 2026-11-23 | Architecture / Concurrency / Governance | SQLite WAL multi-station concurrency benchmark, pure SCM engine isolation, zero paid SaaS mandate & $0.00 infrastructure |
| [**0038**](adr/0038-customs-mtls-and-regulatory-filing-gateway.md) | Sovereign Customs Authority Gateway & mTLS XML/SOAP Filing Engine | `Accepted` | 2026-11-23 | Customs / Security / EDI | Direct mTLS, X.509 PKI certificates, dual SOAP/REST customs gateways (AEAT, ATLAS, DELTA, NCTS P5, HMRC CDS) & CUSRES ledger |
| [**0039**](adr/0039-hybrid-persistence-and-crdt-synchronization.md) | Distributed Hybrid Persistence & CRDT Multi-Station Synchronization Engine | `Accepted` | 2026-11-23 | Distributed Systems / CRDT / Architecture | Abstract database adapter, state-based CRDTs, logical vector clocks, regulatory hold precedence invariant & zero cloud fees |
| [**0040**](adr/0040-financial-settlement-automated-clearing-and-outbox-event-bus.md) | Autonomous Financial Settlement, Automated Clearing & Outbox Event Bus | `Accepted` | 2026-11-23 | Financial / Intercompany Clearing / Outbox | Scaled-integer micro-cents, multi-currency bilateral netting, automated IATA CASS reconciliation & transactional outbox |
| [**0041**](adr/0041-intelligent-document-processing-and-ruggedized-wms.md) | Intelligent Document Processing (IDP) & Ruggedized Mobile WMS Architecture | `Accepted` | 2026-11-23 | WMS / Mobile / Hardware Scanners / IDP | Rugged Zebra Android UI, >=48px glove touch targets, hardware barcode wedge listeners, cross-docking & wave picking |
| [**0042**](adr/0042-maritime-decarbonization-and-cbam-financial-ledger.md) | Maritime Decarbonization, CBAM Financial Ledger & ISO 20022 Settlement | `Accepted` | 2026-11-23 | Maritime Decarbonization / ESG / ISO 20022 | FuelEU Maritime compliance balance, CBAM definitive registry & EEX auction pricing, ISO 20022 pain.001/camt.053 settlement |
| [**0043**](adr/0043-eu-ets-union-registry-surrender-gateway-and-allowance-ledger.md) | EU ETS Maritime Union Registry Surrender Gateway & Allowance Ledger | `Accepted` | 2026-11-28 | Maritime Decarbonization / EU ETS / Compliance | Directive (EU) 2023/959 MOHA account ledger, Delegated Reg 2019/1122 XML generation, URTI reference generator & pre-flight voyage verification |
| [**0044**](adr/0044-ncts-phase-5-transit-gateway-and-guarantee-ledger.md) | Sovereign NCTS Phase 5 Transit Gateway & Comprehensive Guarantee Ledger | `Accepted` | 2026-11-29 | Customs / NCTS / Common Transit | UCC & CTC T1/T2 transit operations, DTI XML envelope generator (CC015C/CC007A/CC029C/CC025A), MRN destination presentation & customs guarantee balance ledger |
| [**0045**](adr/0045-freight-invoice-ocr-extraction-and-3way-match-reconciler.md) | Freight Invoice OCR Extraction, Line-Item Normalization & 3-Way Match Reconciler | `Accepted` | 2026-11-29 | Finance / Accounts Payable / 3-Way Match | Layout-aware invoice OCR, 25-code charge normalization, 3-way reconciliation (Quote vs Demurrage vs Invoice) & discrepancy isolation |
| [**0046**](adr/0046-intermodal-rail-and-barge-corridor-dispatch-engine.md) | Intermodal Rail & Barge Corridor Dispatch & Capacity Allocation Engine | `Accepted` | 2026-11-29 | Intermodal / Rail / Inland Waterway / ESG | Multi-modal route evaluation (Road vs Rail vs Barge), GLEC Scope 3 carbon calculator, river gauge draught restrictions & terminal slot dispatch |
| [**0047**](adr/0047-dcsa-ebl-title-transfer-and-decentralized-trust-engine.md) | DCSA Electronic Bill of Lading (eBL) Title Transfer & Decentralized Trust Engine | `Accepted` | 2026-11-29 | DCSA / eBL / MLETR / Smart Contracts | DCSA eBL v3.0 state machine, UNCITRAL MLETR hash-linked endorsement chains, W3C DIDs & zero-cost cryptographic title verification |
| [**0048**](adr/0048-iata-cargo-xml-gateway-and-cass-billing-settlement-engine.md) | IATA Cargo-XML Gateway & CASS Billing Settlement Engine | `Accepted` | 2026-11-29 | Air Freight / Cargo-XML / CASS / Finance | IATA Res 670 Cargo-XML (XFWB/XFHL/XFSU), Modulo-7 AWB check-digit rules, automated CASS 3-way variance reconciler & billing settlement |
| [**0049**](adr/0049-cold-chain-telemetry-iot-and-temperature-excursion-auto-claims-engine.md) | Cold Chain Telemetry IoT & Temperature Excursion Auto-Claims Engine | `Accepted` | 2026-11-29 | Cold Chain / IoT / Arrhenius MKT / Claims | EN 12830 datalogger ingestion, Arrhenius Mean Kinetic Temperature (MKT) degradation math, EU GDP release verdicts & automated cargo damage insurance claims |
| [**0050**](adr/0050-dangerous-goods-adr-imdg-iata-segregation-and-auto-stowage-checker.md) | Dangerous Goods (ADR / IMDG / IATA DGR) Segregation & Auto-Stowage Checker | `Accepted` | 2026-11-29 | Dangerous Goods / IMDG / ADR / IATA DGR | IMO IMDG 7.2.4 segregation table, vessel Stowage Categories A-E, ADR 1.1.3.6 1,000-point exemption & IATA CAO validation |
| [**0051**](adr/0051-fmc-ocean-demurrage-and-detention-dispute-arbitrator.md) | FMC Ocean Demurrage & Detention Dispute Arbitrator | `Accepted` | 2026-11-29 | Maritime / FMC / OSRA-22 / Demurrage | 13 mandatory statutory invoice elements (46 CFR § 541), 30-day issuance rule, terminal clock-stopping ingestion & FMC Part 502 dispute packet generation |
| [**0052**](adr/0052-autonomous-customs-valuation-and-transfer-pricing-reconciler.md) | Autonomous Customs Valuation & Transfer Pricing Reconciler | `Accepted` | 2026-11-30 | Customs / WTO Valuation / OECD Transfer Pricing | WTO Valuation hierarchy (Articles 1–7), Article 8 additions (assists, royalties, commissions), and OECD APA year-end transfer pricing true-up duty reconciliation |
| [**0053**](adr/0053-carrier-demurrage-and-detention-invoice-ocr-and-discrepancy-auditor.md) | Automated Carrier Demurrage & Detention Invoice OCR & Discrepancy Auditor | `Accepted` | 2026-11-30 | Maritime / Demurrage / OCR / OSRA-22 | Multi-container OCR parsing, terminal gate telemetry cross-referencing, clock-stopping overcharge detection, and automated carrier dispute generation |
| [**0054**](adr/0054-autonomous-multimodal-ftz-inventory-and-inverted-tariff-optimizer.md) | Autonomous Multimodal FTZ Inventory & Inverted Tariff Optimizer | `Accepted` | 2026-11-30 | Customs / FTZ / Trade Compliance | 19 CFR Part 146 status tracking (PF/NPF/D/ZR), BOM inverted tariff relief, scrap/waste elimination, duty deferral NPV, and MPF weekly entry consolidation |
| [**0055**](adr/0055-autonomous-multimodal-carbon-insetting-glec-engine.md) | Autonomous Multimodal Carbon Insetting & Scope 3 GLEC Framework Engine | `Accepted` | 2026-11-30 | Sustainability / Scope 3 / GLEC v3 / Insetting | GLEC Framework v3.0 & ISO 14083 WTW/WTT/TTW GHG accounting, biofuel insetting (HVO100, SAF, bio-LNG), Smart Freight Centre book-and-claim ledger & cryptographically sealed retirement certificates |
| [**0056**](adr/0056-multimodal-crossdock-cfs-deconsolidation-and-drayage-orchestrator.md) | Multimodal Cross-Dock Cross-Border CFS Deconsolidation & Drayage Hub Orchestrator | `Accepted` | 2026-11-30 | CFS / Cross-Dock / Drayage / Manifest Splitting | Fast-turnaround cross-dock planning (<6h), AMS/ACI electronic manifest house bill stripping, OS&D reconciliation, bonded customs hold propagation & terminal drayage dual-mission dispatch |
| [**0057**](adr/0057-autonomous-multimodal-freight-marketplace-and-dynamic-spot-surcharges.md) | Autonomous Multimodal Freight Marketplace, Spot Bidding & Dynamic Surcharges Engine | `Accepted` | 2026-11-30 | Commercial / Spot Pricing / Reverse Auction / Surcharges | Pure calculation engine (decimal precision), dynamic layered surcharges (BAF/PSS/THC), weighted reverse auction bid scoring, margin guardrails, and atomic booking conversion |
| [**0058**](adr/0058-b2b-edi-310-315-214-gateway-and-discrepancy-reconciliation.md) | B2B EDI 310/315/214 Ocean & Motor Carrier Status Gateway & Automated Discrepancy Reconciliation | `Accepted` | 2026-11-30 | EDI / X12 / 310 / 315 / 214 / Reconciliation | Ingestion of 315/214 operational milestones, dual-threshold invoice tolerance (<=1% or <=$25), 25-code charge mapping, and automated billing dispute isolation |
| [**0059**](adr/0059-autonomous-customs-post-clearance-audit-and-penalty-mitigation-engine.md) | Autonomous Customs Post-Clearance Audit (PCA) & Statutory Penalty Mitigation Engine | `Accepted` | 2026-11-30 | Customs / Compliance / PCA / 19 USC 1592 | Tariff misclassification, WTO valuation assist omission, origin rules, 19 U.S.C. § 1592 & UCC Art. 42 statutory penalty formulas, and Prior Disclosure mitigation savings |
| [**0060**](adr/0060-autonomous-bonded-cfs-in-bond-transit-and-form-7512-engine.md) | Autonomous Bonded CFS In-Bond Transit & Form 7512 / IT / T&E Auto-Generation Engine | `Accepted` | 2026-11-30 | Customs / In-Bond / 19 CFR 18 / Form 7512 | Immediate Transportation (IT 61), T&E 62, IE 63, electronic CBP Form 7512 CAMIR generation, 30-day/15-day transit clocks, and custodial bond ledger |
| [**0061**](adr/0061-autonomous-inland-waterway-barge-draught-and-gauge-dispatcher.md) | Autonomous Inland Waterway Barge Draught & River Gauge Congestion Dispatcher (Rhine/Danube Corridor) | `Accepted` | 2026-11-30 | Intermodal / Inland Barge / Rhine Corridor / KWZ | Dynamic river gauge (Pegel Kaub, Duisburg-Ruhrort), fairway depth, under-keel clearance (UKC), low-water surcharge (KWZ) tiers, and automated rail modal diversion |
| [**0062**](adr/0062-autonomous-port-call-optimization-and-jit-vessel-arrival-engine.md) | Autonomous Port Call Optimization & Just-In-Time (JIT) Vessel Arrival Engine | `Accepted` | 2026-11-30 | Maritime / Port Call / DCSA / JIT / IMO MEPC | DCSA Port Call 2.0 milestone validation, cubic propulsion speed reduction math, anchorage idling elimination, and CO2 / EU ETS surrender savings |
| [**0063**](adr/0063-autonomous-reefer-container-telemetry-and-cold-treatment-engine.md) | Autonomous Reefer Container Telemetry & Cold Treatment (CT / USDA APHIS) Compliance Engine | `Accepted` | 2026-11-30 | Reefer / Cold Treatment / USDA APHIS / Phytosanitary | Multi-probe pulp temperature telemetry (USDA 1-4), calibration drift verification, continuous treatment clock, and automated phytosanitary completion certificates |
| [**0064**](adr/0064-autonomous-cross-border-rail-wheelset-gauge-changing-and-axle-load-engine.md) | Autonomous Cross-Border Rail Wheelset Gauge-Changing & Axle Load Dispatch Engine | `Accepted` | 2026-11-30 | Rail / Intermodal / Gauge Change / Axle Load | Iberian 1,668 mm to UIC 1,435 mm transition, automated variable gauge axles (OGI), EN 15528 line category limits (D4 22.5t/axle), and border crane transshipment dispatch |
| [**0065**](adr/0065-autonomous-feeder-vessel-container-stowage-and-lashing-engine.md) | Autonomous Feeder Vessel Container Stowage & Stack Lashing Force Calculator | `Accepted` | 2026-12-01 | Maritime / Feeder / Stowage / IMO CSS / Lashing | IMO CSS Code Annex 13 acceleration calculus, metacentric height (GM) dynamics, corner post compression (840 kN), racking forces, and diagonal rod tension limits |
| [**0066**](adr/0066-autonomous-dangerous-goods-marine-pollutant-spill-engine.md) | Autonomous Dangerous Goods Marine Pollutant (MARPOL Annex III / IMDG) Spill Response & Emergency Outbox Engine | `Accepted` | 2026-12-01 | Dangerous Goods / IMDG / MARPOL Annex III / EmS / Spill Response | IMO EmS Fire & Spill schedules (F-x, S-x), MFAG table mapping, PSSA coastal sanctuary geofencing, dynamic exclusion radius, and IMO POLREP outbox dispatch |
| [**0067**](adr/0067-autonomous-air-freight-uld-contour-fit-deck-dispatcher.md) | Autonomous Air Freight Unit Load Device (ULD) Contour Fit & Deck Position Dispatcher | `Accepted` | 2026-12-01 | Air Freight / ULD / IATA ULDR / Weight & Balance / LIR | IATA ULD contour envelope checks (AKE, AAP, PMC, PGA), aircraft WBM floor running & area load limits (kg/m2), CoG longitudinal distribution, and Loading Instruction Report (LIR) generation |
| [**0068**](adr/0068-autonomous-customs-transit-guarantee-balance-monitor.md) | Autonomous Customs Transit Guarantee Balance & Comprehensive Bond Quota Monitor | `Accepted` | 2026-12-01 | Customs / Transit / NCTS / UCC Art. 89 / Guarantee GRN | Comprehensive Guarantee Reference Amount (GRN) ledger, potential customs debt formulas (Duty + VAT + Excise), 80%/100% quota threshold alerts, and NCTS Phase 5 CGM reservation |
| [**0069**](adr/0069-autonomous-pipeline-liquid-bulk-ullage-engine.md) | Autonomous Cross-Border Pipeline & Bulk Liquid Ullage Telemetry Engine | `Accepted` | 2026-12-01 | Bulk Operations / Liquid Cargo / Pipeline / API MPMS / ASTM D1250 | API MPMS tank ullage and dip sounding, ASTM D1250 / 54B Volume Correction Factor (VCF), Gross Standard Volume (GSV @ 15°C), and ±0.5% statutory transit loss tolerance |
| [**0070**](adr/0070-autonomous-dual-use-goods-export-control-engine.md) | Autonomous Dual-Use Goods & Military Export Control Licensing Engine | `Accepted` | 2026-12-01 | Customs / Export Control / Dual-Use / Regulation 2021/821 / ECCN | EU 2021/821 Annex I & US EAR ECCN classification, Catch-All military end-use evaluation, UGEA (EU001-EU008) license resolution, and export clearance gate |
| [**0071**](adr/0071-autonomous-cross-border-rail-cim-smgs-engine.md) | Autonomous Cross-Border Rail CIM/SMGS Common Consignment Note & Simplified Transit Engine | `Accepted` | 2026-12-01 | Rail / Customs / Intermodal / CIM-SMGS / NCTS P5 | CIT/OSJD unified CIM/SMGS consignment note, COTIF vs SMGS carrier liability translation, border interchange gauge change, and automated NCTS Phase 5 transit |
| [**0072**](adr/0072-autonomous-dry-port-intermodal-slot-allocator.md) | Autonomous Inland Logistics Hub Dry Port (ICD) Rail-Sea Intermodal Slot Allocator | `Accepted` | 2026-12-01 | Intermodal / Rail / Dry Port / ICD / Port Cut-Off | Maritime vessel closing time synchronization, shuttle train TEU/tonnage constraints, customs bonded ADT gate holds, and stack move optimization |
| [**0073**](adr/0073-edi-webhook-replay-protection.md) | Replay Protection for Signed Inbound EDI Webhooks | `Accepted` | 2026-12-01 | Security / EDI / Webhooks / HMAC | Timestamp bound into the HMAC, 5-minute window and single-use signatures on POST /api/edi/inbound, shared across replicas through Redis |
| [**0074**](adr/0074-sse-ticket-authentication-contract.md) | SSE Ticket Authentication Contract for the Event Stream | `Accepted` | 2026-12-01 | Security / Authentication / SSE / EventSource | Short-lived (60 s) audience-scoped tickets signed with a key derived from JWT_SECRET, query-parameter transport for cross-site EventSource, and log/trace redaction of the ticket |
| **0075** | *(Reserved / Unassigned Slot)* | `Reserved` | 2026-12-03 | Governance / Indexing | Numbering slot intentionally left unassigned between ADR 0074 and ADR 0076 (verified 77 active ADRs) |
| [**0076**](adr/0076-central-tenant-isolation-guard.md) | Central Tenant Isolation Guard | `Accepted` | 2026-12-03 | Security / Multi-Tenancy / Authorization | Global preHandler refuses requests naming another company's shipment, booking, quote, invoice, document or claim; list endpoints scoped with `scopeByTenant` / `scopeToTenantShipments` and tracked by a shrinking inventory |
| [**0077**](adr/0077-unified-engine-evaluation-persistence-and-live-entity-binding.md) | Unified Engine Evaluation Persistence & Live Entity Binding | `Accepted` | 2026-12-04 | Persistence / SQLite WAL / Outbox / Live UI | Hybrid `engine_evaluations` polymorphic SQLite WAL ledger, normalized domain lifecycle sync, `/api/engine-evaluations` history API, `sh_demo_01` deterministic seeder, and shared `<EngineContextBar />` across 3 waves |
| [**0078**](adr/0078-autonomous-road-mobility-package-tachograph-cabotage-engine.md) | Autonomous Road Freight EU Mobility Package I Tachograph, Cabotage Cooling-Off & ERRU Compliance Engine | `Accepted` | 2026-12-04 | Road Freight / EC 561/2006 / Cabotage / ERRU / G2V2 | Multi-day tachograph hours (split 15+30 breaks, 10h extensions, 56h/90h caps, Art. 8(8) in-cab ban), Reg 1072/2009 3-in-7 & 4-day cooling-off lockouts, 8-week return, IMI, ERRU, and ADR 0077 audit persistence |
| [**0081**](adr/0081-module-federation-remote-urls.md) | Module Federation Remote URLs: Single Env Source and Real Remotes | `Accepted` | 2026-12-11 | Frontend Architecture / Module Federation | Unified VITE_MFE_*_URL remote source, HTTP loopback probing in development only, no-remote fallback in production, Turborepo build hash includes MFE URLs |
| [**0082**](adr/0082-unified-operational-cohesion-event-backbone.md) | Unified Operational Cohesion: Outbox Backbone, Live SSE Sync, and Safe-Draft Lifecycle Handoffs | `Accepted` | 2026-12-11 | Operational Cohesion / Outbox / SSE / CQRS / DLQ | Single `TransactionalOutboxBus` with in-process `server.ts` relay, tenant-scoped wildcard SSE bridge & React Query invalidation, additive `bookings`/`quotes` FKs, safe-draft RBAC boundaries, and `SystemPanel` DLQ replay |
| [**0083**](adr/0083-procure-to-pay-financial-closure-and-execution-cohesion.md) | Procure-to-Pay (AP) Financial Closure, Safe-Draft 3-Way Match, and Operational Cost Cohesion | `Accepted` | 2026-12-12 | Procure-to-Pay / AP 3-Way Match / ISO 20022 / Job P&L | Single additive P2P/D&D/CFS Drizzle migration, safe-draft `<=2%`/`<=$25` 3-way match (`MATCHED_PENDING_APPROVAL` vs `VARIANCE_DISPUTED` + blocking exception), `ACCOUNTING`-gated GL `600000` & `pain.001`/`camt.053` DBIT payouts, D&D/WMS accruals, and unified Job P&L closure |




---

### 5. ⚡ Phased Design Specifications & Plans (`superpowers/`)
- [**Phase 2 Design: USMCA Cross-Border, SAT e-Firma, Smart Contracts & ERP**](superpowers/specs/2026-11-05-real-data-phase-2-design.md)
- [**Phase 2 Implementation Plan**](superpowers/plans/2026-11-05-real-data-phase-2-cross-border-blockchain-erp.md)
- [**Phase 3 Design: FMC Demurrage, DCSA Ocean Bookings & 3D Stowage**](superpowers/specs/2026-11-05-real-data-phase-3-design.md)
- [**Phase 3 Implementation Plan**](superpowers/plans/2026-11-05-real-data-phase-3-ports-disputes-stowage.md)
- [**Frontend Monoliths Modular Decomposition Plan**](superpowers/plans/2026-11-12-frontend-monoliths-modular-decomposition.md)
- [**External Data Governance Specification**](superpowers/specs/external-data-governance-spec.md)
- [**Issue #9 Phase 1: Strict TypeScript ESLint Restoration (SCM Domain)**](superpowers/plans/2026-11-14-issue-9-strict-eslint-restoration-scm.md)
- [**Issue #9 Phase 2: Strict TypeScript ESLint Restoration (Security & Identity Layer)**](superpowers/plans/2026-11-15-issue-9-strict-eslint-restoration-security-identity.md)
- [**Issue #9 Phase 3: Strict TypeScript ESLint Restoration (Operational Controllers & Routes)**](superpowers/plans/2026-11-15-issue-9-strict-eslint-restoration-routes.md)
