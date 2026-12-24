# ADR 0092: File Legs, Transport Documents and Consolidations

- **Status**: Accepted
- **Date**: 2026-12-24
- **Deciders**: Atlas Logistics Operations & Platform Engineering
- **Supersedes**: None
- **Related**: [ADR 0091](0091-role-aware-door-to-door-shipment-file.md), [ADR 0076](0076-central-tenant-isolation-guard.md), [ADR 0020](0020-frontend-modular-decomposition-and-file-size-guardrails.md), [Design spec](../superpowers/specs/2026-12-21-shipment-file-legs-documents-consolidations-design.md), [Delivery 1 plan](../superpowers/plans/2026-12-21-shipment-file-legs-delivery-1.md)

---

## 1. Context

ADR 0091 built the door-to-door shipment file around **phases**: 11 Incoterm-split segments with milestones, ownership and links. A phase says *who* arranges the main carriage. It does not say *how* the cargo moves. Three things every forwarder, NVOCC and carrier works with are missing:

1. **Legs.** A main carriage "Shanghai → Valencia" is really a feeder, a mother vessel and a truck. Atlas had no place for each leg's mode, carrier and vessel/voyage, flight or plate. The file's `primary_mode` was typed by hand. The only leg-like table, `route_segments`, was used by seeds alone.
2. **Transport documents.** House and master bills could not be registered against a file, numbered or printed.
3. **Consolidations.** The only consolidation table, the SCM `consolidation_consolidations`, keeps its members as JSON with no foreign keys. Nothing propagates a vessel's departure to every file in the box, checks capacity, or splits the master cost.

The three are designed together because they reference each other. They are built in five deliveries (spec §6.0). This ADR records the decisions for all of them. Delivery 1, legs, is the part built so far.

## 2. Decision

1. **Approach A: new file-scoped tables with real foreign keys.** Legs, transport documents, number series, consolidations and their members, milestones, capacity units, master costs and allocations get their own tables, keyed to `company_id` or to a file. They link to existing records (addresses, `airway_bills`, `road_consignments`, MLETR, `costs`) and never copy them on an ongoing basis. The SCM tables are not extended.
2. **The editing rule carries over from phase 2.** A company edits what it arranges or has in its service scope, and reads the rest. The pure helper `canEditTransportItem({ segmentOwnership, lockedByConsolidation })` returns true for `OWN` or `PROVIDER_SCOPE` when the item is not locked by a consolidation.
   - Legs use their own segment's ownership.
   - House documents use the segment of their first leg.
   - Leg milestones use the existing `canEditMilestone` with the leg's segment.
   - A failure answers `403 FILE_SEGMENT_NOT_OWNED`.
3. **Legs (delivery 1).** `file_legs` holds an ordered list of legs per file. Each leg has:
   - one mode (`LEG_MODES`: SEA, AIR, ROAD, RAIL, BARGE);
   - a segment, which must be PRE_CARRIAGE, MAIN_CARRIAGE or ON_CARRIAGE;
   - from/to addresses and a contracting and a performing carrier.

   The rules are:
   - **Carrier type** follows the mode: `OCA` for SEA and BARGE, `ACA` for AIR, `RCA` for ROAD and RAIL.
   - **Vessel fields** (IMO, load type) are allowed for SEA and BARGE only.
   - **`sequence`** follows segment order. A reorder rewrites the whole file's order in one transaction.
   - **A gap** between one leg's destination and the next leg's origin is a warning (`legGaps`). It never blocks a save.
4. **Leg milestones.** Each leg gets `DEPARTED` and `ARRIVED` as `file_milestones` rows with `scope_type = 'LEG'`.
   - LEG and DOCUMENT milestones **never drive the file status**: they are filtered out before `deriveOpsStatus`.
   - They reach the segments only through the **roll-up rule**. An actual leg date fills one segment milestone that has no actual yet, with `source = SYSTEM`:

     | Leg event | Fills |
     |---|---|
     | First PRE_CARRIAGE leg departs | `PICKED_UP` |
     | First MAIN_CARRIAGE leg departs | `DEPARTED` |
     | Last MAIN_CARRIAGE leg arrives | `ARRIVED` |
     | First ON_CARRIAGE leg departs | `OUT_FOR_DELIVERY` |

     The roll-up never overwrites an actual. Pre-carriage and on-carriage arrivals fill nothing.
5. **Derived primary mode.** Once a file has legs, `derivePrimaryMode` sets `shipment_files.primary_mode` on every leg write:
   - all SEA gives `SEA_LCL` when any MAIN_CARRIAGE leg is LCL, otherwise `SEA_FCL`;
   - all AIR, all ROAD or all RAIL gives that mode;
   - all BARGE, or mixed modes, gives `MULTIMODAL`.

   A derived change re-runs `ensureFileSegments`, which only adds milestones. While legs exist, a hand-set mode answers `422 PRIMARY_MODE_DERIVED`.
6. **One-time proposal, no sync.** `GET /api/files/:id/legs/proposal` builds draft legs once from the file's booking, air waybill or primary shipment. It writes nothing, and answers `409 LEGS_ALREADY_EXIST` once legs exist. `POST /legs/bulk` saves the edited draft, and from then on the legs belong to the user.
7. **Transport documents (delivery 2) and eBL (delivery 3).** Any house, master or co-load submaster document can be registered against a file or a consolidation. House HBL, HAWB and CMR are issued as numbered, server-sealed PDFs from a per-company `document_number_series`. An eBL is a pointer to the existing MLETR registry (one hash chain, one holder), never a second chain.
8. **Consolidations (deliveries 4 and 5).**
   - A company groups its own files into a consolidation with one shared leg and one master document.
   - **Propagation rule.** Planned and actual dates of the shared leg reach every member file, each overwrite leaving a corrections-history row. Estimates stay per file.
   - **Capacity** warns above 90% and blocks above 100% unless forced with a reason.
   - **Posting rule.** Master costs are split per currency and posted as one `costs` row per member on its primary shipment (`source_type = 'CONSOLIDATION_PRORATE'`). A recalculation replaces earlier postings.
9. **Retirements.**
   - `route_segments` is dropped in delivery 1 (migration `20261221053442_file_legs`), together with its schema, seed and foreign-key backfill references.
   - The SCM `consolidation_consolidations` table, its twelve SCM v1 routes and its context are dropped in delivery 4. Shipment 360 then reads consolidations through the file.

### 2.1 Delivery 1 as built

Delivery 1 ships these API and UI pieces:

- **API.** The aggregate (`GET /api/files/:id`) gains `legs` (with milestones, `canEdit` and display labels), `legGaps` and `editableLegSegments`. New routes: `GET /legs/proposal`, `POST /legs`, `POST /legs/bulk`, `PATCH /legs/:legId`, `PUT /legs/order` and `DELETE /legs/:legId`.
- **Events.** `file.leg_added`, `file.leg_changed` and `file.leg_removed`.
- **Error codes.** `LEGS_ALREADY_EXIST`, `LEG_SEGMENT_INVALID`, `LEG_CARRIER_TYPE_MISMATCH`, `LEG_ORDER_INVALID`, `PRIMARY_MODE_DERIVED` and `LEG_FIELD_NOT_FOR_MODE`.
- **UI.** A legs panel below the phase strip, a focus-trapped leg drawer, a draft-row proposal flow, and the header's mode marked "Derived from the legs".
- **Seed.** The demo file `file_demo_01` gets a feeder, a mother vessel and an on-carriage truck, so it reads "Multimodal".

It differs from the spec and the plan in these points:

| Point | As built | Why |
|---|---|---|
| Proposed planned dates | Stored as planned dates with `source = IMPORT` | The spec's intent; `IMPORT` is the existing source for copied data |
| Cross-tenant access over HTTP | `403` from the central tenant guard (ADR 0076); the services alone answer `404` | The guard runs before the service |
| Route registration | Legs routes are registered centrally in `src/routes/index.ts` | Same as every other module |
| Seed ids | `InsertLegOpts.id` lets the seed set stable leg ids | Deterministic demo data |
| Demo seed | Builds the file's templates on `SEA_FCL`, then re-derives the mode | Avoids `FILE_SEGMENT_NOT_OWNED` while seeding a multimodal file |
| UI error copy | Under `shipmentFile.legs.errors.*` | Same pattern as the links copy |
| Display labels | Legs carry server-computed place and carrier labels | One query instead of one address lookup per row |
| Add-leg permission | The aggregate carries `editableLegSegments` | The UI hides Add and Propose with the server's own rule |
| Pickers | The leg drawer's pickers use `GET /api/addresses` | This endpoint is operator-only, so other callers see a `403` error inside the picker until a scoped lookup exists |
| Milestone rows | Extracted to `Panel/MilestoneRows.tsx` | Shared by the segment table and the leg rows |
| `LEG_IN_USE_BY_DOCUMENT`, `LEG_LOCKED_BY_CONSOLIDATION` | Not yet raised | They belong to deliveries 2 and 4 |

## 3. Considered Options

| Option | Summary | Outcome |
|---|---|---|
| **A. New file-scoped tables** | Real foreign keys, `company_id` tenancy, the same ownership rules as phases 1 and 2 | **Accepted** |
| B. Extend the SCM tables | `transport_plan_transport_legs_v2`, `document_mgmt_documents`, `consolidation_consolidations` | Rejected. They are scoped by organization/branch, keep members as JSON and have no foreign keys. Every file rule would need a translation layer. |
| C. New tables synced with the SCM tables | Both written | Rejected: two sources of truth |
| Ongoing sync from bookings and AWBs | Legs mirror their source records | Rejected by the product owner: a one-time proposal, then the user owns the legs |
| Second eBL chain | A file-specific endorsement ledger | Rejected: it would disagree with MLETR on the holder |

## 4. Consequences

### Positive

- The file says how the cargo moves, not only who arranges it. Its mode can no longer contradict its legs.
- Legs reuse the milestone store, the trust ranking and the corrections history unchanged. Status gates do not move, because legs reach segments only through the roll-up.
- One leg-like structure remains: `route_segments` is gone.

### Negative / Risks

- Leg data copied by the proposal can drift from the booking or air waybill. This is accepted by design, with no sync.
- `shipment-files.service.ts` is at 908 lines, close to the 1,000-line limit. Deliveries 2 and 4 must add their aggregate parts in separate files (ADR 0020).
- Non-operator callers cannot search addresses in the leg drawer until a tenant-scoped address lookup exists.
- Delivery 4 removes SCM v1 consolidation routes. No frontend calls them, but external API users would break.
