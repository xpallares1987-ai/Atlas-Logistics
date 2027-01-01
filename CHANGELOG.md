# Changelog

All notable changes to the Atlas Logistics monorepo are documented in this file.
The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

---

## [Unreleased]

### 🐛 Fixed: Role landing routes

- **Dashboard access**: ACCOUNTING and MANAGEMENT can open the dashboard (`/`) and the finance routes (`/invoices`, `/settlements`, `/financial-clearing`), matching the treasury access the backend already grants.
- **Landing redirect**: the root route no longer sends external parties to `/unauthorized`. CARRIER, FORWARDER, SUPPLIER, TRADER and CUSTOMS_BROKER land on `/files`, and CUSTOMER lands on `/portal`.

### 🌟 Added: Shipment File Capacity and Cost Allocation, Delivery 5 (ADR 0092)

- **Capacity and master costs**:
  - Added `consolidation_capacity_units`, `consolidation_master_costs`, `consolidation_cost_allocations` and `consolidations.capacity_override_*` (migration `20261229005428_consolidation_costing`; run `pnpm run db:migrate`).
  - Loading units (containers from the ISO catalogue, ULDs, trucks) warn above 90% and refuse a change above 100% with `409 CAPACITY_EXCEEDED`, unless forced with a reason.
  - Master costs are split across member files as `costs` rows (`CONSOLIDATION_PRORATE`) that add up to the master amount to the cent. A file without a primary shipment holds its share as pending until one is linked.
- **API and events**:
  - Added capacity unit, master cost, allocation, container type and member cargo routes under `/api/consolidations`. The aggregate gains `capacity`, `masterCosts` and `allocations`; file legs gain `consolidation.pendingShares`; the Job P&L gains `consolidationShares`. Document patch and amend accept `forceCapacity` and `capacityReason`. New outbox events: `consolidation.capacity_changed`, `consolidation.capacity_forced` and `consolidation.costs_allocated`.
- **Changed**:
  - AP approval and the three-way match no longer count consolidation shares: they are not reconciled by a member shipment's AP invoice nor added to its expected amount.
- **Workspace UI**:
  - Added capacity and cost cards, a force dialog, member cargo editing, cargo fields when adding a file, a "Plan stowage" link and pending-share warnings, in en/es/de/fr.

### 🌟 Added: Shipment File Consolidations, Delivery 4 (ADR 0092)

- **Consolidations**:
  - Added `consolidations`, `consolidation_members` and `consolidation_milestones`, plus `file_legs.consolidation_id` and `transport_documents.consolidation_id` (migration `20261226005726_consolidations`; run `pnpm run db:migrate`). A consolidation (LCL console, air console, road groupage or buyer's consolidation) owns a shared leg, its master document and the shared-leg milestones, numbered `CONS-<year>-…`.
  - Joining copies the shared leg and its milestones onto the member leg and locks it: patch, delete and milestone edits answer `409 LEG_LOCKED_BY_CONSOLIDATION`. A shared-leg milestone propagates to every member and reports the files it skipped. Up to 200 members (`413 CONSOLIDATION_TOO_LARGE`).
- **API and events**:
  - Added `/api/consolidations` (list, create, read, patch and status, master document, members, milestones, member candidates). File legs gain `consolidation`, and Shipment 360 gains a consolidation summary. New outbox events: `consolidation.created`, `consolidation.changed`, `consolidation.document_registered`, `consolidation.member_joined`, `consolidation.member_left` and `consolidation.milestone_recorded`.
- **Workspace UI**:
  - Added the `/consolidations` list and `/consolidations/:id` workspace, an "Add to consolidation" dialog on file legs and a badge on consolidated legs, in en/es/de/fr.

### ⚠️ Breaking

- **SCM v1 consolidations retired**: `GET`/`POST /api/scm/v1/consolidations`, `POST /api/scm/v1/consolidations/:id/members` and `POST /api/scm/v1/consolidations/:id/lock` are removed, and the table `consolidation_consolidations` is dropped without copying its data.
- **Shipment delete**: `DELETE /api/shipments/:id` now answers `409 FILE_HAS_ISSUED_DOCUMENTS` (instead of deleting or answering 500) when the shipment's file has issued documents or belongs to a closed consolidation; a member of an open consolidation leaves it first.

### 🌟 Added: Shipment File eBL, Delivery 3 (ADR 0092)

- **Electronic bill of lading**:
  - Issuing an Atlas house bill with release type EBL now creates its MLETR transferable record in the same transaction (migration `20261225184430_transport_documents_ebl` adds `transport_documents.mletr_record_id`). The holder endorses it to another party and surrenders it, which releases the document and writes `DOCUMENT_RELEASED`.
  - Surrender asks for a WebAuthn passkey step-up when the tenant policy `require_passkey_for_ebl_release` is on; the challenge is bound to the user, the action and the document, lasts 120 s and is single-use.
  - An eBL document can be amended only before its first transfer and never in its release type or parties (`409 EBL_AMEND_LOCKED`); voiding a surrendered record answers `409 EBL_RECORD_SURRENDERED`.
- **API and events**:
  - Added `GET /api/files/:id/documents/:docId/ebl` and `POST …/ebl/{verify,endorse,surrender/options,surrender}`. New outbox events: `file.ebl_issued`, `file.ebl_endorsed`, `file.ebl_surrendered` and `file.ebl_voided`.
  - The generic MLETR ledger refuses to move a record that a transport document owns.
- **Workspace UI**:
  - Added the "Electronic B/L" drawer (holder, record status, ledger, chain verification) with endorse and surrender dialogs, in en/es/de/fr.

### 🌟 Added: Shipment File Transport Documents, Delivery 2 (ADR 0092)

- **Transport documents and number series**:
  - Added `transport_documents` and `document_number_series` (migration `20261224104637_transport_documents`): house, master and submaster documents of a file, either registered with a third party's number or drafted and issued by Atlas with a per-company series number and a sealed PDF. HAWB and MAWB prefixes carry the company code, and issue skips a number that an air waybill or a registered document of the same file already holds.
  - Added the lifecycle issue, amend (with optional content changes, next revision, same number), release and void (reason required), with `DOCUMENT_ISSUED`/`DOCUMENT_RELEASED` milestones.
  - Issuing or registering a HAWB or MAWB creates its `airway_bills` row. Tenants can now search and link the air waybills their own documents own (supersedes the operator-only rule of ADR 0091).
- **API and events**:
  - Added `/api/files/:id/documents` (create, patch, issue preview, issue, amend, release, void, PDF) and `/api/document-number-series` (`GET` list, `PUT` create or change, `PATCH /:id`; ADMIN). The file aggregate gains `documents`. New outbox events: `file.document_registered`, `file.document_issued`, `file.document_amended`, `file.document_released` and `file.document_voided`.
  - Deleting a leg that a non-void document uses now answers `409 LEG_IN_USE_BY_DOCUMENT`.
- **Workspace UI**:
  - Added the documents panel, the document drawer and the issue, release and void dialogs, in en/es/de/fr. The demo file now has a registered master bill and a draft house bill.

### 🔒 Changed

- **Sealed transport PDFs**: the document vault refuses to sign, confirm or render `doc_tdoc_` rows; they are served by their file route.
- **PDF renderers**: unknown values of a transport document print as "—" instead of sample values, and `renderPdf` now forwards the notify party and issue date to the HBL generator.

### 🌟 Added: Shipment File Legs, Delivery 1 (ADR 0092)

- **Transport legs (`file_legs`)**:
  - Added ordered legs per file inside pre-carriage, main carriage or on-carriage, each with one mode (SEA, AIR, ROAD, RAIL, BARGE), from/to addresses, mode-matched contracting and performing carriers (`422 LEG_CARRIER_TYPE_MISMATCH`), and vessel fields for SEA and BARGE only (`422 LEG_FIELD_NOT_FOR_MODE`).
  - Added `DEPARTED`/`ARRIVED` leg milestones that roll up into empty segment milestones (`PICKED_UP`, `DEPARTED`, `ARRIVED`, `OUT_FOR_DELIVERY`) and never drive the file status.
  - The file's `primary_mode` is now derived from its legs; setting it by hand while legs exist answers `422 PRIMARY_MODE_DERIVED`.
- **API and events**:
  - Added `GET /api/files/:id/legs/proposal` (one-time, `409 LEGS_ALREADY_EXIST`), `POST /legs`, `POST /legs/bulk`, `PATCH /legs/:legId`, `PUT /legs/order` (`422 LEG_ORDER_INVALID`) and `DELETE /legs/:legId`. The aggregate gains `legs`, `legGaps` and `editableLegSegments`. New outbox events: `file.leg_added`, `file.leg_changed` and `file.leg_removed`.
- **Workspace UI**:
  - Added the legs panel, the leg drawer with mode-aware address pickers, the draft-row proposal flow and the derived-mode marker in the file header, in en/es/de/fr. The demo file `FILE-2026-00001` now has a feeder, a mother vessel and an on-carriage truck.

### 🗑️ Removed

- **`route_segments`**: dropped the seed-only table together with its schema, seed and foreign-key backfill references (migration `20261221053442_file_legs`, ADR 0092).

### 🌟 Added: Role-Aware Door-to-Door Shipment File, Phase 1 (ADR 0091, #280)

- **Shipment file ("expediente") data model & migration (ADR 0091)**:
  - Added the `shipment_files`, `file_phase_segments`, `file_links`, `file_milestones` and `file_milestone_estimates` tables plus `companies.default_file_role` via a folder-based Drizzle migration with an idempotent backfill of existing shipments.
- **Incoterm segment, ownership and status engines**:
  - Added pure engines (`incoterm-segments`, `file-ownership`, `file-status`) that split the 11 phase segments by Incoterms 2020 rule, resolve `OWN`/`COUNTERPARTY` ownership per user role, and derive the operational status from milestones with source trust ranking.
- **`/api/files` REST API (11 routes)**:
  - Added file create/read/list/patch, segment patch, milestone add/patch, link and cancel routes with tenant isolation, OpenAPI schemas, outbox events (`file.created`, `file.ownership_changed`, `file.milestone_recorded`, `file.status_changed`) and typed error codes (e.g. `409 LOWER_TRUST_SOURCE`, `403 FILE_SEGMENT_NOT_OWNED`).
- **Startup backfill & demo seed**:
  - Added `ensureFilesForShipments()` at startup (idempotent, dense `FILE-YYYY-NNNNN` numbering per company) and the deterministic demo file `FILE-2026-00001` (`file_demo_01`) linked to `sh_demo_01`.
- **SSE invalidation & workspace UI**:
  - Added SSE query invalidation for file events, the `/files` list and `/files/:id` workspace pages (phase strip, milestones, ownership banners, modals) and an "Open file" link in Shipment 360.
- **Test coverage**:
  - Added engine, service, route and backfill Vitest suites, plus Playwright E2E and `@axe-core/playwright` WCAG 2.1 AA coverage for the shipment file pages.

### 🌟 Added & Operational Cohesion (ADRs 0082–0090)

- **EU CBAM Definitive Quarterly Reconciliation, 50 t De Minimis Guard & FIFO Surrender (ADR 0090, PR #257)**:
  - Implemented pure Annex I/II quarterly reconciliation engine (`src/scm/engines/cbam-definitive-settlement.engine.ts`), 50 t/year de minimis guard (automatically disqualifying Hydrogen & Electricity), strict FIFO lot allocation (`409 CBAM_CERTIFICATE_SHORTFALL` + NCA purchase quote), Art. 8 Verifier SHA-256 non-repudiation surrender seal, `/api/cbam/definitive-settlement/*` routes, and `CbamModule` Definitive Settlement tab.
- **Zero-Trust Customer Portal Delivery Proof, Customs/CBAM Badge & Live AR Visibility (ADR 0089, PR #256)**:
  - Added strictly masked `GET /api/portal/customer/shipments/:shipmentId/dossier` exposing e-POD SHA-256 proofs, Customs/CBAM clearance badges, and non-DRAFT AR invoices only (zero AP, costs, margins, or internal notes), narrowed public portal prefix to `/api/portal/vendor`, and added `ShipmentDossier` panel in `CustomerPortalModule.tsx`.
- **WMS/CFS Bonded Warehouse Release & 3PL Storage Billing (ADR 0088, PR #254)**:
  - Implemented regime-aware bonded discharge engine (`4071`/`DDA` gated by ADR 0086; `3171`/`7171`/`5171` via MRN), atomic guarantee credit restoration, AEAT stock ledger entries, idempotent `WMS_STORAGE`/`CFS_HANDLING` `costs` accruals, `/api/customs-warehouse/bonded-release/*` routes, and `BondedRelease` panel in `CustomsWarehouseModule.tsx`.
- **TMS Road Dispatch & e-POD -> Safe-Draft AR Billing & OS&D Hold (ADR 0087, PR #253)**:
  - Implemented pure e-POD closure engine (`src/scm/engines/epod-delivery-closure.engine.ts`) with O(N) Box 24 OS&D detection, idempotent `DRAFT` AR invoicing from landed Job P&L `costs`, `OSD_DAMAGE_CLAIM` billing hold exceptions, `/api/road-freight/epod-closure/*` routes, and `EpodClosure` panel in `RoadFreightModule.tsx`.
- **Customs & EU CBAM Automated Duty Accrual & Cargo Release Cohesion (ADR 0086, PR #250)**:
  - Implemented Zero-DDL 4-gate cargo release readiness engine (`src/scm/engines/customs-cbam-release.engine.ts`) covering `CUSTOMS_CLEARANCE`, `CBAM_CN_VERIFICATION`, `ZERO_MARKUP_DISBURSEMENTS`, and ADR 0085 `CREDIT_HOLD`.
  - Added statutory **EU Reg. 2023/956 Annex I & II** sector rules (`resolveCbamAnnexISector`) and certificate formula (`calculateCbamCertificatesAndLiability`) supporting Cement, Electricity (MWh), Fertilizers (+1% default mark-up, `3105 60 00` exclusion), Iron & Steel, Aluminium, Hydrogen (non-exempt from 50 t/year de minimis), 2026–2034 EU ETS FAA phase-in (`97.5%` to `0%`), and `CP_origin` deduction.
  - Added `/api/customs/release-readiness/:shipmentId` and `/authorize-release` routes with idempotent `CUSTOMS_DUTY`/`CBAM_LIABILITY` accruals into `costs`, outbox events (`customs.duty_accrued`, `customs.cargo_released`), SSE invalidation, and the `ReleaseReadiness` panel in `CustomsClearanceModule.tsx`.
- **Order-to-Cash (O2C) AR Collections, Dunning & Credit Hold (ADR 0085, PRs #246 & #249)**:
  - Added additive `ar_dunning_notices`, `companies.credit_hold_*`, and `payments.amount_cents` schema evolution (307 canonical operational tables).
  - Implemented pure O2C aging/dunning/credit-hold engine, ISO 20022 `CRDT` receipt application with GL `101000`/`120000` postings, soft-gate `409 CREDIT_HOLD_ACTIVE` with audited Finance override, AR Collections & Dunning Workbench UI, SSE invalidation, and Playwright E2E coverage.
- **Carrier Tracking, EDI/DCSA Webhooks & Autonomous ETA-Slip Cohesion (ADR 0084)**:
  - Unified `processCarrierMilestone` ingestion across DCSA 3.0, EDI 315/214/IFTSTA, and AIS webhooks with `>=12h`/`>=48h` ETA-slip exception escalation and demurrage free-time clock synchronization.
- **Procure-to-Pay (AP) Financial Closure & Safe-Draft 3-Way Match (ADR 0083)**:
  - Implemented safe-draft `<=2%`/`<=$25` 3-way invoice matching, `ACCOUNTING`-gated GL `600000` & ISO 20022 `pain.001`/`camt.053` DBIT settlement, and unified Job P&L closure.
- **Unified Operational Cohesion Event Backbone & Live SSE Sync (ADR 0082)**:
  - Consolidated `TransactionalOutboxBus` with in-process relay, tenant-scoped wildcard SSE bridge with debounced TanStack Query invalidation, and `SystemPanel` DLQ replay.

### 🔒 Security, Runtime Integrity & Tooling (ADRs 0073–0081)

- **Central Tenant Isolation Guard (ADR 0076)**, **Fail-Closed DCSA Carrier Webhook HMAC (ADR 0079)**, **Signed Inbound EDI Replay Protection (ADR 0073)**, **Audience-Scoped SSE Tickets (ADR 0074)**, and **No Runtime Demo Data in Production (ADR 0080)**.
- **Unified Engine Evaluation Persistence (ADR 0077)**, **Road Mobility Package I Engine (ADR 0078)**, and **Module Federation Remote URLs Unification (ADR 0081)**.
- Upgraded workspace toolchain to **Node.js >=24.0.0**, **pnpm v11.5+**, and **Vite 8 (Rolldown)**; disabled unused `better-sqlite3` native build on Node 26 (PR #247).

### 📚 Documentation, CI & Modularity Hygiene

- Modularized `src/routes/financial/invoices.routes.ts` (907 -> ~430 lines) into `invoices-status.handlers.ts` and `invoices-actions.handlers.ts`, eliminating the last >900-line ADR 0020 file-size early warning across all 2,180+ source files.
- Hardened GitHub Actions CI with Vercel Deployment Check `repository_dispatch` workflow (PR #252), Ubuntu 24.04 unsigned `microsoft-prod` APT guard for Playwright `install-deps` (PR #257), and `/cockpit` WCAG 2.1 AA contrast & `nested-interactive` fixes.
- Synchronized root and Diátaxis documentation (`README.md`, `docs/README.md`, `CHANGELOG.md`, `CONTRIBUTING.md`, `SECURITY.md`) to reflect 89 accepted ADRs (`0001–0090`, `0075` reserved), 307 SQLite WAL tables, and 144 route modules.

---

## [1.1.0] - 2026-11-15

### 📚 Documentation & Governance

- **Removed the Kubernetes deployment (`k8s/`, `scripts/deploy.sh`)**: the manifests ran multiple backend replicas against embedded SQLite and shipped placeholder secrets. Production is single-host Docker Compose; the deployment, rollback and disaster-recovery docs now describe only that path. Removed the stale `README_DEPLOYMENT.md`, `DEPLOYMENT_STATUS.md` and `DEPLOYMENT_SUMMARY.txt` status reports.
- **Diátaxis Documentation Alignment & English Standard Enforcement**:
  - Fully translated and updated canonical `README.md` and `docs/README.md` to 100% technical English in strict compliance with repository language guardrails.
  - Consolidated and linked the complete catalogue of 22 Architectural Decision Records (ADR 0001 through ADR 0022) across the documentation hub.
  - Purged obsolete legacy PostgreSQL (`psql`) and Kubernetes references across `docs/DISASTER_RECOVERY.md`, `docs/setup-guides/STAGING_SETUP_GUIDE.md`, `docs/setup-guides/INTEGRATION_TESTING_GUIDE.md`, `docs/deployment/DEPLOYMENT_HANDBOOK.md`, and `docs/GITHUB_SETUP.md`, standardizing 100% on embedded SQLite in WAL mode and Docker Compose microservices.
  - Documented cryptographic **SLSA v1.0 Build Provenance** generation, GHCR container publication (`atlas-frontend`, `atlas-backend`, `atlas-worker`), and the automated CI/CD verification gate (`verify-provenance`) in `SECURITY.md`, `CONTRIBUTING.md`, and `docs/setup-guides/docker-setup.md`.
  - Incorporated automated DDL drift detection (`pnpm run audit:ddl-drift`) and modular file size limits (`pnpm run check:file-sizes`) across all developer and contribution guides.

### 🌟 Added & Architecture

- **External Data Governance, Offline Topology & Zero-Cost Infrastructure (ADR 0021)**:
  - **Lean 3-Table Model (`src/db/schema/external_governance.ts`)**:
    - Replaced complex license bureaucracy with streamlined 3-table relational schema: `data_sources` (catalog & types), `source_records` (raw JSON payloads + cryptographic SHA-256 integrity hash), and `entity_source_links` (semantic binding to Atlas shipments, containers, ports, vessels).
    - Added Zod schemas and TypeScript contracts in `@atlas/shared` (`packages/shared/src/external-governance/`).
    - Defensive auto-migration routines in `ensureExternalGovernanceTables()` for SQLite.
  - **Write-Through In-Memory Cache (UN/LOCODE)**:
    - Augmented in-memory Trie index and LRU cache in `packages/shared/src/unlocode.ts` with `upsertUnlocode()` and `upsertEntry()`.
    - Enables instantaneous hot-memory discoverability of newly registered ports without requiring server or node process restarts.
  - **Document Governance & Automated Garbage Collection**:
    - Enforced SHA-256 hashes and relative path pointers in SQLite (`DOCS_ROOT`), completely avoiding absolute machine paths and binary BLOBs in the database.
    - Implemented `src/scripts/documents-garbage-collector.ts` (`pnpm run clean:documents`) to detect and purge orphaned physical files on disk with dry-run support.
  - **SQLite Native Zero-Cost Backups (`VACUUM INTO`)**:
    - Replaced OS-level file copies in `src/scripts/backup-db.js` with native SQLite `VACUUM INTO` via `@libsql/client` to guarantee ACID consistency and prevent torn page corruption in WAL mode.
  - **Event Sourcing / Outbox Integration**:
    - Extended `TransactionalOutboxBus` (`src/scm/kernel/outbox-bus.ts`) with `.publish()` to emit append-only events (`external_data.record_ingested`, `external_data.entity_linked`) into `scmOutboxMessages` for offline multi-database synchronization.
  - **Deterministic Seeds & Fastify API**:
    - Implemented `src/db/seeds/external-governance.seed.ts` providing deterministic baseline data for UNECE UN/LOCODE, OpenStreetMap, GeoNames, and GLEIF, pre-linked to canonical shipment `sh_demo_01`.
    - Implemented and mounted Fastify routes (`/api/external-governance/*`) in `src/routes/external-governance.routes.ts` and `src/routes/index.ts`.
    - Authored end-to-end integration test suite `tests/external-governance-lean.test.ts` (7/7 passing).
  - **External Data Governance UI & Living Persistence (Phase 4)**:
    - Implemented dedicated frontend workspace `/external-data` (`ExternalDataGovernanceModule.tsx`, 203 lines, <1,000 lines ADR 0020 compliant).
    - Modularized 4 tabs in `packages/frontend/src/components/external-governance/`:
      - `SourcesCatalogTab.tsx`: Directory of authorized external sources (UN/LOCODE, OSM, GeoNames, GLEIF).
      - `UnlocodeHotCacheTab.tsx`: In-memory Prefix Trie/LRU diagnostics, real-time search (<1.5ms latency tag), and hot port upsert.
      - `RawRecordsLedgerTab.tsx`: Raw JSON ledger with copyable SHA-256 hashes, source filtering, and payload audit.
      - `EntityLinksMatrixTab.tsx`: Semantic cross-reference matrix with entity type filtering and match confidence indicators.
    - Implemented atomic modals and drawers:
      - `modals/UpsertUnlocodeModal.tsx`: Hot Write-Through mutations updating server RAM and SQLite simultaneously.
      - `modals/IngestRecordModal.tsx`: Raw JSON ingestion with live WebCrypto SHA-256 pre-calculation and Outbox event dispatch.
      - `drawers/RecordPayloadDrawer.tsx`: Formatted JSON inspector with client-side cryptographic integrity verification.
      - `modals/CreateEntityLinkModal.tsx`: Dynamic entity binding with shipment selector (fallback to `sh_demo_01`).
    - Added custom hook `useExternalGovernance.ts` with React Query caching and invalidation.
    - Integrated navigation link in `Sidebar.tsx` under _Directory & Standards_ with `Database` icon across all personas.
    - Authored verification test suite `tests/external-governance-ui.test.ts` (5/5 passing).

### 🛠️ Refactored & Architecture

- **Frontend Modular Decomposition & File Size Guardrails (ADR 0020)**:
  - Implemented automated file size scanner `scripts/check-file-sizes.mjs` and npm script `pnpm run check:file-sizes` enforcing strict <1,000 line limits for page modules.
  - Modularized `DocumentVaultModule.tsx` (reduced from 2,736 to 895 lines, -67.3%):
    - Extracted `types/document-vault.types.ts` for strictly typed prop contracts.
    - Extracted `components/documents/DocumentStudioTab.tsx` for official template generation.
    - Extracted `components/documents/DocumentVaultTab.tsx` for document ledger and filters.
    - Extracted `components/documents/DocumentVerifyTab.tsx` for SHA-256 integrity inspection.
    - Extracted `components/documents/DocumentOcrStudioTab.tsx` for 4-in-1 extraction and tripartite cross-check matrix.
    - Extracted `components/documents/modals/DocumentViewerModal.tsx` for PDF preview and digital signing.
    - Extracted `utils/document-vault.utils.tsx` for document type icons.
  - Modularized `EdiIntegrationModule.tsx` (reduced from 2,402 to 673 lines, -72.0%):
    - Extracted `types/edi-integration.types.ts` for DCSA and EDI typed contracts.
    - Extracted `components/edi/EdiDcsaTab.tsx` for real-time telemetry feed and carrier simulator.
    - Extracted `components/edi/EdiStudioTab.tsx` for EDI syntax parsing and AST segment inspector.
    - Extracted `components/edi/EdiOutboundTab.tsx` for multimodal outbound generation (EDI 304, 310, IFTMIN, 204).
    - Extracted `components/edi/EdiAuditTab.tsx` for transmission audit trail and ACK inspection.
    - Extracted `components/edi/EdiPartnersTab.tsx` for trading partners configuration.
    - Extracted `components/edi/modals/DcsaSubscriptionModal.tsx` for webhook subscription management.
  - Formulated Diátaxis ADR 0020 (`docs/adr/0020-frontend-modular-decomposition-and-file-size-guardrails.md`).

## [1.0.0] - 2026-11-11

### 🌟 Added

- **SCM Operational Core & CQRS Event-Driven Architecture**:
  - Core logistics domain entities (Parties, Shipments, Routes, Cargo Items, Equipment, Tracking Telemetry, Operational Tasks).
  - Domain-level Transitive DAG Cycle Detection (Acyclic Graph validation) ensuring task dependency integrity.
  - Transactional Outbox pattern guaranteeing atomic persistence between aggregate mutations and domain events.
  - Resilient Operational Runtime with consumer idempotency tracking (`eventId` + `consumerId`), outbox lifecycle (`PENDING`, `PROCESSING`, `PROCESSED`, `FAILED`), exponential backoff retry policies, and Dead Letter Queue (DLQ).
  - Versioned Workflow Engine separating `WorkflowDefinition` from `WorkflowInstance`, enabling dynamic DAG materialization, predecessor unblocking cascades, and complete operational audit trails.
  - Operations Cockpit & Shipment 360 BFF (`/api/v1/operational/*`):
    - Reactive projection subscribers for asynchronous read models (`op_intelligence_shipment_360_views_v2` and `op_intelligence_cockpit_items_v2`).
    - Explainable Attention Score engine (0–100) with urgency categorisation (`IMMEDIATE_ACTION`, `DUE_TODAY`, `UPCOMING`, `BLOCKED`).
    - Read-through self-healing projections preventing read/write race conditions.
    - In-situ cockpit execution endpoint (`/operational/cockpit/:workItemId/execute`) triggering domain task completion, successor unblocking, and instant projection refresh.
- **System of Operational Intelligence & Exception Management**:
  - **Operational Exception Engine (`scmOperationalExceptionsV2`)**:
    - Domain aggregate for operational discrepancies, holds, delays, roll-overs, and equipment defects (`CUSTOMS_HOLD`, `WEATHER_DELAY`, `CARRIER_ROLL`, `EQUIPMENT_DEFECT`, `SLA_BREACH`, `DOCUMENTATION_ERROR`, `ROUTE_DEVIATION`, `SECURITY_AUDIT_HOLD`, `TERMINAL_CONGESTION`).
    - Granular severity categorization (`CRITICAL`, `MAJOR`, `MINOR`, `INFO`) with blocking vs non-blocking gating.
    - Transactional outbox events emitted on lifecycle mutations (`op_intelligence.OperationalExceptionRaised.v2`, `op_intelligence.OperationalExceptionAssigned.v2`, `op_intelligence.OperationalExceptionResolved.v2`).
  - **Transparent Attention Scoring & Explainability**:
    - Replaced heuristic black-box scoring with explainable factor breakdowns (`scoreBreakdown`: `BASE_WEIGHT`, priority weights, service tier weights, active blocking exception penalties, critical-path unblocked bonuses).
    - Dynamic Recommended Actions (`recommendedAction`: `COMPLETE_TASK`, `RESOLVE_EXCEPTION`, `INSPECT_ROUTE`) guiding operators directly to the root intervention.
  - **In-Situ Cockpit Execution for Exceptions**:
    - Extended `/operational/cockpit/:workItemId/execute` to seamlessly resolve operational exceptions in-situ via domain commands, unblocking shipments, clearing blockers, and restoring health scores.
  - **Shipment 360 Operational Timeline**:
    - Chronological event-sourcing audit endpoint (`/operational/shipments/:shipmentId/timeline`) consolidating outbox domain events, exception history, and tracking telemetry.
  - **Projection Health & Authoritative Full Rebuild**:
    - Real-time health metrics endpoint (`/operational/projections/health`) reporting projector lag, queue counts, DLQ status, and projection volume.
    - Full authoritative rebuild endpoint (`/operational/projections/rebuild`) regenerating read model projections directly from source tables.
- **Operational Experience Layer (UI & Visual Command Centers)**:
  - **Operations Cockpit 2.0 (`OperationsCockpitModule.tsx`)**:
    - Unified work-to-user prioritized inbox answering WHAT, WHERE, IMPACT, WHY NOW (transparent point breakdowns `+40 Base, +45 Critical, +20 Blocking = 100 Attention`), and NEXT BEST ACTION.
    - Embedded transversal UX interaction pattern: Explain $\to$ Decide $\to$ Act $\to$ Confirm with instant in-situ command execution.
  - **Shipment 360 Command Center (`ShipmentWorkspace360Module.tsx`)**:
    - 7-perspective operational mission control: Overview, Attention & Signals, Journey & Timeline, Tasks (DAG operational pipeline), Exceptions, Cargo & Route, and Outbox Audit log.
    - Real-time health score degradation badges, blocker gating indicators, in-situ DAG task completion, and "+ Raise Exception" modal.
  - **Exception Center (`ExceptionCenterModule.tsx`)**:
    - Cross-shipment portfolio management with 4 dedicated perspectives: Open, Blocking, Assigned to Me, and Resolved.
    - Multi-dimensional filtering by category, severity, and search keywords, paired with in-situ resolution modal restoring shipment health.
  - **Platform Control Plane (`ControlPlaneModule.tsx`)**:
    - Dedicated administrative control plane separated from operations.
    - Real-time telemetry monitoring runtime health (`HEALTHY`, `DEGRADED`, `OUT_OF_SYNC`), projector lag in milliseconds, transactional outbox queues (Pending, Processing, Processed, Failed), Dead Letter Queue (DLQ) inspection with 1-click message replay, and administrative 1-click authoritative projection rebuild.
  - **Routing & Navigation Architecture**:
    - Configured routes `/cockpit`, `/my-work`, `/shipment-360`, `/exceptions`, and `/control-plane` in `AppRoutes.tsx`.
    - Restructured `Sidebar.tsx` into dedicated _Operations_ and _System Control_ navigation groups.

- **Core Web Vitals & Frontend Performance Optimization**:
  - Eliminated font-induced CLS by preconnecting Google fonts, applying non-render-blocking stylesheet loading, and setting `@font-face` metric override fallbacks (`size-adjust`, `ascent-override`, `descent-override`) for `Outfit` and `Inter`.
  - Replaced unconstrained chart containers with explicit dimensions (`minHeight: 280`), eliminating initial 0-height layout shifts.
  - Converted `.glass-card` CSS transitions to hardware-accelerated compositor properties (`transform`, `opacity`).
  - Purged legacy Node polyfills (`nodePolyfills()` including `crypto-browserify`, `stream-browserify`, and `vm-browserify`) and targeted modern `es2022` with code-split manual vendor chunking.
  - Implemented centralized authenticated fetch utility (`authFetch`) injecting JWT Bearer tokens across operational command centers.

### 🗑️ Removed

- **Carterización & Carga de Trabajo (`/workload`)**:
  - Entirely decommissioned and purged legacy account portfolio and operative workload module (`WorkloadPortfolioModule.tsx`, `/workload` route, and navigation link).
  - Removed backend Fastify routes `/api/workload/*`, `WorkloadService`, and corresponding test suites.
  - Cleaned up `@atlas/shared` removing deprecated workload types and charge audit utilities while preserving physical axle load calculations for container stowage (`axle-heatmap.ts`).
  - Removed obsolete E2E tests (`workload.spec.ts`) and GitHub Actions labeler configuration.

### 🧹 Refactored & Consolidated

- **Domain Nomenclature & Documentation Consolidation**:
  - Eliminated provisional "slice" sprint nomenclature across schemas, context services, tables, and test suites in favor of canonical domain-driven naming (`operational-core`, `operations-cockpit-bff`, `scm_entities_sqlite`).
  - Streamlined repository root markdown documentation to 5 canonical files (`README.md`, `CHANGELOG.md`, `CONTRIBUTING.md`, `CODE_OF_CONDUCT.md`, `SECURITY.md`).
  - Unified setup, deployment, Docker, and observability documentation under `docs/setup-guides/`.
  - Added Architecture Decision Record ADR 0008 (`0008-scm-sqlite-cqrs-workflow-engine.md`) and platform blueprint `docs/architecture/SCM_PLATFORM_ARCHITECTURE.md`.
  - Normalized `CHANGELOG.md` removing redundant release blocks.

---

## [1.15.0] - 2026-09-02

### 🌟 Added

- **Bulk Cargo & Port Terminal Operations Engine (IMSBC Code / BLU Code / IMO Grain Code / ASTM-IP 54 Draft & Ullage Surveys)**:
  - **Relational Data Model (`src/db/schema/bulk_operations.ts`)**:
    - 5 specialized tables bringing database total to **121 tables**: `bulkVesselOperations`, `bulkDraftSurveys`, `bulkImsbcDeclarations`, `bulkGrainStabilityPlans`, `bulkUllageSurveys`.
    - Migration `0019_flowery_salo.sql` applied cleanly to both dev and production SQLite databases.
  - **Hydrostatic Draft Survey Engine (`DraftSurveyCalculatorService`)**:
    - 6-point drafts to mean drafts ($F_m, A_m, M_m$), apparent trim, deflection (_hogging/sagging_), and Quarter Mean Draft ($DQM$).
    - 1st and 2nd trim corrections ($C_1, C_2$), water density factor ($\rho / 1.025$), deductible accounting (ballast, fuel, diesel, fresh water, sludge), and net cargo tonnage certified.
  - **IMSBC Code Liquefaction & Safety Evaluator (`ImsbcLiquefactionEvaluatorService`)**:
    - Transportable Moisture Limit calculation ($\text{TML} = \text{FMP} \times 0.90$) and mandatory loading rejection rule if moisture $> \text{TML}$ under IMSBC Section 7.
    - Solid bulk categorization (Group A liquefiable, Group B chemical hazard MHB, Group C non-hazardous) and angle of repose trimming checks.
  - **IMO Grain Code Stability Evaluator (`GrainStabilityCalculatorService`)**:
    - Volumetric heeling moments, displacement-corrected heeling moment ($HM$), residual static heel angle ($\theta \le 12.0^\circ$), initial metacentric height ($GM_0 \ge 0.30\text{ m}$), and dynamical stability area under $GZ$ curve ($\ge 0.075\text{ m}\cdot\text{rad}$).
  - **ASTM-IP Petroleum Ullage / Tank Survey Engine (`AstmUllageTankSurveyService`)**:
    - Free water deduction ($GOV = TOV - FW$), Volume Correction Factor ($VCF$) via ASTM Table 54A/54B temperature curve, Gross/Net Standard Volume at 15°C ($GSV / NSV$), and commercial billing mass in air ($NSV \times (\text{Density}_{15} - 0.0011)$).
  - **Official Regulatory Documentation in PDF (`PDFService`)**:
    - Official **Hydrostatic Draft Survey Report & Displacement Certificate PDF**.
    - Official **IMSBC Code Bulk Cargo Declaration & TML Certificate PDF**.
    - Official **IMO Grain Code Stability & Loading Certificate PDF**.
    - Official **Tanker Ullage & Liquid Quantity Survey Report PDF (ASTM Table 54)**.
  - **Fastify REST API & Integration Tests**:
    - `/api/bulk-operations/*` endpoints passing all 11 integration tests.
  - **Interactive Workbench (`/bulk-operations`)**:
    - 3-tabbed interface with 4 top KPI cards, 6-Point Draft Survey & Hydrostatic Calculator, IMSBC TML / Grain Code Stability Evaluator, and Tanker Ullage ASTM Liquid Manager.
  - **Playwright E2E Testing**:
    - End-to-end test suite in `tests/e2e/bulk-operations.spec.ts`.

## [1.14.0] - 2026-09-01

### 🌟 Added

- **Cargo Insurance & Marine Open Cover Policy Engine (Institute Cargo Clauses ICC A/B/C 2009 / LMA/IUA / UCP 600 Art. 28 / Incoterms® CIF & CIP)**:
  - **Relational Data Model (`src/db/schema/cargo_insurance.ts`)**:
    - 5 specialized tables bringing database total to **116 tables**: `insuranceOpenPolicies`, `insuranceCertificates`, `insuranceBordereaux`, `insuranceBordereauLines`, `insuranceClaimsSettlements`.
    - Migration `0018_little_polaris.sql` applied cleanly to both dev and production SQLite databases.
  - **Insured Value Calculator Service (`InsuredValueCalculatorService`)**:
    - Calculates statutory 110% CIF / CIP insured sum under UCP 600 Art. 28 ($\text{Suma Asegurada} = \text{CIF Base} \times 1.10$).
    - Validates currency match, minimum statutory markup rules, and conveyance limits.
  - **Actuarial Premium Rating Service (`ActuarialPremiumRatingService`)**:
    - Rule-based rating for Institute Cargo Clauses (A) All Risks (0.25%), ICC (B) (0.18%), ICC (C) (0.12%), ICC Air (0.20%).
    - Multipliers for commodity risk (General Cargo, Machinery, DGR Chemicals, Electronics, Pharma/Reefer) and transport modes (Maritime FCL/LCL, Air, Road).
    - War & Strikes surcharge (+0.04%), minimum premium ($50.00), statutory IPS tax (6.0%) and Consorcio de Compensación de Seguros CCS (0.005%).
  - **Claim Adjustment & Settlement Service (`ClaimAdjustmentSettlementService`)**:
    - Particular average assessment ($(\text{Sound Value} - \text{Salvage}) / \text{Sound Value} \times 100$), actual vs constructive total loss evaluation, and deductible deduction.
  - **Official Regulatory Documentation in PDF (`PDFService`)**:
    - Official **Certificate of Cargo Insurance PDF (UCP 600 Art. 28)** with international banking validity.
    - Official **Marine Open Cover Policy Schedule PDF**.
    - Official **Monthly Insurance Declaration Bordereau PDF**.
    - Official **Cargo Insurance Claim Adjustment Statement PDF**.
  - **Fastify REST API & Integration Tests**:
    - `/api/cargo-insurance/*` endpoints passing all 10 integration tests.
  - **Interactive Workbench (`/cargo-insurance`)**:
    - 3-tabbed interface with 4 top KPI cards, Actuarial & 110% CIF Quote Calculator, Open Cover Policy & Bordereau manager, and Certificate & Claim Settlement simulator.
  - **Playwright E2E Testing**:
    - End-to-end test suite in `tests/e2e/cargo-insurance.spec.ts`.

## [1.13.0] - 2026-09-01

### 🌟 Added

- **Multimodal Dangerous Goods & Hazardous Materials Engine (IMO IMDG Code Amdt 41-22 / ICAO-IATA DGR 66th Ed. / UNECE ADR 2025 / RID 2025)**:
  - **Relational Data Model (`src/db/schema/dangerous_goods.ts`)**:
    - 5 specialized tables bringing database total to **111 tables**: `dgShipments`, `dgConsignmentItems`, `dgSegregationAudits`, `dgEmergencyCards`, `dgPackingCertificates`.
    - Migration `0017_robust_vapor.sql` applied cleanly to both dev and production SQLite databases.
  - **Master UN Catalog & IMDG 7.2.4 Segregation Engine (`DgCatalogSegregationService`)**:
    - Master chemical catalog with UN numbers (UN 1203, UN 1789, UN 1993, UN 3480, UN 1072, UN 0004, UN 2794, UN 3082).
    - Table 7.2.4 segregation matrix evaluating codes `0` (None), `1` ("Away from"), `2` ("Separated from"), `3` ("Separated by compartment"), `4` ("Separated longitudinally"), and `X` ("Prohibited co-load").
    - Multi-item container/vehicle co-loading audit evaluating all $\binom{n}{2}$ pairs.
  - **Packaging Exemption & Lithium Battery Classifier (`DgPackagingExemptionService`)**:
    - Limited Quantities (LQ Cap 3.4) and Excepted Quantities (EQ E0..E5 Cap 3.5) compliance check.
    - UNECE ADR 1.1.3.6 1,000-points calculation engine with transport category multipliers (Cat 0: $\infty$, Cat 1: $\times 50/\times 20$, Cat 2: $\times 3$, Cat 3: $\times 1$, Cat 4: $\times 0$).
    - IATA DGR Lithium Battery classifier (UN 3480 / UN 3481 / UN 3090 / UN 3091) evaluating Sections IA, IB, II, CAO requirement, and State of Charge (SoC $\le 30\%$).
  - **Emergency Response & EmS Guide Engine (`DgEmergencyResponseService`)**:
    - EmS Fire (F-A..F-J) and Spillage (S-A..S-Z) schedules, Kemler hazard IDs, and ADR tunnel categories (B to E).
  - **Transport Document Formatting Service (`DgTransportDocumentService`)**:
    - Legal UN transport sequence string formatter under IMDG 5.4 / ADR 5.4.1.
  - **Official Regulatory Documentation in PDF (`PDFService`)**:
    - Official **Multimodal Dangerous Goods Form PDF (IMO DGD / MDGF)** under IMDG 5.4 & ADR 5.4.
    - Official **IATA Shipper's Declaration for Dangerous Goods PDF** with CAO red candy stripe header.
    - Official **Dangerous Goods Emergency Response Card & EmS Sheet PDF**.
    - Official **Container / Vehicle Packing Certificate PDF (IMDG 5.4.2 / ADR 5.4.2)**.
  - **Fastify REST API & Integration Tests**:
    - `/api/dangerous-goods/*` endpoints passing all 9 integration tests.
  - **Interactive Workbench (`/dangerous-goods`)**:
    - 3-tabbed interface with 4 top KPI cards, Catalog & Segregation Simulator, Exemptions / 1,000 Points / Lithium Battery Calculator, and Multimodal DGD / PDF manager.
  - **Playwright E2E Testing**:
    - End-to-end test suite in `tests/e2e/dangerous-goods.spec.ts`.

## [1.12.0] - 2026-08-31

### 🌟 Added

- **Maritime General Average & Salvage Engine (York-Antwerp Rules 2016 / Lloyd's Open Form LOF 2024 / SCOPIC 2020 / Lloyd's Average Bond LAB 77 & Underwriter Guarantees)**:
  - **Relational Data Model (`src/db/schema/general_average.ts`)**:
    - 5 specialized tables bringing database total to **106 tables**: `gaCases`, `gaAllowances`, `gaContributoryInterests`, `gaSecurities`, `gaAdjustments`.
    - Migration `0016_blushing_the_executioner.sql` applied to dev and production databases.
  - **Deterministic Allowance & Statutory Costs Service (`GeneralAverageAllowanceService`)**:
    - Admissible sacrifices and expenses per York-Antwerp Rules 2016 (Rules I to XI).
    - Rule XX: 2.5% statutory commission on port of refuge disbursements and cargo lightening.
    - Rule XXI: CMI annual interest rate computed from casualty date to adjustment date.
  - **Contributory Value Assessment Service (`ContributoryValueService`)**:
    - Net sound values at destination for Vessel, Freight at Risk, Cargo CIF parcels, and Containers ($CV = \text{Sound} - \text{Damage} + \text{Made Good}$).
  - **Adjustment & Apportionment Engine (`GeneralAverageAdjustmentService`)**:
    - Global rate of contribution $\text{Rate } \% = (GA_{\text{Total}} / CV_{\text{Total}}) \times 100$.
    - Apportionment per interest, debtor/creditor balance sheet reconciliation with zero discrepancy.
    - Recommended cash deposit calculation with safety margin ($CV \times (\text{Rate} + 10\%)$).
  - **Official Regulatory Documentation in PDF (`PDFService`)**:
    - Official **Master's Declaration of General Average & Sea Protest PDF** (YAR 2016).
    - Official **Lloyd's Average Bond Form (LAB 77 PDF)**.
    - Official **Underwriter's Average Guarantee PDF**.
    - Official **General Average Adjustment Statement & Apportionment Matrix PDF**.
  - **Fastify REST API & Integration Tests**:
    - `/api/general-average/*` endpoints passing all 9 integration tests.
  - **Interactive Workbench (`/general-average`)**:
    - 3-tabbed interface with 4 top KPI cards, Case & Protest viewer, live deterministic York-Antwerp Rules adjustment simulator, and LAB 77 security manager.
  - **Playwright E2E Testing**:
    - End-to-end test suite in `tests/e2e/general-average.spec.ts`.

## [1.11.0] - 2026-08-31

### 🌟 Added

- **Maritime Chartering & Laytime / Demurrage Engine (BIMCO Gencon 2022 / NYPE 2015 / ASBATANKVO)**:
  - **Charter Party & Fixture Management (Voyage & Time Charter)**:
    - Support for standard forms: **BIMCO Gencon 2022**, **NYPE 2015**, and **ASBATANKVO**.
    - Full parameters: FIOST terms, cargo quantity with MOLOO/MOLCO margins, loading/discharging ports, laycan windows, daily hire and freight rates.
  - **Notice of Readiness (NOR) & Turn Time Calculation Service (`NorTurnTimeService`)**:
    - Business hours checking and weekend rollover (Saturday afternoon / Sunday to Monday 08:00 UTC).
    - Turn-time expiry calculation (e.g., 12 hours) and early commencement if operations start before expiry.
    - Contractual clauses verification: **WIPON** (_Whether In Port Or Not_), **WIBON** (_Whether In Berth Or Not_), **WIFPON** (_Whether In Free Pratique Or Not_), and **WCCON** (_Whether Customs Cleared Or Not_).
  - **Deterministic Laytime, Demurrage & Despatch Calculator (`LaytimeCalculationService`)**:
    - Allowed laytime computation ($MT / \text{Rate}$).
    - Chronological SOF event evaluation with automatic deductions for weather/rain (**WWD**), Sundays/holidays (**SHEX** EIU / UU, **FHEX**), and ship-side breakdowns.
    - Enforcement of universal maritime rule: _"Once on demurrage, always on demurrage"_.
    - Demurrage vs Despatch financial settlement under **ATS** (_All Time Saved_) and **WTS** (_Working Time Saved_).
  - **Time Charter Hire & Off-Hire Audit Service (`TimeCharterHireService`)**:
    - Period gross hire, off-hire days deductions, bunker compensation (VLSFO / MGO), address commission, and brokerage commissions.
  - **Official Maritime Documentation in PDF (`PDFService`)**:
    - Official **Charter Party / Fixture Recap PDF** (Gencon 2022 / NYPE 2015).
    - Official **Statement of Facts (SOF PDF)** with port stay milestones and event chronology.
    - Official **Laytime Calculation Sheet & Statement of Account PDF**.
    - Official **Time Charter Hire & Off-Hire Statement PDF**.
  - **Interactive Workbench (`/chartering-laytime`)**: 3-tabbed interface with top KPIs, Fixtures manager, interactive Laytime & Rain simulator, and Time Charter audit tool.

## [1.10.0] - 2026-08-29

### 🌟 Added

- **Authorized Economic Operator (AEO / OEA) & Supply Chain Security Engine (UCC Arts. 38-39 / C-TPAT / ISO 28000 / ISO 17712)**:
  - **EU UCC AEO & Self-Assessment Questionnaire (CAE AEAT / DG TAXUD)**:
    - Modality coverage: **OEAF** (Full Combined Customs & Security), **OEAC** (Customs Simplifications), and **OEAS** (Security & Safety).
    - Weighted evaluation and readiness scoring of all 6 official CAE blocks under UCC Article 39 (General info, Customs & tax compliance, Commercial & logistics records, Financial solvency, Practical competence, and Security & safety standards).
    - Disqualifying deficiency checks on critical customs infringements (Art. 39.a).
  - **C-TPAT / OEAS 7-Point Container & Vehicle Physical Security Protocol**:
    - Mandatory 7-point structural inspection verification: Front wall, Left side, Right side, Floor, Roof/ceiling, Doors/locks, and Undercarriage.
    - Contraband, false compartment, and agricultural contamination (_WDO check_) detection.
  - **ISO 17712 High-Security Mechanical Seals Ledger (Class 'H')**:
    - Immutable tracking of bolt and cable seals, manufacturer test certifications, equipment linkage, affixation timestamps, port of entry verification, and tamper incident logging.
  - **Supply Chain Business Partner Security Risk & Screening (ISO 28000)**:
    - Multi-criteria risk scoring of hauliers, customs brokers, warehouse keepers, and packers based on AEO/C-TPAT credentials and security questionnaire audits (_Low, Medium, High Risk_).
  - **Official Regulatory Documentation in PDF**:
    - Official **AEO Self-Assessment Audit Report (CAE DG TAXUD / AEAT) in PDF**.
    - Official **7-Point Container/Vehicle Security Inspection Certificate (C-TPAT / OEAS) in PDF**.
    - Official **ISO 17712 High-Security Seal & Chain of Custody Certificate in PDF**.
    - Official **Business Partner Security Risk Matrix (ISO 28000) in PDF**.
  - **Interactive Workbench (`/aeo-security`)**: 3-tabbed dashboard with top KPIs, CAE audit inspector, 7-point simulator, seal ledger, and partner screening calculator.

## [1.9.0] - 2026-08-29

### 🌟 Added

- **International Trade Finance & Documentary Credit Engine (UCP 600 / URDG 758 / URC 522 / SWIFT MT700)**:
  - **ICC Uniform Customs & Practice (UCP 600 & eUCP v2.1)**: Commercial Letters of Credit (Sight, Deferred, Acceptance Usance, Negotiation) with issuing/confirming bank workflows and presentation deadlines.
  - **Demand Guarantees & Standby Letters of Credit (URDG 758 / ISP98)**: International performance bonds, advance payment guarantees, and tender bonds with independent payment undertakings.
  - **Documentary Collections (URC 522)**: Documents against Payment (D/P) and Documents against Acceptance (D/A) processing.
  - **Deterministic UCP 600 & ISBP 745 Discrepancy Validator**:
    - **Presentation Deadline (Art. 14c & ISBP A19)**: 21-calendar-day strict limit after shipped-on-board date.
    - **Tolerance Rules (Art. 30)**: Standard $+/-5\%$ tolerance monitoring on amount and drawings.
    - **Commercial Invoice (Art. 18)**: Strict currency matching and literal goods description verification against Field 45A.
    - **Transport Documents (Arts. 19–27)**: Mandatory _Clean on Board_ verification and rejection of claused bills of lading.
    - **Insurance Coverage (Art. 28)**: Statutory minimum $110\%$ CIF/CIP invoice value verification and inception date audit.
  - **Bank Fee & Commission Engine**: Quarterly opening fee calculation ($\ge 90\text{ days}$), confirmation risk spread, discrepancy penalties, and amendment charges.
  - **SWIFT Telematics & Official PDF Output**:
    - Standardized **SWIFT MT700** (Issue of Documentary Credit) and **SWIFT MT734** (Advice of Refusal) generators.
    - Official **Trade Credit Presentation Dossier PDF** under UCP 600.
    - Official **UCP 600 / ISBP 745 Discrepancy Examination Report PDF**.
    - Official **Demand Guarantee Certificate PDF** under URDG 758.
  - **Interactive Workbench (`/trade-finance`)**: 3-tabbed interface with top KPIs, credit inventory, discrepancy auditor, and bank fee simulator.

## [1.8.0] - 2026-08-29

### 🌟 Added

- **FuelEU Maritime, EU ETS & Fleet Decarbonization Engine (Regulation (EU) 2023/1805 & Directive (EU) 2023/959)**:
  - **Well-to-Wake (WtW) GHG Intensity Accounting**: Multi-fuel consumption accounting ($g\text{CO}_2\text{eq/MJ}$) including LCV and WtW factors for VLSFO, MGO, HFO, LNG (with methane slip), Bio-MGO (HVO), Bio-LNG, E-Methanol (RFNBO), and Onshore Power Supply (OPS).
  - **Statutory Reduction Trajectory & Compliance Balance (CB)**: Reduction targets from $91.16\text{ }g/\text{MJ}$ baseline ($-2\%$ 2025–2029: $89.34\text{ }g/\text{MJ}$, $-6\%$ 2030, down to $-80\%$ in 2050).
  - **Remedial Penalty & OPS Berth Non-Compliance**: Deterministic calculation of statutory financial penalties ($2,400\text{ €/t VLSFO-equiv}$) and port hotel load OPS electricity penalties ($1.50\text{ €/kWh}$).
  - **Fleet Compliance Pooling & Flexibility (Arts. 20–21)**: Pooling mechanics enabling zero-penalty neutralization between green vessels (E-Methanol/Biofuel) and conventional vessels (VLSFO), alongside banking and borrowing (1.10x).
  - **EU ETS Maritime & Green BAF Engine**: Geographical scope allocation ($100\%$ intra-EU & berth, $50\%$ extra-EU) covering $\text{CO}_2$, $\text{CH}_4$ (GWP 28), and $\text{N}_2\text{O}$ (GWP 265), with Green BAF surcharge breakdown per TEU and 40ft container.
  - **Telematics & Official Documentation**:
    - Standardized **EMSA THETIS-MRV / FuelEU XML** telematics message generator.
    - Official **FuelEU Maritime & EU ETS Compliance Certificate PDF** for Classification Society verifiers (DNV / Bureau Veritas).
    - Official **Bunker Delivery Note & Voyage GHG Emissions Audit Sheet PDF**.
  - **Dedicated FuelEU Workbench (`/fueleu-maritime`)**: 3-tabbed interactive interface for voyage GHG accounting, EU ETS carbon liability simulator, and fleet pooling manager.

## [1.7.0] - 2026-08-28

### 🌟 Added

- **Customs Warehouse, Free Zone & Special Regimes Engine (CAU Arts. 210–242 & AEAT)**:
  - **Union Customs Code (UCC / CAU) Special Regimes**:
    - **Bonded Customs Warehouse (DA - Regime 7100)**: Indefinite customs duty and import VAT suspension for non-Union goods.
    - **Non-Customs Bonded Warehouse (DDA - Regime 7600)**: VAT exemption under Spanish VAT Act (Ley 37/1992) for operations assimilated to imports.
    - **Temporary Storage Facility (ADT - Art. 149 UCC)**: Automated 90-day maximum stay deadline tracking and infraction alerts.
    - **Free Zone (ZF)**: Fiscal perimeter management for duty-free storage.
  - **Comprehensive Guarantee & Bank Bond (GRN) Management (UCC Arts. 89–98)**:
    - Real-time credit availability tracking ($\text{Available} = \text{Limit} - \sum (\text{Duty} + \text{VAT Suspendido})$).
    - Discharge Tax Settlement Simulator: Free Circulation (Regime 4071) vs Third Country Re-exportation (Regime 3171).
  - **Official Customs Stock Ledger (Libro Oficial de Existencias AEAT)**:
    - Immutable sequential ledger bookkeeping of entries, usual handlings, and discharges.
    - Automated validator of **Authorized Usual Forms of Handling** under Article 220 UCC (Annex 71-03: CE marking, repacking, testing, preservation).
  - **Official Documentation Outputs in PDF**:
    - Official **Customs Bonding Document (DVD PDF)**.
    - Official **Customs Stock & Suspended Debt Certificate PDF**.
  - **Dedicated Customs Warehouse Workbench (`/customs-warehouse`)**: 3-tabbed interactive interface for inventory lots monitoring, bank bond credit tracking, and facility capacity auditing.

## [1.6.0] - 2026-08-28

### 🌟 Added

- **Rail Intermodal Freight & Trans-European Corridors Engine (COTIF / CIM & TEN-T 750m)**:
  - **COTIF / CIM Regulatory Framework**: Uniform Rules governing international carriage of goods by rail, 17 SDR/kg statutory carrier liability limitation, and official **CIM Consignment Note PDF (UIC 992)**.
  - **Train Consist Dynamics & Braking Physics Engine**: Deterministic calculation of total convoy length vs 750m TEN-T corridor limits, train gross tonnage, total braked weight, and statutory brake percentage verification ($\ge 65\%$).
  - **UIC Line Category & Axle Load Auditor (EN 15528)**: Axle load distribution verification against infrastructure classes: Category A (16.0 t/axle), Category B (18.0 t/axle), Category C (20.0 t/axle), Category D (22.5 t/axle).
  - **P400 Rolling Motorway & Intermodal Compatibility**: Dedicated pocket wagons (Sdggmrss T3000e / Sggmrss 90') and gauge clearance checks for P400 semitrailers.
  - **European Union Railway Agency (ERA) TAF-TSI Telematic Messaging**: Standardized **TAF-TSI XML** generator for train composition data interchange with Infrastructure Managers (Adif, SNCF Réseau, DB Netze).
  - **Official Train Composition & Brake Sheet PDF**: Bilingual _Boletín Oficial de Composición de Tren y Frenado_ with driver sign-off.
  - **Dedicated Rail Freight Workbench (`/rail-freight`)**: 3-tabbed interactive interface for CIM tracking across Mediterranean (RFC6) & Atlantic (RFC4) corridors, train formation simulator, and rolling stock audit.

## [1.5.0] - 2026-08-28

### 🌟 Added

- **Carbon Border Adjustment Mechanism (CBAM) & Scope 3 Decarbonization Engine (EU Reg. 2023/956)**:
  - **Comprehensive 6-Sector CBAM Catalog**: Mapped CN/TARIC codes and default emission benchmarks for Iron & Steel, Aluminium, Cement, Fertilizers, Hydrogen, and Electricity.
  - **Embedded Emissions Calculation Engine**: 100% deterministic calculation of Direct (Scope 1 process), Indirect (Scope 2 electricity), and complex precursor emissions ($SE_{\text{total}} = SE_{\text{direct}} + SE_{\text{indirect}} + SE_{\text{precursor}}$).
  - **Verified Installation Audit vs EU Defaults**: Benchmarking of verified third-country plant emission certificates against European Commission default baseline values.
  - **Article 9 Foreign Carbon Price Deduction & EU ETS Valuation**:
    - Carbon liability calculation based on weekly average EU ETS quota spot rates (€/tCO2e).
    - Statutory deduction of carbon taxes and ETS certificates effectively paid in country of origin (e.g. UK ETS, China National ETS).
  - **European Commission Official Reporting Formats**:
    - Telematic **XML Generator for the EU CBAM Transitional Registry (DG TAXUD)** following official XSD schema (Header, Declarant, Importer, Emissions, Precursors, Foreign Carbon Credits).
    - Official bilingual **CBAM Embedded Emissions & Carbon Liability Declaration Certificate PDF**.
  - **Dedicated CBAM Workbench (`/cbam`)**: 3-tabbed interactive interface for quarterly filings monitoring, emissions/precursors simulator, and EU ETS financial liability reconciliation.

## [1.4.0] - 2026-08-28

### 🌟 Added

- **Cold Chain & Temperature-Controlled Pharma/Reefer Monitoring Engine (EU GDP & EN 12830)**:
  - **Regulated Cold Chain Profiles**: Built-in coverage for Ultra-Cold ($-80^\circ\text{C}$ to $-60^\circ\text{C}$ Dry Ice UN 1845), Frozen ($-25^\circ\text{C}$ to $-15^\circ\text{C}$), Refrigerated Pharma ($+2^\circ\text{C}$ to $+8^\circ\text{C}$), Controlled Room Temperature CRT ($+15^\circ\text{C}$ to $+25^\circ\text{C}$), and Fresh Perishables ($+0^\circ\text{C}$ to $+4^\circ\text{C}$).
  - **Arrhenius Mean Kinetic Temperature (MKT) Calculator**: 100% deterministic MKT engine implementing standard activation energy ($\Delta H = 83.144\text{ kJ/mol}$) and thermal excursion duration/severity analysis.
  - **Cold Chain Thermal Physics Simulator**:
    - Dry Ice (UN 1845) sublimation kinetics and remaining transit holdover hours.
    - Reefer Genset diesel fuel burn rate ($\text{L/hr}$) and total trip consumption based on temperature differential ($\Delta T$).
  - **GDP Quality Release & Batch Certificate PDF**:
    - Responsible Person (RP / QP) formal quality release workflow (`RELEASED_FOR_DISTRIBUTION`, `QUARANTINE_INVESTIGATION`, `REJECTED_DISPOSAL`).
    - Official bilingual **Pharma Cold Chain & GDP Release Certificate PDF** (EU GDP Guidelines 2013/C 343/01, WHO TRS 961 and EN 12830).
  - **Interactive Cold Chain Workbench (`/cold-chain`)**: 3-tabbed UI for live datalogger telemetry monitoring, thermal simulators, and batch quality release audit.

## [1.3.0] - 2026-08-27

### 🌟 Added

- **Multi-Currency Treasury, Hedging & IATA CASS / Ocean Carrier Auto-Reconciliation Engine**:
  - **Automated 3-Way Match Algorithm**: Deterministic reconciliation between Carrier Invoices (Airlines/CASS, Ocean Navieras, Road Carriers), Internal Bookings/Quotes, and issued Transport Manifests (B/L, AWB, CMR) with configurable variance tolerance ($\pm 1\%$ or $\pm 5\text{ EUR/USD}$).
  - **Demurrage & Surcharge Audit Engine**: Automatic detection and flagging of unauthorized detention/demurrage charges, double-billed fuel (BAF), and terminal handling (THC) discrepancies.
  - **Multi-Currency Treasury & FX Risk Monitor**: Real-time reference rate matrix (EUR base vs USD, GBP, CNY, JPY, CHF, AED), realized/unrealized FX gains & losses, unhedged exposure risk grading, and 30/60/90-day cash flow liquidity forecasting.
  - **Formal Legal Dispute & Settlement PDFs**:
    - **Carrier Freight Dispute / Debit Note PDF (_Nota de Cargo y Carta de Discrepancia_)** itemizing unauthorized surcharges with formal 14-day credit note requisition.
    - **Official Carrier Settlement Statement PDF (_Estado de Liquidación y Orden de Pago_)** detailing approved net payable amounts, IATA CASS withholdings/commissions, and official treasury sign-off.
  - **Dedicated Treasury Workbench (`/treasury`)**: 3-tabbed interactive UI (3-Way Match Conciliator, FX Treasury Monitor, and Disputes Center) with live 3-way match simulator modal.

## [1.2.0] - 2026-08-27

### 🌟 Added

- **Customs Clearance & TARIC Engine**:
  - Implemented full 54-box **DUA / SAD (Single Administrative Document)** customs declaration workflow.
  - TARIC tariff calculator computing customs duty, VAT basis (DUA Box 46), and anti-dumping rates based on HS / Combined Nomenclature codes.
  - European Union & United Nations trade sanctions screening engine.
  - Telematic export to official DUA XML and bilingual DUA PDF.
- **IATA e-Freight & Air Cargo Engine**:
  - Full e-AWB (MAWB / HAWB) management with automated **IATA Modulo-7 checksum verification**.
  - Air cargo volumetric rating engine with 1:6000 density factor ($1\text{ m}^3 = 167\text{ kg}$).
  - IATA Dangerous Goods Regulations (DGR) and lithium battery (UN 3480 / UN 3481) compliance screening.
  - Cargo-XML / Cargo-IMP (FWB / FHL) EDI messaging engine and official IATA AWB PDF export.
- **Incoterms® 2020 & Commercial Freight Contracting Engine**:
  - Complete 11-rule ICC Incoterms® 2020 catalog (`EXW`, `FCA`, `CPT`, `CIP`, `DAP`, `DPU`, `DDP`, `FAS`, `FOB`, `CFR`, `CIF`) across 10 lifecycle stages.
  - Multimodal and containerized cargo compatibility guardrails (preventing misuse of maritime terms on container freight).
  - Minimum mandatory insurance calculation (Institute Cargo Clauses A for `CIP` vs Clauses C for `CIF` at 110% value).
  - Bidirectional customs valuation normalizer under EU Union Customs Code (UCC) Art. 70–74.
  - Bilingual (EN/ES) commercial contract generation with digital signature blocks.
- **Automated Cargo Claims & Insurance Subrogation Engine**:
  - Statutory carrier liability calculators for **Hague-Visby / Hamburg Rules** ($\max(2.00\text{ SDR/kg}, \; 666.67\text{ SDR/pkg})$), **Montreal Convention 1999** ($22.00\text{ SDR/kg}$), **CMR Convention** ($8.33\text{ SDR/kg}$), and **CIM / COTIF** ($17.00\text{ SDR/kg}$).
  - Dynamic SDR-to-EUR currency converter and statutory notice deadline expiration alerts.
  - Automatic generation of **Notice of Claim / Carrier Protest Letters** and **Subrogation Receipts & Assignment of Rights** (Art. 43 LCS).
- **Automated Road Freight (FTL/LTL) & e-CMR Dispatch Engine**:
  - Dual document generation for **Geneva 24-box e-CMR** and **Spanish Carta de Porte Nacional** (Ley 15/2009 & RDL 3/2022).
  - **ADR 2025 Section 1.1.3.6 (1,000-Point Rule)** small load exemption engine with orange plate requirement indicators and tunnel restriction code screening.
  - Standard 33-Euro-pallet ($13.6\text{ m}$ trailer) / 24,000 kg payload capacity utilization meter.
  - **EU Regulation EC 561/2006** tachograph driver schedule generator computing 4.5h driving segments and 45-minute mandatory rest breaks.

---

## [1.1.0] - 2026-08-08

### 🌟 Added

- **Security & RBAC**: Implemented JWT Authentication and Role-Based Access Control (`@fastify/jwt`).
- **Real-Time WebSockets**: Fastify WebSocket integration for instant system event dispatching.
- **Micro-Frontends (MFE)**: Extracted Warehouse Operations into a federated MFE using Vite Module Federation.
- **Container Planner 3D & LCL Engine**: 3D visual bin packing, center of gravity, and groupage consolidation.
- **Automated E2E Testing**: Bootstrapped Playwright test suite for super-app regression testing.
- **Dark Glassmorphism Design System**: Unified design tokens with Framer Motion animations across all packages.

---

## [1.0.0] - 2026-06-01

### 🌟 Added

- Initial stable release of Atlas Logistics Monorepo (Turborepo + pnpm).
- Basic sailing schedules, ocean freight rate comparison, and BPMN 2.0 visual modeler.
