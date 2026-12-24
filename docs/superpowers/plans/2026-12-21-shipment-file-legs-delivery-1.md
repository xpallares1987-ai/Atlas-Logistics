# Shipment File Legs (Delivery 1) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give every shipment file an ordered list of transport legs:
- legs are entered by hand, with a one-time proposal from the file's links;
- each leg has DEPARTED/ARRIVED milestones that roll up into the segment milestones;
- the file's `primary_mode` is derived from its legs;
- the legacy `route_segments` table is retired.

**Architecture:**
- **Pure engine.** `src/scm/engines/file-legs.engine.ts` holds the rules with no DB: derived mode, editing rule, order validation, gaps, carrier type per mode, roll-up target.
- **Table.** A new `file_legs` table, with real FKs, lives next to the other file tables in `src/db/schema/shipment-files.ts`.
- **Services.** `file-legs.service.ts` owns leg CRUD, reorder and the derived mode. `file-leg-proposal.service.ts` builds the proposal and `bulkAddLegs` saves it.
- **Milestones.** Leg milestones are ordinary `file_milestones` rows with `scope_type = 'LEG'`, so the existing PATCH, history and trust arbitration cover them. The roll-up runs in `patchMilestone`.
- **UI.** A Legs panel and a leg drawer join the shipment file workspace.

**Tech Stack:**
- Backend: Fastify v5, Drizzle `1.0.0-rc.5` on SQLite WAL, Zod.
- Frontend: React 19, TanStack Query (`apiFetch` hooks), Tailwind v4, react-i18next.
- Tests: Vitest (pure engines, services on the dev DB, `app.inject` routes) and Playwright.

**Spec:** [`docs/superpowers/specs/2026-12-21-shipment-file-legs-documents-consolidations-design.md`](../specs/2026-12-21-shipment-file-legs-documents-consolidations-design.md). Read §4, §6.0–§6.2, §6.9–§6.11 and [ADR 0091](../../adr/0091-role-aware-door-to-door-shipment-file.md) before any task. "§6.2" points into the spec.

## Global Constraints

### Repo rules (AGENTS.md, spec §4)
- **Tooling:** `pnpm exec <tool>` or `pnpm run <script>`, never `npx`.
- **Headers:** every new `.ts`/`.tsx` file starts with a JSDoc header (`@file`, `@description`, `@module`, `@see docs/adr/0092-file-legs-documents-consolidations.md`). Long files use `// ==== N. SECTION ====` banners. All code, comments and docs are in English.
- **Column types:**
  - timestamp columns take `Date` objects;
  - enum parameters use the vocabulary tuple types (`LegMode`, `LegLoadType`, `SegmentCode`), never `string`;
  - no JSON column for keyed structure.
- **Validation:** no `z.any()` anywhere in `src/`, not even in comments.
- **OpenAPI:** every new route has `schema: { tags: [...FILES_TAG], summary, response: { 200|201: OPENAPI_FLEXIBLE_OBJECT_SCHEMA, ...ERRORS } }`. Every `type: "array"` declares `items`.
- **Engines:** `src/scm/engines/**` never imports `drizzle-orm`, `@libsql/client` or `fastify`.
- **Outbox:** events go through `publishFileEvent(tx, caller, type, file, payload)`.
- **Tenancy:** reads go through `loadFileForCaller`; writes go through `loadWritableFile`, which already refuses `FILE_CANCELLED`.
- **Migrations:**
  - generate them with `pnpm run db:generate` into one new folder under `drizzle/`, and apply them with `pnpm run db:migrate`;
  - never use `drizzle-kit push`;
  - run `node scripts/check-ddl-drift.mjs` after the schema change.
- **Tests:**
  - ids use the `test_` prefix;
  - each file deletes only its own rows in `afterAll()`: files via `deleteTestShipmentFiles` from `tests/helpers/shipment-file-cleanup.ts`, plus its own `test_` addresses;
  - never wipe a table;
  - route tests mock `../../middleware/auth.js`;
  - no personal names in fixtures.
- **Frontend:**
  - no `innerHTML` and no `dangerouslySetInnerHTML`;
  - no browser dialogs;
  - DRY names under `components/ShipmentFile/`, with barrel `index.ts` files;
  - every string in en/es/de/fr (`packages/frontend/src/locales/*.ts`, block `shipmentFile`);
  - WCAG 2.1 AA;
  - `pages/*.tsx` stay under 700 lines.
- **Git:**
  - stage by explicit path;
  - `pnpm run audit:leaks:staged` exits 0 before every commit;
  - commits carry the session trailers.

### Fixed values from the spec
- `LEG_MODES = ["SEA","AIR","ROAD","RAIL","BARGE"]`; `LEG_LOAD_TYPES = ["FCL","LCL"]`; `LEG_ALLOWED_CODES = ["DEPARTED","ARRIVED"]`; leg ids `fleg_`.
- **Transport segments:** PRE_CARRIAGE, MAIN_CARRIAGE, ON_CARRIAGE. Order rank: PRE 0, MAIN 1, ON 2.
- **Carrier type per mode:** SEA/BARGE → `OCA`; AIR → `ACA`; ROAD/RAIL → `RCA`.
- **Roll-up** (fills only an empty segment actual, `source = SYSTEM`):

  | Segment | Leg event | Fills |
  |---|---|---|
  | PRE_CARRIAGE | first leg DEPARTED | `PICKED_UP` |
  | MAIN_CARRIAGE | first leg DEPARTED | `DEPARTED` |
  | MAIN_CARRIAGE | last leg ARRIVED | `ARRIVED` |
  | ON_CARRIAGE | first leg DEPARTED | `OUT_FOR_DELIVERY` |

  Nothing else fills a segment milestone.
- **Derived mode:**

  | Legs | Result |
  |---|---|
  | none | `currentMode` |
  | all SEA | `SEA_LCL` if any MAIN_CARRIAGE leg is LCL, else `SEA_FCL` |
  | all AIR / all ROAD / all RAIL | `AIR` / `ROAD` / `RAIL` |
  | all BARGE, or mixed modes | `MULTIMODAL` |

- **Error codes:**

  | Status | Code |
  |---|---|
  | 403 | `FILE_SEGMENT_NOT_OWNED` (exists) |
  | 404 | `NOT_FOUND` (exists) |
  | 409 | `LEGS_ALREADY_EXIST` |
  | 422 | `LEG_SEGMENT_INVALID`, `LEG_CARRIER_TYPE_MISMATCH`, `LEG_ORDER_INVALID`, `PRIMARY_MODE_DERIVED`, `ADDRESS_NOT_FOUND` (exists), `LEG_FIELD_NOT_FOR_MODE` (ruling 4) |

- **Events:** `file.leg_added`, `file.leg_changed`, `file.leg_removed`.

### Rulings made while planning (the spec is unchanged except where noted)
1. **Sequences are server-assigned and always `1..n` with no holes.**
   - Add inserts a leg at the end of its segment.
   - A PATCH that changes `segmentCode` moves the leg to the end of the new segment.
   - Delete compacts the sequence.
   - `PUT /legs/order` is the only way to change order inside a segment.
   - Renumbering writes negative temporary sequences first, then the final positive ones, so the unique `(file_id, sequence)` never trips mid-transaction.
2. **Leg milestones always have occurrence 0** (the 0-based template occurrence; `> 0` means a repeat). `POST /milestones` stays SEGMENT-only: leg milestones exist only through the template created with the leg. A PATCH that moves a leg to another segment also moves its LEG milestones' `segment_id`.
3. **`writeMilestone` is exported** from `file-milestones.service.ts` (doc comment: "module-internal; used by the leg services"). The roll-up is a private `rollUpLegActual` in the same file.
4. **`imo_number` and `load_type` outside SEA/BARGE.**
   - A non-null value sent with another mode answers `422 LEG_FIELD_NOT_FOR_MODE`.
   - A PATCH that switches the mode away from SEA/BARGE clears both fields when the body does not send them.
   - The DB CHECK is a backstop and is never what rejects a request.
5. **A PATCH that switches mode** keeps the existing carriers only if their types match the new mode. Otherwise the answer is `422 LEG_CARRIER_TYPE_MISMATCH`, unless the same body replaces or nulls them.
6. **`PRIMARY_MODE_DERIVED` fires only for a `primaryMode` that differs from the stored value** while legs exist. The workspace modal resends unchanged fields.
7. **Proposal code resolution** (the address model differs from the spec's wording):
   - **Ports:** UN/LOCODE is the `addresses.un_locode` column, not an identifier scheme. Port text is used only when, trimmed and upper-cased, it is 5 characters, 2 letters followed by 3 letters or digits 2–9. It resolves to the first address by id with that `un_locode` and type `POL`, `POD` or `TSP`.
   - **Airports:** `address_identifiers` with scheme `IATA`, `transport_mode = 'AIR'`, value equal to the airport code, on an address whose type is not `ACA`.
   - **Airlines:** scheme `IATA`, value equal to `airline_prefix`, on an `ACA` address.
   - **Sea carriers:** scheme `SCAC`, value equal to `ocean_booking_details.carrier_scac`, on an `OCA` address.
   - **Primary shipment:** has no carrier column, so its carrier stays null.
8. **The `LEG_IN_USE_BY_DOCUMENT` check and its test move to delivery 2**, because the `transport_documents` table does not exist yet.
9. **Bulk save is all-or-nothing.**
   - Any leg in a segment the caller cannot edit fails the whole request with `403 FILE_SEGMENT_NOT_OWNED`.
   - A file that already has legs gives `409 LEGS_ALREADY_EXIST`.
10. **Event payloads:**
    - `leg_added` and `leg_removed`: `{ legId, sequence, segmentCode, mode }`.
    - `leg_changed`: `{ legIds: string[], fields: string[] }`. A reorder sends every leg id and `fields: ["sequence"]`.
11. **Route helpers move.** `callerOf`, `parseOrReply`, `respond`, `ERRORS` and `FILES_TAG` move from `shipment-files.routes.ts` to a new `shipment-files.route-helpers.ts`. The legs routes live in `file-legs.routes.ts`, registered inside `shipmentFilesRoutes` with no extra prefix.
12. **Demo legs for `file_demo_01`:**

    | # | Segment | Mode | From → To | Carrier |
    |---|---|---|---|---|
    | 1 | MAIN | SEA | `addr_pol_valencia` → `addr_port_bcn` (feeder) | `addr_carr_maersk` |
    | 2 | MAIN | SEA | `addr_port_bcn` → `addr_pod_rotterdam` (mother vessel) | `addr_carr_maersk` |
    | 3 | ON | ROAD | `addr_pod_rotterdam` → file destination | `addr_rca_renfe_mad` |

    - The mix of modes makes the demo file `MULTIMODAL`.
    - If any of these addresses is missing, the seed logs a warning and skips the legs.

## Review Focus

1. **Switching a leg from SEA to AIR with an IMO and FCL set**, without sending those fields: they are cleared, and the old OCA carrier gives `422 LEG_CARRIER_TYPE_MISMATCH` unless the body replaces it. It never surfaces as a 500 from the CHECK. Test in Task 4.
2. **Reordering with a list that is not exactly the file's leg ids** (missing, duplicate or foreign id): `422 LEG_ORDER_INVALID`, and nothing changes. Test in Task 4.
3. **A leg's DEPARTED corrected after the roll-up filled the segment milestone:** the segment actual keeps its first value (spec §7 risk 3). Test in Task 3.
4. **Deleting the last leg:** `primary_mode` keeps its last derived value, and `PATCH primaryMode` is accepted again. Test in Task 4.
5. **The leg service is called on another company's file:** `404 NOT_FOUND` (not 403), the same as every other file route. Test in Task 6.

---

### Task 1: Vocabulary and the pure legs engine

**Files:**
- Modify: `src/scm/engines/shipment-file.vocabulary.ts`, `src/scm/engines/file-milestone-templates.ts`
- Create: `src/scm/engines/file-legs.engine.ts`
- Test: `tests/file-legs-engine.test.ts`, `tests/shipment-file-vocabulary.test.ts`

**Interfaces:**
- Consumes: `isEditableOwnership(ownership)` (`file-ownership.engine.ts`), `SegmentCode`, `FilePrimaryMode`, `SegmentOwnership`, `MilestoneCode`.
- Produces:
  - `LEG_MODES`, `LegMode`, `LEG_LOAD_TYPES`, `LegLoadType`, `TRANSPORT_SEGMENT_CODES` (the three transport segments) and `TransportSegmentCode`, all from the vocabulary.
  - `LEG_ALLOWED_CODES: readonly MilestoneCode[]` from the templates file.
  - From `file-legs.engine.ts`:
    - `interface LegShape { segmentCode: TransportSegmentCode; mode: LegMode; loadType: LegLoadType | null }`
    - `derivePrimaryMode(legs: readonly LegShape[], currentMode: FilePrimaryMode): FilePrimaryMode`
    - `canEditTransportItem(i: { segmentOwnership: SegmentOwnership | null; lockedByConsolidation: boolean }): boolean`
    - `validateLegOrder(segmentCodes: readonly TransportSegmentCode[]): boolean`, which is true when the codes never decrease by rank
    - `interface LegEnds { id: string; fromAddressId: string | null; toAddressId: string | null }`
    - `detectLegGaps(legs: readonly LegEnds[]): { afterLegId: string; beforeLegId: string }[]`, where null ends never count as gaps
    - `carrierTypeForMode(mode: LegMode): "OCA" | "ACA" | "RCA"`
    - `modeAllowsVesselFields(mode: LegMode): boolean`, true for SEA and BARGE
    - `rollUpTarget(i: { segmentCode: TransportSegmentCode; code: "DEPARTED" | "ARRIVED"; isFirst: boolean; isLast: boolean }): MilestoneCode | null`

- [ ] **Step 1: Write the failing tests** in `tests/file-legs-engine.test.ts`:
  - **`derivePrimaryMode`**, one `it` per table row:
    - `[]` with `"AIR"` → `"AIR"`;
    - two SEA legs, MAIN FCL → `"SEA_FCL"`;
    - SEA with a MAIN LCL leg → `"SEA_LCL"`;
    - SEA with an LCL leg only in PRE_CARRIAGE → `"SEA_FCL"`;
    - all AIR → `"AIR"`, all ROAD → `"ROAD"`, all RAIL → `"RAIL"`;
    - all BARGE → `"MULTIMODAL"`;
    - SEA + ROAD → `"MULTIMODAL"`.
  - **`canEditTransportItem`:**
    - `OWN`, `false` → true;
    - `PROVIDER_SCOPE`, `false` → true;
    - `COUNTERPARTY` → false;
    - `null` → false;
    - `OWN`, `true` → false.
  - **`validateLegOrder`:**
    - `["PRE_CARRIAGE","MAIN_CARRIAGE","MAIN_CARRIAGE","ON_CARRIAGE"]` → true;
    - `["MAIN_CARRIAGE","PRE_CARRIAGE"]` → false;
    - `[]` → true.
  - **`detectLegGaps`:**
    - A→B then B→C → `[]`;
    - A→B then C→D → `[{ afterLegId: "l1", beforeLegId: "l2" }]`;
    - A→null then C→D → `[]`.
  - **`carrierTypeForMode`:** every mode maps per Global Constraints.
  - **`rollUpTarget`:**
    - PRE DEPARTED first → `"PICKED_UP"`;
    - MAIN DEPARTED first → `"DEPARTED"`;
    - MAIN DEPARTED not first → `null`;
    - MAIN ARRIVED last → `"ARRIVED"`;
    - MAIN ARRIVED not last → `null`;
    - ON DEPARTED first → `"OUT_FOR_DELIVERY"`;
    - PRE ARRIVED last → `null`;
    - ON ARRIVED last → `null`.

  In `tests/shipment-file-vocabulary.test.ts`, assert the three tuples above and that `LEG_ALLOWED_CODES` equals `["DEPARTED","ARRIVED"]`.
- [ ] **Step 2: Run them and confirm they fail.** Run `pnpm vitest run tests/file-legs-engine.test.ts tests/shipment-file-vocabulary.test.ts`. Expected: FAIL, module or exports not found.
- [ ] **Step 3: Implement** the vocabulary tuples, `LEG_ALLOWED_CODES` and `file-legs.engine.ts`, with the signatures above. Use a `Record<TransportSegmentCode, number>` for rank. Use a `Record<LegMode, …>` for the carrier type, so a new mode fails type-check.
- [ ] **Step 4: Run the tests again.** Same command. Expected: PASS. Then run `pnpm exec tsc --noEmit`, which must also pass.
- [ ] **Step 5: Commit** the 5 files as `feat(files): legs vocabulary and pure legs engine`.

### Task 2: `file_legs` table, migration and `route_segments` retirement

**Files:**
- Modify:
  - `src/db/schema/shipment-files.ts`
  - `src/db/schema/operations.ts` (delete `routeSegments`)
  - `src/db/seeds/operations.seed.ts` (delete the 3 inserts at lines ~278–320)
  - `src/db/seeds/remediation/foreign-key-backfill.ts` (delete step 12 at line ~255 and renumber the comments)
- Create: `drizzle/<timestamp>_file_legs/` (generated)
- Test: `tests/shipment-file-legs-migration.test.ts`. Follow the pattern of `tests/shipment-file-phase-2-migration.test.ts`.

**Interfaces:**
- Consumes: `LEG_MODES`, `LEG_LOAD_TYPES` (Task 1), `shipmentFiles`, `filePhaseSegments`, `fileLinks`, `addresses`, `commonAuditFields`.
- Produces: `export const fileLegs` with camelCase fields:
  - `id`, `fileId`, `segmentId`, `sequence`, `mode`;
  - `fromAddressId`, `toAddressId`;
  - `contractingCarrierAddressId`, `performingCarrierAddressId`;
  - `transportMeansName`, `transportRef`, `imoNumber`, `loadType`;
  - `proposedFromLinkId`;
  - the audit fields.

  It also produces the types `FileLegRow = typeof fileLegs.$inferSelect` and `NewFileLegRow`.

- [ ] **Step 1: Write the failing migration test.** Use raw SQL inserts on the dev DB, with a `test_` file and segment created by the test.
  - The table exists, with the unique index `idx_file_legs_file_sequence`.
  - A second leg with the same `(file_id, sequence)` throws.
  - `mode = 'BOAT'` throws (CHECK `file_legs_mode`).
  - `mode = 'AIR'` with `load_type = 'FCL'` throws (CHECK `file_legs_vessel_fields`).
  - `mode = 'ROAD'` with `imo_number = '9321483'` throws (same CHECK).
  - Deleting the file deletes its legs (CASCADE).
  - Deleting the `file_links` row sets `proposed_from_link_id` to null.
  - `SELECT name FROM sqlite_master WHERE name = 'route_segments'` returns no row.
- [ ] **Step 2: Run it and confirm it fails.** Run `pnpm vitest run tests/shipment-file-legs-migration.test.ts`. Expected: FAIL, no such table.
- [ ] **Step 3: Define the schema.**
  - Add `fileLegs` per spec §6.2. Do not add `consolidation_id`; that is delivery 4.
  - Add the indexes:
    - `uniqueIndex("idx_file_legs_file_sequence").on(fileId, sequence)`;
    - `index("idx_file_legs_segment").on(segmentId)`.
  - Add the CHECKs:
    - `file_legs_mode`: `mode IN (...)`;
    - `file_legs_load_type`: `load_type IS NULL OR load_type IN ('FCL','LCL')`;
    - `file_legs_vessel_fields`: `mode IN ('SEA','BARGE') OR (imo_number IS NULL AND load_type IS NULL)`.
  - Remove `routeSegments` and its seed and backfill references.
- [ ] **Step 4: Generate and apply the migration.** Run `pnpm run db:generate`, then `pnpm run db:migrate`. Expected: one new folder whose `migration.sql` creates `file_legs` and drops `route_segments`.
- [ ] **Step 5: Run the gates.** Run `pnpm vitest run tests/shipment-file-legs-migration.test.ts && node scripts/check-ddl-drift.mjs && pnpm exec tsc --noEmit`. Expected: PASS, drift clean. `grep -rn "routeSegments\|route_segments" src tests` prints nothing.
- [ ] **Step 6: Commit** the schema files, the seed and backfill edits, the migration folder and the test, as `feat(files): file_legs table; retire route_segments`.

### Task 3: Status filter, exported `writeMilestone` and leg roll-up

**Files:**
- Modify: `src/modules/shipment-files/file-milestones.service.ts`
- Test: `tests/shipment-file-legs-rollup.test.ts`

**Interfaces:**
- Consumes: `fileLegs` (Task 2), `rollUpTarget` (Task 1).
- Produces:
  - `export async function writeMilestone(tx, caller, file, segment, row, body: PatchMilestoneBody, opts: MilestoneSourceOpts)`, which keeps its current signature;
  - `recomputeFileStatus`, which ignores LEG and DOCUMENT scopes;
  - `patchMilestone`, which triggers the roll-up for LEG rows.

- [ ] **Step 1: Write the failing tests.** Each test creates a `test_` file (see `tests/shipment-files-scope.test.ts` for the setup pattern). It inserts legs and their DEPARTED/ARRIVED LEG milestones directly, with `scopeType "LEG"`, `scopeRefId` = the leg id, `ownerSide "CARRIER"`, `source "SYSTEM"` and `sourceTrustRank 50`.
  - **"leg milestones do not drive status":** setting the actual DEPARTED of a PRE_CARRIAGE leg through `patchMilestone` leaves `opsStatus` as it was before. Assert this on a file whose segment PICKED_UP is already actual, so the roll-up adds nothing new.
  - **"first MAIN leg DEPARTED fills segment DEPARTED":** patch leg 1's DEPARTED actual to `2026-11-02T10:00:00Z`. The MAIN_CARRIAGE segment milestone DEPARTED then has `actualAt` equal to that date and `source "SYSTEM"`.
  - **"second MAIN leg DEPARTED fills nothing":** after the test above, patch leg 2's DEPARTED. The segment DEPARTED still holds leg 1's date.
  - **"last MAIN leg ARRIVED fills ARRIVED"**, and **"PRE leg ARRIVED fills nothing":** `GATE_IN_FULL` stays null.
  - **"never overwrites an existing actual"** (Review Focus 3):
    1. set segment DEPARTED to `2026-11-01` by hand;
    2. patch leg 1's DEPARTED to `2026-11-02`;
    3. correct leg 1's DEPARTED to `2026-11-03`, with a `correctionReason`.

    The segment DEPARTED stays `2026-11-01` after steps 2 and 3.
  - **"leg milestone history":** the correction writes one `fileMilestoneCorrections` row for the leg milestone, readable through `getMilestoneHistory`.
- [ ] **Step 2: Run them and confirm they fail.** Run `pnpm vitest run tests/shipment-file-legs-rollup.test.ts`. Expected: FAIL, because the segment actuals are not filled and the status changes.
- [ ] **Step 3: Implement.**
  - In `recomputeFileStatus`, filter `scopeType` LEG and DOCUMENT out of the rows before `deriveOpsStatus`. The `hasEquipment` check uses the filtered list.
  - Export `writeMilestone`.
  - Add the private `rollUpLegActual(tx, caller, file, legMilestoneRow)`:
    1. Load the leg and its segment.
    2. Work out `isFirst` and `isLast` from the min and max `sequence` of the legs in the same segment.
    3. Call `rollUpTarget`.
    4. Load the segment milestone (`scopeType "SEGMENT"`, that code, occurrence 0).
    5. Call `writeMilestone` only when that row exists and its `actualAt` is null. Pass `{ actualAt }` and `opts { source: "SYSTEM" }`.

    `patchMilestone` calls it after `writeMilestone` and before `recomputeFileStatus`, only when the row is LEG and its new `actualAt` is non-null.
- [ ] **Step 4: Run the tests again.** Run the same file plus `tests/shipment-files-service.test.ts` and `tests/shipment-files-history.test.ts`. Expected: PASS.
- [ ] **Step 5: Commit** as `feat(files): leg milestones roll up into segment milestones`.

### Task 4: Leg service (CRUD, reorder, derived mode)

**Files:**
- Create: `src/modules/shipment-files/file-legs.service.ts`
- Modify:
  - `src/modules/shipment-files/shipment-files.schemas.ts` (error codes, bodies)
  - `src/modules/shipment-files/shipment-files.service.ts` (`patchFile` refusal)
- Test: `tests/shipment-file-legs-service.test.ts`

**Interfaces:**
- Consumes: Tasks 1–3, `loadWritableFile`, `loadFileForCaller`, `publishFileEvent`, `ensureFileSegments(fileId, tx)`, `buildTemplateMilestones` (for the milestone defaults only), `canEditMilestone`.
- Produces:
  - Bodies in `shipment-files.schemas.ts`:
    - `LegBodySchema`, with fields:
      - `segmentCode` (`z.enum(TRANSPORT_SEGMENT_CODES)`) and `mode` (`z.enum(LEG_MODES)`);
      - `fromAddressId`, `toAddressId`, `contractingCarrierAddressId`, `performingCarrierAddressId`, each `optionalId`;
      - `transportMeansName` and `transportRef`, each `z.string().max(100).nullable().optional()`;
      - `imoNumber`, `z.string().regex(/^\d{7}$/).nullable().optional()`;
      - `loadType`, `z.enum(LEG_LOAD_TYPES).nullable().optional()`.
    - `PatchLegBodySchema = LegBodySchema.partial()`.
    - `ReorderLegsBodySchema = z.object({ legIds: z.array(z.string().min(1)).min(1).max(50) })`.
    - Types: `LegBody`, `PatchLegBody`.
  - Error codes added to `FILE_ERROR_CODES`: `LEGS_ALREADY_EXIST`, `LEG_SEGMENT_INVALID`, `LEG_CARRIER_TYPE_MISMATCH`, `LEG_ORDER_INVALID`, `PRIMARY_MODE_DERIVED`, `LEG_FIELD_NOT_FOR_MODE`.
  - `file-legs.service.ts`:
    - `type LegView = FileLegRow & { segmentCode: TransportSegmentCode; canEdit: boolean; milestones: MilestoneView[] }`
    - `listLegsForFile(tx, file: FileRow, caller): Promise<{ legs: LegView[]; legGaps: { afterLegId: string; beforeLegId: string }[] }>`
    - `addLeg(caller, fileId, body: LegBody): Promise<LegView>`
    - `patchLeg(caller, fileId, legId, body: PatchLegBody): Promise<LegView>`
    - `deleteLeg(caller, fileId, legId): Promise<{ deleted: true }>`
    - `reorderLegs(caller, fileId, legIds: string[]): Promise<{ legs: LegView[] }>`
    - Internal helpers:
      - `insertLegInTx(tx, caller, file, body, opts: { proposedFromLinkId?: string | null; planned?: { departure?: Date | null; arrival?: Date | null } }): Promise<FileLegRow>`
      - `syncDerivedMode(tx, caller, file): Promise<void>`

- [ ] **Step 1: Write the failing tests.** Create a `test_` OPERATOR file and `test_` addresses for each type: OCA, ACA, RCA, POL, POD.
  - **"addLeg"** adds a MAIN SEA leg with an OCA carrier and returns it:
    - `sequence 1` and `canEdit true`;
    - two LEG milestones, DEPARTED and ARRIVED, `ownerSide "CARRIER"`, both dates null;
    - one `file.leg_added` outbox row;
    - the file's `primaryMode` is `"SEA_FCL"`.
  - **"segment order":** add ON ROAD, then PRE ROAD, then MAIN SEA. The sequences read PRE 1, MAIN 2, ON 3.
  - **"carrier type":** an AIR leg with an OCA carrier → `LEG_CARRIER_TYPE_MISMATCH` 422.
  - **"segment invalid":** `segmentCode "CUSTOMS_EXPORT"` is refused by the Zod enum. Assert the service-level guard by calling `insertLegInTx` with a non-transport segment → `LEG_SEGMENT_INVALID`.
  - **"counterparty segment":** a CONSIGNEE file under FOB, where MAIN is COUNTERPARTY → `FILE_SEGMENT_NOT_OWNED` 403. A CARRIER provider file with MAIN in scope → allowed.
  - **"mode switch clears vessel fields"** (Review Focus 1): take a SEA leg with `imoNumber "9321483"`, `loadType "FCL"` and an OCA carrier.
    - PATCH `{ mode: "AIR" }` → `LEG_CARRIER_TYPE_MISMATCH`, and the row is unchanged.
    - PATCH `{ mode: "AIR", contractingCarrierAddressId: <ACA> }` → 200, with `imoNumber` and `loadType` null.
    - PATCH `{ loadType: "LCL" }` on the AIR leg → `LEG_FIELD_NOT_FOR_MODE`.
  - **"segment change moves to end and moves milestones":** the leg's LEG milestones get the new `segmentId`.
  - **"reorder"** (Review Focus 2):
    - a valid permutation inside MAIN → 200, with new sequences;
    - a list missing one id → `LEG_ORDER_INVALID`;
    - a list with a duplicate → `LEG_ORDER_INVALID`;
    - a list with a foreign leg id → `LEG_ORDER_INVALID`;
    - ON before MAIN → `LEG_ORDER_INVALID`;
    - the DB sequences are unchanged after each failure.
  - **"delete"** removes the leg and its 2 LEG milestones, compacts the sequences and writes `file.leg_removed`.
  - **"derived mode and PATCH refusal"** (Review Focus 4):
    - with SEA + ROAD legs, the file is `MULTIMODAL`;
    - `patchFile({ primaryMode: "AIR" })` → `PRIMARY_MODE_DERIVED`;
    - `patchFile({ primaryMode: "MULTIMODAL" })` → 200;
    - after every leg is deleted, `primaryMode` is still `MULTIMODAL` and `patchFile({ primaryMode: "AIR" })` → 200.
  - **"derived mode change re-runs ensureFileSegments":** a file that becomes `SEA_FCL` gains its `EMPTY_RETURNED` template milestone.
- [ ] **Step 2: Run them and confirm they fail.** Run `pnpm vitest run tests/shipment-file-legs-service.test.ts`. Expected: FAIL, module not found.
- [ ] **Step 3: Implement** the service with the signatures above.
  - Every write runs in one `db.transaction`, in this order:
    1. `loadWritableFile`;
    2. resolve the segment row by `(fileId, segmentCode)`;
    3. `canEditTransportItem({ segmentOwnership, lockedByConsolidation: false })`, else 403;
    4. check the addresses exist (422 `ADDRESS_NOT_FOUND`) and the carrier types (`carrierTypeForMode` against `addresses.addressType`);
    5. write;
    6. renumber (ruling 1);
    7. `syncDerivedMode`;
    8. publish the event.
  - `syncDerivedMode` writes `primaryMode` only when the result differs, then calls `ensureFileSegments(file.id, tx)`.
  - `canEdit` on milestones reuses `milestoneFlags`. For PATCH on segment X → Y, both X and Y must be editable.
  - In `patchFile`, refuse with `PRIMARY_MODE_DERIVED` when `body.primaryMode !== undefined`, the value differs from `file.primaryMode`, and the file has at least one leg.
- [ ] **Step 4: Run the tests again.** Run the same file plus `tests/shipment-files-service.test.ts`. Expected: PASS. `pnpm exec tsc --noEmit` passes.
- [ ] **Step 5: Commit** as `feat(files): leg service with ordering, carrier checks and derived mode`.

### Task 5: One-time proposal and bulk save

**Files:**
- Create: `src/modules/shipment-files/file-leg-proposal.service.ts`
- Modify: `src/modules/shipment-files/shipment-files.schemas.ts` (`BulkLegsBodySchema`)
- Test: `tests/shipment-file-legs-proposal.test.ts`

**Interfaces:**
- Consumes: `insertLegInTx` and `syncDerivedMode` (Task 4), `fileLinks`, `bookings`, `oceanBookingDetails`, `airwayBills`, `shipments`, `addresses`, `addressIdentifiers`.
- Produces:
  - `interface ProposedLeg`:
    - `segmentCode: TransportSegmentCode`, `mode: LegMode`, `loadType: LegLoadType | null`;
    - `fromAddressId: string | null`, `toAddressId: string | null`, `contractingCarrierAddressId: string | null`;
    - `transportMeansName: string | null`, `transportRef: string | null`;
    - `plannedDepartureAt: Date | null`;
    - `proposedFromLinkId: string`;
    - `incomplete: boolean`, `unresolved: ("from" | "to" | "carrier")[]`.
  - `proposeLegs(caller, fileId): Promise<{ legs: ProposedLeg[] }>`
  - `BulkLegsBodySchema = z.object({ legs: z.array(LegBodySchema.extend({ proposedFromLinkId: optionalId, plannedDepartureAt: z.coerce.date().nullable().optional(), plannedArrivalAt: z.coerce.date().nullable().optional() })).min(1).max(20) })`
  - `bulkAddLegs(caller, fileId, body: BulkLegsBody): Promise<{ legs: LegView[] }>`

- [ ] **Step 1: Write the failing tests.** Create `test_` booking, ocean booking details and AWB rows linked to a `test_` file, plus `test_` addresses carrying the codes:
  - a POL with `un_locode "ESVLC"`;
  - a POD with `"NLRTM"`;
  - an OCA with SCAC `TSTC`;
  - an airport address with IATA `MAD` (transport mode AIR);
  - an ACA with IATA `020`.

  Choose codes that no seed row uses. Before asserting, query that each code has exactly one match.

  The tests:
  - **"booking proposal":** one SEA MAIN leg:
    - `transportMeansName` and `transportRef` taken from `vessel` and `voyage`;
    - the from, to and carrier ids resolved;
    - `incomplete false`;
    - `proposedFromLinkId` = the BOOKING link id.
  - **"AWB proposal":** one AIR MAIN leg:
    - `transportRef` = the flight number;
    - `plannedDepartureAt` = `flightDate`;
    - from = the MAD address and carrier = the ACA address.
  - **"primary shipment fallback":** a file with only PRIMARY_SHIPMENT gives one SEA leg from `vesselName`/`voyageNumber`, carrier null, `unresolved` containing `"carrier"`.
  - **"unresolved codes":** a booking with origin `"Valencia port"` (not a LOCODE) gives `fromAddressId null`, `incomplete true`, `unresolved` containing `"from"`.
  - **"writes nothing":** the `file_legs` count is 0 after the proposal.
  - **"not editable segment":** on a file where MAIN is COUNTERPARTY, the proposal returns `legs: []`.
  - **"bulk save":**
    - 200, with `proposedFromLinkId` set;
    - the DEPARTED LEG milestone has `plannedAt` = the proposed date and `source "IMPORT"`.
  - **"second proposal and second bulk":** both → `LEGS_ALREADY_EXIST` 409.
- [ ] **Step 2: Run them and confirm they fail.** Run `pnpm vitest run tests/shipment-file-legs-proposal.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** per ruling 7.
  - Check the LOCODE shape with a character loop or one anchored, non-nested pattern. This avoids ReDoS (AGENTS.md).
  - `bulkAddLegs` inserts each leg through `insertLegInTx` in one transaction. It then writes planned dates through `writeMilestone(..., { plannedAt }, { source: "IMPORT" })`. It publishes one `file.leg_added` per leg.
- [ ] **Step 4: Run the tests again.** Same command. Expected: PASS.
- [ ] **Step 5: Commit** as `feat(files): one-time leg proposal from links and bulk save`.

### Task 6: Routes, route helpers and the aggregate

**Files:**
- Create: `src/modules/shipment-files/shipment-files.route-helpers.ts`, `src/modules/shipment-files/file-legs.routes.ts`
- Modify:
  - `src/modules/shipment-files/shipment-files.routes.ts` (import the helpers)
  - `src/routes/index.ts` (`await fastify.register(fileLegsRoutes, { prefix: "/api/files" })`; erratum: the route-registry gate in `tests/wave3-zero-any-and-domain-openapi.test.ts` requires every `src/modules/**/*.routes.ts` to be registered there, so no nested registration)
  - `src/modules/shipment-files/shipment-files.service.ts` (`FileAggregate` gains `legs: LegView[]` and `legGaps`, both filled in `loadAggregate` through `listLegsForFile`)
- Test: `src/modules/shipment-files/file-legs.routes.test.ts`. Copy the auth mock and setup from `shipment-files.routes.test.ts`.

**Interfaces:**
- Consumes: Tasks 4–5.
- Produces: the 6 routes of spec §6.2.
  - `GET /:id/legs/proposal` → 200.
  - `POST /:id/legs` → 201 `LegView`.
  - `POST /:id/legs/bulk` → 201 `{ legs }`.
  - `PATCH /:id/legs/:legId` → 200 `LegView`.
  - `PUT /:id/legs/order` → 200 `{ legs }`.
  - `DELETE /:id/legs/:legId` → 200 `{ deleted: true }`.
  - `GET /:id` includes `legs` and `legGaps`.

- [ ] **Step 1: Write the failing route tests.**
  - Each route's happy path, with its status code.
  - `POST /legs` with `mode: "BOAT"` → 400 `VALIDATION_ERROR`.
  - `GET /:id` returns `legs[0].milestones.length === 2` and `legGaps` as an array.
  - An unknown `legId` → 404 `NOT_FOUND`.
  - **Review Focus 5:** a file of another company, under a non-super-admin caller, gives `GET /legs/proposal`, `POST /legs` and `DELETE /legs/:legId` → 403 `TENANT_ACCESS_DENIED` over HTTP (erratum: the central tenant guard of ADR 0076 answers before the service, as `tests/security/tenant-scoped-shipment-files.test.ts` already pins). The services answer 404 `NOT_FOUND` to the same caller; the service tests cover that.
  - `PATCH /:id/milestones/:milestoneId` on a LEG milestone sets its actual (the existing endpoint covers legs).
- [ ] **Step 2: Run them and confirm they fail.** Run `pnpm vitest run src/modules/shipment-files/file-legs.routes.test.ts`. Expected: FAIL, 404 on unregistered routes.
- [ ] **Step 3: Implement.**
  - Move the helpers (ruling 11) without behaviour change.
  - Each new route has `preHandler: [authMiddleware]` and its schema:
    - `tags: [...FILES_TAG]` and a summary;
    - `params` via `openApiObject`;
    - `body: OPENAPI_FLEXIBLE_OBJECT_SCHEMA` on writes;
    - `response: { <status>: OPENAPI_FLEXIBLE_OBJECT_SCHEMA, ...ERRORS }`.
  - Bodies are parsed with `parseOrReply` and the Task 4/5 schemas.
- [ ] **Step 4: Run the tests again.** Run the file above, `src/modules/shipment-files/shipment-files.routes.test.ts` and `tests/wave3-zero-any-and-domain-openapi.test.ts`. Expected: PASS.
- [ ] **Step 5: Commit** as `feat(files): legs API and aggregate legs/legGaps`.

### Task 7: Demo legs for `file_demo_01`

**Files:**
- Modify: `src/db/seeds/shipment-files.seed.ts` (new `seedDemoLegs()` step after `writeActuals()`)
- Test: `tests/shipment-files-seed.test.ts`

**Interfaces:**
- Consumes: `insertLegInTx` and `syncDerivedMode` (Task 4), `SEED_CALLER`.
- Produces: 3 demo legs (ruling 12), idempotent across reseeds.

- [ ] **Step 1: Extend the seed test.** After `seedShipmentFiles()`:
  - `file_demo_01` has 3 legs with sequences 1, 2, 3 and segments MAIN, MAIN, ON;
  - its `primaryMode` is `"MULTIMODAL"`;
  - a second `seedShipmentFiles()` still gives exactly 3 legs.

  Update any existing assertion that pins the demo file's mode.
- [ ] **Step 2: Run it and confirm it fails.** Run `pnpm vitest run tests/shipment-files-seed.test.ts`. Expected: FAIL, 0 legs.
- [ ] **Step 3: Implement `seedDemoLegs()`.**
  - Use fixed ids `fleg_demo_01_1..3`. Leave existing legs alone when the file already has its 3 legs; otherwise insert the missing ones through `insertLegInTx`.
  - The defensive parent check is per AGENTS.md: if an address is missing, `console.warn` and return.
- [ ] **Step 4: Run the tests again.** Run the seed test, then `pnpm run db:seed:phase1`, and confirm it logs no error. Expected: PASS. (Erratum: `seedShipmentFiles` runs in phase 5, so the command is `pnpm exec tsx src/db/seed-phases.ts --phase=5`. The leg-owning segments only accept leg milestones once the templates exist, so `bindDemoFile` still builds the SEA_FCL templates and then re-derives the mode from the legs.)
- [ ] **Step 5: Commit** as `feat(files): seed demo legs for file_demo_01`.

### Task 8: Frontend types, hooks, helpers and copy

**Files:**
- Modify:
  - `packages/frontend/src/components/ShipmentFile/types/index.ts`
  - `hooks/useShipmentFile.ts` and `hooks/index.ts`
  - `lib/index.ts`
  - `packages/frontend/src/locales/{en,es,de,fr}.ts`
- Create: `packages/frontend/src/components/ShipmentFile/lib/legs.ts`
- Test: `packages/frontend/src/components/ShipmentFile/lib/__tests__/legs.test.ts`

**Interfaces:**
- Consumes: the API shapes of Task 6.
- Produces:
  - Types: `LegMode`, `LegLoadType`, `FileLeg` (the `LegView` shape), `LegGap` and `ProposedLeg`, plus `FileAggregate.legs` and `.legGaps`.
  - Hooks:
    - `useLegProposal(id, enabled: boolean)`;
    - `useAddLeg(id)`, `usePatchLeg(id)`, `useDeleteLeg(id)`, `useReorderLegs(id)`, `useBulkAddLegs(id)`. Each invalidates the file query, as `usePatchSegment` does.
  - Helpers in `lib/legs.ts`:
    - `legVehicleLabel(leg): string`: SEA/BARGE `"<name> / <ref>"`, AIR `"<ref>"`, ROAD/RAIL `"<ref>"`, `"—"` when empty;
    - `carrierTypeForLegMode(mode)`;
    - `groupLegsBySegment(legs): Record<"PRE_CARRIAGE"|"MAIN_CARRIAGE"|"ON_CARRIAGE", FileLeg[]>`;
    - `isGapAfter(legId, gaps): boolean`.
  - Copy keys under `shipmentFile.legs.*`:
    - `title`, `propose`, `add`, `edit`, `delete`, `moveUp`, `moveDown`, `gapWarning`, `incomplete`, `derivedFromLegs`;
    - `mode.<MODE>`, `field.<name>`;
    - `error.<CODE>` for the 6 new codes.
  - Erratum: the copy block is `errors.<CODE>` (every existing `shipmentFile.*` block uses `errors`), with `FILE_SEGMENT_NOT_OWNED`, `NOT_FOUND` and `generic` beside the 6 new codes, read through `legErrorKey(code)` (the `linkErrorKey` pattern). `empty`, `confirmDelete`, `save`, `cancel` and `field.vehicle` were added for Task 9. The types also export `TransportSegmentCode`, `LegCarrierType`, `LegProposal`, `LegInput`, `PatchLegInput` and `BulkLegInput`.

- [ ] **Step 1: Write the failing helper tests.** Cover:
  - `legVehicleLabel` for SEA with both name and ref (`"MSC ANNA / 245W"`), AIR (`"IB6251"`), and empty (`"—"`);
  - `groupLegsBySegment` keeps the order inside each group;
  - `isGapAfter`;
  - `carrierTypeForLegMode("BARGE") === "OCA"`.
- [ ] **Step 2: Run them and confirm they fail.** Run `pnpm --filter @atlas/frontend exec vitest run src/components/ShipmentFile/lib/__tests__/legs.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the types, hooks, helpers and the four locale blocks, with the same keys in every locale.
- [ ] **Step 4: Run the tests and the type check.** Same command, plus `pnpm --filter @atlas/frontend type-check`. Expected: PASS.
- [ ] **Step 5: Commit** as `feat(files-ui): legs types, hooks, helpers and copy`.

### Task 9: Legs panel, leg drawer and header tooltip

**Files:**
- Create: `packages/frontend/src/components/ShipmentFile/Panel/Legs.tsx`, `packages/frontend/src/components/ShipmentFile/Drawer/Leg.tsx`
- Modify:
  - `Panel/index.ts` and `Drawer/index.ts`
  - `Panel/Header.tsx` (the tooltip `shipmentFile.legs.derivedFromLegs` when `legs.length > 0`)
  - `packages/frontend/src/pages/ShipmentFileWorkspaceModule.tsx` (render `<Legs>` below `<PhaseStrip>`)
- Test: `tests/e2e/shipment-file.spec.ts` (one new check)

**Interfaces:**
- Consumes: Task 8 hooks and helpers, and the existing `MilestoneHistory` drawer and `usePatchMilestone`.
- Produces: `<Legs aggregate={FileAggregate} />` and `<Leg fileId mode="add"|"edit" leg? onClose />`.

- [ ] **Step 1: Write the failing E2E check.** Open `file_demo_01` and expect:
  - the region named `shipmentFile.legs.title` (`getByRole("region", { name: "Legs" })`);
  - 3 rows;
  - the text `"Multimodal"` in the header.
- [ ] **Step 2: Run it and confirm it fails.** Run `pnpm exec playwright test tests/e2e/shipment-file.spec.ts`, against the servers the run skill starts. Expected: FAIL, region not found.
- [ ] **Step 3: Implement** per spec §6.2 UI.
  - **Rows**, grouped by phase. Each shows:
    - a mode icon (lucide);
    - from → to and the carrier;
    - `legVehicleLabel`;
    - planned and actual departure and arrival, with inline date inputs that call `usePatchMilestone`, plus a history button.
  - **Row actions:**
    - editable rows have move up/down buttons that call `useReorderLegs`;
    - read-only rows use the existing lock styling.
  - **Delete** uses an in-drawer confirm step, not `confirm()`.
  - **Gaps:** an amber warning between gapped rows.
  - **Empty state:** "Propose legs from links" and "Add leg", shown only when some transport segment is editable.
  - **Proposal:** shown as editable draft rows, saved with `useBulkAddLegs`.
  - **Leg drawer:**
    - carrier pickers query addresses filtered by `carrierTypeForLegMode(mode)`;
    - IMO and load type appear only for SEA/BARGE;
    - error codes map to `shipmentFile.legs.error.*`.
  - **Markup:** use `<section aria-labelledby>` and no `tabIndex` on non-interactive containers.
- [ ] **Step 4: Run the checks.** Run the E2E check above, then `pnpm run audit:innerhtml && pnpm run check:file-sizes && pnpm --filter @atlas/frontend type-check && pnpm run lint`. Expected: all PASS.
- [ ] **Step 5: Commit** as `feat(files-ui): legs panel, leg drawer and derived-mode tooltip`.

### Task 10: ADR 0092, docs and full verification

**Files:**
- Create: `docs/adr/0092-file-legs-documents-consolidations.md` (from `docs/adr/template.md`)
- Modify:
  - `docs/adr/0091-role-aware-door-to-door-shipment-file.md` (one-line pointer in §2.7)
  - `docs/README.md` (index)
  - `CHANGELOG.md` (Unreleased: legs, and the `route_segments` removal)

**Interfaces:**
- Consumes: everything above.
- Produces: the ADR, recording approach A, the editing rule, the roll-up rule, the derived mode and both retirements (`route_segments` now, SCM consolidations in delivery 4). Its status is "Accepted", and it links to the spec.

- [ ] **Step 1: Check the ADR number is free.** Run `ls docs/adr | sort | tail -3`. Expected: `0091-…` is the highest, so 0092 is free.
- [ ] **Step 2: Write** the ADR, the pointer, the index line and the changelog entry. Mermaid labels with special characters are quoted.
- [ ] **Step 3: Run the full verification.**

  ```
  pnpm run type-check && pnpm run lint && node scripts/check-ddl-drift.mjs \
    && pnpm run audit:innerhtml && pnpm run check:file-sizes && pnpm run audit:links \
    && pnpm run build && pnpm run test
  ```

  Expected: every command exits 0.
- [ ] **Step 4: Commit** as `docs(adr): 0092 file legs, transport documents and consolidations`, after `pnpm run audit:leaks:staged`.
