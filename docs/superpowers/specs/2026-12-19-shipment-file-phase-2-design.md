# Design: Shipment File Phase 2 (Trader, Service Scope, Corrections History, Links Panel)

- **Date**: 2026-12-19
- **Status**: Draft, awaiting product-owner approval
- **Builds on**: [Phase 1 design](2026-12-17-shipment-file-design.md) and [ADR 0091](../../adr/0091-role-aware-door-to-door-shipment-file.md)
- **Scope**: SQLite/Drizzle schema (`src/db/schema/shipment-files.ts`), pure engines (`src/scm/engines/`), the shipment-file module (`src/modules/shipment-files/`), the React file workspace (`packages/frontend/src/components/ShipmentFile/`, `packages/frontend/src/pages/ShipmentFileWorkspaceModule.tsx`)

---

## 1. Intent and the why

Phase 1 shipped the role-aware door-to-door file: one file per company and trade, 11 Incoterm-split phases, OWN versus COUNTERPARTY ownership, planned/estimated/actual milestones with trust arbitration, and links to existing records. Four things were left half-done, and one role was refused outright:

1. **Traders cannot use the file.** `TRADER` is in the role vocabulary, but the server answers `422 ROLE_NOT_YET_SUPPORTED`. A trader buys from a supplier under one Incoterm and sells to a customer under another (research report, `reports/Expedientes logísticos por actor.md`, lines 103-107 and 338). With one Incoterm, Atlas cannot say which phases are the trader's.
2. **Providers cannot change their service scope from the UI.** `PATCH /api/files/:id/segments/:segmentCode` exists and the `usePatchSegment` hook exists, but no screen calls them. A forwarder that is not doing customs on a file has no way to say so.
3. **Corrections leave no lasting trace.** A corrected actual date overwrites the old one. The previous value travels only inside the `file.milestone_recorded` outbox event, and the outbox is emptied once delivered. Nobody can later see that a date was changed, by whom or why.
4. **Links can only be made by API.** The server supports seven link roles, but the workspace has no panel to see, add or remove them.

**Success looks like this:**
- A trader opens a file, enters both Incoterms, and sees each phase labelled Supplier, You or Customer. They edit only their own phases, and a warning shows when the two contracts clash.
- A forwarder switches a phase out of its service with one toggle.
- Anyone can open a milestone and see every change made to its dates.
- An operator links the booking, PO or customs clearance from a search box, without knowing record ids.

Legs, transport documents (house/master) and consolidations are **not** part of this phase. They get their own design later (product-owner decision, option C).

---

## 2. Decisions confirmed by the product owner

These were settled in conversation on 2026-12-19 and are not open for the builder.

1. **Scope of this phase** (option C): finish the pending pieces (service scope UI, corrections history, links panel) and add `TRADER`. Legs, documents and consolidations come later in a separate design.
2. **Who does each phase on a trader file.** For each phase, compare who arranges it under the **purchase** Incoterm (supplier → trader) and under the **sale** Incoterm (trader → customer):

   | Purchase Incoterm says | Sale Incoterm says | Who does the phase | Trader can edit? |
   |---|---|---|---|
   | SELLER | SELLER | Supplier | No |
   | BUYER | SELLER | **Trader** | Yes (OWN) |
   | BUYER | BUYER | Customer | No |
   | SELLER | BUYER | Contracts clash | No, and a warning shows |

   The trader never edits phases the supplier performs.
3. **Storage of the purchase Incoterm** (option 1): columns on `shipment_files`.
   - New purchase columns hold the rule, version and named place.
   - The existing `incoterm_*` columns become the **sale** Incoterm on a trader file.
   - A database CHECK allows the purchase columns to be filled only when `user_role = 'TRADER'`.
   - Each phase segment also stores who arranges it under the purchase contract.
4. **Numbering** (`FILE-YYYY-NNNNN`, per company and year) already shipped in phase 1 and stays untouched.
5. **A provider can take on phases its principal does not arrange.** A forwarder or agent working for one party can put into its service a phase the other party arranges. Example: a buyer's forwarder on a FOB file that also clears export customs for the seller. Today the engine forbids it (see 6.4).

---

## 3. Goals, non-goals, anti-goals

### Goals

1. `TRADER` files can be created, switched to and worked, with a purchase Incoterm and a sale Incoterm.
2. Each phase on a trader file shows its party (Supplier, Trader, Customer, or a clash warning), and only Trader phases are editable.
3. The trader's risk window is visible: the phases where the trader carries the risk.
4. Providers can take a phase out of their service, or put it back, from the workspace, including phases the other party arranges. They can also override who arranges a phase, with a mandatory reason.
5. Every change to a milestone's planned or actual date that replaces or clears an existing value is stored permanently: previous and new value, source, trust rank, reason, user and time.
6. The workspace shows all links of a file, lets the user add one by searching their company's records, and remove any except the primary shipment.

### Non-goals (this phase)

- Legs, transport documents, consolidations and leg-scoped milestones (next design).
- Linking two `commercial_contracts` as the source of the trader's Incoterms. The purchase Incoterm is entered on the file; linking a contract stays optional and does not drive the split.
- A segment override for the **purchase** side. The existing override applies to the sale side only (see 6.2).
- Reconstructing correction history from past outbox events or logs. History starts when this phase deploys.
- Ownership for air waybills. AWBs keep their current rule: only a super admin may link them (see 6.6).
- Changing the backfill fallback that maps a company default role of `TRADER` to `FORWARDER` for auto-created files. A backfilled file has no purchase Incoterm to work with, so the fallback stays.
- Editing a correction or deleting history rows.

### Anti-goals (failure even if it "works")

- A trader can edit a phase the supplier performs, or the customer arranges.
- Two different rules decide "can this company see that record": one for the link search and another for the link check. A record that shows in the search must be linkable, and the reverse.
- A history that misses changes, for example when a correction is written by a path other than the milestone endpoint.
- Purchase Incoterm values left behind on a file that is no longer `TRADER`.
- Status or "delivered per Incoterm" driven by the purchase contract. The file's delivery milestone stays tied to the sale contract.

---

## 4. Constraints

- **Stack**: Fastify v5, Drizzle `1.0.0-rc.5` with folder migrations under `drizzle/` (latest: `20261217081653_adr_0091_shipment_files`), SQLite WAL with foreign keys on, React 19, TanStack Query.
- **Repository rules** (`AGENTS.md`):
  - Schema changes ship as a Drizzle folder migration, applied with `pnpm run db:migrate`, and pass `node scripts/check-ddl-drift.mjs`.
  - Every new route has an OpenAPI schema with tags, a summary and `buildErrorResponses([...])`, and array schemas declare `items`.
  - No `z.any()` in `src/`. Enum parameters use the schema enum tuple types.
  - Timestamp columns get `Date` objects; JSON columns get raw objects.
  - English JSDoc headers and `// ==== N. SECTION ====` banners.
  - Zero `innerHTML`. i18n keys in en, es, de and fr. WCAG 2.1 AA.
  - Tests clean up only what they create (`tests/helpers/shipment-file-cleanup.ts`, `deleteTestShipmentFiles`). No personal names in fixtures.
- **Pure engines** in `src/scm/engines/` must not import `drizzle-orm`, `@libsql/client` or `fastify`.
- **Tenancy**: every read and write stays scoped to the caller's company through the existing `assertFileAccess`, `loadFileForCaller` and `loadWritableFile`. Super admins cross tenants as today.
- **Frontend size**: `packages/frontend/src/pages/*.tsx` stays under 1,000 lines (target under 700). The workspace page is 123 lines today; new UI goes into components under `components/ShipmentFile/`.

---

## 5. Approaches considered

### 5.1 Storing the trader's two Incoterms

1. **Columns on `shipment_files` (chosen).** Four purchase columns next to the existing Incoterm columns, which become the sale contract on trader files. One `purchase_arranges` column per segment.
   - *For*: one row per file and one per segment, as today. The ownership engine receives both splits in the same input, and the aggregate query does not change shape. A CHECK keeps the purchase columns empty on non-trader files.
   - *Against*: the meaning of `incoterm_*` depends on the role ("the Incoterm" for a seller or buyer, "the sale Incoterm" for a trader). The UI and the API docs must label it.
2. **A child table of contracts per file** (`file_contracts`: file, side PURCHASE/SALE, rule, version, place). Rejected by the product owner.
   - *For*: symmetric, and ready for more than two contracts.
   - *Against*: every file read joins it, the existing Incoterm columns either move or duplicate, and a trade with more than two contracts is not a need anyone has raised.
3. **Duplicated segments** (22 segment rows on a trader file, 11 per contract). Dropped early.
   - *Against*: the phase strip, milestones and status would all have to choose which copy to read. Milestones would attach to one copy and go missing from the other.

### 5.2 Corrections history

1. **A dedicated table written in the same transaction as the change (chosen).** It is permanent and carries the user and the reason.
2. **Reading history from the outbox.** Rejected: the outbox empties on delivery.
3. **SQLite triggers.** Rejected: a trigger cannot know who made the change or why.

### 5.3 Link search

1. **One tenant-scoped endpoint for all link types (chosen)**: `GET /api/files/:id/link-candidates?type=…&q=…`. It reuses the same ownership predicates as the link check.
2. **Reuse each module's list endpoint** (bookings, POs, customs…). Rejected: each one has its own filters, paging and tenancy rules, and several are operator-only, so the search and the link check would drift apart (anti-goal).

---

## 6. Design

### 6.1 Data model changes (one migration)

**`shipment_files`, new columns** (all nullable):

| Column | Type | Meaning |
|---|---|---|
| `purchase_incoterm_rule` | text, enum = the existing Incoterm rule tuple | Incoterm of the purchase contract (supplier → trader) |
| `purchase_incoterm_version` | text | Incoterms edition, as `incoterm_version` (`"2020"` when a rule is set and no version is given) |
| `purchase_incoterm_named_place` | text | Named place of the purchase contract |
| `purchase_named_place_is_seller_premises` | integer (boolean) | Same meaning as `named_place_is_seller_premises`, for the purchase contract (drives EXW/FCA loading) |

- CHECK `shipment_files_purchase_incoterm_trader_only`: `user_role = 'TRADER' OR (all four purchase columns IS NULL)`.
- On a trader file, `seller_address_id` is the **supplier** and `buyer_address_id` the **customer**. The trader is neither, so no new party column is needed.
- On a trader file, the existing `incoterm_rule`, `incoterm_version`, `incoterm_named_place`, `named_place_address_id` and `named_place_is_seller_premises` describe the **sale** contract.

**`file_phase_segments`, new column:**

| Column | Type | Meaning |
|---|---|---|
| `purchase_arranges` | text, enum SELLER/BUYER, nullable | Who arranges the phase under the purchase Incoterm. Null on non-trader files and while the purchase Incoterm is unknown. |

- It is written by `ensureSegmentsIn` from `splitForRule(purchaseRule, { namedPlaceIsSellerPremises: purchaseNamedPlaceIsSellerPremises })`, the same way `arranges` is written from the sale rule.

**New table `file_milestone_corrections`** (append-only):

| Column | Type | Notes |
|---|---|---|
| `id` | text PK | prefix `fmcor_` |
| `milestone_id` | text NOT NULL, FK `file_milestones.id` ON DELETE CASCADE | |
| `file_id` | text NOT NULL, FK `shipment_files.id` ON DELETE CASCADE | denormalized for per-file reads |
| `field` | text NOT NULL, enum `ACTUAL` / `PLANNED` | |
| `previous_at` | integer timestamp, nullable | value before the change |
| `new_at` | integer timestamp, nullable | null when the change cleared the value |
| `previous_source` | text, MILESTONE_SOURCES, nullable | ACTUAL only |
| `previous_trust_rank` | integer, nullable | ACTUAL only |
| `new_source` | text, MILESTONE_SOURCES, nullable | ACTUAL only |
| `new_trust_rank` | integer, nullable | ACTUAL only |
| `reason` | text, nullable | the correction reason when one was given |
| `user_id` | text, nullable, no foreign key | null for system writes; no FK so the id survives user deletion and so seed and test callers that are not rows of `users` can write |
| `created_at` | integer timestamp NOT NULL | |

- Index on `(milestone_id, created_at)`.
- The cascade from `shipment_files` keeps the phase 1.1 rule intact: deleting a shipment deletes its file, and the file takes its history with it.

### 6.2 Trader engine rules (pure, `src/scm/engines/`)

**Party per phase.** A new pure function, `traderParty(purchaseArranges, saleArranges)`, returns `SUPPLIER`, `TRADER`, `CUSTOMER`, `CONFLICT` or `null`, following the table in decision 2.
- `saleArranges` is the effective sale value: `overrideArranges ?? arranges`, as in phase 1.
- It returns `null` when either input is null (a missing Incoterm).

**Ownership.** `computeOwnership` gains a `TRADER` branch, and `assertSupported` stops refusing `TRADER`. `SegmentInput` gains `purchaseArranges`.

| Party | Ownership |
|---|---|
| TRADER | OWN |
| SUPPLIER, CUSTOMER, CONFLICT | COUNTERPARTY |
| null | null (as phase 1 does for an unknown Incoterm) |

- **COMMERCIAL_ORDER is always OWN on a trader file (my call).** The trader receives the customer's order and places their own with the supplier, so both of its milestones are the trader's to edit. The phase 1 sharing of this phase by `ownerSide` does not apply to traders.
- **PRODUCTION** comes out as SUPPLIER under every purchase rule, because the purchase split always gives it to the seller.
- **CONFLICT is read-only (my call).** Neither contract gives the trader the phase, and the UI warns that the two contracts disagree.

**Editing.** `canEditMilestone` on a trader file is true exactly when the segment ownership is OWN. `ownerSide` stays relative to the sale contract, as stored today: SELLER on a trader file means the trader as seller. It is not used to decide editing on trader files.

**Risk window.** A phase is in the trader's risk window when the purchase split gives its risk to the BUYER and the sale split gives it to the SELLER.
- It is computed at read time from `splitForRule` on both rules. Nothing extra is stored.
- The aggregate also returns `purchaseRiskTransferPoint`, from `riskTransferPoint(purchaseRule)`.

**Status and delivery.** `DELIVERED_PER_INCOTERM`, `incotermDeliveredAt` and the derived ops status stay tied to the **sale** Incoterm. The purchase risk point is display-only.

**Overrides.** The existing segment override (`override_arranges`, `override_reason`) applies to the sale side on trader files. No purchase-side override in this phase.

**Reporting on other parties' phases (my call).** A trader may still *report* on SUPPLIER, CUSTOMER and CONFLICT phases, exactly as a seller or buyer reports on counterparty phases in phase 1. `milestoneFlags` keeps marking non-editable milestones as `reportable`, and such reports carry counterparty trust. "Edit" in decision 2 means planned dates and corrections. A trader therefore records what they hear from the supplier or the customer, but cannot override them.

**Missing Incoterms and COMMERCIAL_ORDER (my call).** COMMERCIAL_ORDER is OWN on every trader file, even when one or both Incoterms are missing. In the engine, the COMMERCIAL_ORDER branch runs before the null check. Every other phase is null (read-only) while either Incoterm is missing.

**Trader is not a provider.** `isProviderRole` in `shipment-files.service.ts` treats every role other than SELLER and BUYER as a provider, which wrongly includes `TRADER`. It changes so `TRADER` counts as a principal-like role:
- `actingFor` is always null on a trader file;
- `in_service_scope` and `resetServiceScopes` do not apply to trader files;
- `milestoneFlags` stops returning false for trader files.

### 6.3 Server changes for the trader

- **`POST /api/files`** (`CreateFileBodySchema`) accepts `purchaseIncotermRule`, `purchaseIncotermNamedPlace` and `purchaseNamedPlaceIsSellerPremises`, all optional (see "Body fields" below).
  - Sending any of them with a role other than `TRADER` returns `422 PURCHASE_INCOTERM_TRADER_ONLY`.
  - The `422` refusal of `TRADER` at the start of `createFile` is removed.
- **`PATCH /api/files/:id`** (`PatchFileBodySchema`) accepts the same three fields, with the same 422.
  - **Switching to TRADER**: the server stores exactly what the request sends and moves nothing on its own. The existing `incoterm_*` values stay where they are, as the sale Incoterm, unless the request changes them.
  - **The role-change modal pre-fills both contracts from the previous role (my call):**
    - **from SELLER**: the existing Incoterm is the user's sale contract, so it pre-fills the sale fields, and the purchase fields start empty;
    - **from BUYER**: the existing Incoterm is the user's purchase contract, so it pre-fills the purchase fields, and the sale fields start empty. The modal sends both, so the purchase values move to the purchase columns and the sale columns are cleared;
    - **from a provider role**: it pre-fills the sale fields.
    - The user sees and confirms both before saving.
  - **Switching away from TRADER** sets the four purchase columns to null in the same update (the CHECK requires it). The segments' `purchase_arranges` are nulled by `ensureFileSegments`.
  - **Any change to the purchase Incoterm** re-runs `ensureFileSegments` and `emitOwnershipChange("file_updated")`, as a sale Incoterm change does today.
  - **Body fields**: neither body schema accepts `incotermVersion` today; the sale version always takes the column default `"2020"`. The purchase side mirrors that. `purchaseIncotermVersion` is stored as `"2020"` whenever a purchase rule is set, and is not accepted in the body in this phase. That leaves three purchase fields in the body: `purchaseIncotermRule`, `purchaseIncotermNamedPlace` and `purchaseNamedPlaceIsSellerPremises` (my call).
- **A trader file with no purchase Incoterm is valid.** Every phase party and ownership is null (read-only) except COMMERCIAL_ORDER (6.2), and the UI shows a "Purchase Incoterm missing" banner, as phase 1 does for a missing sale Incoterm.
- **Backfill** (`ensureSegmentsIn`): a null sale rule is still filled from the legacy shipment's `incoterm`. The purchase rule is never inferred.
- **Events (my call)**:
  - the `file.created` payload includes the purchase Incoterm fields when present;
  - one new event type, `file.incoterms_changed`, is emitted by `patchFile` whenever the rule, version or named place of either contract changes. Its payload holds the previous and new values of both contracts;
  - `file.ownership_changed` keeps its current rule: it is emitted only when ownership differs.
  - Today `patchFile` emits nothing for an Incoterm change that leaves ownership the same, so outbox consumers would never learn of it.
- **`FileAggregate`** gains:
  - `purchaseRiskTransferPoint`;
  - per segment, `party` (TRADER files only, else null) and `inTraderRiskWindow` (boolean).

### 6.4 Service scope UI (providers only)

- **Visibility (my call)**:
  - the **"In my service" toggle** appears only on provider files (FORWARDER, CUSTOMS_BROKER, CARRIER, WAREHOUSE). The server enforces it: `inServiceScope` on a SELLER, BUYER or TRADER file returns `422 SERVICE_SCOPE_PROVIDER_ONLY`;
  - the **"Change who arranges this phase"** override is available on every role, as the server allows today. It exists to correct an Incoterm cell that does not match the real contract, and any party may notice that.
- **Placement**: in the selected-phase panel (`SegmentMilestones`), above the milestone list, for phases other than COMMERCIAL_ORDER and PRODUCTION (`NON_SCOPE_SEGMENTS`).
- **"In my service" toggle**: calls `usePatchSegment` with `{ inServiceScope }`. It is offered on **every** scopable phase, whichever party arranges it (decision 5).
  - When off, the phase shows as out of scope in the phase strip, and its milestones turn read-only.
  - When on, the phase is the provider's to edit (PROVIDER_SCOPE).
  - Milestone data is kept either way, so turning the toggle back on restores editing.
  - A phase in scope that the other party arranges shows a small "for the seller" or "for the buyer" note, so the provider can see it is outside the principal's contract.

**Engine change (decision 5).** Today `computeOwnership` makes a provider phase PROVIDER_SCOPE only when it is in scope **and** its effective arranges equals `actingFor`. Turning the toggle on for a phase the other party arranges therefore does nothing. The rule becomes:

| Phase | Effective arranges | In service scope | Ownership |
|---|---|---|---|
| COMMERCIAL_ORDER, PRODUCTION | any | — | OUT_OF_SCOPE, always |
| any other | null (Incoterm unknown) | any | null, as in phase 1 |
| any other | SELLER or BUYER | yes | PROVIDER_SCOPE |
| any other | SELLER or BUYER | no | OUT_OF_SCOPE |

- **Default scope stays as in phase 1**: the phases the principal arranges. Other parties' phases start out of scope and are added by hand. `defaultServiceScope` does not change.
- **A manual scope survives Incoterm and override changes**, as today. Changing the role or the principal still resets every phase to the default (`resetServiceScopes`), extra phases included (my call: a new principal means a new contract).
- **A null `actingFor`** (legacy backfill) still defaults every phase to out of scope, but a manual "on" now counts.
- **COMMERCIAL_ORDER and PRODUCTION are never in a provider's service (my call).** The engine forces them to OUT_OF_SCOPE, and the server rejects `inServiceScope` on them with `422 SEGMENT_NOT_SCOPABLE`. Phase 1 let a manual scope through on these two when the principal arranged them; nothing in the UI could set it. The provider branch for COMMERCIAL_ORDER in `canEditMilestone` becomes unreachable and is removed.
- **Milestone editing** on other segments keeps following ownership only (`isEditableOwnership`), so no change is needed there.
- **Trust**: a provider's reports on an extra phase carry the same owner trust as on its principal's phases. The provider is doing that work, whoever hired it for it.
- **"Change who arranges this phase"**: a small form with SELLER/BUYER and a mandatory reason (the server returns `OVERRIDE_REASON_REQUIRED`). It is sent through the same hook and endpoint.
  - The phase shows "manual override" with the reason in a tooltip.
  - "Reset to Incoterm" clears the override (`overrideArranges: null`).
- **Errors** from the server show inline, with the existing error-message pattern of the workspace.

### 6.5 Corrections history

**What is written.** In `writeMilestone` (`file-milestones.service.ts`), in the same transaction as the update, one row is inserted per field:
- `ACTUAL`: when `actualAt` is in the body and the row already had a non-null `actualAt` whose value differs. That covers corrections, clears (`actualAt: null`) and higher-trust overwrites.
- `PLANNED`: when `plannedAt` is in the body and the row already had a non-null `plannedAt` whose value differs.

The first time a value is set (from null) is **not** logged. The milestone row itself holds it, and logging every first report would turn the history into noise.

- `user_id` is the caller's user id. System writes have no user, so it is null.
- `reason` is the trimmed `correctionReason` when present.
- Template inserts and refreshes in `ensureTemplateMilestones` do not write history. They only create rows or move unreported SYSTEM rows, and never change a reported value.
- `writeMilestone` is the only function that changes milestone dates outside template maintenance. Today its only callers are `addMilestone` and `patchMilestone`, used by the routes and the seed. The plan must confirm this with a search, and route any other writer found through it.
- System writes (the seed) store a null `user_id`: `FileCaller` gains an optional `isSystem` flag, set on the seed caller.

**Read endpoint.** `GET /api/files/:id/milestones/:milestoneId/history`, with the same read access as `GET /api/files/:id`.
- Returns `{ corrections: [...], estimates: [...] }`, newest first.
- `estimates` comes from the existing append-only `file_milestone_estimates`.
- Each correction includes `userEmail` when the user still exists (a left join on `users`, which has no name column); otherwise only the id, or null for system writes.
- A milestone of another file returns `404 NOT_FOUND`, as the other file routes do.

**UI.**
- A milestone whose current `sourceTrustRank` is 100 shows a **"Corrected manually"** badge.
- Any milestone with at least one history row shows a **history** button with the count. `MilestoneView` gains a `correctionCount` integer, so the list does not need one request per milestone.
- Either one opens a drawer or modal listing date changes and estimates, in time order: when, who, old → new, source and reason.

### 6.6 Links panel

**Panel.** A new panel in the workspace lists the file's links, grouped by role: primary shipment, house shipments, purchase orders, bookings, air waybills, road consignments, customs clearances, contracts.
- Each row shows the record's number and opens the record's module where one exists (phase 1 `OpenFileLink`).
- Each link has a remove button, except the primary shipment. The server also enforces this (`PRIMARY_LINK_REQUIRED`).
- Removal asks for confirmation inside the app, never with a browser dialog.

**"Link" button.** Opens a search with a type selector and a text box.
- It calls `GET /api/files/:id/link-candidates?type=<role>&q=<text>&limit=20`.
- Picking a result calls the existing `POST /api/files/:id/links`.
- Results already linked to the file are shown disabled, with "already linked".
- A shipment that is already another file's primary shipment can still be linked as a house shipment. It cannot be linked as primary (`SHIPMENT_ALREADY_PRIMARY`).

**Candidates endpoint** (new route in `shipment-files.routes.ts`):
- **`type`**: any `FILE_LINK_ROLES` value except `PRIMARY_SHIPMENT`. The primary shipment is set when the file is created from a shipment and is not chosen here.
- **`q`**: optional and trimmed. It matches the record's display number with a case-insensitive "contains". With an empty `q`, the endpoint returns the most recent 20 records.
- **Display number per type**:

  | Type | Display number |
  |---|---|
  | shipments | `tracking_number`, or the id when it is null |
  | bookings | `reference_number` |
  | purchase orders | `po_number` |
  | road consignments | `consignment_number` |
  | customs clearances | `clearance_number` |
  | contracts | `contract_number` |
  | air waybills | `awb_number` |

- **Response**: `{ items: [{ id, label, sublabel, alreadyLinked }] }`. `sublabel` is one short line, for example the origin → destination or the status.
- **Tenancy (anti-goal 2)**: the ownership rules now in `file-link-ownership.ts` (`assertLinkTargetsOwned`) are moved into one predicate builder per target type. The candidates query filters with that predicate, and the link check uses the same one, so the two cannot drift. The rules themselves do not change:

  | Target | Owned when the file's company… |
  |---|---|
  | shipment | is its `company_id` |
  | booking | is its `customer_id` |
  | purchase order | is its buyer or its supplier |
  | customs clearance | is its `importer_company_id` |
  | contract | is its seller or buyer company |
  | road consignment | owns its shipment |
  | air waybill | — (super admins only) |

- **Air waybills (my call)**: `airway_bills` has no owner column, and the whole air-cargo module is operator-only today (`refuseTenantBoundCaller` in `air-cargo.routes.ts`). So:
  - only super admins get AWB candidates;
  - other callers get `403 LINK_TYPE_OPERATOR_ONLY`, and the UI hides the AWB type for them.
  - Giving AWBs an owner belongs with the transport-documents design, which links `airway_bills` as house/master documents.
- **Super admins (my call)**: candidates are filtered by the **file's** company for every caller, super admins included, except AWB. That is the scope `assertLinkTargetsOwned` already checks against (`file.companyId`), so the search and the check stay identical. The shared predicate builder takes `(fileCompanyId, isSuperAdmin)`, and only AWB reads `isSuperAdmin`.
- **AWB in the UI**: the frontend has no super-admin flag, so the AWB type is always listed. A `403 LINK_TYPE_OPERATOR_ONLY` answer shows "Only operator staff can link air waybills" in the search panel (my call).

### 6.7 Trader UI

- **Role-change modal** (`Modal/RoleChange.tsx`): when TRADER is selected, it shows the **sale** Incoterm fields (the existing rule field, relabelled "Sale Incoterm (you → customer)") and the **purchase** Incoterm fields ("Purchase Incoterm (supplier → you)"). For each contract it shows the rule, the named place and "named place is the seller's premises". The modal gains the named-place fields, which it lacks today. It pre-fills as described in 6.3.
- **Header**: on a trader file it shows both Incoterms, for example "Buy FOB Shanghai · Sell DAP Madrid".
- **Phase strip**:
  - On trader files, each phase shows its party (Supplier, You, Customer) instead of Seller/Buyer, with the same tone system: own phases in the "own" tone, others in the counterparty tone.
  - CONFLICT phases show a warning icon with a tooltip explaining that the purchase contract gives the phase to the supplier while the sale contract gives it to the customer.
  - Phases in the risk window show a **"Your risk"** badge next to the existing risk badge.
- **Banner**: "Purchase Incoterm missing" on trader files without one, with a button that opens the role-change modal.
- **Copy**: all strings in en, es, de and fr.

### 6.8 ADR

Phase 2 is recorded as an amendment section at the end of ADR 0091 (my call). The decision is an extension of 0091, not a new architectural direction. It covers the trader rule, the purchase Incoterm columns and CHECK, the corrections table, and the shared ownership predicates.

### 6.9 Testing

- **Engine unit tests** (pure):
  - `traderParty`: all four combinations plus null inputs.
  - `computeOwnership` for TRADER on FOB→DAP, EXW→CIF and DAP→FOB (the clash case), plus COMMERCIAL_ORDER and PRODUCTION.
  - The risk-window rule on at least FCA→DAP and FOB→CIF.
  - `canEditMilestone` for trader files.
- **Service and route tests** (`app.inject`, auth mocked per `AGENTS.md`):
  - **Create and switch**: create a TRADER file with both Incoterms; `422 PURCHASE_INCOTERM_TRADER_ONLY`; switch SELLER → TRADER → FORWARDER and assert the purchase columns end up null.
  - **Trader editing**: a TRADER cannot edit a SUPPLIER phase milestone (`403 FILE_SEGMENT_NOT_OWNED`) and can edit a TRADER phase.
  - **History**: a correction, a clear and a planned-date change each write exactly one row; a first report writes none; the history endpoint returns corrections and estimates newest first and 404s across files.
  - **Service scope**: toggling it off makes milestones read-only and back on restores editing; a buyer's forwarder on FOB can put EXPORT_CLEARANCE in scope and edit its milestones; `inServiceScope` on PRODUCTION returns `422 SEGMENT_NOT_SCOPABLE`; a role or principal change resets the extra phase to out of scope.
  - **Engine**: `computeOwnership` for providers covers the four rows of the table in 6.4, plus null `actingFor` with a manual scope.
  - **Link candidates**:
    - tenant isolation, with two companies and records owned by each;
    - for each type, every candidate returned can be linked (shared predicate);
    - AWB returns 403 for a tenant-bound caller;
    - `alreadyLinked` is set correctly.
- **Migration**: a test that inserting a non-TRADER file with a purchase rule fails the CHECK.
- **Frontend**: Vitest tests for the new lib helpers (party labels, history formatting). The existing Playwright route smoke covers the workspace route; one Playwright check that the links panel and the history drawer open, if the E2E fixtures allow it without new seed data.
- **Gates**: `pnpm run type-check`, `pnpm run lint`, targeted `pnpm vitest run`, `node scripts/check-ddl-drift.mjs`, `pnpm run audit:leaks:staged`, `pnpm run audit:innerhtml`, `pnpm run check:file-sizes`, then `pnpm run build` and the full test suite before the PR.

---

## 7. Risks and how the design handles them

1. **The meaning of `incoterm_*` changes with the role.**
   - The API docs (OpenAPI descriptions) and UI labels say "sale Incoterm" on trader files.
   - The CHECK prevents purchase values from lingering on other roles.
2. **Clash cases confuse traders.** CONFLICT phases are read-only and explained in a tooltip. The banner area can later grow a "contracts disagree on N phases" summary if users ask for it (not in scope).
3. **History gaps from an unknown writer.** The plan's first server task searches for every write to `file_milestones.actual_at` and `planned_at`, and routes them through `writeMilestone`. A test asserts that both `addMilestone` and `patchMilestone` write history.
4. **Moving the ownership rules could change behaviour.** The refactor of `file-link-ownership.ts` keeps its existing tests green before the candidates endpoint is added on top.

---

## 8. Left to the builder

- **Names and layout**: the exact names of new components, hooks, i18n keys and error codes not fixed above; the split of new route handlers and services.
- **Party presentation**: the visual design of the party labels and the "Your risk" badge, within the existing tone system and WCAG AA contrast.
- **History view**: drawer or modal; how corrections and estimates are interleaved on screen.
- **Search behaviour**: the debounce and minimum typing behaviour of the link search, and the `sublabel` content per type.
- **Indexes**: whether the candidate queries need new indexes, judged from the query plans on the seeded database.

---

## 9. Calls made by the designer (not confirmed by the product owner)

1. COMMERCIAL_ORDER is always OWN on trader files (6.2).
2. CONFLICT phases are read-only, with a warning (6.2).
3. The segment override applies to the sale side only on trader files; there is no purchase-side override (6.2).
4. The risk window is computed from the two risk splits, and status stays tied to the sale Incoterm (6.2).
5. A trader file may exist without a purchase Incoterm, with a banner (6.3).
6. The history logs only changes that replace or clear an existing value, not first reports, and starts empty (6.5).
7. Service-scope controls are for provider roles only (6.4).
8. AWB linking stays super-admin only; AWB ownership moves to the transport-documents design (6.6).
9. One shared ownership predicate per link target, used by both the search and the link check (6.6).
10. Phase 2 is an amendment to ADR 0091, not a new ADR (6.8).
11. A trader may report on other parties' phases with counterparty trust (6.2).
12. COMMERCIAL_ORDER is OWN for traders even with missing Incoterms (6.2).
13. The role-change modal pre-fills the contracts from the previous role (BUYER → purchase, SELLER or provider → sale), and the server moves nothing on its own (6.3).
14. A new `file.incoterms_changed` event (6.3).
15. The service-scope toggle is provider-only and enforced by the server; the override is open to every role (6.4).
16. Link candidates are filtered by the file's company for every caller, super admins included, except AWB (6.6).
17. For decision 5: default scope unchanged; a role or principal change resets extra phases; COMMERCIAL_ORDER and PRODUCTION never in a provider's scope; extra phases carry owner trust (6.4).
