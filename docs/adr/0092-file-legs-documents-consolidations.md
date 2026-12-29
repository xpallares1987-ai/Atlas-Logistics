# ADR 0092: File Legs, Transport Documents and Consolidations

- **Status**: Accepted
- **Date**: 2026-12-24
- **Deciders**: Atlas Logistics Operations & Platform Engineering
- **Supersedes**: None
- **Related**: [ADR 0091](0091-role-aware-door-to-door-shipment-file.md), [ADR 0076](0076-central-tenant-isolation-guard.md), [ADR 0020](0020-frontend-modular-decomposition-and-file-size-guardrails.md), [Design spec](../superpowers/specs/2026-12-21-shipment-file-legs-documents-consolidations-design.md), [Delivery 1 plan](../superpowers/plans/2026-12-21-shipment-file-legs-delivery-1.md)

---

## 1. Context

ADR 0091 built the door-to-door shipment file around **phases**: 11 Incoterm-split segments with milestones, ownership and links. A phase says _who_ arranges the main carriage. It does not say _how_ the cargo moves. Three things every forwarder, NVOCC and carrier works with are missing:

1. **Legs.** A main carriage "Shanghai → Valencia" is really a feeder, a mother vessel and a truck. Atlas had no place for each leg's mode, carrier and vessel/voyage, flight or plate. The file's `primary_mode` was typed by hand. The only leg-like table, `route_segments`, was used by seeds alone.
2. **Transport documents.** House and master bills could not be registered against a file, numbered or printed.
3. **Consolidations.** The only consolidation table, the SCM `consolidation_consolidations`, keeps its members as JSON with no foreign keys. Nothing propagates a vessel's departure to every file in the box, checks capacity, or splits the master cost.

The three are designed together because they reference each other. They are built in five deliveries (spec §6.0). This ADR records the decisions for all of them. All five are built: legs (§2.1), transport documents (§2.2), eBL (§2.3), consolidations (§2.4), and capacity and cost allocation (§2.5).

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

     | Leg event                       | Fills              |
     | ------------------------------- | ------------------ |
     | First PRE_CARRIAGE leg departs  | `PICKED_UP`        |
     | First MAIN_CARRIAGE leg departs | `DEPARTED`         |
     | Last MAIN_CARRIAGE leg arrives  | `ARRIVED`          |
     | First ON_CARRIAGE leg departs   | `OUT_FOR_DELIVERY` |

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

| Point                                                   | As built                                                                        | Why                                                                                                               |
| ------------------------------------------------------- | ------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| Proposed planned dates                                  | Stored as planned dates with `source = IMPORT`                                  | The spec's intent; `IMPORT` is the existing source for copied data                                                |
| Cross-tenant access over HTTP                           | `403` from the central tenant guard (ADR 0076); the services alone answer `404` | The guard runs before the service                                                                                 |
| Route registration                                      | Legs routes are registered centrally in `src/routes/index.ts`                   | Same as every other module                                                                                        |
| Seed ids                                                | `InsertLegOpts.id` lets the seed set stable leg ids                             | Deterministic demo data                                                                                           |
| Demo seed                                               | Builds the file's templates on `SEA_FCL`, then re-derives the mode              | Avoids `FILE_SEGMENT_NOT_OWNED` while seeding a multimodal file                                                   |
| UI error copy                                           | Under `shipmentFile.legs.errors.*`                                              | Same pattern as the links copy                                                                                    |
| Display labels                                          | Legs carry server-computed place and carrier labels                             | One query instead of one address lookup per row                                                                   |
| Add-leg permission                                      | The aggregate carries `editableLegSegments`                                     | The UI hides Add and Propose with the server's own rule                                                           |
| Pickers                                                 | The leg drawer's pickers use `GET /api/addresses`                               | This endpoint is operator-only, so other callers see a `403` error inside the picker until a scoped lookup exists |
| Milestone rows                                          | Extracted to `Panel/MilestoneRows.tsx`                                          | Shared by the segment table and the leg rows                                                                      |
| `LEG_IN_USE_BY_DOCUMENT`, `LEG_LOCKED_BY_CONSOLIDATION` | Not raised in delivery 1                                                        | Raised since deliveries 2 and 4 (see §2.2 and §2.4)                                                               |

### 2.2 Delivery 2 as built

Delivery 2 ships the transport documents of a file: third-party documents are registered with their number; Atlas-issued ones go from draft to issued with a number from a per-company series and a sealed PDF, and are then amended, released or voided.

- **Tables** (migration `20261224104637_transport_documents`, schema `src/db/schema/shipment-file-transport.ts`): `transport_documents` and `document_number_series`, unique per company, document type and year.
- **Code.** Pure rules in `src/scm/engines/transport-documents.engine.ts`. In `src/modules/shipment-files/`: `transport-documents.service.ts` (create, patch, read model), `transport-document-lifecycle.service.ts` (issue, amend, release, void), `transport-document-pdf.ts`, `transport-document-awb.ts`, `transport-pdf-id.ts`, `document-number-series.service.ts` and their routes.
- **API.** `POST /api/files/:id/documents`, `PATCH /documents/:docId`, `GET /documents/:docId/issue-preview`, `POST /documents/:docId/{issue,amend,release,void}`, `GET /documents/:docId/pdf`, and `GET /api/document-number-series`, `PUT /api/document-number-series` and `PATCH /api/document-number-series/:id` (ADMIN). The file aggregate gains `documents`.
- **Events.** `file.document_registered`, `file.document_issued`, `file.document_amended`, `file.document_released` and `file.document_voided`.
- **Milestones.** `DOCUMENT_ISSUED` and `DOCUMENT_RELEASED` are `file_milestones` rows with `scope_type = 'DOCUMENT'`; they never drive the file status. The owner side is PROVIDER for HOUSE, CARRIER for MASTER and SUBMASTER.
- **UI.** A documents panel, a document drawer and issue, release and void dialogs, in en/es/de/fr.
- **Error codes.** `DOCUMENT_LEVEL_TYPE_MISMATCH`, `DOCUMENT_MODE_MISMATCH`, `DOCUMENT_NUMBER_REQUIRED`, `DOCUMENT_NUMBER_NOT_ALLOWED`, `DOCUMENT_RANGE_REQUIRED`, `DOCUMENT_RANGE_INVALID`, `RELEASE_TYPE_REQUIRED`, `RELEASE_TYPE_NOT_ALLOWED`, `VOID_REASON_REQUIRED` (422); `DOCUMENT_NUMBER_TAKEN`, `DOCUMENT_NUMBER_CONFLICT`, `DOCUMENT_STATUS_INVALID`, `AWB_NUMBER_TAKEN`, `LEG_IN_USE_BY_DOCUMENT` (409); `DOCUMENT_ISSUE_NOT_ALLOWED` (403); `DOCUMENT_RENDER_FAILED` (500).

Decisions taken where the spec was open or contradicted itself, or where execution changed the plan:

1. **AWB links are no longer operator-only** (supersedes ADR 0091 §A5). A tenant sees, searches and links an air waybill that one of its company's transport documents owns; the others stay invisible to it. `LINK_TYPE_OPERATOR_ONLY` now refuses only a tenant setting or changing a document's `airwayBillId`, or an `airwayBillId` on a type that is not HAWB or MAWB.
2. **Company code in the HAWB and MAWB prefixes.** Their numbers become `airway_bills.awb_number`, which is unique across companies, so two companies cannot share a default prefix. `companies` has no code column, so the code is `group_code` uppercased without non-alphanumerics, else the first 6 alphanumerics of the company id. The default prefix is `<TYPE>-<YYYY>-`, and `<TYPE>-<code>-<YYYY>-` for HAWB and MAWB. This assumes one `group_code` per company. A series that already exists keeps its stored prefix.
3. **Series settings.** A series blocked by numbers held outside it, or a changed prefix that collides with used numbers, is cleared by changing the prefix. `GET /api/document-number-series` returns `{ items }` with the id, company, type, year, prefix, padding and next number of each series; `?companyId=` filters it. `PUT /api/document-number-series` creates or changes the series of a company (the caller's by default), type and year, because a series whose first issue collides is not persisted (the insert rolls back with the issue); `PATCH /:id` changes an existing one. Neither sets the counter. The three routes are ADMIN only, and ADMIN is the super admin of the tenancy model, so it sees and changes every company's series; the service limits any other caller to its own company.
4. **Issue loop.** Issue peeks the number, renders, then takes that number in the writing transaction, up to 3 attempts (`DOCUMENT_NUMBER_CONFLICT`). Issue and amend transactions run one at a time in process, because the synchronous libsql driver would block the event loop on a second writer.
5. **Held numbers are skipped.** AWB numbers are global, so an issue whose HAWB or MAWB number already exists in `airway_bills` takes that number on its own and tries the next one, leaving a gap in the series. A number that a registered document of the same file and type holds (`idx_transport_documents_file_number`) is skipped the same way, within the same attempts. A number held by another Atlas document of the company is not skipped (`DOCUMENT_NUMBER_TAKEN`). `GET …/issue-preview` (added by the plan; not in the spec's route table) only peeks (`peekNextNumber`), with no look-ahead, so the previewed number can differ from the issued one in these cases.
6. **VOID keeps number and AWB.** A voided document keeps its number and its AWB link; an air waybill links to at most one document. Deleting a leg that only void documents use clears their leg range; a non-void document blocks it (`LEG_IN_USE_BY_DOCUMENT`).
7. **Void is allowed from DRAFT, ISSUED and RELEASED.** §6.3 "after RELEASED only void remains" overrides its table row "DRAFT or ISSUED → void".
8. **EBL** is accepted only on a registered MBL until delivery 3.
9. **A re-rendered PDF is unsealed.** When the stored file is missing, `GET …/pdf` re-renders from the stored payload. Its hash differs from the sealed `sha256_hash`, so it is never written to the storage path, which holds only sealed bytes. A render failure before an issue or amend writes nothing and consumes no number.
10. **The vault cannot change a sealed row.** Transport PDF rows have ids `doc_tdoc_<uuid>`. `POST /api/documents/:id/sign`, `/confirm`, `GET /api/documents/:id/pdf` and `DocumentSignerService.signDocument` answer 404 (or "not found") for them, in any letter case. `download-url` still accepts them, read only.
11. **Amend changes content.** `POST …/amend` takes an optional strict body (no `number`, `level`, `documentType`, `issuedAt` or `airwayBillId`), validated like a patch and written in the same transaction as the revision bump and the new sealed PDF. An empty body seals the stored content again, after the same validation. The UI confirms with "Amendment N" and shows the revision on the row. Atlas-issued documents stay non-editable otherwise.
12. **AWB airports** are the last 3 letters of the `un_locode` of the from and to addresses of the first AIR leg in range, else `---`; the flight number is that leg's `transport_ref`.
13. **Missing values print as "—"** in the transport document PDFs, not as the renderers' sample values (the AWB currency is an exception, see Known gaps). This changed the shared HBL, AWB and eCMR generators and their `renderPdf` branches. `renderPdf` now forwards `notifyParty` and `issueDate` to the HBL generator; the legacy `GET /api/documents/hbl/:shipmentId`, which calls `generateHBL` directly, passes neither.
14. **Seed.** The demo file gets a registered master `DEMO-MBL-0001` (release type ORIGINAL) and a draft HBL. `createDocument` takes an optional fixed id that only the seed passes. The seed's template reset skips DOCUMENT milestones.

#### Known gaps

- The de, fr and es document copy has not been reviewed by a native speaker.
- The workspace shows raw milestone codes; the `DOCUMENT_ISSUED` and `DOCUMENT_RELEASED` labels exist but are unused.
- The generic `patchMilestone` still accepts DOCUMENT-scope rows, so a milestone can drift from `issued_at` or `released_at`, and DOCUMENT milestones appear in the segment timelines.
- Renaming an air waybill that has `cargo_iq_milestones` rows can fail on their foreign key.
- Release and void do not go through the issue and amend commit queue.
- The AWB payload sends no currency, so an air waybill PDF prints "Currency: EUR" and its unknown charges as "— EUR".
- Pre-existing: a PDF on disk with no `documents` row falls through the vault tenant guard (no owner is found) and is served by `GET /api/documents/:id/pdf`.
- To raise separately (pre-existing, not fixed here): the vault `GET /api/documents/:id/pdf` handler and `DocumentSignerService.getDocumentPdf` apply no tenant filter of their own for other document ids. They rely on the central tenant guard (ADR 0076), as the vault list relies on `scopeToTenantShipments`; the tenant scoping of both routes should be verified end to end.

### 2.3 Delivery 3 as built

Delivery 3 makes an Atlas-issued house bill an electronic bill of lading. Issuing an HBL with release type EBL creates its MLETR transferable record in the same transaction; the holder then endorses it to another party and finally surrenders it, which releases the document. The ledger is the existing MLETR hash chain (`src/services/mletr/`), not a new one.

- **Table change** (migration `20261225184430_transport_documents_ebl`): `transport_documents.mletr_record_id`, a unique nullable foreign key to `mletr_transferable_records` (`ON DELETE RESTRICT`).
- **Code.** Pure eBL rules in `src/scm/engines/transport-documents.engine.ts` (open statuses, transfer type per holder role, amend lock). In `src/modules/shipment-files/`: `transport-document-ebl.service.ts` (record creation at issue, read model, amend lock, void), `transport-document-ebl-actions.service.ts` (verify, endorse, surrender options, surrender) and `ebl-step-up.ts` (WebAuthn step-up check). `src/lib/webauthn.ts` gains scoped `step_up` challenges; `src/modules/passkeys/step-up-policy.ts` reads the tenant policy. `mletr-ledger.service.ts` takes an optional transaction and refuses file-managed records unless asked.
- **API.** Under `/api/files/:id/documents/:docId`: `GET /ebl` (`{ record, blocks, verification }`), `POST /ebl/verify`, `POST /ebl/endorse` (`{ toParty, toRole }`), `POST /ebl/surrender/options` (`{ required: false }` or `{ required: true, options }`) and `POST /ebl/surrender` (`{ notes?, stepUp? }`). The document view gains an `ebl` summary (holder, holder role, record status, transfer count).
- **Events.** `file.ebl_issued`, `file.ebl_endorsed`, `file.ebl_surrendered` and `file.ebl_voided`. Surrender also emits `file.document_released` and writes the `DOCUMENT_RELEASED` milestone.
- **UI.** A document row of an eBL shows the holder role and an "Electronic B/L" action that opens a drawer with the holder, the record status, the ledger as an ordered list, chain verification, and endorse and surrender dialogs. Surrender asks for a passkey when the tenant policy requires one. In en/es/de/fr.
- **Error codes.** `EBL_REQUIRES_PRIMARY_SHIPMENT` (422); `EBL_NOT_ENABLED`, `EBL_AMEND_LOCKED`, `EBL_RECORD_SURRENDERED`, `EBL_TRANSITION_INVALID`, `EBL_PASSKEY_NOT_REGISTERED` (409); `EBL_STEP_UP_REQUIRED`, `EBL_STEP_UP_FAILED` (403).

Decisions (D1–D8 of the delivery 3 plan):

1. **D1 — Scoped step-up.** A surrender step-up challenge is bound to `{ userId, purpose: "ebl_surrender", subjectId: docId }`, lives 120 s and is used once; login refuses it, and so does a step-up for another user, action or document. Whether it is required comes from the file owner's `tenant_security_policies.require_passkey_for_ebl_release`.
2. **D2 — Initiator and signer.** The transfer's initiator is the record's current holder; the ledger block is signed by the calling user. Each endorse and surrender block stores `{ recordedBy, onBehalfOf }` in its metadata: the Atlas user who recorded it and the holder it was recorded for. Only a file role that may issue (forwarder or carrier) may endorse or surrender, as for issue and amend.
3. **D3 — File-managed records.** Ledger writes refuse a record a transport document owns unless the caller passes `allowFileManaged`, so the generic MLETR routes cannot move a file's eBL behind its document.
4. **D4 — Amend lock.** An eBL document can be amended only while its record is ISSUED (no transfer yet), and never in its release type, issuer, shipper or consignee; either case answers `409 EBL_AMEND_LOCKED`. Amending points the record at the new sealed PDF.
5. **D5 — Release and void.** The generic release is not offered for an eBL (surrender releases it). Void keeps the holder and voids the record; void after SURRENDERED or ACCOMPLISHED answers `409 EBL_RECORD_SURRENDERED`.
6. **D6 — Names.** Party names come from the address `name`; the surrender carrier is the record's `issuerName`.
7. **D7 — Step-up failures answer 403**, including a missing, expired, reused or mis-scoped assertion.
8. **D8 — No reuse of `EndorseTitle.tsx`.** The legacy MLETR endorse screen is left as is; the file has its own drawer and dialogs.

#### Known gaps

- `ACCOMPLISH_CARGO_RELEASE` is not wired: a surrendered record is never moved to ACCOMPLISHED by the file.
- An Atlas-issued MBL cannot be an eBL; EBL stays allowed only on an Atlas-issued HBL or a registered MBL (the latter records the fact only, with no ledger record).
- Escrow still has no server-side step-up (pre-existing; out of scope).
- The browser passkey prompt of surrender is not exercised end to end: the E2E runs with the policy off, and the step-up path is covered by route tests with a software P-256 credential.

### 2.4 Delivery 4 as built

Delivery 4 adds consolidations: a shared leg (one vessel, flight or truck run) that several files join with one of their own legs. The consolidation owns the shared fields, its master document and the shared-leg milestones; joining copies them onto the member leg and locks it.

- **Tables** (migration `20261226005726_consolidations`): `consolidations` (`src/db/schema/consolidations.ts`), `consolidation_members` and `consolidation_milestones` (`src/db/schema/consolidation-members.ts`); `file_legs.consolidation_id` and `transport_documents.consolidation_id`. The SCM v1 table `consolidation_consolidations` is dropped without copying data.
- **Code.** Pure rules in `src/scm/engines/consolidations.engine.ts` (type ↔ mode map, status transitions, compatibility). In `src/modules/consolidations/`: `consolidations.service.ts` (CRUD, status, shared leg), `consolidation-members.service.ts` (join, leave, candidates), `consolidation-milestones.service.ts` (record and propagate), `consolidation-master-document.service.ts`, `consolidation-read.service.ts` (Shipment 360 summary) and `consolidation-access.ts`. The central tenant guard knows the `consolidation` kind.
- **API.** `/api/consolidations` (`GET` list with `type`, `status`, `q`; `POST`), `/:id` (`GET`, `PATCH` including status), `/:id/master-document` (`POST`, `PATCH /:docId`), `/:id/members` (`POST` join, `DELETE /:memberId` leave), `/:id/milestones` (`POST`, `PATCH /:milestoneId`; the answer lists the members that took the write and those skipped with a reason) and `/:id/member-candidates`. A file leg view gains `consolidation: { id, number, type } | null`; Shipment 360 gains a consolidation summary.
- **Events.** `consolidation.created`, `consolidation.changed`, `consolidation.document_registered`, `consolidation.member_joined`, `consolidation.member_left` and `consolidation.milestone_recorded`.
- **Shipment delete.** Deleting a shipment whose file is a member leaves an OPEN consolidation first; a member of a CLOSED or COMPLETED consolidation, or a file with issued documents, answers `409 FILE_HAS_ISSUED_DOCUMENTS` and deletes nothing.
- **UI.** `/consolidations` (filters, list, create dialog) and `/consolidations/:id` (shared leg, master document, members, shared-leg milestones with skipped-file notes, status actions). On the file workspace, an editable leg offers "Add to consolidation", and a consolidated leg shows a badge linking to its consolidation, with read-only milestones. In en/es/de/fr.

Decisions (D1–D10 of the delivery 4 plan):

1. **D1 — Document owner.** `transport_documents.consolidation_id` (`ON DELETE CASCADE`). A document has exactly one owner, a file or a consolidation (`transport_documents_owner`), and a consolidation owns only MASTER or SUBMASTER documents (`transport_documents_consolidation_level`).
2. **D2 — Number series.** The series type `CONSOLIDATION` numbers consolidations `CONS-<year>-…`. Creation peeks and takes the number inside its transaction, up to 3 attempts, then answers `409 DOCUMENT_NUMBER_CONFLICT`.
3. **D3 — `CONSOLIDATION` milestone source.** Trust rank 50 as a fallback; propagated member rows copy the consolidation milestone's own rank. The rank override is internal to `writeMilestone` and never accepted from a request body.
4. **D4 — Schema files** split so the new tables import without cycles.
5. **D5 — Type ↔ mode in SQL.** `consolidations_type_mode` mirrors the engine: LCL console on SEA or BARGE, air console on AIR, road groupage on ROAD, buyer's consolidation on any mode.
6. **D6 — Error codes.** `CONSOLIDATION_NOT_OPEN`, `CONSOLIDATION_READ_ONLY`, `CONSOLIDATION_HAS_MEMBERS`, `CONSOLIDATION_STATUS_INVALID`, `CONSOLIDATION_MODE_MISMATCH`, `CONSOLIDATION_PARENT_INVALID`, `CONSOLIDATION_TOO_LARGE` (413), `CONSOLIDATION_MASTER_EXISTS`, `FILE_ALREADY_IN_CONSOLIDATION`, `LEG_ALREADY_CONSOLIDATED`, `LEG_LOCKED_BY_CONSOLIDATION`, `FILE_HAS_ISSUED_DOCUMENTS` and `MEMBER_CARGO_REQUIRED`, part of `FILE_ERROR_CODES`.
7. **D7 — Leg lock.** A consolidated leg refuses patch, delete and direct milestone edits with `409 LEG_LOCKED_BY_CONSOLIDATION`; it can still be reordered and referenced by house documents. Two concurrent joins of one leg give one member and one `409 LEG_ALREADY_CONSOLIDATED`. After leaving, the leg keeps its milestones (source CONSOLIDATION) and is editable again.
8. **D8 — Retired SCM routes.** The 4 SCM v1 routes that used `consolidation_consolidations` (`GET`/`POST /api/scm/v1/consolidations`, `POST …/:id/members`, `POST …/:id/lock`) are removed; the 8 trade document and customs routes stay.
9. **D9 — Size limit.** 200 members; the 201st join, or a propagation over a larger consolidation, answers `413 CONSOLIDATION_TOO_LARGE` before writing anything.
10. **D10 — Cascade error over HTTP.** `DELETE /api/shipments/:id` maps a `FileDomainError` to its status and `{ error: code }` instead of 500.

A milestone propagated to a cancelled member file is skipped with reason `FILE_CANCELLED`; clearing an actual date (`actualAt: null`) requires a `correctionReason` (422).

#### Known gaps

- Capacity and cost allocation across members is delivery 5 (§2.5).
- Master documents of a consolidation are registered only; Atlas does not issue them.
- The create dialog asks only type, mode, vehicle and reference; shared-leg places and carrier are set through `PATCH` until the workspace gains an editor.
- The workspace does not offer reorder on a consolidated leg, although the API allows it.
- The Playwright spec `tests/e2e/consolidations.spec.ts` runs in CI; it was not run against the local workstation backend.

### 2.5 Delivery 5 as built

Delivery 5 adds loading capacity to a consolidation and splits its master costs across the member files. Tables `consolidation_capacity_units`, `consolidation_master_costs` and `consolidation_cost_allocations`; `consolidations` gains `capacity_override_reason`, `_by` and `_at`. Each posted share is one `costs` row with `source_type = 'CONSOLIDATION_PRORATE'`, and the active shares of a line sum to its amount to the cent. A share whose file has no primary shipment waits as `PENDING_NO_SHIPMENT` and is posted when one is linked. The capacity check and the recalculation run inside the transaction of the change that causes them, so a refused change leaves nothing behind.

Routes, all under `/api/consolidations`: `GET /container-types`; `POST`, `PATCH` and `DELETE /:id/capacity-units[/:unitId]`; `PATCH /:id/members/:memberId`; `POST`, `PATCH` and `DELETE /:id/master-costs[/:costId]`; `GET /:id/allocations`. The aggregate gains `capacity`, `masterCosts` and `allocations`.

Decisions (D1–D12 of the delivery 5 plan):

- **D1: One cargo source.** A house document that is not VOID supplies each cargo figure, and the member row supplies those it leaves empty. The member view returns the effective figures, `cargoSource` and `cargoIncomplete`; a missing weight or volume counts as 0.
- **D2: Member cargo route.** `PATCH /:id/members/:memberId` changes a member's own figures while OPEN or CLOSED. A figure that a live house document supplies answers `409 MEMBER_CARGO_FROM_DOCUMENT`.
- **D3: When capacity blocks.** `409 CAPACITY_EXCEEDED` only when utilisation afterwards is above 100% and higher than before. Checked on join, member cargo change, house document patch or amend that changes weight or volume, unit removal and unit edit. Not checked on leaving, voiding a house document or adding a unit. No units means no check. Above 90% is a warning.
- **D4: Forcing.** The same request with `forceCapacity: true` and a non-blank `capacityReason` succeeds; without a reason it is `422 CAPACITY_REASON_REQUIRED`. Reason, user and time are stored and cleared once utilisation is 100% or lower.
- **D5: The 409 carries the figures.** `details` holds `{ weightPercent, volumePercent, percent }`.
- **D6: When shares are recalculated.** On join, leave, a change of effective cargo, a master cost write, and a mode change that alters the chargeable weight basis. A COMPLETED consolidation is frozen.
- **D7: Finance reads.** AP approval and the three-way match ignore `CONSOLIDATION_PRORATE` costs, because the carrier bills the master and not the member shipment. The Job P&L counts them as open cost and lists them by consolidation. A share already reconciled by other means makes a recalculation answer `409 ALLOCATION_RECONCILED`.
- **D8: Rounding.** `prorateMasterCosts` hands leftover cents to the largest shares. If every basis value is 0 the split is equal.
- **D9: Basis mode.** `LCL_CONSOLE` is `OCEAN_LCL`, `AIR_CONSOLE` is `AIR`, `ROAD_GROUPAGE` is `ROAD`; a buyer's consolidation follows its mode (sea, rail and barge are `OCEAN_LCL`). The volumetric factors are the library's (166.667 and 333.333).
- **D10: Foreign keys.** `consolidation_cost_allocations.shipment_id` is `ON DELETE SET NULL`; `capacity_override_by` is plain text, so `consolidations` is not rebuilt.
- **D11: Limits.** 50 master cost lines and 50 units (`413 CONSOLIDATION_TOO_LARGE`).
- **D12: Status.** Units and master costs can be written while OPEN or CLOSED.

#### Known gaps

- The Job P&L adds amounts without looking at currency, which a USD master line on a EUR shipment makes visible.
- A shipment whose booking already posted a `QUOTE_ACCRUAL` freight cost counts that accrual and its share.
- The ePOD delivery closure proposes its customer invoice from every cost of the shipment, so it now includes the share. Like the Job P&L, it ignores currency.
- The `/lcl` page still runs on sample data; "Plan stowage" opens the 3D planner instead.
- Shares are rounded to 2 decimals for every currency, including those without decimals.
- Capacity is the total of all units; which member goes in which unit is the stowage tool's job.
- Reversal postings for reconciled shares are not built.

## 3. Considered Options

| Option                                   | Summary                                                                                       | Outcome                                                                                                                                          |
| ---------------------------------------- | --------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| **A. New file-scoped tables**            | Real foreign keys, `company_id` tenancy, the same ownership rules as phases 1 and 2           | **Accepted**                                                                                                                                     |
| B. Extend the SCM tables                 | `transport_plan_transport_legs_v2`, `document_mgmt_documents`, `consolidation_consolidations` | Rejected. They are scoped by organization/branch, keep members as JSON and have no foreign keys. Every file rule would need a translation layer. |
| C. New tables synced with the SCM tables | Both written                                                                                  | Rejected: two sources of truth                                                                                                                   |
| Ongoing sync from bookings and AWBs      | Legs mirror their source records                                                              | Rejected by the product owner: a one-time proposal, then the user owns the legs                                                                  |
| Second eBL chain                         | A file-specific endorsement ledger                                                            | Rejected: it would disagree with MLETR on the holder                                                                                             |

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
