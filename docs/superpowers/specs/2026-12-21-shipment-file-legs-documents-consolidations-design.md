# Design: Shipment File Legs, Transport Documents and Consolidations

- **Date**: 2026-12-21
- **Status**: Draft, awaiting product-owner approval
- **Builds on**: [Phase 1 design](2026-12-17-shipment-file-design.md), [Phase 2 design](2026-12-19-shipment-file-phase-2-design.md) and [ADR 0091](../../adr/0091-role-aware-door-to-door-shipment-file.md) (§2.7 sketches legs, documents and consolidations)
- **Scope**: SQLite/Drizzle schema (`src/db/schema/shipment-files.ts` and a new `src/db/schema/shipment-file-transport.ts`), pure engines (`src/scm/engines/`), the shipment-file module (`src/modules/shipment-files/`), the MLETR service (`src/services/mletr/`), finance `costs`, the React file workspace (`packages/frontend/src/components/ShipmentFile/`)
- **Delivery**: five staged deliveries, one PR each, in the order of §6.0

---

## 1. Intent and the why

Phases 1 and 2 built the door-to-door file around **phases**: eleven Incoterm-split segments with milestones, ownership and links. A phase says *who* is responsible for the main carriage, but not *how* the cargo moves. Three things that every forwarder, NVOCC and carrier works with every day are still missing:

1. **Legs.** A main carriage of "Shanghai → Valencia" is really a feeder to Singapore, a mother vessel to Valencia and a truck to Madrid. Atlas has no place to record each leg with its mode, carrier and vessel/voyage, flight or plate, nor its planned and actual departure and arrival. The `primary_mode` of a file is typed in by hand and can say "SEA" for a file that also moves by truck. The only leg-like table, `route_segments`, is used by seeds alone.
2. **Transport documents.** The house bill a forwarder issues to its customer and the master bill the carrier issues to the forwarder are the backbone of a file, but Atlas cannot register them against a file, cannot number or print a house bill, and keeps air waybills without an owner. That is why air waybills can only be linked by super admins today (`LINK_TYPE_OPERATOR_ONLY`). The electronic bill of lading registry (MLETR) exists, but it is tied to shipments and smart-contract escrow, not to a file's documents.
3. **Consolidations.** A forwarder groups several customers' files into one container, one air master or one groupage truck. Today the only consolidation table is the SCM `consolidation_consolidations` with a JSON list of members and no foreign keys. Nothing propagates the vessel's departure to every file in the box, checks that the box is not overfull, or splits the master freight cost across the files.

**Success looks like this:**
- An operator opens a file, clicks "Propose legs" once, gets the legs pre-filled from the linked booking, shipment or air waybill, corrects them and saves. From then on the legs are theirs. The file's mode reads "Multimodal" because the legs say sea plus truck.
- A forwarder issues a numbered, sealed house bill PDF from the file in a few clicks, registers the carrier's master bill, and, when the customer wants it, issues the house bill as an eBL and endorses it to a bank.
- A forwarder builds an LCL console, adds five files, sees "87% of a 40' HC by volume", records the vessel's departure once and sees it on all five files. It enters the master freight and every file gets its share as a cost.

---

## 2. Decisions confirmed by the product owner

These were settled in conversation on 2026-12-21 and are not open for the builder.

1. **One design, staged delivery** (option A). Legs, documents and consolidations are designed together because they reference each other, and are built in five deliveries.
2. **Leg data is entered by hand, with a one-time proposal** (option 2). When a file has no legs, Atlas proposes legs copied once from the file's links (shipment, booking, air waybill: vessel/voyage, ports, flight). After that copy the legs belong to the user. There is **no ongoing sync** from those records.
3. **Documents: register, issue house documents, and eBL** (option 3). Atlas registers any transport document, issues house documents (HBL, HAWB, CMR) as numbered PDFs, and handles the electronic bill of lading.
4. **Consolidations: grouping, propagation, capacity and cost allocation** (option 3).
5. **Delivery order** ("procede"):
   1. Legs.
   2. Transport documents and house issuance.
   3. eBL.
   4. Consolidations and milestone propagation.
   5. Capacity and cost allocation.
6. **Storage approach** (option A): new file-scoped tables with real foreign keys, linked to the existing `airway_bills`, `road_consignments`, `documents`, MLETR and `costs` tables. The SCM tables are not extended (see §5.1).

---

## 3. Goals, non-goals, anti-goals

### Goals

1. A file holds an ordered list of legs, each with one mode and one carrier, inside the pre-carriage, main-carriage or on-carriage phase.
2. Legs carry planned and actual departure and arrival as milestones, with the existing trust and corrections-history rules.
3. A file's `primary_mode` is derived from its legs once it has any.
4. Any transport document (house, master or co-load submaster) can be registered against a file or a consolidation, with its leg range, release type and status.
5. A forwarder or carrier file can issue a house document as a numbered, server-sealed PDF.
6. A house bill of lading can be issued as an eBL in the existing MLETR registry, then endorsed and surrendered from the file.
7. A company can group its own files into a consolidation that has one shared leg and one master document. Milestones of the shared leg reach every member file.
8. A consolidation shows its capacity use, warns above 90% and blocks above 100% unless the user forces it with a reason.
9. Master costs entered on a consolidation are split across members and posted as costs on each member's primary shipment.

### Non-goals

- **Cross-tenant sharing.** A consolidation's members belong to the consolidation's company. A co-loader outside Atlas is recorded as the issuer of a SUBMASTER document, not as a tenant.
- **Ongoing sync** between legs and bookings, shipments or air waybills. Bookings keep their own vessel and voyage fields.
- **Issuing master documents.** Masters are registered, never issued by Atlas.
- **Issuing FBL, CIM or SWB as PDFs.** They are registered only in this design. HBL, HAWB and CMR are issued.
- **Stowage planning.** The LCL 3D stowage stays in `src/routes/operations/lcl.routes.ts`; the consolidation only links to it.
- **Estimated dates propagated from a consolidation.** Only planned and actual dates propagate. Estimates stay per file.
- **Currency conversion in cost allocation.** Each master cost line is split in its own currency.
- **A UI for numbering-series prefixes.** Default prefixes are created on first use; changing a prefix is API-only in this design.
- **Carrier APIs** (DCSA, IATA ONE Record) feeding legs or documents.

### Anti-goals (failure even if it "works")

- A leg, document or consolidation milestone is edited by a company that does not arrange that phase and does not have it in its service scope.
- Two sources of truth for the same leg or consolidation (for example the new tables plus the SCM tables, both written).
- A house document number is reused, or two issued house documents of one company and type share a number.
- A member file's shared leg drifts from the consolidation's shared leg.
- A cost allocation that does not add up to the master cost, or that leaves posted costs from an earlier split in place after a recalculation.
- A propagated date that overwrites a value without leaving a row in `file_milestone_corrections`.
- An eBL whose holder or status in the file disagrees with the MLETR ledger.

---

## 4. Constraints

- **Stack**: Fastify v5, Drizzle `1.0.0-rc.5` with folder migrations under `drizzle/` (latest: `20261220185428_shipment_file_corrections_nullable_new`), SQLite WAL with foreign keys on, React 19, TanStack Query, `pdfkit` for PDFs.
- **Repository rules** (`AGENTS.md`), as in phase 2:
  - One Drizzle folder migration per delivery, applied with `pnpm run db:migrate`, passing `node scripts/check-ddl-drift.mjs`.
  - Every new route has an OpenAPI schema with tags, summary, `buildErrorResponses([...])` and `items` on arrays.
  - No `z.any()` in `src/`. Enum parameters use the schema enum tuple types.
  - `Date` objects for timestamp columns, raw objects for JSON columns. No JSON column for keyed structure (phase 1 spec, line 71).
  - JSDoc headers, `// ==== N. SECTION ====` banners, English only, zero `innerHTML`, i18n in en/es/de/fr, WCAG 2.1 AA.
  - Tests clean up only what they create (`tests/helpers/shipment-file-cleanup.ts`). Integration tests that touch `mletr_*` clean up only their own records. No personal names in fixtures.
  - Addresses use the 25-code taxonomy (`src/db/schema/core/address-taxonomy.ts`); holdings are never operational addresses.
- **Pure engines** in `src/scm/engines/` do not import `drizzle-orm`, `@libsql/client` or `fastify`.
- **Tenancy**: every read and write goes through `loadFileForCaller` / `loadWritableFile` for file-scoped rows and an equivalent `loadConsolidationForCaller` / `loadWritableConsolidation` for consolidations. Super admins cross tenants as today.
- **Finance is shipment-based**: `costs.shipment_id` is required (`src/db/schema/finance.ts:175`). Costs reach a file only through its `PRIMARY_SHIPMENT` link.
- **MLETR records need a shipment**: `mletr_transferable_records.shipment_id` is NOT NULL.
- **Frontend size**: pages under 1,000 lines (target under 700). New UI goes into components under `components/ShipmentFile/` and a new `components/Consolidation/`.

---

## 5. Approaches considered

### 5.1 Where legs, documents and consolidations live

1. **New file-scoped tables with real foreign keys (chosen).** `file_legs`, `transport_documents`, `document_number_series`, `consolidations`, `consolidation_members`, `consolidation_milestones`, `consolidation_capacity_units`, `consolidation_master_costs` and `consolidation_cost_allocations`, all keyed to `company_id` or to a file. They link to existing records rather than copying them. `route_segments` and the SCM consolidation table are retired.
   - *For*: the same tenancy (`company_id`), ownership and foreign-key discipline as phases 1 and 2. The workspace reads them in the same aggregate query.
   - *Against*: the SCM v1 API loses its consolidation routes, and some data (air waybill weights, booking vessel) exists in two places by design, because the proposal is copied once.
2. **Extend the SCM tables** (`transport_plan_transport_legs_v2`, `document_mgmt_documents`, `consolidation_consolidations`). Rejected.
   - *Against*: they are scoped by `organization_id` / `branch_id` rather than `company_id`, keep members, versions and equipment as JSON, and have no foreign keys. Every file rule (ownership, service scope, tenancy) would need a translation layer.
3. **New tables kept in sync with the SCM tables.** Dropped early: two sources of truth (anti-goal).

### 5.2 eBL registry

1. **Reuse the MLETR registry (chosen).** A transport document with release type `EBL` points to its `mletr_transferable_records` row. Issue, endorse and surrender go through `MletrLedgerService`. One hash chain, one holder.
2. **A second, file-specific endorsement chain.** Rejected: two registries would disagree on the holder (anti-goal).

### 5.3 Posting allocated costs

1. **One `costs` row per member share on the member's primary shipment (chosen)**, with `source_type = 'CONSOLIDATION_PRORATE'` and `source_entity_id` = the allocation row. Finance, job costing and AP reconciliation keep working unchanged.
2. **Allocations kept only in the consolidation tables.** Rejected: finance is shipment-based, and the file's P&L would never see the master freight.

---

## 6. Design

### 6.0 Deliveries

Each delivery is shippable on its own and ends with the full gate run (§6.11).

| # | Delivery | Migration | Depends on |
|---|---|---|---|
| 1 | Legs, leg milestones, derived `primary_mode`, retire `route_segments` | `file_legs` | — |
| 2 | Transport documents, number series, house PDF issuance, AWB ownership | `transport_documents`, `document_number_series` | 1 |
| 3 | eBL on house bills through MLETR | `transport_documents.mletr_record_id` | 2 |
| 4 | Consolidations, members, shared leg, milestone propagation, retire SCM consolidations | `consolidations`, `consolidation_members`, `consolidation_milestones`, FK columns on `file_legs` and `transport_documents` | 1, 2 |
| 5 | Capacity and cost allocation | `consolidation_capacity_units`, `consolidation_master_costs`, `consolidation_cost_allocations` | 4 |

### 6.1 The editing rule for legs and documents

Phase 2's rule carries over unchanged: **a company edits what it arranges or has in its service scope, and reads the rest.**

- A new pure helper, `canEditTransportItem({ segmentOwnership, lockedByConsolidation })`, returns true when `isEditableOwnership(segmentOwnership)` (OWN or PROVIDER_SCOPE) and the item is not locked by a consolidation.
- **Legs** use the ownership of their own segment.
- **House documents** use the ownership of the segment of their `from_leg`. A house document whose range crosses into a segment the caller cannot edit can still be edited, as long as its first leg is editable (my call: the issuer is the party that takes the cargo at the start of the range).
- **Master documents on a file** (direct shipments) follow the same rule as house documents. Master documents on a consolidation follow the consolidation's rule (§6.7).
- **Leg milestones** use the existing `canEditMilestone` with the leg's segment, so phase 2's rules (including counterparty trust reporting by traders) apply unchanged.
- Failures answer `403 FILE_SEGMENT_NOT_OWNED` (existing) or `409 LEG_LOCKED_BY_CONSOLIDATION` (new).

### 6.2 Delivery 1: legs

#### Data model: `file_legs`

| Column | Type | Notes |
|---|---|---|
| `id` | text PK | prefix `fleg_` |
| `file_id` | text NOT NULL, FK `shipment_files.id` ON DELETE CASCADE | |
| `segment_id` | text NOT NULL, FK `file_phase_segments.id` ON DELETE CASCADE | must be a PRE_CARRIAGE, MAIN_CARRIAGE or ON_CARRIAGE segment of the same file (service check, `422 LEG_SEGMENT_INVALID`) |
| `sequence` | integer NOT NULL | order across the whole file; unique `(file_id, sequence)` |
| `mode` | text NOT NULL, enum `LEG_MODES` = SEA / AIR / ROAD / RAIL / BARGE | |
| `from_address_id` | text, FK `addresses.id` | nullable: a proposal may not resolve a port |
| `to_address_id` | text, FK `addresses.id` | nullable, as above |
| `contracting_carrier_address_id` | text, FK `addresses.id` | the carrier the cargo is booked with |
| `performing_carrier_address_id` | text, FK `addresses.id` | the carrier that operates the vehicle (slot charters, code shares); null means same as contracting |
| `transport_means_name` | text | vessel or train name |
| `transport_ref` | text | voyage, flight number, truck plate or train number |
| `imo_number` | text | SEA and BARGE only |
| `load_type` | text, enum FCL / LCL | SEA and BARGE only; nullable. Set to LCL automatically when the leg joins an LCL_CONSOLE. |
| `proposed_from_link_id` | text, FK `file_links.id` ON DELETE SET NULL | provenance of a proposed leg; display only |
| `consolidation_id` | text, FK `consolidations.id` ON DELETE SET NULL | added in delivery 4 (§6.7) |
| audit fields | | `commonAuditFields` |

- **Carrier types.** The service checks that carrier addresses carry the type that matches the mode: `OCA` for SEA and BARGE, `ACA` for AIR, `RCA` for ROAD and RAIL (`422 LEG_CARRIER_TYPE_MISMATCH`). Holdings are refused as everywhere else.
- **Transshipment** is two legs in the same segment. Nothing else marks it.
- **Ordering.** `sequence` must follow segment order (all PRE_CARRIAGE legs before MAIN_CARRIAGE before ON_CARRIAGE). The service rejects an order that breaks it (`422 LEG_ORDER_INVALID`). Reordering is one call that rewrites all sequences of the file in one transaction.
- **Continuity** (warning only): when a leg's `to_address_id` differs from the next leg's `from_address_id`, the API returns a `gaps` list and the UI shows a warning on that join. It never blocks a save.
- **Deleting a leg** deletes its LEG milestones (same transaction). Deleting a leg that a house document uses as `from_leg` or `to_leg` is refused (`409 LEG_IN_USE_BY_DOCUMENT`).

#### Leg milestones

- Leg milestones are `file_milestones` rows with `scope_type = 'LEG'`, `scope_ref_id = <leg id>` and `segment_id` = the leg's segment. The unique index `(file_id, scope_type, scope_ref_id, code, occurrence)` already covers them.
- **Codes**: the existing `DEPARTED` and `ARRIVED`. Each leg gets both from a template when it is created, with `planned_at` and `actual_at` empty. `SEGMENT_ALLOWED_CODES` gains an entry for LEG scope that allows only these two.
- **Owner side**: the carrier (`CARRIER`), as for the segment's own departure and arrival milestones.
- **Leg and document milestones do not drive file status (my call).** Today `recomputeFileStatus` (`file-milestones.service.ts:155`) passes every milestone of the file to `deriveOpsStatus`, whatever its scope. Without a change, a pre-carriage leg's DEPARTED would set IN_TRANSIT, and every leg ARRIVED without an actual would block OPS_COMPLETE. Delivery 1 therefore filters out rows with `scope_type` LEG or DOCUMENT before calling `deriveOpsStatus`. Legs reach the status only through the roll-up below, so phase 1's status gates do not change.
- **Roll-up into segments (my call).** An actual leg date fills one segment milestone, only when that milestone has no actual yet, with the same date and `source = SYSTEM`. It never overwrites an existing actual. The targets per segment are:

  | Segment | Leg event | Fills |
  |---|---|---|
  | PRE_CARRIAGE | first leg's actual DEPARTED | `PICKED_UP` |
  | MAIN_CARRIAGE | first leg's actual DEPARTED | `DEPARTED` |
  | MAIN_CARRIAGE | last leg's actual ARRIVED | `ARRIVED` |
  | ON_CARRIAGE | first leg's actual DEPARTED | `OUT_FOR_DELIVERY` |

  Pre-carriage and on-carriage arrivals fill nothing: arriving at a port or a door is not proof of `GATE_IN_FULL` or `DELIVERED`, which stay manual.
- History and trust arbitration work unchanged, because leg milestones go through `writeMilestone`.

#### Derived `primary_mode`

- A new pure function `derivePrimaryMode(legs, currentMode)` in `src/scm/engines/`, where each leg carries its `segmentCode`, `mode` and `loadType`:

  | Legs | Result |
  |---|---|
  | none | `currentMode` (unchanged, still editable by hand) |
  | all SEA | `SEA_LCL` when any MAIN_CARRIAGE leg has `load_type = LCL`; otherwise `SEA_FCL`. This covers an LCL booked with an outside co-loader as well as an Atlas console. |
  | all AIR / all ROAD / all RAIL | `AIR` / `ROAD` / `RAIL` |
  | all BARGE, or more than one mode | `MULTIMODAL` |

- It runs inside every leg write and consolidation membership change, and writes `shipment_files.primary_mode`.
- A derived mode change re-runs `ensureFileSegments`, exactly as a manual mode change does today. It is additive: it seeds the new mode's template milestones (for example `EMPTY_RETURNED` when a file becomes SEA_FCL) and never removes existing ones.
- `PATCH /api/files/:id` with a `primaryMode` while the file has legs answers `422 PRIMARY_MODE_DERIVED`.

#### The one-time proposal

- `GET /api/files/:id/legs/proposal` builds proposed legs from the file's links. It **writes nothing**. It answers `409 LEGS_ALREADY_EXIST` when the file already has legs: the proposal is offered once, for an empty file.
- Sources, in this order, each adding the legs it can describe:
  - **Booking** (`BOOKING` link and its ocean booking details): one SEA leg in MAIN_CARRIAGE with vessel, voyage, port of loading and discharge, and carrier.
  - **Air waybill** (`AIRWAY_BILL` link): one AIR leg in MAIN_CARRIAGE with flight number, origin and destination airport and airline. The flight date becomes the planned departure.
  - **Primary shipment** (`PRIMARY_SHIPMENT`): the SEA leg's fields when no booking is linked.
- Port and airport codes resolve to addresses through `address_identifiers` (UN/LOCODE, IATA). Carriers resolve through SCAC and IATA airline prefix. A code that does not resolve leaves the address null and the leg flagged "incomplete" in the response.
- Only legs in segments the caller can edit are proposed.
- The UI shows the proposal as an editable draft. `POST /api/files/:id/legs/bulk` saves it in one transaction with `proposed_from_link_id` set. Proposed planned dates are saved as `PLANNED` with `source = IMPORT`.

#### API (delivery 1)

| Method and path | Purpose |
|---|---|
| `GET /api/files/:id` | the aggregate gains `legs` (ordered, with their milestones and a `canEdit` flag) and `legGaps` |
| `GET /api/files/:id/legs/proposal` | one-time proposal |
| `POST /api/files/:id/legs` | add one leg |
| `POST /api/files/:id/legs/bulk` | save a proposal |
| `PATCH /api/files/:id/legs/:legId` | edit a leg |
| `PUT /api/files/:id/legs/order` | reorder (`{ legIds: string[] }`) |
| `DELETE /api/files/:id/legs/:legId` | delete a leg |

Leg milestones use the existing milestone endpoints with `scopeType: 'LEG'` and `scopeRefId`.

#### Events

New outbox events `file.leg_added`, `file.leg_changed`, `file.leg_removed`, published with `publishFileEvent`.

#### UI (delivery 1)

- A **Legs panel** (`components/ShipmentFile/Panel/Legs.tsx`) below the phase strip. It shows one row per leg, grouped under its phase: mode icon, from → to, carrier, vessel/voyage or flight or plate, planned and actual departure and arrival.
  - Editable rows offer edit, reorder and delete. Read-only rows show the existing lock styling.
  - A gap between two legs shows a warning on the join.
- An empty file with editable transport phases shows **"Propose legs from links"** and **"Add leg"**. After a save the proposal button disappears.
- A **leg drawer** (`Drawer/Leg.tsx`) holds the form: mode, carrier pickers filtered by the address type for the mode, address pickers, vehicle fields shown per mode.
- Leg milestone dates are edited inline in the row through the existing milestone mutation hooks, and the history drawer from phase 2 opens from them.
- The header shows the derived mode with a tooltip "Derived from legs" when legs exist.

#### Retiring `route_segments`

The delivery 1 migration drops `route_segments`. Its references in `src/db/schema/operations.ts`, `src/db/seeds/operations.seed.ts` and `src/db/seeds/remediation/foreign-key-backfill.ts` are removed. The canonical `sh_demo_01` file gets seed legs instead (feeder plus mother vessel plus on-carriage truck), so the demo shows the panel.

### 6.3 Delivery 2: transport documents

#### Data model: `transport_documents`

| Column | Type | Notes |
|---|---|---|
| `id` | text PK | prefix `tdoc_` |
| `company_id` | text NOT NULL, FK `companies.id` | owner; for file documents it equals the file's company |
| `file_id` | text, FK `shipment_files.id` ON DELETE CASCADE | set for house documents and for master documents of a direct shipment |
| `consolidation_id` | text, FK `consolidations.id` ON DELETE CASCADE | added in delivery 4; set for master and submaster documents of a consolidation |
| `level` | text NOT NULL, enum HOUSE / MASTER / SUBMASTER | |
| `document_type` | text NOT NULL, enum HBL / FBL / HAWB / CMR / CIM / MBL / SWB / MAWB | |
| `number` | text | null only on a DRAFT that Atlas will issue |
| `status` | text NOT NULL, enum DRAFT / ISSUED / RELEASED / VOID | |
| `release_type` | text, enum ORIGINAL / TELEX / SEAWAY / EBL | sea documents only (HBL, FBL, MBL, SWB) |
| `issued_by_atlas` | integer boolean NOT NULL | true for documents numbered and printed by Atlas |
| `issuer_address_id` | text, FK `addresses.id` | carrier, forwarder or co-loader |
| `shipper_address_id`, `consignee_address_id`, `notify_address_id` | text, FK `addresses.id` | |
| `from_leg_id`, `to_leg_id` | text, FK `file_legs.id` | required to issue a house document; optional on a registered (third-party) document. The range is inclusive and follows `sequence`. |
| `packages` | integer | |
| `package_type` | text | UN/ECE rec. 21 code when known |
| `gross_weight_kg` | real | |
| `volume_cbm` | real | |
| `goods_description` | text | |
| `marks_and_numbers` | text | |
| `freight_terms` | text, enum PREPAID / COLLECT | |
| `place_of_issue` | text | |
| `number_of_originals` | integer | ORIGINAL release only; default 3 |
| `revision` | integer NOT NULL default 0 | |
| `issued_at`, `released_at`, `voided_at` | integer timestamp | |
| `void_reason` | text | |
| `pdf_document_id` | text, FK `documents.id` ON DELETE SET NULL | current PDF |
| `airway_bill_id` | text, FK `airway_bills.id` ON DELETE RESTRICT, unique | HAWB and MAWB |
| `road_consignment_id` | text, FK `road_consignments.id` ON DELETE RESTRICT | CMR |
| `mletr_record_id` | text, FK `mletr_transferable_records.id` ON DELETE RESTRICT | delivery 3 |
| audit fields | | |

- **CHECKs** in the migration:
  - exactly one of `file_id` and `consolidation_id` is set;
  - `level = 'HOUSE'` ⇒ `file_id IS NOT NULL` and `document_type IN (HBL, FBL, HAWB, CMR, CIM)`;
  - `level IN (MASTER, SUBMASTER)` ⇒ `document_type IN (MBL, SWB, MAWB)`;
  - `status <> 'DRAFT'` ⇒ `number IS NOT NULL`.
- **Uniqueness**: `(company_id, document_type, number)` among rows with `issued_by_atlas = 1` (partial unique index). Registered third-party documents get `(file_id, document_type, number)` and `(consolidation_id, document_type, number)` unique.
- **Mode check** (service): the legs in the range must include a leg whose mode matches the type (HBL, MBL, SWB: SEA or BARGE; HAWB, MAWB: AIR; CMR: ROAD; CIM: RAIL; FBL: any). The answer otherwise is `422 DOCUMENT_MODE_MISMATCH`.
- **Release type** is required on sea documents before ISSUED and must be null on the others. `EBL` is allowed only on HBL issued by Atlas (delivery 3) and on registered MBL (recorded, not driven, see §6.5).

#### Lifecycle

| From | Action | To | Effect |
|---|---|---|---|
| — | register (third-party) | ISSUED | number required; `issued_by_atlas = false`; `DOCUMENT_ISSUED` milestone with the given date |
| — | create draft (Atlas issues) | DRAFT | no number yet |
| DRAFT | issue | ISSUED | number assigned from the series, PDF rendered and sealed, `issued_at` set, `DOCUMENT_ISSUED` milestone actual |
| ISSUED | amend | ISSUED | Atlas-issued only: `revision + 1`, new sealed PDF, the previous PDF stays in `documents` |
| ISSUED | release | RELEASED | `released_at` set, `DOCUMENT_RELEASED` milestone actual |
| DRAFT or ISSUED | void | VOID | reason required; the number is never reused; an eBL must be voided in MLETR first |

- **Amendments keep the number (my call).** Forwarders correct a house bill under the same number; each amendment raises `revision`, and the PDF shows "Amendment N".
- After RELEASED, a document is read-only. Only void with reason remains open.
- **Release meaning per type**:
  - ORIGINAL: the originals were surrendered;
  - TELEX: the telex release was given;
  - SEAWAY: released at destination;
  - EBL: the eBL was surrendered in MLETR (delivery 3, automatic).
- **Who may issue (my call).** The issue action is offered when the file's `user_role` is `FORWARDER` or `CARRIER`. Every other role registers documents only. Issuing also requires the editing rule in §6.1.

#### Document milestones

- `file_milestones` rows with `scope_type = 'DOCUMENT'`, `scope_ref_id = <document id>` and the segment of the `from_leg`. A registered document without legs uses MAIN_CARRIAGE (my call), and its edit right and mode check follow that segment and the file's `primary_mode`.
- **Consolidation masters** have no file. Their `DOCUMENT_ISSUED` and `DOCUMENT_RELEASED` are written on every member file, with the segment of that member's leg (my call), by the same fan-out as §6.6 propagation.
- Two new codes are added to `MILESTONE_CODES`: `DOCUMENT_ISSUED` and `DOCUMENT_RELEASED`. Owner side: `PROVIDER` for house documents, `CARRIER` for masters.
- They are written by the lifecycle actions, not by hand. Their correction history comes from `writeMilestone`, as for any milestone.

#### Numbering: `document_number_series`

| Column | Type | Notes |
|---|---|---|
| `id` | text PK | prefix `dns_` |
| `company_id` | text NOT NULL, FK `companies.id` | |
| `document_type` | text NOT NULL | the document types Atlas issues, plus `CONSOLIDATION` (delivery 4) |
| `year` | integer NOT NULL | |
| `prefix` | text NOT NULL | default `<TYPE>-<YYYY>-`, for example `HBL-2026-` |
| `next_number` | integer NOT NULL default 1 | |
| `padding` | integer NOT NULL default 5 | |

- Unique `(company_id, document_type, year)`. The row is created on the first issue of the year.
- A number is taken with an atomic `UPDATE … SET next_number = next_number + 1 … RETURNING`, inside the issue transaction, so a failed issue does not consume a number.
- `PATCH /api/document-number-series/:id` (company admin) changes `prefix` and `padding` for future numbers. There is no UI in this design.

#### House PDF and seal

- **Rendering reuses `DocumentSignerService`** (`src/services/documents/document-signer.service.ts`), which already renders HBL, AWB, ECMR and CIM PDFs through `PDFService` (my call). Its existing renderers are extended where the boxes below are missing; no parallel generator is written for a type it already renders. Only when a renderer cannot be extended without breaking its current callers does a new `*.pdf.ts` go in `src/modules/shipment-files/documents/`:
  - `house-bill.pdf.ts`: HBL, with parties, notify, legs in range (pre-carriage, vessel/voyage, port of loading, port of discharge, place of delivery), cargo, freight terms, number of originals, place and date of issue.
  - `house-airway-bill.pdf.ts`: HAWB, reusing the drawing helpers of `AirCargoPdfGenerator` for the IATA boxes.
  - `cmr.pdf.ts`: CMR, with the 24 boxes.
- **Sealing, not eFirma (my call).** eFirma signs in the browser with the user's own key (`signCadenaOriginalWebCrypto` in `packages/shared/src/efirma-crypto.ts`); the server only stamps a seal the client made. Issuing stays one server-side step: the PDF gets the server seal `DocumentSignerService.signDocument` already applies (issuer, user, time, SHA-256 of the bytes), and `verifyAuthenticity` checks it. A browser-signed eFirma step is a later option, not part of these deliveries.
- **Order inside issue and amend.** (1) Render the PDF bytes with `renderPdf` (pure, no writes). A render failure returns `500 DOCUMENT_RENDER_FAILED` and nothing is written. (2) In one transaction: take the number, set the document ISSUED, insert the `documents` row (`type` = the document type, `document_reference` = the number, `shipment_id` = the file's primary shipment when it has one) and the milestone. (3) Write the file to storage after the commit, at the path stored in `documents.url`. When the write fails, the document stays ISSUED and `GET …/pdf` re-renders from the stored payload. The number is never consumed by a failed render.
- `GET /api/files/:id/documents/:docId/pdf` streams the current PDF. It is a protected route, with no public export suffix.

#### Air waybills and road consignments

- **Air waybills get an owner through their document.** Issuing or registering a HAWB or MAWB creates its `airway_bills` row when none is linked. The row is filled from the document and the AIR leg in range: number, pieces, weights, airports, flight. The AWB is then owned by the document's company.
- `linkTargetPredicate` for AWB becomes: the AWB is referenced by a `transport_documents` row of the file's company. This lifts `LINK_TYPE_OPERATOR_ONLY` for those AWBs; unowned AWBs stay super-admin only.
- Linking an existing unowned AWB to a document stays super-admin only (my call): an AWB without an owner cannot be proven to be the tenant's.
- **AWB numbers are global (my call).** `airway_bills.awb_number` stays unique across all companies, and no company column is added. MAWB numbers are globally unique by IATA rule. HAWB numbers are not, so the default HAWB series prefix carries the company: `HAWB-<company code>-<YYYY>-`. Registering a HAWB or MAWB whose number already exists in `airway_bills` and is not linked to a document of the caller's company is refused with `409 AWB_NUMBER_TAKEN`, without saying who holds it; it is never linked across tenants.
- **CMR** documents may point to an existing `road_consignments` row of the file's shipment; ownership through `shipment_id`, as phase 2 already checks.

#### API (delivery 2)

| Method and path | Purpose |
|---|---|
| `GET /api/files/:id` | the aggregate gains `documents` (with `canEdit`, `canIssue`) |
| `POST /api/files/:id/documents` | register a document or create a draft |
| `PATCH /api/files/:id/documents/:docId` | edit a draft or a registered document |
| `POST /api/files/:id/documents/:docId/issue` | issue |
| `POST /api/files/:id/documents/:docId/amend` | amend an Atlas-issued document |
| `POST /api/files/:id/documents/:docId/release` | release (`{ releasedAt? }`) |
| `POST /api/files/:id/documents/:docId/void` | void (`{ reason }`) |
| `GET /api/files/:id/documents/:docId/pdf` | current PDF |

Outbox events: `file.document_registered`, `file.document_issued`, `file.document_amended`, `file.document_released`, `file.document_voided`.

#### UI (delivery 2)

- A **Documents panel** (`Panel/Documents.tsx`), grouped by level. Each row shows type, number, status, release type, leg range ("Legs 2–3: Singapore → Valencia") and the actions the row allows.
- A **document drawer** (`Drawer/TransportDocument.tsx`) for the form. Party pickers use the address catalogue; cargo fields are shown for house documents.
- "Issue" opens a confirmation that shows the next number. After issuing, the row offers "Download PDF".

### 6.4 Delivery 3: eBL

- **Issue.** Issuing an HBL with `release_type = EBL` also calls `MletrLedgerService.createTransferableRecord` in the same request. The call carries:
  - the PDF `documents` row as `document_id`;
  - the file's primary shipment as `shipment_id`;
  - the HBL number as `document_reference`;
  - the issuer and consignee names from the addresses.
  - The record id is stored in `transport_documents.mletr_record_id`.
- A file without a `PRIMARY_SHIPMENT` cannot issue an eBL (`422 EBL_REQUIRES_PRIMARY_SHIPMENT`), because MLETR records require a shipment.
- **Endorse.** `POST /api/files/:id/documents/:docId/ebl/endorse` calls `MletrLedgerService.endorseRecord` with the transfer type and the new holder. The holder roles are those of the registry: SHIPPER, BANK, CONSIGNEE, CARRIER. Allowed transitions are validated by `validateEblStateTransition` (`src/scm/engines/dcsa-ebl-lifecycle.engine.ts`).
- **Surrender.** `POST …/ebl/surrender` calls `surrenderRecord`. On success the document moves to RELEASED and the `DOCUMENT_RELEASED` milestone is written, in the same request.
  - When the company has `requirePasskeyForEblRelease` set (`core/entities.ts:136`), surrender requires the same WebAuthn step-up the escrow handlers use.
- **Void.** Voiding an eBL document first voids the record in MLETR (`VOID_RECORD` transfer). The document cannot be voided while the record is surrendered or accomplished.
- **Read.** The documents panel shows the current holder, holder role, endorsement count and a "Verify chain" action that calls `verifyChainIntegrity`. The ledger is read through `getRecordWithLedger` and is never copied into file tables, so the file always shows what the registry says.
- **Registered MBL with release type EBL** records the fact only. Atlas does not hold the carrier's registry, so there are no actions.
- **MLETR changes (my call).** File eBLs address their record by `mletr_record_id`, never by shipment, so one shipment may hold several eBL records (one per HBL). `MletrLedgerService` gains an optional transaction parameter on `createTransferableRecord`, `endorseRecord`, `surrenderRecord` and a new `voidRecord`, so the document row and the ledger entry commit together. `voidRecord` sets status VOID and keeps the holder, replacing today's `VOID_RECORD` transfer, which sets ENDORSED and moves the holder.
- **Escrow is kept off file eBLs.** `findRecordByShipmentId`, which the escrow handlers use (`escrow-handlers.ts:545`), skips records referenced by `transport_documents.mletr_record_id`. Without this, escrow would endorse a file's eBL with no tenant check and no passkey. Escrow behaviour on its own records does not change.
- **UI**: an "eBL" section in the document drawer with holder, history (from the ledger), and the Endorse and Surrender actions. The existing `SmartContracts/Modal/EndorseTitle.tsx` is reused if its props allow it; otherwise its form is extracted into a shared component.

### 6.5 Delivery 4: consolidations

#### Data model

**`consolidations`**

| Column | Type | Notes |
|---|---|---|
| `id` | text PK | prefix `cons_` |
| `company_id` | text NOT NULL, FK `companies.id` | |
| `consolidation_number` | text NOT NULL | from `document_number_series` with type `CONSOLIDATION`, for example `CONS-2026-00012`; unique per company |
| `type` | text NOT NULL, enum LCL_CONSOLE / AIR_CONSOLE / ROAD_GROUPAGE / BUYERS_CONSOLIDATION | |
| `status` | text NOT NULL, enum OPEN / CLOSED / COMPLETED / CANCELLED | |
| `parent_consolidation_id` | text, FK `consolidations.id` ON DELETE RESTRICT | nested console of the same company; no cycles (service check) |
| shared leg | | `mode`, `from_address_id`, `to_address_id`, `contracting_carrier_address_id`, `performing_carrier_address_id`, `transport_means_name`, `transport_ref`, `imo_number`, with the same meaning and checks as `file_legs` |
| `capacity_override_reason`, `capacity_override_by`, `capacity_override_at` | | delivery 5 |
| audit fields | | |

- **Type and mode**: LCL_CONSOLE takes SEA or BARGE; AIR_CONSOLE takes AIR; ROAD_GROUPAGE takes ROAD; BUYERS_CONSOLIDATION takes any mode.
- **Status rules**:
  - OPEN: members can join and leave.
  - CLOSED: the member list is frozen. Milestones and costs can still be recorded.
  - COMPLETED: everything is read-only.
  - CANCELLED: allowed only without members.

**`consolidation_members`**

| Column | Type | Notes |
|---|---|---|
| `id` | text PK | prefix `cmem_` |
| `consolidation_id` | text NOT NULL, FK ON DELETE CASCADE | |
| `file_id` | text NOT NULL, FK `shipment_files.id` ON DELETE CASCADE | |
| `leg_id` | text NOT NULL, FK `file_legs.id` ON DELETE RESTRICT, unique | the member file's leg that rides the shared leg |
| `house_document_id` | text, FK `transport_documents.id` ON DELETE SET NULL | the house document covering this cargo, when there is one |
| `packages`, `gross_weight_kg`, `volume_cbm` | | used only when `house_document_id` is null |
| `joined_at` | integer timestamp NOT NULL | |

- CHECK: `house_document_id IS NOT NULL OR (gross_weight_kg IS NOT NULL AND volume_cbm IS NOT NULL)`.
- **Cargo figures** come from the house document when one is attached, otherwise from the member row. This is one source per member, never both (my call). It covers buyer's consolidations, where suppliers' cargo has no house document.
- A file may join a consolidation only once (unique `(consolidation_id, file_id)`).

**`file_legs.consolidation_id`** and **`transport_documents.consolidation_id`** are added in this delivery's migration.

**Master documents**: a `transport_documents` row with `consolidation_id`, `level = MASTER`, or `SUBMASTER` when a co-loader issues it. One active (non-VOID) MASTER or SUBMASTER per consolidation (service check). Registered only, as decided.

#### Joining and leaving

- **Join** (`POST /api/consolidations/:id/members`, body `{ fileId, legId?, segmentCode?, houseDocumentId?, cargo? }`). The request is refused when:
  - the file belongs to another company (`404`, as for any foreign file);
  - the file is cancelled (`409 FILE_CANCELLED`);
  - the consolidation is not OPEN (`409 CONSOLIDATION_NOT_OPEN`);
  - the leg's segment is not editable by the company (§6.1).

  On success, in one transaction:
  - The member's leg is either the given `legId` or a new leg created in the given segment (default MAIN_CARRIAGE).
  - The shared-leg fields are copied onto that leg and its `consolidation_id` is set: the leg is now locked.
  - The consolidation's existing milestones are copied to the leg (§6.6).
  - `primary_mode` is re-derived.
  - Delivery 5 then rechecks capacity and recalculates the allocation.
- **Changing the shared leg** on the consolidation rewrites the same fields on every member leg in one transaction, so member legs never drift (anti-goal).
- **Leave** (`DELETE /api/consolidations/:id/members/:memberId`), only while OPEN:
  - The leg's `consolidation_id` is cleared, so the leg becomes the file's again, with its last values and milestones.
  - Propagated milestones keep `source = CONSOLIDATION` and become editable under the normal rules.
  - Delivery 5 then recalculates the allocation.
- **Deleting a shipment whose primary file has history is refused (my call).** `file-shipment-cascade.service.ts` deletes the primary file with its shipment. Before that it checks the file and refuses with `409 FILE_HAS_ISSUED_DOCUMENTS` when the file has any non-VOID document that is ISSUED or RELEASED, any eBL record, or membership in a CLOSED or COMPLETED consolidation. The user voids those documents, or the consolidation is reopened, first. Issued numbers and eBL title are never destroyed silently.
- **Otherwise** the cascade runs the leave logic for every OPEN membership before the file is deleted, so the allocation is recalculated. It does not rely on the SQL cascade alone.

#### API (delivery 4)

| Method and path | Purpose |
|---|---|
| `GET /api/consolidations` | list the company's consolidations (filters: type, status, text) |
| `POST /api/consolidations` | create |
| `GET /api/consolidations/:id` | aggregate: shared leg, members with file numbers and cargo, master document, milestones, and in delivery 5 capacity and allocation |
| `PATCH /api/consolidations/:id` | edit shared leg, status |
| `POST /api/consolidations/:id/members` and `DELETE …/members/:memberId` | join, leave |
| `GET /api/consolidations/:id/member-candidates?q=` | the company's open files with an editable transport segment |
| `POST /api/consolidations/:id/milestones` and `PATCH …/milestones/:milestoneId` | record shared-leg milestones (§6.6) |
| `POST /api/consolidations/:id/master-document` and `PATCH …/master-document/:docId` | register and edit the master |

- The file aggregate gains, on each leg, `consolidation: { id, number, type } | null`.

#### Retiring the SCM consolidations

- The delivery 4 migration drops `consolidation_consolidations` (`src/db/schema/scm_foundation.ts:338`) after copying nothing: the table has no foreign keys to files, and its rows cannot be mapped to files reliably.
- The twelve SCM v1 routes in `src/routes/scm-v1/trade-consolidation.routes.ts` that read or write it are removed, together with `src/scm/contexts/trade-consolidation/consolidation.ts`.
- `shipment360` (`src/scm/contexts/operational-intelligence/shipment360/queries.ts`) reads consolidations from the new tables, through the shipment's file (primary shipment link → file → member legs → consolidations).
- No frontend code calls these routes today. The customs and documents parts of the trade-consolidation context are not touched.

#### UI (delivery 4)

- A new **Consolidations** module at `/consolidations` and `/consolidations/:id`, built from `components/Consolidation/`.
  - The list page: number, type, status, shared leg, member count.
  - The workspace: shared-leg card, master document card, members table (file number, house number, packages, weight, volume, link to the file), and shared-leg milestones.
- In the file workspace, a member leg shows a "Consolidated in CONS-2026-00012" badge linking to the consolidation, a lock, and no edit actions.
- In the file's Legs panel, an "Add to consolidation" action on editable legs opens a picker of the company's OPEN consolidations of a compatible type.

### 6.6 Delivery 4: milestone propagation

**`consolidation_milestones`**

| Column | Type | Notes |
|---|---|---|
| `id` | text PK | prefix `cmil_` |
| `consolidation_id` | text NOT NULL, FK ON DELETE CASCADE | |
| `code` | text NOT NULL, enum DEPARTED / ARRIVED / TRANSHIPPED | |
| `occurrence` | integer NOT NULL default 0 | TRANSHIPPED may repeat |
| `planned_at`, `actual_at` | integer timestamp | |
| `source` | text NOT NULL, MILESTONE_SOURCES | |
| `source_trust_rank` | integer NOT NULL | from `trustRankFor` |
| audit fields | | |

- Unique `(consolidation_id, code, occurrence)`.
- `TRANSHIPPED` is added to the LEG-scope allowed codes (it already exists in `MILESTONE_CODES`) for propagated rows only.

**Propagation rule.** Writing a consolidation milestone, in one transaction:
1. Upserts the consolidation milestone.
2. For each member leg, upserts the `file_milestones` row with `scope_type = LEG`, `scope_ref_id = <member leg id>`, the same code and occurrence, the same `planned_at` / `actual_at`, `source = CONSOLIDATION` (new value in `MILESTONE_SOURCES`), `source_code = <consolidation id>` and the **same trust rank** as the consolidation milestone. The rank is copied, not recomputed for the new source.
3. Every replaced or cleared value writes a `file_milestone_corrections` row through `writeMilestone`. The reason is "Propagated from consolidation CONS-…" plus the user's reason when one was given.
4. Runs the leg-to-segment roll-up (§6.2) and `recomputeFileStatus` for each member file.
5. Publishes `consolidation.milestone_recorded` once and `file.milestone_recorded` per member file.

- **Trust arbitration applies.** A propagated actual does not overwrite a member's actual of higher trust (`canOverwriteActual`). Such members are listed in the response as `skipped` and shown in the UI. Because member legs are locked, that can only happen for values written before the file joined.
- **Locking.** A milestone on a locked member leg answers `409 LEG_LOCKED_BY_CONSOLIDATION` to the file endpoints. It changes only through the consolidation.
- **Who records.** Anyone who can write the consolidation (its company, through `loadWritableConsolidation`). The consolidation's milestones are not tied to a file phase, so phase ownership does not apply there. Members already passed the phase check when they joined.

### 6.7 Delivery 5: capacity

**`consolidation_capacity_units`**

| Column | Type | Notes |
|---|---|---|
| `id` | text PK | prefix `ccap_` |
| `consolidation_id` | text NOT NULL, FK ON DELETE CASCADE | |
| `unit_kind` | text NOT NULL, enum CONTAINER / ULD / TRUCK | |
| `container_iso_code` | text, FK `container_iso_types.iso_code` | CONTAINER only; required for CONTAINER |
| `unit_ref` | text | container number (validated with `@atlas/shared/iso6346`), ULD id, plate |
| `max_payload_kg` | real NOT NULL | CONTAINER: copied from `container_iso_types.max_payload_kg`; ULD and TRUCK: typed in |
| `max_volume_cbm` | real NOT NULL | CONTAINER: copied from `cubic_capacity_cbm`; ULD and TRUCK: typed in |
| `shipment_container_id` | text, FK `shipment_containers.id` ON DELETE SET NULL | link to the LCL 3D stowage tool's container, when planned there |

**Utilisation** (a pure function `consolidationUtilisation(units, memberCargo)`):
- Total weight over the sum of payloads, and total volume over the sum of volumes, across all units. Capacity is aggregate in this design; which member goes into which unit is the stowage tool's job (my call).
- The reported figure is the higher of the two percentages, with both shown.
- Thresholds: above **90%** → `warning`; above **100%** → `blocked`.
- A consolidation with no units has no utilisation and no block.

**Enforcement.**
- A join, a cargo change on a member or its house document, or a removed unit that would leave the consolidation above 100% answers `409 CAPACITY_EXCEEDED` with the figures.
- The same request repeated with `{ forceCapacity: true, reason }` succeeds. The reason, user and time are stored in `capacity_override_*`. The override is cleared when utilisation drops back to 100% or below.
- A house document belongs to its file, so a cargo change on it is checked against the consolidation of the leg it rides on.

**Stowage link.** For LCL_CONSOLE units, a "Plan stowage" action opens the existing LCL tool for the linked `shipment_containers` row (`/containers/:id/cargo`, `/containers/:id/optimize-load`). The existing LCL endpoints are not changed.

**UI.** A capacity bar on the consolidation workspace (weight and volume), amber above 90% and red above 100%, plus a units table. The 409 on a join opens a confirm dialog with a mandatory reason, as a React modal, never a browser dialog.

### 6.8 Delivery 5: cost allocation

**`consolidation_master_costs`**: what the user enters.

| Column | Type | Notes |
|---|---|---|
| `id` | text PK | prefix `cmc_` |
| `consolidation_id` | text NOT NULL, FK ON DELETE CASCADE | |
| `description` | text NOT NULL | |
| `cost_category` | text NOT NULL | same values as `costs.cost_category` |
| `vendor_address_id` | text, FK `addresses.id` | carrier or co-loader |
| `amount` | real NOT NULL | |
| `currency` | text NOT NULL | ISO 4217 |
| `allocation_basis` | text NOT NULL, enum CHARGEABLE_WEIGHT / VOLUME_CBM / GROSS_WEIGHT, default CHARGEABLE_WEIGHT | |

**`consolidation_cost_allocations`**: the computed shares.

| Column | Type | Notes |
|---|---|---|
| `id` | text PK | prefix `calc_` |
| `master_cost_id` | text NOT NULL, FK ON DELETE CASCADE | |
| `member_id` | text, FK `consolidation_members.id` ON DELETE SET NULL | |
| `file_id` | text NOT NULL, FK `shipment_files.id` ON DELETE CASCADE | |
| `shipment_id` | text, FK `shipments.id` | the member's primary shipment at the time |
| `basis_value` | real NOT NULL | chargeable kg, cbm or gross kg |
| `share_ratio` | real NOT NULL | |
| `amount` | real NOT NULL | |
| `currency` | text NOT NULL | |
| `status` | text NOT NULL, enum POSTED / PENDING_NO_SHIPMENT / VOID | |
| `cost_id` | text, FK `costs.id` ON DELETE SET NULL | the posted cost |
| `created_at`, `voided_at` | integer timestamp | |

**Computation** (pure, reusing `packages/shared/src/logistics/consolidation-math.ts`):
- Chargeable weight per member uses `calculateChargeableWeight`. The mode maps from the consolidation type:

  | Consolidation | Mode | Ratio |
  |---|---|---|
  | LCL_CONSOLE | OCEAN_LCL | 1 m³ = 1 t |
  | AIR_CONSOLE | AIR | 167 kg/m³ |
  | ROAD_GROUPAGE | ROAD | 333 kg/m³ |
  | BUYERS_CONSOLIDATION | from the shared leg's mode; RAIL and BARGE use OCEAN_LCL (my call) | |

- Shares come from `prorateMasterCosts` with the line's basis.
- Rounding: shares are rounded to 2 decimals, and the remainder goes to the largest share so the sum equals the master amount exactly (anti-goal). The builder checks whether `prorateMasterCosts` already does this and adds it if not.

**Posting.**
- Each share whose member file has a `PRIMARY_SHIPMENT` becomes a `costs` row with:
  - `shipment_id`;
  - `vendor_id` = the line's vendor;
  - `amount` and `currency`;
  - `description` = "<line description> (CONS-… share)";
  - `cost_category`;
  - `source_type = 'CONSOLIDATION_PRORATE'` and `source_entity_id` = the allocation id.

  The share is stored as POSTED.
- **No primary shipment.** The share is stored as PENDING_NO_SHIPMENT and the consolidation and file show a warning. It is posted automatically when the file gets a primary shipment link (hook in `addLink`).
- `costs.source_type` is free text, so `CONSOLIDATION_PRORATE` needs no migration. It is added to the comment and to any TypeScript union of source types.

**Recalculation.** These events recalculate every master cost line of the consolidation in one transaction:
- a member joins or leaves;
- a member's cargo changes;
- a master cost line is added, edited or deleted.

Each recalculation:
1. Marks the previous POSTED and PENDING shares VOID with `voided_at`.
2. Deletes their `costs` rows.
3. Computes and posts the new shares.

- **Reconciled shares lock the allocation (my call).** When any active share's `costs` row has a `reconciled_ap_invoice_id`, the recalculation is refused with `409 ALLOCATION_RECONCILED`. The triggering change (join, leave, cargo or cost edit) is refused with it. The user must un-reconcile in finance first. Deleting reconciled costs would corrupt AP matching, and reversal postings are out of scope.

**API** (delivery 5):

| Method and path | Purpose |
|---|---|
| `POST`, `PATCH`, `DELETE /api/consolidations/:id/master-costs[/:costId]` | maintain master cost lines |
| `GET /api/consolidations/:id/allocations` | active shares per line and member |
| `POST`, `PATCH`, `DELETE /api/consolidations/:id/capacity-units[/:unitId]` | maintain capacity units |

**UI.** On the consolidation workspace:
- a costs card with the master lines;
- an allocation table (member × line, with basis value, ratio and amount);
- warnings for pending shares.

The file's existing costs views show the posted share with a "from CONS-…" label.

### 6.9 Vocabulary additions (`shipment-file.vocabulary.ts`)

- `LEG_MODES` = SEA, AIR, ROAD, RAIL, BARGE.
- `LEG_LOAD_TYPES` = FCL, LCL.
- `TRANSPORT_DOCUMENT_LEVELS`, `TRANSPORT_DOCUMENT_TYPES`, `TRANSPORT_DOCUMENT_STATUSES`, `RELEASE_TYPES`, `FREIGHT_TERMS`.
- `CONSOLIDATION_TYPES`, `CONSOLIDATION_STATUSES`, `CAPACITY_UNIT_KINDS`, `ALLOCATION_STATUSES`.
- `MILESTONE_CODES` += `DOCUMENT_ISSUED`, `DOCUMENT_RELEASED`.
- `MILESTONE_SOURCES` += `CONSOLIDATION`.
- New error codes are added to `FILE_ERROR_CODES`, and a `CONSOLIDATION_ERROR_CODES` list is created for the consolidation module.

### 6.10 ADR

**A new ADR 0092** "File legs, transport documents and consolidations" (my call). Phase 2 was an amendment to 0091 because it only extended the file's own rules. This design adds new aggregates (consolidations), retires two existing structures (`route_segments`, SCM consolidations) and ties the file to finance and the MLETR registry, which are architectural decisions of their own.

- 0092 records approach A, the editing rule, the propagation rule, the posting rule and the retirements.
- ADR 0091 §2.7 gets a one-line pointer to 0092.
- The highest ADR number is checked again before writing it.

### 6.11 Testing

- **Engine unit tests** (pure):
  - `derivePrimaryMode`: every row of its table.
  - `canEditTransportItem`.
  - Leg order validation and gap detection.
  - Document type-to-mode matching.
  - `consolidationUtilisation`: no units, 89.9%, 90.1%, 100%, 100.1%, weight-bound and volume-bound cases.
  - The allocation rounding (sum equals master, for 3 members and an amount that does not divide evenly).
  - The consolidation type-to-mode map.
- **Service and route tests** (`app.inject`, auth mocked):
  - **Delivery 1**:
    - leg CRUD and the editing rule: own segment editable, counterparty segment 403, provider scope editable;
    - the proposal from a booking and from an AWB, unresolved codes and the second call answering 409;
    - leg milestones and their history;
    - the roll-up fills an empty segment actual and never overwrites one;
    - `primaryMode` derived and the PATCH refusal;
    - deleting a leg used by a document is refused.
  - **Delivery 2**:
    - register and draft-then-issue;
    - number sequence per company, type and year, and no number consumed on a failed issue;
    - amend raises the revision and keeps the number;
    - release and void, and the void reason being required;
    - the CHECKs refuse a HOUSE without a file and a MASTER typed HBL;
    - AWB creation from a HAWB, and AWB link candidates for a tenant caller after it;
    - the PDF route answers `application/pdf` for the owner and 404 across companies.
  - **Delivery 3**:
    - issue an eBL creates the MLETR record;
    - endorse to BANK then CONSIGNEE;
    - surrender releases the document and writes the milestone;
    - the passkey requirement is enforced when set;
    - no primary shipment gives 422;
    - cleanup removes only the test's MLETR records.
  - **Delivery 4**:
    - join and leave;
    - cross-company join refused;
    - shared-leg edit rewrites member legs;
    - a consolidation milestone reaches every member with `source = CONSOLIDATION`, the copied trust rank and a correction row when it replaces a value;
    - a higher-trust member actual is skipped and reported;
    - a locked member leg refuses direct edits;
    - deleting a member's shipment recalculates;
    - `shipment360` shows the new consolidations.
  - **Delivery 5**:
    - capacity warning and block, forced join with reason, override cleared;
    - allocation posted to `costs` with the new source type;
    - a pending share is posted when the primary shipment link is added;
    - recalculation voids and replaces shares and deletes their costs;
    - a reconciled share refuses the change with 409.
- **Migrations**: each migration's CHECKs are exercised by an insert that must fail. `check-ddl-drift.mjs` passes after each delivery.
- **Frontend**: Vitest tests for the new lib helpers (leg labels, leg-range text, capacity tone, allocation table rows). One Playwright check per delivery that the new panel or page opens with the seeded `sh_demo_01` data.
- **Gates** per delivery:
  - `pnpm run type-check`, `pnpm run lint`, targeted `pnpm vitest run`;
  - `node scripts/check-ddl-drift.mjs`;
  - `pnpm run audit:leaks:staged`, `pnpm run audit:innerhtml`, `pnpm run check:file-sizes`;
  - then `pnpm run build` and the full test suite before the PR.

---

## 7. Risks and how the design handles them

1. **Dropping `route_segments` and the SCM consolidation table loses data.**
   - Both hold only seed data (no UI writes to either; the SCM routes have no frontend caller).
   - The migrations drop them in their own delivery, and the release notes tell API users of SCM v1 consolidations that the routes are gone.
   - Existing databases, including prod, need `pnpm run db:migrate`. A `VACUUM INTO` backup before migrating is the standing practice.
2. **Proposals that resolve few addresses.** Unresolved codes leave nulls and an "incomplete" flag rather than failing. The user completes the legs by hand, which is the decided model anyway.
3. **Leg milestones and segment milestones disagree.** The roll-up only fills empty segment actuals. A later leg correction does not change a segment actual that was already filled. The segment row shows a "differs from legs" hint when they disagree (left to the builder's visual design).
4. **Propagation writes many rows in one request.** A consolidation has tens of members, not thousands, and each member costs a few statements. One transaction keeps it all-or-nothing. If a console ever exceeds 200 members, the request answers `413 CONSOLIDATION_TOO_LARGE` (a guard, not an expected path).
5. **Posted costs move under finance's feet.** Shares change only on membership, cargo or cost edits, and stop changing once any share is reconciled (§6.8).
6. **eBL and file disagree.** The file never stores the holder. It reads the MLETR ledger every time.
7. **Number gaps.** The number is taken inside the issue transaction, so only a crash between commit and response can leave an issued document the user did not see. That is not a gap, since the document exists.

---

## 8. Left to the builder

- **Names and layout**: exact component, hook, i18n key and file names not fixed above, and the split of the consolidation module into route and service files.
- **Proposal field mapping**: the exact columns read from `bookings`, `ocean_booking_details`, `shipments` and `airway_bills`. Read those tables and pick the fields that hold vessel, voyage, ports, carrier and flight.
- **PDF layouts**: within the boxes listed in §6.3, and reusing the air-cargo drawing helpers.
- **Visual design**: leg rows, capacity bar, allocation table and locked-leg badge, within the existing tone system and WCAG AA contrast.
- **Indexes**: beyond the uniques listed, judged from query plans on the seeded database.
- **`EndorseTitle.tsx` reuse**: reuse as is or extract a shared form.

---

## 9. Calls made by the designer (not confirmed by the product owner)

1. A house document's edit right follows the segment of its first leg (§6.1).
2. Leg milestones reuse `DEPARTED` and `ARRIVED`. Status derivation ignores LEG and DOCUMENT milestones; legs reach it only through the roll-up table (PICKED_UP, DEPARTED, ARRIVED, OUT_FOR_DELIVERY), which never overwrites an actual (§6.2).
3. `primary_mode` derivation table, including BARGE-only = MULTIMODAL. LCL is a per-leg `load_type`, so an LCL with an outside co-loader is SEA_LCL too; a derived mode change re-templates additively (§6.2).
4. Leg continuity gaps warn and never block (§6.2).
5. Carrier address types are checked per mode: OCA, ACA, RCA (§6.2).
6. Issuing is offered to FORWARDER and CARRIER files only; other roles register (§6.3).
7. Amendments keep the number and raise a revision; VOID never frees a number (§6.3).
8. Numbering is per company, document type and year, with default prefix `<TYPE>-<YYYY>-` and 5-digit padding, changeable by API only (§6.3).
9. Issued PDFs are rendered by the existing `DocumentSignerService` and sealed server-side; browser eFirma signing is left for later. A render failure consumes no number (§6.3).
10. Issuing or registering a HAWB or MAWB creates its air waybill row, which gives the AWB its owner. Linking an unowned AWB stays super-admin only. AWB numbers stay globally unique; HAWB prefixes carry the company code and a number held elsewhere is refused without saying by whom (§6.3).
11. Registered documents may have no legs (MAIN_CARRIAGE applies); master document milestones are written on every member file (§6.3).
12. An eBL needs a primary shipment, because MLETR records require one (§6.4).
13. Registered master documents with release type EBL record the fact only (§6.4).
14. File eBLs are addressed by record id (several per shipment allowed); MLETR gets transactions and a real void; escrow's shipment lookup skips file eBLs (§6.4).
15. Member cargo comes from the house document when attached, otherwise from the member row; never both (§6.5).
16. The SCM consolidation table and its twelve routes are removed, with no data copied (§6.5).
17. Deleting a shipment is refused while its file has issued documents, an eBL or a closed console membership (§6.5).
18. Propagated milestones carry `source = CONSOLIDATION` with the consolidation milestone's trust rank; higher-trust member actuals are skipped and reported (§6.6).
19. Consolidation milestones are recorded by the consolidation's company without a phase check; members passed it when they joined (§6.6).
20. Capacity is aggregate across units; per-unit placement is the stowage tool's job (§6.7).
21. RAIL and BARGE buyer's consolidations use the ocean ratio (§6.8).
22. Rounding remainders go to the largest share (§6.8).
23. Any reconciled share locks the allocation and refuses the change with 409 (§6.8).
24. A new ADR 0092 rather than an amendment to 0091 (§6.10).
