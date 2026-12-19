# Design: Role-Aware Door-to-Door Shipment File ("Expediente")

- **Date**: 2026-12-17
- **Status**: Approved
- **Decision record**: [ADR 0091](../../adr/0091-role-aware-door-to-door-shipment-file.md)
- **Scope**: SQLite/Drizzle schema (`src/db/schema/`), pure engines (`src/scm/engines/`), Fastify routes (`src/modules/`), React frontend (`packages/frontend/`), seeds (`src/db/seeds/`)

---

## 1. Intent and the why

Atlas-Logistics has breadth (ocean, air, road, rail, customs, warehouse, finance, ESG), but a human operator cannot run one real trade from end to end in it. The transport modes are silos, and the central `shipments` table (`src/db/schema/operations.ts`) is flat. It has no legs, no parties beyond a company, no planned-versus-actual dates and no house/master document hierarchy. The Workspace 360 screen therefore shows a shipment, not the job an operator actually works.

The product owner wants **one file (expediente) that models the full door-to-door chain of a customer order**:

> order → planning → production / cargo ready → export → transport legs → import → delivery

Where the file starts, and which parts of it the user can act on, depends on **who is operating Atlas for that file**:

- A **supplier (seller)** starts at the buyer's purchase order, plans production and works the export phases that the sale Incoterm assigns to the seller.
- A **buyer (importer, consignee or trader)** sees the same chain, but works the phases the Incoterm assigns to the buyer.
- A **service provider** (freight forwarder, customs broker, carrier, warehouse) works the phases that its principal contracted it for.

The research behind this design (Appendix A) found that **no single industry "file" exists**. Each actor runs its own unit of work: the PO, the booking, the house B/L, the customs declaration, the terminal visit. A useful product federates those units under one file through external references and normalized milestones, instead of pretending they are one record.

**Success looks like this:** an operator opens one file and sees every phase of the trade in order. Each phase shows who arranges it, who pays and who carries the risk. The operator edits planned and actual dates only on their own phases, and watches the counterparty's phases fill in from events.

---

## 2. Decisions already confirmed by the product owner

These were settled in the brainstorming conversation and are not open for the builder.

1. **The file is the customer's door-to-door order, with multiple legs and modes** (option C of the first question).
   - House documents (HBL, HAWB, CMR) are children of legs.
   - A consolidation (an MBL/MAWB carrying several houses) groups legs from **different** files.
2. **The file always models the full chain**: order → planning → production/cargo ready → export → legs → import → delivery.
3. **The Incoterm splits the phases between seller and buyer.**
4. **The user's role is set per file**, with a **default role per company**.
5. **Own phases** are editable, carry planned-versus-actual dates and generate inbox tasks. **Counterparty phases** are visibility-only.
6. **Build approach B** (section 5): a new relational file that federates the existing records, delivered in three phases.
7. **One file per tenant company.** Each company that uses Atlas owns its own copy of a trade's file, with its own role, ownership and milestones. When both the exporter and its forwarder use Atlas, there are two files, one in each tenant. They are never shared rows. Role and ownership are stored once per file, because a file has exactly one viewing company: its `company_id`. Cross-tenant collaboration (sharing milestones between the two copies) is out of scope; when it comes, it will be event exchange between files, not a shared record. `POST /api/files` therefore applies the caller's company default role.
8. **The Incoterm matrix is verified against the ICC rules before coding.** The nine cells that the research could only infer are checked against the ICC Incoterms® 2020 text, and the result is recorded in 6.3 with its article references.

---

## 3. Goals, non-goals, anti-goals

### Goals

- **G1.** A `shipment_files` root per door-to-door order, scoped to a tenant company (ADR 0076). It holds the user's role, the party they act for, and the Incoterm (rule + version + named place).
- **G2.** An ordered set of **phase segments** per file. Each segment has `arranges`, `pays` and `risk` (SELLER/BUYER) derived from the Incoterm. Each also has an `ownership` (OWN / COUNTERPARTY / PROVIDER_SCOPE) derived from the user's role.
- **G3.** **One milestone table** with three timestamps per record (planned, estimated, actual) and an append-only estimate history. File operational status is **derived** from milestones, never edited by hand.
- **G4.** Server-enforced editability. A write to a milestone on a segment the user does not own returns `403 FILE_SEGMENT_NOT_OWNED`. The UI only mirrors this rule; it does not enforce it.
- **G5.** Every existing `shipments` row keeps working, and gets a file through a backfill. None of the ~210 files that use `shipments` must change in phase 1.
- **G6.** Phase 2 adds legs, house/master transport documents and consolidations. Phase 3 adds event adapters and inbox tasks.

### Non-goals (for this project)

- Replacing or renaming `shipments`, `bookings`, `airway_bills`, `road_consignments` or `purchase_orders`. They become records **linked** to a file.
- The financial state machine (`OPEN → ACCRUED → INVOICED → RECONCILED → CLOSED`), charge lines and agent statements. The file reserves a `financial_status` column. The logic belongs to a later project.
- Customs declaration records, vessel calls, terminal/facility visits, port orders, trade finance (L/C) and insurance claims as first-class entities. They are linked when they exist (phase 2 `file_links`), and modelled in later projects.
- The two-contract **trader** file (purchase contract + sale contract on one file). The role exists in the enum, but its "union of both contracts" ownership rule is deferred to phase 2. Phase 1 rejects `TRADER` on create with `422 ROLE_NOT_YET_SUPPORTED`.
- Live integrations (DCSA, IATA ONE Record, AEAT, PCS). Phase 3 defines the adapter contract and one manual/CSV path. Real connectors are separate projects.
- eFTI, DeCA and EMSWe workflows (dates in Appendix A).

### Anti-goals (failure even if it "works")

- **A permanent fourth milestone table.** `file_milestones` must become the single place for planned/estimated/actual dates. The three existing tables are folded in or retired on a stated schedule (section 7.4).
- **A manually editable operational status.** Status is derived from the last completed milestone.
- **JSON columns for structure that needs keys**, such as legs, consolidation members, segments or links. That is the flaw of the SCM foundation layer this design replaces.
- **Editing the counterparty's data** beyond the explicit override path (section 6.3).
- **Mock data or simulation buttons** (AGENTS.md section 4). Every screen reads and writes real Fastify/SQLite endpoints.
- **Breaking the canonical seed**: `sh_demo_01` / `BK-2026-67116` / company `c-1` / container `MSKU9284712`.

---

## 4. Constraints

- **Stack:** SQLite WAL with `PRAGMA foreign_keys = ON` and Drizzle `1.0.0-rc.5`, using folder-based migrations under `drizzle/`, applied with `pnpm run db:migrate` and never with `drizzle-kit push`. `check-ddl-drift.mjs` must pass.
- **Timestamps:** `mode: "timestamp"` columns take `Date` objects. `{ mode: "json" }` columns take raw objects, never `JSON.stringify`.
- **Enums:** columns use the exact schema tuple types in services and routes, never loose `string`.
- **Pure engines:** engines in `src/scm/engines/` import no `drizzle-orm`, `@libsql/client` or `fastify`.
- **Routes:**
  - Every route has a full OpenAPI `schema` with `tags`, `summary` and `response` built from `buildErrorResponses([...])`.
  - Zod request schemas use no `z.any()`.
  - The routes sit behind `authMiddleware` and the ADR 0076 tenant guard. Add `shipment_files` to the tenant-guarded inventory.
- **Seeds:**
  - Deterministic.
  - `.onConflictDoUpdate()` for fixtures, never touching `admin_user_id`.
  - Defensive parent creation.
- **Frontend:**
  - Pages stay under 1,000 lines (ADR 0020).
  - Folders follow DRY naming (`components/ShipmentFile/Panel/PhaseStrip.tsx`).
  - No `innerHTML` and no `dangerouslySetInnerHTML`.
  - Accessibility is WCAG 2.1 AA.
- **Language:** code, comments, docs and commits are in English. UI strings go through the existing i18n layer. The Spanish label is "Expediente".
- **Cost:** zero cost. No new SaaS.

---

## 5. Approaches considered

| | Approach | Trade-off | Verdict |
|---|---|---|---|
| A | **Grow legacy `shipments` into the file.** Add role, acting-for and incoterm version/place to `shipments`, reuse `route_segments` as legs, and hang milestones and house docs from it. | Visible fastest, with little new code. However, `shipments` is transport-centric: it has a vessel, voyage and tracking number at shipment level. It cannot express the commercial pre-phase (order, planning, production), several houses per file, or a consolidation that spans files. It would grow into a large, half-used table. | Rejected |
| **B** | **A new relational file that federates the existing records.** New tables with real keys: `shipment_files`, `file_phase_segments`, `file_milestones` (+ estimate history), `file_links`, then `file_legs`, `transport_documents` and `consolidations`. The existing `shipment` becomes one shipment/house inside a file. PO, booking, AWB, road consignment, customs clearance and consolidation records are linked. A backfill creates one file per existing shipment. | Matches the researched model without inheriting old flaws. Does not break the ~210 `shipments` consumers, and each module connects when its turn comes. Cost: it is the largest option, and "file" and "shipment" coexist for a while, so the UI must label each clearly. | **Chosen** |
| C | **Finish the SCM foundation layer** (`src/db/schema/scm_foundation.ts`): `shipment_exec_shipments`, route versions, milestone plans and consolidations. Normalize its JSON into tables and add role and Incoterm. | The bounded contexts are already sketched, and its milestone pattern matches the research. However, it is shipment-centric with orders kept separate, its JSON (`legsJson`, `membersJson`, `milestonesJson`) must be undone anyway, and it is disconnected from the `shipments` table the UI uses. The cost ends up similar to B, while inheriting decisions that do not fit. | Rejected; its ideas are reused (coordinator aggregate, source trust rank) |

**Why B:** it is the only option that puts the file at the root of the door-to-door order the product owner chose. It also lets the three existing milestone stores be folded into one, without a big-bang rewrite of `shipments`.

---

## 6. Design

### 6.1 Domain vocabulary

| Term | Meaning |
|---|---|
| **File** (`shipment_file`, UI: "Expediente") | One door-to-door commercial order, from order to delivery, as seen by one tenant company in one role. |
| **User role** | What the operating company is **in this file**: `SELLER`, `BUYER`, `TRADER` (phase 2), `FORWARDER`, `CUSTOMS_BROKER`, `CARRIER`, `WAREHOUSE`. Defaults from `companies.default_file_role`. |
| **Acting for** | For service-provider roles, the principal they work for: `SELLER` or `BUYER`. Null for `SELLER`/`BUYER`. |
| **Phase segment** | One step of the chain (table in 6.3), instantiated per file, with `arranges`, `pays`, `risk` and `ownership`. |
| **Ownership** | `OWN` (editable; planned dates; tasks), `COUNTERPARTY` (visibility-only), `PROVIDER_SCOPE` (a provider's contracted segment, editable like `OWN`), `OUT_OF_SCOPE` (a provider's non-contracted segment, visibility-only). |
| **Milestone** | One event record with `planned_at`, `estimated_at` and `actual_at`. It is never split into three records. |
| **Leg** (phase 2) | One physical movement in one mode between two places. |
| **House / master** (phase 2) | Transport document levels. A house belongs to a file. A master belongs to a consolidation. |

### 6.2 Data model, phase 1

All tables use `commonAuditFields`, text primary keys and a `company_id` tenant key with an index.

**`companies` (existing): add one column**
- `default_file_role`: nullable enum of the role tuple. When null, the default is `FORWARDER` (see 6.6, my call).

**`shipment_files`**

| Column | Type | Notes |
|---|---|---|
| `id` | text PK | `file_…` |
| `company_id` | FK `companies` | Tenant (ADR 0076). Not null. |
| `file_number` | text | Human number, unique per company (`FILE-2026-00001`). |
| `title` | text | Free label, for example "Ceramic tiles VLC → NYC". |
| `user_role` | enum | See 6.1. |
| `acting_for` | enum `SELLER`/`BUYER`, nullable | Required when `user_role` is a provider role. |
| `seller_address_id` / `buyer_address_id` | FK `addresses`, nullable | Trade parties. *My call:* AGENTS.md §10 keeps operational trading partners in `addresses`; `companies` holds tenants/holdings. Recording "Buyer: Acme Imports" must never create a tenant. |
| `primary_mode` | enum `SEA_FCL`/`SEA_LCL`/`AIR`/`ROAD`/`RAIL`/`MULTIMODAL`, not null | *My call:* phase 1 has no legs, so the file carries its main mode. It selects the milestone template (6.6). Backfill maps `shipments.service_type` (`FCL`→`SEA_FCL`, `LCL`→`SEA_LCL`, `AIR`, `ROAD`; anything else → `MULTIMODAL`). In phase 2 it becomes a default derived from legs. |
| `incoterm_rule` | enum of the 11 Incoterms 2020 rules, nullable | Null means "Incoterm missing": the file shows segments without ownership and a banner. |
| `incoterm_version` | text, default `'2020'` | Stored so that 2010 or a future 2030 revision can coexist. |
| `incoterm_named_place` | text, nullable | As written in the contract. |
| `named_place_address_id` | FK `addresses`, nullable | Resolved place, with `un_locode`. |
| `origin_address_id` / `destination_address_id` | FK `addresses`, nullable | Door-to-door ends. |
| `fca_onboard_bl_requested` | boolean, default false | The FCA A6/B6 option. Only meaningful when the rule is FCA. |
| `named_place_is_seller_premises` | boolean, nullable | For FCA and EXW: whether the named place is the seller's premises. When null, it is derived as `named_place_address_id = origin_address_id`. It decides FCA origin loading (6.3). |
| `ops_status` | enum (6.5), default `DRAFT` | **Derived cache**: written only by the status deriver, never by a PATCH. |
| `financial_status` | enum, default `OPEN` | Reserved; no logic in this project. |
| `cancelled_at` | timestamp, nullable | Cancellation is only allowed before `HANDED_OVER` (physical handover, 6.5). |
| `incoterm_delivered_at` | timestamp, nullable | **Derived cache**: `actual_at` of `DELIVERED_PER_INCOTERM`. Shown as a "risk transferred" badge, not as a status. |

**`file_phase_segments`**

| Column | Type | Notes |
|---|---|---|
| `id` | text PK | |
| `file_id` | FK `shipment_files`, cascade | |
| `segment_code` | enum (table below) | Unique per file. |
| `sequence` | integer | Display order. |
| `arranges` / `pays` / `risk` | enum `SELLER`/`BUYER`, nullable | From the Incoterm matrix. Null when the Incoterm is missing. |
| `ownership` | enum (6.1) | Computed by the ownership engine. |
| `in_service_scope` | boolean | Only for provider roles: whether this segment is contracted. |
| `override_arranges` / `override_reason` | nullable | Contract deviation (6.3). When set, it wins over the matrix and the reason is required. |

Segment codes, in order. The first two are always present, because the file always models the full chain:

| # | `segment_code` | Covers |
|---|---|---|
| 1 | `COMMERCIAL_ORDER` | PO issued and confirmed, changes. Always `arranges = BUYER` for the PO and `SELLER` for the confirmation. **Shared**: both roles get `OWN` on their own milestones in it (see 6.4). |
| 2 | `PRODUCTION` | Planning, production, inspection, cargo ready. Always `SELLER`. |
| 3 | `ORIGIN_LOADING` | Loading at the seller's premises or the named place. |
| 4 | `EXPORT_CLEARANCE` | Export declaration (AES), release, exit. |
| 5 | `PRE_CARRIAGE` | Origin inland movement to the main-carriage departure point. |
| 6 | `MAIN_CARRIAGE` | The international leg or legs. |
| 7 | `CARGO_INSURANCE` | Cover for the main carriage. Only for CIF/CIP as an obligation; otherwise optional. |
| 8 | `DEST_UNLOADING` | Unloading from the arriving means of transport. |
| 9 | `IMPORT_CLEARANCE` | Import declaration, duties, release. |
| 10 | `ON_CARRIAGE` | Destination inland movement to the final place. |
| 11 | `FINAL_UNLOADING` | Unloading at the final place, POD. |

**`file_milestones`**: the single milestone table

| Column | Type | Notes |
|---|---|---|
| `id` | text PK | |
| `file_id` | FK `shipment_files`, cascade | Always set; denormalized for tenant scoping and queries. |
| `segment_id` | FK `file_phase_segments`, nullable | Null only for file-level milestones. |
| `scope_type` | enum `FILE`/`SEGMENT`/`LEG`/`DOCUMENT`/`EQUIPMENT` | `LEG`, `DOCUMENT` and `EQUIPMENT` are used from phase 2. |
| `scope_ref_id` | text, `NOT NULL DEFAULT ''` | The leg, document or equipment id (phase 2). Empty string for file and segment scope (decision log D1). |
| `code` | enum (milestone taxonomy, Appendix B) | For example `CARGO_READY`, `EXPORT_RELEASED`, `DEPARTED`. |
| `owner_side` | enum `SELLER`/`BUYER`/`CARRIER`/`AUTHORITY`/`PROVIDER` | Who is expected to make it happen. |
| `planned_at` | timestamp, nullable | Set by the owner side, editable only when the segment is OWN/PROVIDER_SCOPE. |
| `estimated_at` | timestamp, nullable | Latest estimate. Every change appends a row to `file_milestone_estimates`. |
| `actual_at` | timestamp, nullable | When it happened. |
| `is_deadline` | boolean | Cut-offs: they have `planned_at` only, and the alert fires if a dependent milestone is missing. |
| `source` | enum `MANUAL`/`SYSTEM`/`EDI`/`DCSA`/`IATA`/`PCS`/`AEAT`/`IMPORT` | |
| `source_code` | text, nullable | The emitter's own code (DCSA `LOAD`, Cargo iQ `DEP`, AEAT `CC515`…). |
| `source_trust_rank` | integer, default 50 | Reused idea from the SCM layer: a lower-trust source never overwrites a higher-trust actual. |
| `quantity` / `quantity_unit` | nullable | Partial milestones (split shipments, pieces). Phase 1 stores them; phase 2 uses them. |

Uniqueness: `(file_id, scope_type, scope_ref_id, code)` for non-repeatable codes. Repeatable codes (`TRANSHIPPED`, partial deliveries) are flagged in the taxonomy and exempt.

**`file_milestone_estimates`** (append-only): `id`, `milestone_id` (FK, cascade), `estimated_at`, `recorded_at`, `source`, `source_code`. There is no update or delete path. The engine uses it to measure ETA drift.

**`file_links`**: federation to existing records, **with real foreign keys**

| Column | Notes |
|---|---|
| `id`, `file_id` (FK, cascade), `company_id` | |
| `link_role` | enum: `PRIMARY_SHIPMENT`, `HOUSE_SHIPMENT`, `PURCHASE_ORDER`, `BOOKING`, `AIRWAY_BILL`, `ROAD_CONSIGNMENT`, `CUSTOMS_CLEARANCE`, `COMMERCIAL_CONTRACT` |
| `shipment_id` → `shipments`, `purchase_order_id` → `purchase_orders`, `booking_id` → `bookings`, `airway_bill_id` → `airway_bills`, `road_consignment_id` → `road_consignments`, `customs_clearance_id` → `customs_clearances`, `commercial_contract_id` → `commercial_contracts` | All nullable, all `onDelete: "restrict"`. |
| `CHECK` | Exactly one target column is non-null, and it matches `link_role`. |

*My call:* one nullable FK column per target, plus a CHECK, instead of a polymorphic `(entity_type, entity_id)` pair. AGENTS.md makes referential integrity mandatory, and a polymorphic pair cannot have an FK. Adding a target type later means one migration that adds a column and an enum value.

Uniqueness rule: a `shipments` row can be `PRIMARY_SHIPMENT` of only one file. A PO can be linked to several files (split orders).

### 6.3 Incoterm segment engine (pure)

`src/scm/engines/incoterm-segments.engine.ts` exports a typed constant matrix: rule × segment → `{ arranges, pays, risk }`, plus `riskTransferPoint` and `costTransferPoint` per rule.

**The matrix must store three columns.** Under C rules, the party that arranges and pays the main carriage (the seller) is not the party that bears its risk (the buyer). The existing `incoterm_rules` table (`src/db/schema/incoterms.ts`) keeps one seller/buyer flag per stage, so it cannot express this. That table stays as display/reference data. A unit test cross-checks the engine matrix against `incoterm_rules` where both express the same fact (the `arranges` side and customs-by party).

**Verified cells (2026-12-17).** Nine cells in the research matrix had been inferred from the general A/B structure of the rules (Appendix A, marked †). They were checked against the ICC's online edition of the Incoterms® 2020 rules (ICC Knowledge 2 Go library: rules for any mode, rules for sea and inland waterway, and the Introduction). Four adjacent cells were checked as well. The builder copies the article reference into a comment next to each cell.

| Rule · segment | Matrix value | ICC articles | Result |
|---|---|---|---|
| EXW · origin loading | **B**. The seller has no duty to load. | A2, B2, A9/B9, Explanatory Note 5 | Confirmed, but softened. The ICC says only that the risk of loading done by the seller "might arguably" lie with the buyer, and says nothing about its cost. The UI shows a hint to agree on it in the contract; the engine does not assert who pays. |
| FCA · origin loading | **S** when the named place is the seller's premises (loaded onto the buyer's transport). **B** unloads at any other named place (delivered on the seller's transport, ready for unloading). | A2 | Confirmed. The matrix keys this cell on a new derived flag, `named_place_is_seller_premises`. |
| FCA · pre-carriage | **S** up to delivery at the named place | A2, A3, A9 (not A4, which covers main carriage) | Confirmed |
| FAS · loading on board | **B** | A2, B4, B9 | Confirmed. Delivery is alongside the ship; by contrast, CFR/CIF A9 give the seller the loading costs. |
| CFR / CIF · destination unloading | **B**, unless it was for the seller's account under the contract of carriage | A9, B9, Explanatory Notes 8 / 9 | Confirmed. CFR and CIF use identical wording. |
| CPT / CIP · destination unloading | **B**, same exception | A9(c), B9, Explanatory Notes 7 / 8 | Confirmed. Worded differently from CFR/CIF (no lighterage or wharfage), with the same effect. |
| DDP · import clearance incl. VAT | **S** for "duties, taxes and any other costs" of import clearance | A7, A9(d), Explanatory Note 7 | **Corrected wording.** The ICC text never names VAT. The matrix stores `S` with the comment "import VAT generally treated as included; 'DDP VAT unpaid' is contract practice, not ICC text". That case uses the segment override. |
| CPT / CIP · on-carriage | **S** to the named place of destination (or an agreed point at it); **B** beyond it | A4, Explanatory Note 5 | Confirmed |
| DDP · destination unloading | **B**, unless it was for the seller's account under the contract of carriage | A2, B9, Explanatory Note 6 | Confirmed |

The same check also confirmed three other cells: under CFR, CIF, CPT and CIP the seller pays loading at origin (A9(b)); under FOB the seller loads on board (A2); and under DPU the seller always unloads at destination.

Wherever the ICC text says "unless … under the contract of carriage", the matrix holds the default. The file records the exception through the **segment override** (`override_arranges` + required `override_reason`), and the override UI offers "the contract of carriage covers this" as a preset reason.

*Licensing:* the engine and its comments cite article numbers and paraphrase. They do not copy ICC text beyond short phrases.

**Sea-only rules with containers.** FOB, CFR and CIF are accepted for containerized cargo, with a non-blocking warning that FCA/CPT/CIP fit better. They are never prohibited.

### 6.4 Ownership engine (pure)

`src/scm/engines/file-ownership.engine.ts` exports:

`computeSegmentOwnership(segments, { userRole, actingFor, serviceScope }) → ownership[]`

The rules, in order:

1. **Seller or buyer.** A segment is `OWN` when its effective `arranges` (the override, if set, else the matrix) equals the role. Otherwise it is `COUNTERPARTY`.
2. **Provider roles** (`FORWARDER`, `CUSTOMS_BROKER`, `CARRIER`, `WAREHOUSE`):
   - **The Incoterm does not decide the provider's ownership.** It only decides which party is the principal of each segment.
   - A segment is `PROVIDER_SCOPE` when `in_service_scope` is true **and** the segment's `arranges` equals `acting_for`. Otherwise it is `OUT_OF_SCOPE`.
   - **The default service scope at creation** is every segment that the principal arranges, minus `COMMERCIAL_ORDER` and `PRODUCTION`. The user narrows it, for example a customs broker keeping only the clearance segments.
3. **`COMMERCIAL_ORDER` is shared.** Seller and buyer each own **their own milestones** in it: the buyer owns `ORDER_PLACED`, and the seller owns `ORDER_CONFIRMED`. Ownership for this segment is therefore checked per milestone `owner_side`, not per segment.
4. **Exceptions from the research** (these are flags only in phase 1, not behaviour):
   - **C rules.** Main-carriage damage/claim milestones are **actionable by the buyer**, even though the seller arranges the segment, because the risk is the buyer's. Phase 1 shows a "risk: buyer" badge on the segment. Claim actions arrive with insurance in a later project.
   - **FCA with on-board B/L.** When `fca_onboard_bl_requested` is set, a `SHIPPED_ON_BOARD` milestone is created with `owner_side = BUYER` (the buyer instructs its carrier), and the seller sees it as a dependency of payment. Phase 3 turns this into a cross task.
   - **Trader** (phase 2). OWN is the union of the purchase-contract and sale-contract ownerships.

**Recompute triggers:** when the role, acting-for, Incoterm, service scope or a segment override changes, segments are recomputed in the same transaction. Existing milestones keep their values; only editability changes.

### 6.5 Operational status (derived)

The status deriver is a pure function of the file's milestones. It returns the furthest status whose gate milestone has an `actual_at`, in this order:

`DRAFT → ORDERED → PLANNED → CARGO_READY → HANDED_OVER → EXPORT_CLEARED → IN_TRANSIT → ARRIVED → IMPORT_CLEARED → RELEASED → DELIVERED → EQUIPMENT_RETURNED → OPS_COMPLETE`

*My call:* the status chain is the **physical** flow of the goods and is the same under every Incoterm. `HANDED_OVER` means the goods physically left the shipper's control (first pickup or gate-in), **not** the Incoterm delivery point. The Incoterm delivery point moves between rules (origin loading for E, pre-carriage for F, main carriage for C, destination for D), so it cannot sit in a linear status order. It is tracked separately as `incoterm_delivered_at` and shown as a badge. `HANDED_OVER` comes before `EXPORT_CLEARED` because in practice export release (Spanish *levante* of the AES declaration) is granted while the goods are already at the port or terminal. "Furthest gate reached" means that a missing earlier gate never blocks a later one: the timeline view shows the gap as an exception instead.

`CANCELLED` is set only by the cancel action, and only before `HANDED_OVER`.

Gate milestones (full list in Appendix B):
- `ORDER_CONFIRMED` → ORDERED
- `PRODUCTION_PLANNED` **or** `BOOKING_CONFIRMED` → PLANNED
- `CARGO_READY` → CARGO_READY
- First of `LOADED_AT_ORIGIN`, `PICKED_UP` or `GATE_IN_FULL` → HANDED_OVER (whichever the mode's template has)
- `EXPORT_RELEASED` → EXPORT_CLEARED
- `DEPARTED` → IN_TRANSIT
- `ARRIVED` → ARRIVED
- `RELEASED_CUSTOMS` → IMPORT_CLEARED
- **RELEASED is an AND gate:** `RELEASED_CUSTOMS` **and** `RELEASED_CARRIER`, plus `HEALTH_CLEARED` when it is planned. This mirrors the Spanish port practice of commercial release + customs release + sanitary authorisation.
- `DELIVERED` (POD) → DELIVERED
- `EMPTY_RETURNED` → EQUIPMENT_RETURNED

- **OPS_COMPLETE:** every gate milestone that exists on the file has an `actual_at`.

Segments that are not part of a file do not block the status. Example: on an air file, `EMPTY_RETURNED` is not planned, so the chain goes from DELIVERED to OPS_COMPLETE.

`ops_status` is recomputed and stored on every milestone write. It is not a PATCH-able field.

### 6.6 Milestone templates (phase 1: code constant)

`src/scm/engines/file-milestone-templates.ts` maps `(segment_code, primary_mode)` to the default milestones; equipment milestones (`EMPTY_*`, `STUFFED`, `VGM_*`, `EMPTY_RETURNED`) exist only for `SEA_FCL` and `RAIL`. Each entry has `code`, `owner_side`, `is_deadline` and an offset from a reference date. The reference dates are cargo-ready for origin segments and the planned arrival for destination segments.

On file creation, and when a segment becomes OWN/PROVIDER_SCOPE, the template creates milestones with `planned_at` computed from the offsets. COUNTERPARTY segments get the same milestones **without** planned dates; they fill from events or the counterparty's entries.

*My call:* phase 1 uses a code constant, not an editable table. An editable `milestone_templates` table, per company and with exception rules, comes in phase 3 together with tasks. The constant is the seed for that table.

*My call, backfill default role:* existing `shipments` were created by Atlas acting as a forwarder, so backfilled files default to `FORWARDER`, with `acting_for` null and the full scope "unknown". The UI asks the user to set the principal once. `companies.default_file_role` overrides this for new files.

### 6.7 API (phase 1)

These routes are mounted under `/api/files`. All of them are tenant-scoped.

| Method & path | Purpose | Notable errors |
|---|---|---|
| `GET /api/files` | List, with filters: status, role, incoterm, text search on number/title/linked refs | |
| `POST /api/files` | Create. Body: role, acting-for, incoterm, parties, places, optional `primaryShipmentId` / `purchaseOrderId`. Instantiates segments, computes ownership and creates template milestones in one transaction. | `422 ROLE_NOT_YET_SUPPORTED` (TRADER), `422 ACTING_FOR_REQUIRED` |
| `GET /api/files/:id` | File + segments (with ownership) + milestones + links | `404` |
| `PATCH /api/files/:id` | Title, parties, places, role, acting-for, Incoterm. Recomputes ownership. | `409 FILE_CANCELLED` |
| `PATCH /api/files/:id/segments/:segmentCode` | `inServiceScope`, `overrideArranges` + `overrideReason` | `422 OVERRIDE_REASON_REQUIRED` |
| `POST /api/files/:id/milestones` | Add a non-template milestone | `403 FILE_SEGMENT_NOT_OWNED` |
| `PATCH /api/files/:id/milestones/:milestoneId` | `plannedAt` (owner only), `estimatedAt` (appends history), `actualAt`; optional `correctionReason` | `403 FILE_SEGMENT_NOT_OWNED`; `409 LOWER_TRUST_SOURCE`; `422 CORRECTION_REASON_REQUIRED` |
| `POST /api/files/:id/links` / `DELETE …/links/:linkId` | Link or unlink existing records | `409 SHIPMENT_ALREADY_PRIMARY` |
| `POST /api/files/:id/cancel` | Cancel | `409 FILE_ALREADY_HANDED_OVER` |

**Trust ranks and corrections** (*my call*):

| Source | Rank |
|---|---|
| Owner correction (`MANUAL` + `correctionReason`) | 100 |
| `AEAT` (customs authority) | 90 |
| `DCSA` / `IATA` (carrier) | 80 |
| `PCS` | 75 |
| `EDI` | 70 |
| `MANUAL` by the owner of the segment (OWN/PROVIDER_SCOPE) | 60 |
| `SYSTEM` | 50 |
| `IMPORT` (CSV) | 40 |
| `MANUAL` reported on a COUNTERPARTY/OUT_OF_SCOPE segment | 10 |

A write with a lower rank than the stored `actual_at` source returns `409 LOWER_TRUST_SOURCE`. The **owner of the segment** can still overwrite a wrong carrier or authority actual by sending `correctionReason`. The write is stored at rank 100, keeps the previous value and source in the audit trail, and shows a "corrected by hand" label. Counterparty users can never send a correction.

**What COUNTERPARTY users can write.** On COUNTERPARTY and OUT_OF_SCOPE segments, a user may still record an `actualAt` or `estimatedAt` with `source = MANUAL` and the lowest trust rank. This covers "the supplier emailed me that the cargo is ready". They may not set `plannedAt`.

*My call:* without this, a buyer with no EDI feed would see empty counterparty phases forever. The record is labelled "reported by you" in the UI, and any higher-trust source replaces it.

**Outbox events:** `file.created`, `file.ownership_changed`, `file.milestone_recorded` and `file.status_changed`. Each uses the full `SecurityActorContext`, and the frontend invalidates on them through the SSE layer.

### 6.8 Frontend (phase 1)

Routes:
- `/files` for the list;
- `/files/:id` for the file workspace;
- a "File" entry in the Operations sidebar.

The existing Shipment 360 (`/shipment-360`) gains an "Open file" link when the shipment is linked. It is not replaced in this project.

```
┌ FILE-2026-00042 · Ceramic tiles VLC → NYC ──────────────── [Role: SELLER ▾] ┐
│ Incoterm FCA 2020 · Named place: Castellón (ESCAS) · Buyer: Acme Imports   │
│ Status: CARGO_READY (derived)                     Risk passes at: FCA place │
├─────────────────────────────────────────────────────────────────────────────┤
│ ● Order ─ ● Production ─ ● Loading ─ ● Export ─ ● Pre-carr ─ ◌ Main ─ ◌ Ins │
│   shared    OWN           OWN         OWN        OWN         👁 buyer  👁    │
│ ─ ◌ Dest unload ─ ◌ Import ─ ◌ On-carr ─ ◌ Final                             │
│   👁 buyer         👁 buyer   👁 buyer    👁 buyer                             │
├─ Production (OWN) ─────────────────────────────────────────────────────────┤
│ Milestone          Planned      Estimated    Actual       Source            │
│ PRODUCTION_STARTED 02 Jan       —            03 Jan  ✎    Manual            │
│ INSPECTION_DONE    09 Jan  ✎    11 Jan  ✎    —            Manual   ⚠ +2d    │
│ CARGO_READY        12 Jan  ✎    13 Jan  ✎    —                              │
├─ Main carriage (COUNTERPARTY · arranged by buyer · risk: buyer) ───────────┤
│ DEPARTED           —            20 Jan       —            DCSA (carrier)    │
│ ARRIVED            —            02 Feb       —            DCSA (carrier)    │
│                                          [Report what you know] (manual)    │
└─────────────────────────────────────────────────────────────────────────────┘
```

UI rules:
- OWN/PROVIDER_SCOPE segments show edit affordances.
- COUNTERPARTY/OUT_OF_SCOPE segments show an eye icon and only "Report what you know".
- Each segment header states arranges, pays and risk in words.
- Changing the role shows a confirmation that lists the segments whose editability changes.
- A missing Incoterm shows a banner and segments without ownership.

### 6.9 Backfill and seeds

- **Migration.** For every `shipments` row, create one `shipment_files` row and one `file_links` row (`PRIMARY_SHIPMENT`) in plain SQL, inside the migration folder:
  - `company_id` = the shipment's `company_id`, the same tenant key that the ADR 0076 guard already applies to `shipments`, so whoever sees the shipment sees its file;
  - `acting_for` = null and the principal unset; the shipment's customer is shown as a hint, and the UI asks the operator to confirm buyer or seller once;
  - `incoterm_rule` = `shipments.incoterm` when it matches a 2020 rule code, else null;
  - `user_role` = `companies.default_file_role`, or `FORWARDER` if that is null.
- **Shipments created after the migration** (*my call*). At least 10 runtime paths insert `shipments` (booking routes, LCL, tracking, booking confirmation, the BPM `validate-booking` worker). On a fresh database the SQL backfill also sees zero rows, because migrations run before seeds. G5 forbids touching those insert paths, so coverage comes from one idempotent service, `ensureFilesForShipments()`. It creates the file and link for every shipment that lacks a `PRIMARY_SHIPMENT` link, using the same mapping as the migration. It runs:
  - at server start;
  - at the end of `db:seed`;
  - lazily from `GET /api/files` and from the Shipment 360 "Open file" action for the one shipment involved.

  A shipment inserted mid-run gets its file at the latest on first access or next start. A test asserts that after `ensureFilesForShipments()` no shipment lacks a file. An `AFTER INSERT` trigger was rejected, because it would put role and id logic in SQL.
- **Segments and template milestones** are materialized by an idempotent service, `ensureFileSegments(fileId)`. It runs on first read of a file without segments, and inside the seed. This keeps engine logic out of SQL.
- **Seed.** A deterministic `file_demo_01` (`FILE-2026-00001`) linked to `sh_demo_01`, with role `FORWARDER` acting for `BUYER` on FOB. It carries a realistic set of actual/estimated milestones, so the workspace demonstrates every ownership state. Seeding uses `.onConflictDoUpdate()` with defensive creation of `sh_demo_01` and `c-1`.
- **Integration tests.** They use the `test_*` id prefix and clean up only their own rows in `afterAll()`.

### 6.10 Testing

- **Engine unit tests (Vitest):**
  - All 11 rules × 11 segments for arranges/pays/risk, with each cell verified in 6.3 asserting its value and article comment, including both FCA named-place variants.
  - Ownership for every role × acting-for × scope combination, including the COMMERCIAL_ORDER per-milestone rule and the override path.
  - The status deriver, including the RELEASED AND gate and air files without equipment.
  - The trust-rank precedence.
- **Route tests (`app.inject`):**
  - `403 FILE_SEGMENT_NOT_OWNED` on plannedAt for a COUNTERPARTY segment.
  - Manual low-trust actual accepted on a counterparty segment.
  - Tenant isolation: company A cannot read company B's file.
  - Role change recomputes ownership.
  - Estimate history appended.
  - OpenAPI parity gate.
- **Migration and data checks:**
  - `check-ddl-drift.mjs`.
  - Backfill idempotency: running twice creates no duplicates.
  - Backup/restore parity (`pnpm run test:backup-restore`).
- **E2E (Playwright):**
  - Open `file_demo_01`.
  - Edit a planned date on an OWN segment.
  - Verify that a COUNTERPARTY segment has no edit control.
  - Switch the role and see the strip change.
  - Run the axe check.

### 6.11 Phases 2 and 3 (outline; each gets its own plan)

**Phase 2: legs, documents, consolidation, trader**
- `file_legs`: `file_id`, `segment_id` (PRE/MAIN/ON), `sequence`, `mode` (SEA/AIR/ROAD/RAIL/BARGE), the from/to addresses, the contracting carrier and performing carrier addresses (`OCA`/`ACA`/`RCA`…), and the vehicle reference (vessel+voyage / flight / plate / train). It replaces the unused `route_segments`, which is then retired.
- `transport_documents`:
  - `level` (HOUSE/SUBMASTER/MASTER), `doc_type` (HBL, HAWB, CMR, CIM, FBL, MBL, MAWB, DO), `number`, `release_type` (ORIGINAL/TELEX/SEAWAY/EBL) and a DCSA-aligned status.
  - Houses carry `file_id` + `from_leg_id`/`to_leg_id`, because a house covers a **range** of legs.
  - Masters carry `consolidation_id`.
  - Existing `airway_bills` (HAWB/MAWB via `parent_mawb_id`) and `road_consignments` are linked, not migrated.
- `consolidations` + `consolidation_members` (leg ids, from different files), with `parent_consolidation_id` for co-loads. These replace `consolidation_consolidations.membersJson`.
- Equipment allocation (house ↔ container).
- Trader files: two `commercial_contracts` linked, with ownership as the union.
- Leg-scoped milestones (`scope_type = LEG`).

**Phase 3: events, tasks, retirements**
- Adapter contract: `normalizeEvent(raw) → { fileRef, scope, code, timestampKind, at, source, sourceCode, trustRank }`. Ships with the manual/CSV importer and a DCSA T&T 2.x mapper, tested against recorded payloads with no live connection.
- An editable `milestone_templates` table per company.
- **Tasks:** extend the existing `tasks` table with `file_id`, `milestone_id` and `generated_by`. Tasks are generated only on OWN/PROVIDER_SCOPE segments, and show in the inbox. The FCA on-board B/L cross task lands here.
- Exception rules: actual missing after planned + tolerance, ETA drift > N hours, and a cut-off passed without SI/VGM.
- Retirement of the parallel milestone stores (7.4).

---

## 7. Risks and how the design handles them

1. **"File" and "shipment" coexisting confuses users.**
   - The UI always labels both.
   - A file shows its linked shipments as "Shipment BK-…".
   - A shipment shows "Part of FILE-…".
   - The backfill guarantees that every shipment has a file, so there are no orphans.
2. **Unverified Incoterm cells encode a wrong rule.** The verification gate in 6.3, plus the per-file override, cover this.
3. **Provider roles are under-specified.** Phase 1 supports `FORWARDER` and `CUSTOMS_BROKER` fully, through scope. `CARRIER` and `WAREHOUSE` use the same scope rule but no specific templates. Their templates are a phase 3 task.
4. **Fourth milestone store.**
   - `file_milestones` is canonical from phase 1, and new file screens write nowhere else.
   - **Retirement schedule.** In phase 1 the builder inventories the writers and readers of the three other stores, with counts in the plan:
     - `tracking_events_milestone_plans` and `tracking_events_stream` (`src/db/schema/scm_foundation.ts`);
     - `supply_chain_milestone_events` (`src/db/schema/supply_chain_visibility.ts`);
     - `production_milestones` (`src/db/schema/po.ts`).
   - **Phase 2:** a one-way import from `production_milestones` and `supply_chain_milestone_events` for files linked to a PO.
   - **Phase 3:** the readers are switched to `file_milestones`, the tables are dropped in a migration, and an ADR amendment records it.

---

## 8. Left to the builder

- **Names and formats:** exact enum member names in the milestone taxonomy (Appendix B is the starting list); the index choices; the `file_number` sequence mechanism (per-company counter row or max+1 in a transaction).
- **Code layout:** the split of route handlers and services; the React component breakdown, within the naming rules.
- **Template offsets:** the default offsets per mode (sensible industry values, documented in the constant).
- **Wording:** the copy of the warnings (sea-only rules with containers, missing Incoterm).

---

## 9. Decision log

Deviations from this design decided during phase 1 implementation and approved by the product owner (2026-12-17).

1. **D1. `file_milestones.scope_ref_id` is `text NOT NULL DEFAULT ''`, not nullable.**
   - The table also gains `occurrence integer NOT NULL DEFAULT 0`, which is part of the unique key `(file_id, scope_type, scope_ref_id, code, occurrence)`.
   - *Why:* SQLite treats NULLs as distinct in unique indexes, so a nullable `scope_ref_id` would not prevent duplicate milestones. The empty string and the occurrence counter make the uniqueness index effective. Repeatable milestones such as `TRANSHIPPED` use `occurrence` 0, 1, 2 and so on.
2. **D2. For CPT and CIP, the risk transfer point is `PRE_CARRIAGE`.**
   - Risk passes when the goods are handed to the first carrier, per ICC Incoterms 2020 (A2/B2 under CPT and CIP). CFR and CIF stay at `MAIN_CARRIAGE`, because risk passes on board the vessel.
   - *Why:* the earlier note "C rules → `MAIN_CARRIAGE`" in Appendix B is correct only for the sea C rules. The cost transfer point for CPT/CIP is unchanged.

---

## Appendix A: Research summary (2026-12-17)

These are condensed findings from a multi-source study of how 14 actors run their files: supplier, buyer, trader, forwarder/NVOCC, ocean carrier, haulier, airline/GHA, railway, customs broker, port authority/PCS, terminal, empty depot, inland depot and warehouse/3PL. The facts below drive the design.

- **Each actor has its own unit of work.**
  - Buyer/seller: the PO.
  - Carrier: the booking and transport document.
  - Forwarder: the house shipment, with consolidations above it.
  - Customs broker: the declaration (MRN).
  - Port: the vessel call.
  - Terminal/depot: the unit visit (EIR).
  - Bank: the L/C.

  The product federates these through external references; it does not merge them.
- **Milestones.** DCSA (PLN/EST/ACT), Cargo iQ (planned route map + FSU actuals) and IATA ONE Record all model **one event with planned, estimated and actual times**. Estimate history is kept to measure drift. The best-in-class forwarder systems derive file status from the last completed milestone.
- **Incoterms 2020.**
  - Risk transfer and cost transfer are distinct points under C rules.
  - FCA A6/B6 allows an on-board B/L that the buyer's carrier issues to the seller.
  - FOB/CFR/CIF remain in common use for containers despite the ICC recommendation.
  - Nine matrix cells inferred by the research were later verified against the ICC online edition of the rules (6.3): seven confirmed, the EXW loading wording softened and the DDP VAT wording corrected (the ICC text says "taxes" and never names VAT).
- **Spain timeline** (for later projects):
  - H1 import declaration in force since 14-10-2025.
  - AES export definitive since 15-12-2025.
  - ICS2 ENS due 24 h before loading for maritime.
  - DeCA from 5-10-2026 (trade press only, not verified with the official text).
  - eFTI acceptance obligation from 9-7-2027.
  - EMSWe from Q4 2027.
- **Import release is an AND gate:** carrier release (delivery order) + customs release (levante) + health/phytosanitary clearance where applicable. PCS platforms (PORTIC, ValenciaportPCS) enforce it before gate-out.

## Appendix B: Initial milestone taxonomy

| Segment | Codes (gate milestones in **bold**) | Default owner side |
|---|---|---|
| COMMERCIAL_ORDER | `ORDER_PLACED`, **`ORDER_CONFIRMED`**, `ORDER_CHANGED` | BUYER, SELLER, BUYER |
| PRODUCTION | `PRODUCTION_PLANNED`, `PRODUCTION_STARTED`, `INSPECTION_DONE`, **`CARGO_READY`** | SELLER (inspection: whoever commissions it) |
| ORIGIN_LOADING | `EMPTY_RELEASED`, `EMPTY_PICKED_UP`, `STUFFED`, `VGM_SUBMITTED`, `LOADED_AT_ORIGIN` | arranges side |
| EXPORT_CLEARANCE | `EXPORT_LODGED`, **`EXPORT_RELEASED`**, `EXITED` | arranges side (SELLER except EXW) |
| PRE_CARRIAGE | `PICKED_UP`, `GATE_IN_FULL`, **`DELIVERED_PER_INCOTERM`** (F rules) | arranges side |
| MAIN_CARRIAGE | `BOOKING_CONFIRMED`, `SI_SUBMITTED`, deadlines `CY_CUTOFF`/`SI_CUTOFF`/`VGM_CUTOFF`/`ENS_CUTOFF`/`DOC_CUTOFF`, **`DELIVERED_PER_INCOTERM`** (C rules), `SHIPPED_ON_BOARD`, **`DEPARTED`**, `TRANSHIPPED` (repeatable), **`ARRIVED`**, `DISCHARGED` | CARRIER for transit events, arranges side for booking/SI |
| CARGO_INSURANCE | `INSURANCE_DECLARED`, `CERTIFICATE_ISSUED` | arranges side |
| DEST_UNLOADING | `UNLOADED_AT_ARRIVAL` | arranges side |
| IMPORT_CLEARANCE | `ENS_ACCEPTED`, `GOODS_PRESENTED`, `IMPORT_LODGED`, `CIRCUIT_ASSIGNED`, **`RELEASED_CUSTOMS`**, `HEALTH_CLEARED`, **`RELEASED_CARRIER`** | AUTHORITY / CARRIER for releases, arranges side for lodging |
| ON_CARRIAGE | `GATE_OUT_FULL`, `OUT_FOR_DELIVERY` | arranges side |
| FINAL_UNLOADING | **`DELIVERED`** (POD), `UNLOADED`, **`EMPTY_RETURNED`** (equipment only) | arranges side |

Under D rules, `DELIVERED_PER_INCOTERM` sits in ON_CARRIAGE or FINAL_UNLOADING; under E rules, in ORIGIN_LOADING. The template places it from the matrix's `riskTransferPoint`.
