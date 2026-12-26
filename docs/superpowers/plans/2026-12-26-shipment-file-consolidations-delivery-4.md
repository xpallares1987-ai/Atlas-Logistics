# Shipment File Consolidations, Delivery 4 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Group file legs into tenant-owned consolidations (LCL/air consoles, road groupage, buyer's consolidations) with a shared leg, a registered master document and milestones that propagate to every member leg, and retire the SCM v1 `consolidation_consolidations` table.

**Architecture:** A new module `src/modules/consolidations/` owns the consolidation aggregate (header, members, master document, milestones) on three new tables. Joining copies the shared leg onto the member's file leg and locks it (`file_legs.consolidation_id`); every consolidation milestone write fans out, in the same transaction, to the member legs through the existing `writeMilestone`, then reuses the leg roll-up and `recomputeFileStatus`. Pure rules (type → mode, status transitions, occurrences) live in a new engine.

**Tech Stack:** TypeScript, Fastify v5, Drizzle ORM 1.0.0-rc.5 on SQLite (WAL, FKs on), Zod, Vitest, React 19 + TanStack Query, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-21-shipment-file-legs-documents-consolidations-design.md`. Read §6.1 (editing rule), §6.5 (consolidations), §6.6 (milestone propagation), §6.9 (vocabulary), §6.10 (cascade), §6.11 (delivery 4 tests), §7 (risks), §9 (gates). Read `docs/adr/0092-file-legs-documents-consolidations.md` §2.1–2.3 for what deliveries 1–3 built.

## Global Constraints

- Repo rules in `AGENTS.md` bind every task. The ones that bite here:
  - No `z.any()`, not even in comments.
  - Every route has `schema` with `tags`, `summary` and `response: { ..., ...ERRORS }`, and every array schema has `items`.
  - Timestamp columns take `Date`; JSON columns take raw objects.
  - Enum parameters use the schema tuple types, never `string`.
  - Use `pnpm exec`, never npx.
  - Migrations are generated into a folder with `pnpm exec drizzle-kit generate` and applied with `pnpm run db:migrate`; never `push`.
  - Every new `.ts`/`.tsx` file starts with a JSDoc header (`@file`, `@description`, `@module`, `@see`).
  - Code, comments and docs are in English. Frontend: no `innerHTML`, i18n keys in en/es/de/fr, files under 1,000 lines.
- Tests create ids with a `test_` prefix and clean up only what they created in `afterAll`. Add a `deleteTestConsolidations(ids)` helper to `tests/helpers/shipment-file-cleanup.ts` and call it **before** `deleteTestShipmentFiles` (members restrict legs).
- Controller tests mock `../../middleware/auth.js` the way `src/modules/shipment-files/file-legs.routes.test.ts:13-26` does.
- Id prefixes: `cons_`, `cmem_`, `cmil_`. Numbers come from `document_number_series` type `CONSOLIDATION` and look like `CONS-2026-00012`.
- `src/modules/shipment-files/shipment-files.service.ts` is at 915 lines. Do not add code to it; the leg part of the aggregate comes from `listLegsForFile` in `file-legs.service.ts`.
- Errors are thrown as `FileDomainError(code, status)` and mapped by the existing `respond()` helper (`shipment-files.route-helpers.ts`).

### Decisions this plan makes

- **D1 — Document owner.** `transport_documents` gets `consolidation_id` (FK `consolidations.id`, ON DELETE CASCADE). The CHECK `transport_documents_file` is replaced by:
  - `transport_documents_owner`: `(file_id IS NULL) <> (consolidation_id IS NULL)`, so a document has exactly one owner;
  - `transport_documents_consolidation_level`: `consolidation_id IS NULL OR level IN ('MASTER','SUBMASTER')`.
- **D2 — Number series type.** `NUMBER_SERIES_TYPES = [...TRANSPORT_DOCUMENT_TYPES, "CONSOLIDATION"] as const` goes in the vocabulary, and `document_number_series.document_type` uses it. That column has no SQL CHECK, so no SQL changes for it.
  - `peekNextNumber` and `takeNumber` take `NumberSeriesType`.
  - `defaultSeriesPrefix("CONSOLIDATION", y, _)` returns `CONS-${y}-`.
  - Creating a consolidation peeks and takes inside its transaction, up to 3 attempts; after that it throws the existing `DOCUMENT_NUMBER_CONFLICT` (409).
- **D3 — `CONSOLIDATION` source.** `MILESTONE_SOURCES` gains `CONSOLIDATION`. `trustRankFor` returns 50 for it, a fallback only, because propagated rows copy the consolidation's rank instead.
  - `writeMilestone` gets an internal-only option: `export type WriteMilestoneOpts = MilestoneSourceOpts & { trustRankOverride?: number }`, defined in `file-milestones.service.ts`.
  - Do **not** add it to `MilestoneSourceOptsSchema`: a request body must never set a trust rank.
  - `file_milestones.source` has no SQL CHECK, so there is no migration for it.
- **D4 — Schema files, without import cycles.**
  - `src/db/schema/consolidations.ts` holds `consolidations`. It imports only `companies`, `addresses` and the vocabulary, and declares the self-FK through `foreignKey()` in the table extras.
  - `src/db/schema/consolidation-members.ts` holds `consolidationMembers` and `consolidationMilestones`. It imports `consolidations`, `fileLegs`, `shipmentFiles` and `transportDocuments`.
  - `shipment-files.ts` and `shipment-file-transport.ts` import `consolidations` for their new FK columns.
  - Export both new files from `src/db/schema/index.ts`.
- **D5 — Type ↔ mode in SQL too.** The CHECK `consolidations_type_mode` mirrors the engine map:
  - `type = 'BUYERS_CONSOLIDATION' OR (type = 'LCL_CONSOLE' AND mode IN ('SEA','BARGE')) OR (type = 'AIR_CONSOLE' AND mode = 'AIR') OR (type = 'ROAD_GROUPAGE' AND mode = 'ROAD')`.
  - `mode` is NOT NULL.
  - The other CHECKs, `consolidations_vessel_fields`, `_type`, `_status` and `_mode`, follow `file_legs`.
- **D6 — Error codes.** `CONSOLIDATION_ERROR_CODES` is a tuple exported from `shipment-files.schemas.ts` and spread into `FILE_ERROR_CODES`. It holds:
  - `CONSOLIDATION_NOT_OPEN`
  - `CONSOLIDATION_READ_ONLY`
  - `CONSOLIDATION_HAS_MEMBERS`
  - `CONSOLIDATION_STATUS_INVALID`
  - `CONSOLIDATION_MODE_MISMATCH`
  - `CONSOLIDATION_PARENT_INVALID`
  - `CONSOLIDATION_TOO_LARGE`
  - `CONSOLIDATION_MASTER_EXISTS`
  - `FILE_ALREADY_IN_CONSOLIDATION`
  - `LEG_ALREADY_CONSOLIDATED`
  - `LEG_LOCKED_BY_CONSOLIDATION`
  - `FILE_HAS_ISSUED_DOCUMENTS`
  - `MEMBER_CARGO_REQUIRED`
  - `FileDomainError`'s status union also gains `413`.
- **D7 — What the lock covers.** A leg with `consolidation_id` set:
  - refuses `patchLeg`, `deleteLeg` and direct `patchMilestone` on its LEG milestones with 409 `LEG_LOCKED_BY_CONSOLIDATION`;
  - may still be **reordered**, because sequence is file-local and the shared fields are not touched;
  - may still be referenced by house documents.
  - `canEditSegment` is unchanged. A new `canEditLeg(file, segment, leg)` passes `lockedByConsolidation: leg.consolidationId !== null`, and `LegView.canEdit` uses it.
- **D8 — Retired SCM routes.** Only 4 of the SCM v1 trade-consolidation routes use `consolidation_consolidations`: `GET /consolidations`, `POST /consolidations`, `POST /consolidations/:id/members` and `POST /consolidations/:id/lock`. These are removed. The 8 document and customs routes in the same file stay. The spec says "12 routes"; that was the whole file.
- **D9 — Size limit.** `CONSOLIDATION_MAX_MEMBERS = 200`.
  - Join refuses the 201st member with 413 `CONSOLIDATION_TOO_LARGE`.
  - Propagation refuses with the same error before writing anything if the consolidation has more members than that.
- **D10 — Cascade error over HTTP.** `DELETE /api/shipments/:id` maps a `FileDomainError` to its status and `{ error: code }`. Today the handler answers 500 for anything that is not a tenant error (`src/routes/shipments.routes.ts:276-284`).

## Review Focus

1. **Two writers join the same leg at once.** `consolidation_members.leg_id` is UNIQUE, so the second join must answer 409 `LEG_ALREADY_CONSOLIDATED`, not 500. Test in Task 4.
2. **A member file that is cancelled after it joined.** Propagation must skip it and list it in `skipped` with reason `FILE_CANCELLED`; it must not fail the whole write, because `writeMilestone` on a cancelled file has no editable segment. Test in Task 5.
3. **A consolidation milestone cleared with `actualAt: null`.** It needs a `correctionReason`, which gives 422 without one. With a reason, it clears the member actuals whose rank is ≤ 100 and writes correction rows. Test in Task 5.
4. **Leaving a consolidation after propagation.** The member's LEG milestones keep `source = CONSOLIDATION` and become editable through `patchMilestone`; the earlier 409 goes away. Test in Task 4.
5. **Deleting a shipment whose file sits in a CLOSED consolidation.** It answers 409 `FILE_HAS_ISSUED_DOCUMENTS` over HTTP, and neither the shipment nor the member is removed. Test in Task 6.

---

### Task 1: Consolidation engine and vocabulary

**Files:**
- Modify: `src/scm/engines/shipment-file.vocabulary.ts`, `src/scm/engines/file-status.engine.ts`, `src/scm/engines/file-milestone-templates.ts`, `src/scm/engines/transport-documents.engine.ts`
- Create: `src/scm/engines/consolidations.engine.ts`, `src/scm/engines/consolidations.engine.test.ts`

**Interfaces:**
- Produces, in the vocabulary:
  - `CONSOLIDATION_TYPES = ["LCL_CONSOLE","AIR_CONSOLE","ROAD_GROUPAGE","BUYERS_CONSOLIDATION"] as const` and the type `ConsolidationType`;
  - `CONSOLIDATION_STATUSES = ["OPEN","CLOSED","COMPLETED","CANCELLED"] as const` and the type `ConsolidationStatus`;
  - `CONSOLIDATION_MILESTONE_CODES = ["DEPARTED","ARRIVED","TRANSHIPPED"] as const` and the type `ConsolidationMilestoneCode`;
  - `NUMBER_SERIES_TYPES` and the type `NumberSeriesType` (D2);
  - `MILESTONE_SOURCES` with `CONSOLIDATION` appended.
- Produces, in `file-milestone-templates.ts`: `PROPAGATED_LEG_CODES: readonly MilestoneCode[] = ["DEPARTED","ARRIVED","TRANSHIPPED"]`.
- Produces, in `consolidations.engine.ts`:
  - `CONSOLIDATION_MAX_MEMBERS = 200`
  - `allowedModesFor(type: ConsolidationType): readonly LegMode[] | "ANY"`
  - `isModeAllowed(type: ConsolidationType, mode: LegMode): boolean`
  - `canChangeMembers(status: ConsolidationStatus): boolean`, true only for OPEN
  - `canRecordMilestones(status: ConsolidationStatus): boolean`, true for OPEN and CLOSED
  - `canTransition(from: ConsolidationStatus, to: ConsolidationStatus, memberCount: number): boolean`
  - `isValidOccurrence(code: ConsolidationMilestoneCode, occurrence: number): boolean`, which delegates to the existing `isOccurrenceAllowed(code, occurrence)`
- Status transitions:
  - OPEN→CLOSED needs at least 1 member;
  - OPEN→CANCELLED needs 0 members;
  - CLOSED→OPEN is allowed;
  - CLOSED→COMPLETED is allowed;
  - everything else is false, including same→same.
- Occurrences: DEPARTED and ARRIVED take only 0. TRANSHIPPED takes what `isOccurrenceAllowed` already allows; do not copy its cap.

- [ ] **Step 1: Write the failing tests** in `consolidations.engine.test.ts`:
  - `allowedModesFor`: `"LCL_CONSOLE"` gives `["SEA","BARGE"]`, `"AIR_CONSOLE"` gives `["AIR"]`, `"ROAD_GROUPAGE"` gives `["ROAD"]`, `"BUYERS_CONSOLIDATION"` gives `"ANY"`.
  - `isModeAllowed("LCL_CONSOLE","AIR")` is false; `isModeAllowed("BUYERS_CONSOLIDATION","RAIL")` is true.
  - `canTransition`: `("OPEN","CLOSED",0)` is false, `("OPEN","CLOSED",1)` is true, `("OPEN","CANCELLED",1)` is false, `("CLOSED","OPEN",3)` is true, `("COMPLETED","OPEN",3)` is false.
  - `canRecordMilestones("CLOSED")` is true and `canRecordMilestones("COMPLETED")` is false.
  - `isValidOccurrence("DEPARTED",1)` is false and `isValidOccurrence("TRANSHIPPED",1)` is true.
  - Add one case to the existing `file-status.engine` test file: `trustRankFor({source:"CONSOLIDATION",isCorrection:false,isOwner:true})` is 50.
  - Add one case to the existing transport-documents engine test file: `defaultSeriesPrefix("CONSOLIDATION",2026,"ATL")` is `"CONS-2026-"`.
- [ ] **Step 2: Run** `pnpm vitest run src/scm/engines/consolidations.engine.test.ts`. Expected: FAIL (module not found).
- [ ] **Step 3: Implement** the vocabulary, the engine, the `trustRankFor` case and `defaultSeriesPrefix(type: NumberSeriesType, …)`.
- [ ] **Step 4: Run** the engine tests and `pnpm exec tsc --noEmit`. Expected: PASS and 0 errors. The exhaustive `switch` in `trustRankFor` will not compile until the `CONSOLIDATION` case is in.
- [ ] **Step 5: Commit** with message `feat(consolidations): engine rules and vocabulary (ADR 0092 delivery 4)`.

### Task 2: Schema, migration and retirement of `consolidation_consolidations`

**Files:**
- Create: `src/db/schema/consolidations.ts`, `src/db/schema/consolidation-members.ts`, `src/db/schema/consolidations.schema.test.ts`, and the generated `drizzle/<ts>_consolidations/` folder
- Modify:
  - `src/db/schema/shipment-files.ts`: `file_legs.consolidation_id`, ON DELETE SET NULL, plus an index;
  - `src/db/schema/shipment-file-transport.ts`: D1 column and CHECKs, D2 enum, plus an index on `consolidation_id`;
  - `src/db/schema/index.ts`;
  - `src/db/schema/scm_foundation.ts`: remove `scmConsolidations` and its section;
  - `tests/helpers/shipment-file-cleanup.ts`.
- Modify `document-number-series.service.ts` so `peekNextNumber` and `takeNumber` take `NumberSeriesType`.

**Interfaces:**
- Produces `consolidations` with these columns:
  - `id`
  - `companyId`: NOT NULL, FK `companies`
  - `consolidationNumber`: NOT NULL; unique `(company_id, consolidation_number)`
  - `type`
  - `status`: default OPEN
  - `parentConsolidationId`: FK self, ON DELETE RESTRICT
  - `mode`: NOT NULL
  - `fromAddressId`, `toAddressId`, `contractingCarrierAddressId`, `performingCarrierAddressId`: FK `addresses`, nullable
  - `transportMeansName`, `transportRef`, `imoNumber`
  - `...commonAuditFields`
- Produces `consolidationMembers` with these columns:
  - `id`
  - `consolidationId`: CASCADE
  - `fileId`: CASCADE
  - `legId`: RESTRICT, UNIQUE
  - `houseDocumentId`: SET NULL
  - `packages`: int
  - `grossWeightKg`, `volumeCbm`: real
  - `joinedAt`: timestamp, NOT NULL
  - unique `(consolidation_id, file_id)`
  - CHECK `consolidation_members_cargo` = `house_document_id IS NOT NULL OR (gross_weight_kg IS NOT NULL AND volume_cbm IS NOT NULL)`
- Produces `consolidationMilestones` with these columns:
  - `id`
  - `consolidationId`: CASCADE
  - `code`: CHECK IN `CONSOLIDATION_MILESTONE_CODES`
  - `occurrence`: default 0
  - `plannedAt`, `actualAt`
  - `source`: CHECK IN `MILESTONE_SOURCES`, excluding `CONSOLIDATION`
  - `sourceTrustRank`: int NOT NULL, default 50
  - `...commonAuditFields`
  - unique `(consolidation_id, code, occurrence)`
- Produces the row types `ConsolidationRow`, `ConsolidationMemberRow`, `ConsolidationMilestoneRow`.
- Produces `deleteTestConsolidations(ids: readonly string[]): Promise<void>`. It deletes the given consolidations' milestones, members and master documents, clears `file_legs.consolidation_id` on their legs, then deletes the consolidations.

- [ ] **Step 1: Write the failing test** `consolidations.schema.test.ts`, against the real database through `db`, with `test_` ids and a test company of its own. Each insert below must reject with a `CHECK constraint failed` or `UNIQUE` error:
  - a consolidation with `type:"AIR_CONSOLE", mode:"SEA"` (D5);
  - a consolidation with `mode:"AIR", imoNumber:"9074729"`;
  - a member with no house document and no weight;
  - a second member row with the same `legId`;
  - a `transport_documents` row with both `fileId` and `consolidationId`;
  - a `transport_documents` row with neither;
  - a `transport_documents` row with `consolidationId` and `level:"HOUSE"`;
  - a `consolidation_milestones` row with `code:"PICKED_UP"`.
  - Last, a valid `CONSOLIDATION` series row inserts.
- [ ] **Step 2: Run** `pnpm vitest run src/db/schema/consolidations.schema.test.ts`. Expected: FAIL (imports missing).
- [ ] **Step 3: Implement** the schema.
  - Run `pnpm exec drizzle-kit generate --name consolidations`. The migration must rebuild `transport_documents` and `file_legs`, create the 3 tables and `DROP TABLE consolidation_consolidations`. Read the generated SQL and check all of that.
  - Then run `pnpm run db:migrate` against the worktree's dev database.
  - Remove the `scmConsolidations` users that stop compiling. That is only `src/scm/contexts/trade-consolidation/consolidation.ts`, which Task 7 deletes; delete it in this step and remove its re-export from `trade-consolidation.context.ts`.
  - Do this so `tsc` stays green. Task 7 handles the routes and `shipment360` that import it: leave them temporarily as `// TODO(delivery-4 task 7)` stubs returning `[]`.
- [ ] **Step 4: Run** the schema test, `node scripts/check-ddl-drift.mjs` and `pnpm exec tsc --noEmit`. Expected: PASS, no drift, 0 errors.
- [ ] **Step 5: Commit** with message `feat(consolidations): tables, owner CHECKs and drop of SCM consolidations`.

### Task 3: Consolidation service (create, list, read, patch, master document) and routes

**Files:**
- Create in `src/modules/consolidations/`:
  - `consolidation-access.ts`
  - `consolidations.schemas.ts`
  - `consolidations.service.ts`
  - `consolidation-master-document.service.ts`
  - `consolidations.routes.ts`
  - `consolidations.routes.test.ts`
- Modify: `src/routes/index.ts`, to register with prefix `/api/consolidations` next to the file routes (`:448-456`).

**Interfaces:**
- Consumes:
  - from Task 1: the engine and the vocabulary;
  - from Task 2: the tables;
  - `peekNextNumber` / `takeNumber` (D2);
  - `FileDomainError`, `FileCaller`;
  - `respond`, `parseOrReply`, `ERRORS`, `ID_PARAMS` from `shipment-files.route-helpers.ts`.
- Produces in `consolidation-access.ts`:
  - `loadConsolidationForCaller(tx: DbTx, caller: FileCaller, id: string): Promise<ConsolidationRow>`. Another company gives 404 `NOT_FOUND`.
  - `loadWritableConsolidation(tx, caller, id): Promise<ConsolidationRow>`. COMPLETED or CANCELLED gives 409 `CONSOLIDATION_READ_ONLY`.
  - `publishConsolidationEvent(tx, caller, eventType: ConsolidationEventType, cons: ConsolidationRow, payload: Record<string, unknown>): Promise<void>`. It uses `outboxBus.publish` with `producerContext: "consolidations"` and `aggregateType: "consolidation"`. The actor is `fileActor(caller)` from `file-milestones.service.ts`.
  - `ConsolidationEventType` = `"consolidation.created" | "consolidation.changed" | "consolidation.member_joined" | "consolidation.member_left" | "consolidation.milestone_recorded" | "consolidation.document_registered"`.
- Produces in `consolidations.schemas.ts` (Zod):
  - `CreateConsolidationBodySchema`: `{ type, mode, parentConsolidationId?, fromAddressId?, toAddressId?, contractingCarrierAddressId?, performingCarrierAddressId?, transportMeansName?, transportRef?, imoNumber? }`
  - `PatchConsolidationBodySchema`: the shared-leg fields except `type`, plus `status?`
  - `ListConsolidationsQuerySchema`: `{ type?, status?, q? }`
  - `MasterDocumentBodySchema`: `{ level: "MASTER"|"SUBMASTER", documentType: MasterDocumentType, number, status: "ISSUED"|"RELEASED", issuerAddressId?, releaseType?, issuedAt? }`
- Produces in `consolidations.service.ts`:
  - `createConsolidation(caller, body): Promise<ConsolidationView>`
  - `listConsolidations(caller, query): Promise<ConsolidationListItem[]>`, where an item is `{ id, consolidationNumber, type, status, mode, fromLabel, toLabel, transportRef, memberCount }`
  - `getConsolidation(caller, id): Promise<ConsolidationAggregate>`, where the aggregate is `{ consolidation, sharedLeg, members: MemberView[], masterDocument: TransportDocumentRow | null, milestones: ConsolidationMilestoneRow[], canEdit: boolean, canChangeMembers: boolean }` and `MemberView = { id, fileId, fileNumber, legId, houseDocumentId, houseDocumentNumber, packages, grossWeightKg, volumeCbm, joinedAt }`
  - `patchConsolidation(caller, id, body): Promise<ConsolidationAggregate>`
- Produces in `consolidation-master-document.service.ts`:
  - `registerMasterDocument(caller, id, body)`
  - `patchMasterDocument(caller, id, docId, body)`
- Rules:
  - **Create:** `isModeAllowed`, otherwise 422 `CONSOLIDATION_MODE_MISMATCH`. Vessel fields only with SEA or BARGE, otherwise 422 `LEG_FIELD_NOT_FOR_MODE`. A parent of another company or not found gives 422 `CONSOLIDATION_PARENT_INVALID`. The number comes from the series (D2). Publish `consolidation.created`.
  - **Patch, shared fields:** in one transaction, update the header and then `fileLegs` where `consolidationId = id` with the same 8 fields plus `mode`. Re-derive each member file's mode with `syncDerivedMode` from `file-legs.service.ts`, then publish `consolidation.changed` once and `file.leg_changed` per member file. A parent change walks the ancestors; a cycle gives 422 `CONSOLIDATION_PARENT_INVALID`.
  - **Patch, status:** `canTransition`, otherwise 409 `CONSOLIDATION_STATUS_INVALID`; when it fails only because of members, 409 `CONSOLIDATION_HAS_MEMBERS`. Changing shared fields while COMPLETED or CANCELLED gives 409 `CONSOLIDATION_READ_ONLY`.
  - **Master document:** at most one non-VOID MASTER or SUBMASTER per consolidation, otherwise 409 `CONSOLIDATION_MASTER_EXISTS`. Insert into `transportDocuments` with `fileId: null`, `consolidationId`, `issuedByAtlas: false`. Publish `consolidation.document_registered`.

- [ ] **Step 1: Write the failing route tests** in `consolidations.routes.test.ts`, with the auth mock and `x-test-foreign` as in `file-legs.routes.test.ts`:
  - POST creates an LCL_CONSOLE SEA consolidation, number matching `/^CONS-\d{4}-\d{5}$/`. Two creations get consecutive numbers.
  - POST `AIR_CONSOLE` with `mode:"SEA"` gives 422 `CONSOLIDATION_MODE_MISMATCH`.
  - GET list filters by `status=OPEN` and by `q` (number substring).
  - A foreign-company caller on GET `/:id` gets 403 from the central tenant guard (ADR 0092 §2.1). The service-level call with a foreign caller rejects with 404.
  - PATCH `status:"CANCELLED"` with no members gives 200. PATCH `status:"CLOSED"` with no members gives 409 `CONSOLIDATION_STATUS_INVALID`.
  - POST master document `MBL` ISSUED gives 201. A second one gives 409 `CONSOLIDATION_MASTER_EXISTS`. After the first is PATCHed to `status:"VOID"`, a second one is accepted.
  - A parent cycle (A→B, then B→A) gives 422 `CONSOLIDATION_PARENT_INVALID`.
- [ ] **Step 2: Run** `pnpm vitest run src/modules/consolidations/consolidations.routes.test.ts`. Expected: FAIL (404 on unregistered routes).
- [ ] **Step 3: Implement** the files above. Every route has `preHandler: [authMiddleware]`, `tags: ["Consolidations"]`, a summary, `params: ID_PARAMS` where needed and `response: { 200|201: OPENAPI_FLEXIBLE_OBJECT_SCHEMA, ...ERRORS }`.
- [ ] **Step 4: Run** the route test, `pnpm exec tsc --noEmit` and `pnpm vitest run tests/wave3-zero-any-and-domain-openapi.test.ts`. Expected: all PASS.
- [ ] **Step 5: Commit** with message `feat(consolidations): create, list, read, patch and master document`.

### Task 4: Join, leave and the lock on member legs

**Files:**
- Create in `src/modules/consolidations/`: `consolidation-members.service.ts`, `consolidation-members.routes.test.ts`
- Modify:
  - `src/modules/consolidations/consolidations.routes.ts`
  - `src/modules/shipment-files/file-legs.service.ts`: `canEditLeg`, the lock in `patchLeg`/`deleteLeg`, `LegView.consolidation`, the sort by `PROPAGATED_LEG_CODES`
  - `src/modules/shipment-files/file-leg-proposal.service.ts:302`: proposals are new legs, so they keep `false`
  - `src/modules/shipment-files/file-milestones.service.ts`: lock check in `patchMilestone`

**Interfaces:**
- Consumes:
  - from Task 3: `loadWritableConsolidation`, `publishConsolidationEvent`;
  - from `file-legs.service.ts`: `insertLegInTx`, `syncDerivedMode`, `canEditSegment`;
  - `loadWritableFile`.
- Produces:
  - `joinConsolidation(caller, id, body: JoinBody): Promise<MemberView>`, where `JoinBody = { fileId: string; legId?: string; segmentCode?: TransportSegmentCode; houseDocumentId?: string; cargo?: { packages?: number; grossWeightKg?: number; volumeCbm?: number } }`;
  - `leaveConsolidation(caller, id, memberId): Promise<{ left: true }>`;
  - `leaveConsolidationInTx(tx, caller, member: ConsolidationMemberRow): Promise<void>`, which Task 6 reuses;
  - `listMemberCandidates(caller, id, q?: string): Promise<{ fileId, fileNumber, editableSegments: TransportSegmentCode[] }[]>`;
  - in `file-legs.service.ts`: `export function canEditLeg(file: FileRow, segment: SegmentRow, leg: FileLegRow): boolean`;
  - `LegView` gains `consolidation: { id: string; number: string; type: ConsolidationType } | null`.
- Join rules, in order, in one transaction:
  1. `loadWritableConsolidation`; then `canChangeMembers`, otherwise 409 `CONSOLIDATION_NOT_OPEN`.
  2. `loadWritableFile`: another company gives 404 and a cancelled file gives 409 `FILE_CANCELLED`.
  3. If the file is already a member, 409 `FILE_ALREADY_IN_CONSOLIDATION`.
  4. If the member count is already 200, 413 `CONSOLIDATION_TOO_LARGE`.
  5. Resolve the segment: the given leg's segment, otherwise `segmentCode`, otherwise `MAIN_CARRIAGE`. If `canEditSegment` is false, 403 `FILE_SEGMENT_NOT_OWNED`.
  6. A given leg that is already locked gives 409 `LEG_ALREADY_CONSOLIDATED`. A given leg whose mode fails `isModeAllowed` gives 422 `CONSOLIDATION_MODE_MISMATCH`. With no leg, insert one at the end of the segment with `insertLegInTx`.
  7. Copy the shared fields and `mode`, and set `consolidationId`.
  8. Insert the member. `cargo` falls back to the house document when `houseDocumentId` is given. A UNIQUE violation on `leg_id` gives 409 `LEG_ALREADY_CONSOLIDATED`. If neither cargo nor a house document is given, 422 `MEMBER_CARGO_REQUIRED`.
  9. Copy every consolidation milestone onto the leg with the Task 5 helper `applyToMemberLeg`. Until Task 5 lands, write the leg rows directly with source `CONSOLIDATION` and the copied rank.
  10. Run `syncDerivedMode`.
  11. Publish `consolidation.member_joined` and `file.leg_changed`.
- **Leave:** only while OPEN, otherwise 409 `CONSOLIDATION_NOT_OPEN`. Set `consolidationId = null` on the leg, delete the member, and publish `consolidation.member_left` and `file.leg_changed`. Milestone rows are not touched.

- [ ] **Step 1: Write the failing tests** in `consolidation-members.routes.test.ts`. Reuse `createFile()` as in `file-legs.routes.test.ts`, which creates FORWARDER / BUYER / EXW files.
  - Join with no `legId` creates a MAIN_CARRIAGE leg. `GET /api/files/:id` shows it with `consolidation.number` set, `canEdit:false`, and mode, carrier and `transportRef` equal to the consolidation's.
  - PATCH the consolidation's `transportRef` to `"VOY-42"`: every member leg now has `"VOY-42"`.
  - PATCH `/api/files/:id/legs/:legId` on the member leg gives 409 `LEG_LOCKED_BY_CONSOLIDATION`. DELETE gives 409 `LEG_LOCKED_BY_CONSOLIDATION`. PATCH its DEPARTED milestone gives 409 `LEG_LOCKED_BY_CONSOLIDATION`.
  - Join of a foreign company's file gives 404. Join of a cancelled file gives 409 `FILE_CANCELLED`. Join into a CLOSED consolidation gives 409 `CONSOLIDATION_NOT_OPEN`. Join into a segment the file does not own gives 403 `FILE_SEGMENT_NOT_OWNED`.
  - Two joins with the same `legId` in parallel (`Promise.all`) give one 201 and one 409 `LEG_ALREADY_CONSOLIDATED` (Review Focus 1).
  - Leave, then PATCH the leg's DEPARTED milestone with a `plannedAt`: 200. The row's `source` is still `CONSOLIDATION` if it was propagated (Review Focus 4; propagate in Task 5's test, keep the plannedAt check here).
  - `GET /:id/member-candidates` lists the test file and does not list a cancelled one.
- [ ] **Step 2: Run** `pnpm vitest run src/modules/consolidations/consolidation-members.routes.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement**. Routes:
  - `POST /:id/members` (201)
  - `DELETE /:id/members/:memberId`
  - `GET /:id/member-candidates`, with querystring `q`
- [ ] **Step 4: Run** this test, then `pnpm vitest run src/modules/shipment-files` (delivery 1–3 regressions) and `pnpm exec tsc --noEmit`. Expected: all PASS.
- [ ] **Step 5: Commit** with message `feat(consolidations): join, leave and leg lock`.

### Task 5: Milestone propagation

**Files:**
- Create in `src/modules/consolidations/`: `consolidation-milestones.service.ts`, `consolidation-milestones.routes.test.ts`
- Modify:
  - `src/modules/consolidations/consolidations.routes.ts`
  - `src/modules/consolidations/consolidation-members.service.ts`: use `applyToMemberLeg` at join
  - `src/modules/shipment-files/file-milestones.service.ts`: `WriteMilestoneOpts` (D3), and export `rollUpLegActual`

**Interfaces:**
- Consumes:
  - `writeMilestone(tx, caller, file, segment, row, body, opts: WriteMilestoneOpts)`
  - `canOverwriteActual(existing, incoming)`
  - `trustRankFor`
  - `rollUpLegActual(tx, caller, file, legMilestone)`
  - `recomputeFileStatus(tx, caller, fileId)`
  - `isValidOccurrence`, `canRecordMilestones`
- Produces:
  - `recordConsolidationMilestone(caller, id, body: { code: ConsolidationMilestoneCode; occurrence?: number; plannedAt?: Date | null; actualAt?: Date | null; correctionReason?: string }, opts?: MilestoneSourceOpts): Promise<PropagationResult>`
  - `patchConsolidationMilestone(caller, id, milestoneId, body, opts?)`, with the same result
  - `applyToMemberLeg(tx, caller, cons: ConsolidationRow, milestone: ConsolidationMilestoneRow, member: ConsolidationMemberRow, userReason?: string): Promise<{ applied: true } | { skipped: SkipReason }>`, where `SkipReason = "HIGHER_TRUST_ACTUAL" | "FILE_CANCELLED"`
  - `PropagationResult = { milestone: ConsolidationMilestoneRow; applied: string[]; skipped: { fileId: string; fileNumber: string; reason: SkipReason }[] }`; `applied` holds file ids.
- Algorithm, in one transaction:
  1. `loadWritableConsolidation`; then `canRecordMilestones`, otherwise 409 `CONSOLIDATION_READ_ONLY`; `isValidOccurrence`, otherwise 422 `MILESTONE_OCCURRENCE_NOT_ALLOWED`; more than 200 members gives 413.
  2. Clearing with `actualAt: null` without a reason gives 422 `CORRECTION_REASON_REQUIRED`.
  3. Incoming rank = `trustRankFor({ source: opts.source ?? "MANUAL", isCorrection: Boolean(reason), isOwner: true })`. An existing consolidation actual with a rank it cannot overwrite gives 409 `LOWER_TRUST_SOURCE`.
  4. Upsert the consolidation milestone.
  5. For each member, call `applyToMemberLeg`:
     - load the member file; if it is cancelled, return `skipped: FILE_CANCELLED`;
     - find or insert the LEG row `(file, "LEG", legId, code, occurrence)` with `ownerSide: "CARRIER"` and the leg's segment;
     - if `actualAt` is changing and `!canOverwriteActual(row.actualAt ? row.sourceTrustRank : null, rank)`, return `skipped: HIGHER_TRUST_ACTUAL`;
     - otherwise call `writeMilestone` with `{ plannedAt, actualAt, correctionReason }` and `{ source: "CONSOLIDATION", sourceCode: cons.id, trustRankOverride: rank }`. Pass `correctionReason` only when `actualAt` is in the body. Its text is `Propagated from consolidation ${cons.consolidationNumber}`, plus `: ${userReason}` when the user gave a reason;
     - then call `rollUpLegActual` if `actualAt` is set, and `recomputeFileStatus`.
  6. Publish `consolidation.milestone_recorded` once. `writeMilestone` already publishes `file.milestone_recorded` per member row.
- In `writeMilestone`, `trustRankOverride` replaces the computed `incoming` rank when given. Nothing else in `writeMilestone` changes.

- [ ] **Step 1: Write the failing tests** in `consolidation-milestones.routes.test.ts`, with 2 member files:
  - POST DEPARTED with `actualAt`: both member legs' DEPARTED rows have that `actualAt`, `source:"CONSOLIDATION"`, `sourceCode` equal to the consolidation id and `sourceTrustRank:60`. Each member file's MAIN_CARRIAGE segment DEPARTED actual is filled by the roll-up.
  - PATCH it to a new `actualAt` with `correctionReason:"wrong date"`: each member has a `file_milestone_corrections` row whose `reason` contains `Propagated from consolidation CONS-` and `wrong date`, with `newTrustRank:100`.
  - Before propagating, give file B's leg DEPARTED actual rank 80 by writing the row directly in the test with `source:"DCSA"` and `sourceTrustRank:80`. POST DEPARTED with source MANUAL: the response `skipped` holds `{ fileId: B, reason: "HIGHER_TRUST_ACTUAL" }`, and B's actual is unchanged.
  - TRANSHIPPED occurrence 1 creates a LEG row with code TRANSHIPPED on each member. DEPARTED occurrence 1 gives 422.
  - `actualAt: null` without a reason gives 422 `CORRECTION_REASON_REQUIRED`. With a reason, member actuals are cleared (Review Focus 3).
  - Cancel member file B (POST `/api/files/:id/cancel`), then POST ARRIVED: 200, `skipped` holds `FILE_CANCELLED` for B, and A is applied (Review Focus 2).
  - Join a third file after DEPARTED was recorded: its leg already carries the DEPARTED actual.
  - Leave after propagation, then PATCH that leg's DEPARTED row with a `plannedAt`: 200, and `source` is still `CONSOLIDATION` (Review Focus 4).
  - A CLOSED consolidation accepts milestones; a COMPLETED one gives 409 `CONSOLIDATION_READ_ONLY`.
- [ ] **Step 2: Run** `pnpm vitest run src/modules/consolidations/consolidation-milestones.routes.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement**. Routes:
  - `POST /:id/milestones` (201)
  - `PATCH /:id/milestones/:milestoneId`
- [ ] **Step 4: Run** this test, then `pnpm vitest run src/modules/shipment-files src/modules/consolidations` and `pnpm exec tsc --noEmit`. Expected: all PASS.
- [ ] **Step 5: Commit** with message `feat(consolidations): propagate milestones to member legs`.

### Task 6: Shipment cascade guard

**Files:**
- Modify:
  - `src/modules/shipment-files/file-shipment-cascade.service.ts`
  - `src/modules/shipment-files/file-shipment-cascade.test.ts`
  - `src/routes/shipments.routes.ts:276-284` (D10)

**Interfaces:**
- Consumes `leaveConsolidationInTx` from Task 4.
- Produces `deleteFilesForShipment`, with the same signature. Before deleting the primary-link files, it throws `FileDomainError("FILE_HAS_ISSUED_DOCUMENTS", 409)` when any of them has:
  - a non-VOID `transport_documents` row with status ISSUED or RELEASED;
  - any eBL record (`mletr_record_id IS NOT NULL` on its documents);
  - a membership in a CLOSED or COMPLETED consolidation.
- Otherwise it runs `leaveConsolidationInTx` for every OPEN membership and then deletes, as today.

- [ ] **Step 1: Write the failing tests** in `file-shipment-cascade.test.ts`:
  - A file in an OPEN consolidation: the cascade deletes the file, and the consolidation still exists with 0 members.
  - A file in a CLOSED consolidation: it rejects with code `FILE_HAS_ISSUED_DOCUMENTS`, and the file and member remain.
  - A file with an ISSUED HBL: same rejection.
  - Through `app.inject` `DELETE /api/shipments/:id` on the CLOSED case: 409 with `{ error: "FILE_HAS_ISSUED_DOCUMENTS" }`, and the shipment remains (Review Focus 5).
- [ ] **Step 2: Run** `pnpm vitest run src/modules/shipment-files/file-shipment-cascade.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the guard and the route mapping: `if (error instanceof FileDomainError) return reply.code(error.status).send({ error: error.code })`. Use the class's real field names.
- [ ] **Step 4: Run** this test and `pnpm vitest run tests/ -t "shipment"`. Expected: PASS, with no shipment-delete regressions.
- [ ] **Step 5: Commit** with message `feat(files): refuse shipment delete with issued documents or closed consoles`.

### Task 7: Retire SCM v1 consolidation routes and point `shipment360` at the new tables

**Files:**
- Modify:
  - `src/routes/scm-v1/trade-consolidation.routes.ts`: remove the 4 routes (D8)
  - `src/scm/contexts/trade-consolidation/trade-consolidation.context.ts`
  - `src/scm/contexts/operational-intelligence/shipment360/queries.ts:30-34, :90, :187-188`
  - `src/scm/contexts/operational-intelligence/shipment360/types.ts:18`
  - `tests/scm-control-engines-trade-finance.test.ts:130-224`
  - `tests/security/tenant-scoped-scm-kernel.test.ts:93`
  - `tests/scm-green-compliance.test.ts:13`, only if it imports a removed export
- Create:
  - `src/modules/consolidations/consolidation-read.service.ts`
  - `src/modules/consolidations/consolidation-read.service.test.ts`

**Interfaces:**
- Produces `listConsolidationsForShipment(shipmentId: string): Promise<ShipmentConsolidationSummary[]>`, where `ShipmentConsolidationSummary = { id, consolidationNumber, type, status, mode, memberCount }`. The query path is: `file_links` with `link_type = PRIMARY_SHIPMENT` for the shipment → the file → `consolidation_members` → `consolidations`. Results are distinct and ordered by number.
- `shipment360`'s `tradeAndConsolidation.consolidations` becomes `ShipmentConsolidationSummary[]`.
- `src/scm/**` already imports `db` (the context files are not pure engines), so importing the read service from `queries.ts` respects the ESLint boundary. Run lint to confirm.

- [ ] **Step 1: Write the failing test** `consolidation-read.service.test.ts`. Create a test shipment, its primary file and a consolidation it joins; `listConsolidationsForShipment` returns one row with `memberCount:1`. Also assert that `GET /api/scm/v1/consolidations` now answers 404.
- [ ] **Step 2: Run** it. Expected: FAIL.
- [ ] **Step 3: Implement**:
  - remove the Task 2 stubs and the 4 routes;
  - delete or trim the consolidation cases of the listed tests: drop the cases, not whole files;
  - wire `queries.ts` and `types.ts`.
- [ ] **Step 4: Run** this test, `pnpm vitest run tests/scm-control-engines-trade-finance.test.ts tests/security/tenant-scoped-scm-kernel.test.ts tests/scm-green-compliance.test.ts tests/scm-operational-consolidation.test.ts tests/scm-operations-cockpit-bff.test.ts`, then `pnpm exec tsc --noEmit` and `pnpm run lint`. Expected: all PASS and no `TODO(delivery-4` left (`grep -rn "TODO(delivery-4" src` is empty).
- [ ] **Step 5: Commit** with message `refactor(scm): retire SCM v1 consolidations; shipment360 reads file consolidations`.

### Task 8: Frontend

**Files:**
- Create under `packages/frontend/src/components/Consolidation/`:
  - `lib/consolidations.ts`
  - `lib/consolidations.test.ts`
  - `hooks/useConsolidations.ts`
  - `Panel/SharedLeg.tsx`
  - `Panel/MasterDocument.tsx`
  - `Panel/Members.tsx`
  - `Panel/Milestones.tsx`
  - `Modal/Create.tsx`
  - `Modal/AddMember.tsx`
  - `index.ts`
- Create the pages `packages/frontend/src/pages/ConsolidationsModule.tsx` and `packages/frontend/src/pages/ConsolidationWorkspaceModule.tsx`.
- Create `packages/frontend/src/components/ShipmentFile/Modal/AddToConsolidation.tsx`.
- Modify:
  - `components/ShipmentFile/Panel/LegRow.tsx`: badge and lock
  - `components/ShipmentFile/Panel/Legs.tsx`: the "Add to consolidation" action
  - `components/ShipmentFile/lib/legs.ts`: `LEG_ERROR_CODES` += `LEG_LOCKED_BY_CONSOLIDATION`
  - `components/layout/AppRoutes/route-specs.tsx` and `lazy-pages.tsx`: `/consolidations` and `/consolidations/:id`, same role gate as `/files`
  - `components/layout/Sidebar/Panel/Operations.tsx`: a NavLink next to `/files`
  - `locales/en.ts`, `es.ts`, `de.ts`, `fr.ts`
- Test: `tests/e2e/consolidations.spec.ts`

**Interfaces:**
- Consumes the routes from Tasks 3–5 and `LegView.consolidation`.
- Produces in `lib/consolidations.ts`:
  - `CONSOLIDATION_TYPE_MODES: Record<ConsolidationType, readonly LegMode[] | "ANY">`, a local copy of the engine map; the test pins it;
  - `compatibleConsolidations(legMode: LegMode, list: ConsolidationListItem[]): ConsolidationListItem[]`, which returns OPEN items whose type allows `legMode`;
  - `consolidationErrorKey(code: string): string`, which gives `consolidations.errors.<CODE>` for codes in the D6 list and `consolidations.errors.GENERIC` otherwise;
  - `formatSharedLeg(item): string`, which gives `"<from> → <to> · <transportRef>"` and skips missing parts.
- UI rules:
  - The list page shows number, type, status, shared leg and member count, with filters for type and status and a search box.
  - The workspace has 4 panels: shared leg, master document, members and milestones. When `canChangeMembers` is false, the add and remove buttons are hidden.
  - A locked leg row shows a badge "Consolidated in CONS-…" linking to `/consolidations/:id`, plus a lock icon, and no edit, delete or milestone actions.
  - The propagation result shows `skipped` entries as a warning list.
  - All text goes through i18n, with no `innerHTML`.

- [ ] **Step 1: Write the failing Vitest** `lib/consolidations.test.ts`:
  - `compatibleConsolidations("AIR", [LCL OPEN, AIR OPEN, AIR CLOSED, BUYERS OPEN])` returns `[AIR OPEN, BUYERS OPEN]`.
  - `consolidationErrorKey("LEG_LOCKED_BY_CONSOLIDATION")` is `"consolidations.errors.LEG_LOCKED_BY_CONSOLIDATION"`, and `consolidationErrorKey("X")` is `"consolidations.errors.GENERIC"`.
  - `formatSharedLeg({ fromLabel:"Valencia", toLabel:null, transportRef:"VOY-1" })` is `"Valencia · VOY-1"`.
- [ ] **Step 2: Run** `pnpm --filter @atlas/frontend exec vitest run src/components/Consolidation/lib/consolidations.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the lib, hooks, panels, pages, routes, nav, badge, picker and the 4 locales.
- [ ] **Step 4: Write** `tests/e2e/consolidations.spec.ts`, following `tests/e2e/shipment-file.spec.ts`:
  - log in; create an LCL_CONSOLE SEA consolidation from `/consolidations`;
  - open `file_demo_01` (shipment `sh_demo_01`) and use "Add to consolidation" on its MAIN_CARRIAGE leg;
  - assert the "Consolidated in CONS-" badge and that the leg's edit button is gone;
  - in teardown, through the API, remove the member and cancel the consolidation.
- [ ] **Step 5: Run** the Vitest file, `pnpm --filter @atlas/frontend run type-check`, `pnpm run lint`, `pnpm run audit:innerhtml`, `pnpm run check:file-sizes` and `pnpm exec playwright test tests/e2e/consolidations.spec.ts`. Expected: all PASS.
- [ ] **Step 6: Commit** with message `feat(frontend): consolidations list, workspace and leg lock badge`.

### Task 9: ADR, CHANGELOG and full verification

**Files:**
- Modify:
  - `docs/adr/0092-file-legs-documents-consolidations.md`: add `### 2.4 Delivery 4 as built` with "Known gaps". Update the §2.1 line saying `LEG_LOCKED_BY_CONSOLIDATION` is "not yet raised".
  - `CHANGELOG.md`, under Unreleased:
    - the new `/api/consolidations` API and UI;
    - **Breaking:** SCM v1 `/api/scm/v1/consolidations*` routes are removed and `consolidation_consolidations` is dropped without copying data;
    - run `pnpm run db:migrate`;
    - shipment delete now answers 409 `FILE_HAS_ISSUED_DOCUMENTS`.
  - `docs/README.md`, only if a new doc is added.

- [ ] **Step 1: Write** the ADR section. It records D1–D10 and the known gaps: capacity and cost allocation is delivery 5; master documents are registered only and never issued by Atlas.
- [ ] **Step 2: Run the full gate set**: `pnpm run type-check`, `pnpm run lint`, `node scripts/check-ddl-drift.mjs`, `pnpm run audit:innerhtml`, `pnpm run check:file-sizes`, `pnpm run audit:links`, `pnpm run build`, `pnpm vitest run`. Expected: each exits 0. For the full Vitest run, stop any Fastify daemon *you* started first (AGENTS.md §8); never stop the user's backend on :3001.
- [ ] **Step 3: Run** `pnpm run audit:leaks:staged` after staging. Expected: exit 0.
- [ ] **Step 4: Commit** with message `docs(adr): ADR 0092 delivery 4 as built; changelog`.
