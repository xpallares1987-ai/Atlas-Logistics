# Shipment File — Phase 2 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Finish the phase 1 follow-ups of the shipment file and add the TRADER role:
- the trader's two Incoterms (purchase and sale) and the party per phase;
- the service-scope and override controls for providers;
- a corrections history per milestone;
- a links panel with a tenant-safe search.

**Architecture:**
- The pure ownership engine (`src/scm/engines/file-ownership.engine.ts`) gains the trader rule (party per phase) and the new provider scope table. It stays free of DB and Fastify imports.
- `shipment_files` gains four nullable purchase columns guarded by a CHECK, and `file_phase_segments` gains `purchase_arranges`.
- A new append-only table, `file_milestone_corrections`, is written by `writeMilestone` in the same transaction as the update.
- The link ownership rules move into one predicate builder per target type. Both the link check and the new candidates search use it.
- The React workspace adds trader labels, scope controls, a history drawer and a links panel.

**Tech Stack:**
- Backend: Fastify v5, Drizzle `1.0.0-rc.5` on SQLite WAL, Zod.
- Frontend: React 19, TanStack Query (`apiFetch` hooks), Tailwind v4, react-i18next.
- Tests: Vitest (`app.inject` route tests, service tests on the dev DB, pure engine tests).

**Spec:** [`docs/superpowers/specs/2026-12-19-shipment-file-phase-2-design.md`](../specs/2026-12-19-shipment-file-phase-2-design.md). Read it, and [ADR 0091](../../adr/0091-role-aware-door-to-door-shipment-file.md), before starting any task. A reference such as "§6.4" points into the spec.

## Global Constraints

### Repo rules (AGENTS.md)
- **Tooling:** `pnpm exec <tool>` or `pnpm run <script>`, never `npx`.
- **Headers:** every new `.ts`/`.tsx` file starts with a JSDoc header (`@file`, `@description`, `@module`, `@see docs/adr/0091-role-aware-door-to-door-shipment-file.md`). Long files use `// ==== N. SECTION ====` banners. All code and comments in English.
- **Column types:** timestamp columns take `Date` objects; `{ mode: "json" }` columns take raw objects; enum parameters use the schema tuple types (`IncotermRule`, `FilePrincipal`, …), never `string`.
- **Validation:** no `z.any()` anywhere in `src/`, not even in comments.
- **OpenAPI:** every new route has `schema: { tags: [FILES_TAG], summary, response: { 200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA, ...buildErrorResponses([400, 401, 403, 404, 422, 500]) } }`. Arrays declare `items`.
- **Engines:** `src/scm/engines/**` never imports `drizzle-orm`, `@libsql/client` or `fastify`.
- **Outbox:** events go through `publishFileEvent` (full actor via `fileActor`).
- **Migrations:** generated with `pnpm run db:generate` into a new folder under `drizzle/`, applied with `pnpm run db:migrate`. Never `drizzle-kit push`. Run `node scripts/check-ddl-drift.mjs` after any schema change.
- **Tests:** ids use the `test_*` prefix; each file deletes only its own rows in `afterAll()` (use `deleteTestShipmentFiles` from `tests/helpers/shipment-file-cleanup.ts`); never wipe a table. Route tests mock `../../middleware/auth.js`.
- **Frontend:** no `dangerouslySetInnerHTML`, no `innerHTML`; DRY names (`ShipmentFile/Drawer/MilestoneHistory.tsx`), barrel `index.ts` per folder; no browser dialogs (`confirm`, `alert`); every string in `en`, `es`, `de` and `fr` (`packages/frontend/src/locales/*.ts`, block `shipmentFile`); WCAG AA contrast; `pages/*.tsx` under 700 lines.
- **Git:** stage by explicit path; `pnpm run audit:leaks:staged` exits 0 before every commit.

### Fixed values from the spec
- **Trader rule (decision 2):** purchase SELLER → `SUPPLIER`; purchase BUYER + sale SELLER → `TRADER`; purchase BUYER + sale BUYER → `CUSTOMER`; purchase SELLER + sale BUYER → `CONFLICT`. Either input null → `null`. Sale input is the effective value `overrideArranges ?? arranges`.
- **Trader ownership (§6.2):** party `TRADER` → `OWN`; `SUPPLIER`/`CUSTOMER`/`CONFLICT` → `COUNTERPARTY`; `null` → `null`. `COMMERCIAL_ORDER` is `OWN` on every trader file, even with missing Incoterms.
- **Provider ownership (§6.4):** `COMMERCIAL_ORDER`/`PRODUCTION` → `OUT_OF_SCOPE` always; effective arranges null → `null`; in scope → `PROVIDER_SCOPE`; otherwise `OUT_OF_SCOPE`. A manual scope counts even when `actingFor` is null.
- **Purchase columns:** `purchase_incoterm_rule` (enum `INCOTERM_RULES`), `purchase_incoterm_version` (`"2020"` whenever a rule is set, else null), `purchase_incoterm_named_place` (max 200), `purchase_named_place_is_seller_premises` (boolean). All nullable. CHECK `shipment_files_purchase_incoterm_trader_only`: `user_role = 'TRADER'` OR all four are null.
- **Error codes:** `422 PURCHASE_INCOTERM_TRADER_ONLY`, `422 SERVICE_SCOPE_PROVIDER_ONLY`, `422 SEGMENT_NOT_SCOPABLE`, `422 OVERRIDE_REASON_REQUIRED` (exists), `403 FILE_SEGMENT_NOT_OWNED` (exists), `409 PRIMARY_LINK_REQUIRED` (exists), `409 SHIPMENT_ALREADY_PRIMARY` (exists), `403 LINK_TYPE_OPERATOR_ONLY`, `404 NOT_FOUND`. `ROLE_NOT_YET_SUPPORTED` disappears.
- **New event:** `file.incoterms_changed`, payload `{ previous: { sale, purchase }, next: { sale, purchase } }`, each contract `{ rule, version, namedPlace }`.
- **Candidates:** `GET /api/files/:id/link-candidates?type=&q=&limit=`, `type` ∈ `FILE_LINK_ROLES` minus `PRIMARY_SHIPMENT`; response `{ items: [{ id, label, sublabel, alreadyLinked }] }`. Label column per type: shipment `tracking_number` (else id), booking `reference_number`, PO `po_number`, road consignment `consignment_number`, customs clearance `clearance_number`, contract `contract_number`, AWB `awb_number`.
- **History:** `GET /api/files/:id/milestones/:milestoneId/history` → `{ corrections, estimates }`, newest first.

### Rulings made while planning (amend nothing else in the spec)
1. **`file_milestone_corrections.user_id` has no foreign key.** The seed caller (`usr_ops_coordinator_01`) and the test auth mocks (`test-admin`) are not rows of `users`, and §6.5 wants the id to survive user deletion. `FileCaller` gains `isSystem?: boolean`; `SEED_CALLER` sets `isSystem: true`; history stores `caller.isSystem ? null : caller.userId`. The spec is amended to match.
2. **`users` has no name column**, so the correction label is `userEmail` from a left join on `users.email` (null when the user is gone or the write was a system write).
3. **Purchase fields on a non-TRADER file:** the 422 fires only for **non-null** purchase values. Explicit `null`s are accepted (the modal may send cleared fields). The role checked is `body.role ?? file.userRole`.
4. **Link-candidate `limit`:** integer ≥ 1, default 20, silently capped at 50.

## Review Focus

1. **Switching away from TRADER with purchase values in the same PATCH:** non-null purchase values → `422 PURCHASE_INCOTERM_TRADER_ONLY` and nothing changes; nulls → 200 and all four columns null. The CHECK is never what rejects the request. Test in Task 3.
2. **A PATCH that resends identical Incoterm values** emits no `file.incoterms_changed` and does not re-run `ensureFileSegments`. Test in Task 3.
3. **A search text containing `%` or `_`** is matched literally (escaped `LIKE … ESCAPE '\'`), not as a wildcard. Test in Task 6.
4. **A refused write** (403 non-owner, 409 lower trust, 422 validation) leaves no history row. Test in Task 5.
5. **History on a cancelled file** still returns 200 (reads use `loadFileForCaller`, not `loadWritableFile`). Test in Task 5.

---

## File Structure

| File | Change | Responsibility |
|---|---|---|
| `src/scm/engines/shipment-file.vocabulary.ts` | modify | `CORRECTION_FIELDS`, `TRADER_PARTIES` tuples |
| `src/db/schema/shipment-files.ts` | modify | purchase columns + CHECK, `purchaseArranges`, `fileMilestoneCorrections` |
| `drizzle/<timestamp>_shipment_file_phase_2/` | create | generated migration |
| `src/scm/engines/file-ownership.engine.ts` | modify | trader party, risk window, provider scope table |
| `src/modules/shipment-files/file-backfill.service.ts` | modify | `purchaseArranges` in `ensureFileSegments` |
| `src/modules/shipment-files/shipment-files.schemas.ts` | modify | purchase body fields, `isSystem`, candidates/history query schemas |
| `src/modules/shipment-files/shipment-files.service.ts` | modify | trader create/patch, events, aggregate, scope 422s |
| `src/modules/shipment-files/file-milestones.service.ts` | modify | history rows, `correctionCount`, history read, event union |
| `src/modules/shipment-files/file-link-ownership.ts` | modify | `linkTargetPredicate` per type |
| `src/modules/shipment-files/file-link-candidates.service.ts` | create | candidates search |
| `src/modules/shipment-files/shipment-files.routes.ts` | modify | two new GET routes |
| `src/db/seeds/shipment-files.seed.ts` | modify | `isSystem: true` |
| `packages/frontend/src/components/ShipmentFile/{types,hooks,lib}` | modify | types, hooks, helpers |
| `packages/frontend/src/components/ShipmentFile/Panel/{SegmentMilestones,PhaseStrip,Header}.tsx` | modify | scope controls, party labels, two Incoterms |
| `packages/frontend/src/components/ShipmentFile/Panel/ScopeControls.tsx` | create | toggle + override form |
| `packages/frontend/src/components/ShipmentFile/Panel/Links.tsx`, `Modal/LinkSearch.tsx` | create | links panel and search |
| `packages/frontend/src/components/ShipmentFile/Drawer/MilestoneHistory.tsx` | create | history drawer |
| `packages/frontend/src/components/ShipmentFile/Banner/MissingPurchaseIncoterm.tsx` | create | banner |
| `packages/frontend/src/components/ShipmentFile/Modal/RoleChange.tsx` | modify | sale/purchase fields, pre-fill |
| `packages/frontend/src/pages/ShipmentFileWorkspaceModule.tsx` | modify | mount banner, links panel |
| `packages/frontend/src/locales/{en,es,de,fr}.ts` | modify | new strings |
| `docs/adr/0091-role-aware-door-to-door-shipment-file.md`, `docs/README.md` | modify | phase 2 amendment |

---

### Task 1: Vocabulary, schema and migration

**Files:**
- Modify: `src/scm/engines/shipment-file.vocabulary.ts`, `src/db/schema/shipment-files.ts`
- Create: `drizzle/<timestamp>_shipment_file_phase_2/` (generated)
- Test: `tests/shipment-file-phase-2-migration.test.ts` (pattern: `tests/warehouse-owner-migration.test.ts`), `tests/shipment-file-vocabulary.test.ts`

**Interfaces:**
- Produces:
  - `CORRECTION_FIELDS = ["ACTUAL", "PLANNED"] as const`, `type CorrectionField`;
  - `TRADER_PARTIES = ["SUPPLIER", "TRADER", "CUSTOMER", "CONFLICT"] as const`, `type TraderParty`;
  - `shipmentFiles.purchaseIncotermRule | purchaseIncotermVersion | purchaseIncotermNamedPlace | purchaseNamedPlaceIsSellerPremises` (all nullable; the boolean is `integer(..., { mode: "boolean" })`);
  - `filePhaseSegments.purchaseArranges` (`text(..., { enum: FILE_PRINCIPALS })`, nullable);
  - `fileMilestoneCorrections` table and `type FileMilestoneCorrectionRow`.

- [ ] **Step 1: Write the failing tests**
  - Vocabulary test: `expect(CORRECTION_FIELDS).toEqual(["ACTUAL", "PLANNED"])`; `expect(TRADER_PARTIES).toEqual(["SUPPLIER", "TRADER", "CUSTOMER", "CONFLICT"])`.
  - Migration test `rejects purchase Incoterm on a non-trader file`: insert a `shipment_files` row with `id: "test_sfp2_seller"`, `userRole: "SELLER"`, `purchaseIncotermRule: "FOB"` → rejects with a message containing `shipment_files_purchase_incoterm_trader_only`.
  - `accepts purchase Incoterm on a trader file`: `userRole: "TRADER"`, `purchaseIncotermRule: "FOB"`, `purchaseIncotermVersion: "2020"` → inserted.
  - `cascades corrections with the milestone`: insert a correction for a test milestone, delete the file, `fileMilestoneCorrections` row is gone.
  - Cleanup with `deleteTestShipmentFiles(["test_sfp2_seller", "test_sfp2_trader", …])`.

- [ ] **Step 2: Run them to verify they fail**
  Run: `pnpm vitest run tests/shipment-file-vocabulary.test.ts tests/shipment-file-phase-2-migration.test.ts`
  Expected: FAIL (exports and columns missing).

- [ ] **Step 3: Add the tuples and the schema**
  - `fileMilestoneCorrections` (§6.5 table): `id` text PK (prefix `fmcor_`), `milestoneId` → `fileMilestones.id` `onDelete: "cascade"`, `fileId` → `shipmentFiles.id` `onDelete: "cascade"`, `field` enum `CORRECTION_FIELDS` not null, `previousAt`/`newAt` timestamp nullable, `previousSource` enum `MILESTONE_SOURCES` nullable, `previousTrustRank` integer nullable, `newSource` enum `MILESTONE_SOURCES` not null, `newTrustRank` integer not null, `reason` text nullable, `userId` text nullable **with no `.references()`** (ruling 1), `createdAt` timestamp not null. Index `file_milestone_corrections_milestone_created_idx` on (`milestone_id`, `created_at`).
  - CHECK on `shipmentFiles` with the exact name above.

- [ ] **Step 4: Generate and apply the migration**
  Run: `pnpm run db:generate` then `pnpm run db:migrate`
  Expected: one new folder under `drizzle/` whose `migration.sql` adds the 5 columns, the CHECK (SQLite table rebuild is acceptable if drizzle-kit emits one; check it copies every existing row), and the new table + index.

- [ ] **Step 5: Run the tests and the drift gate**
  Run: `pnpm vitest run tests/shipment-file-vocabulary.test.ts tests/shipment-file-phase-2-migration.test.ts tests/shipment-file-backfill.test.ts && node scripts/check-ddl-drift.mjs`
  Expected: PASS; drift check reports no drift.

- [ ] **Step 6: Commit** the vocabulary, schema, migration folder and tests: `feat(files): phase 2 schema for purchase Incoterm and corrections`.

---

### Task 2: Ownership engine — trader rule and provider scope

**Files:**
- Modify: `src/scm/engines/file-ownership.engine.ts`
- Test: `tests/file-ownership-engine.test.ts`

**Interfaces:**
- Consumes: `TraderParty`, `TRADER_PARTIES` (Task 1); `splitForRule` from `incoterm-segments.engine.ts`.
- Produces:
  - `traderParty(purchaseArranges: FilePrincipal | null, saleArranges: FilePrincipal | null): TraderParty | null`
  - `segmentParty(code: SegmentCode, purchaseArranges: FilePrincipal | null, saleArranges: FilePrincipal | null): TraderParty | null` — `COMMERCIAL_ORDER` → `"TRADER"` always (before the null check); every other code → `traderParty(...)`. `PRODUCTION` falls out as `SUPPLIER` because its purchase arranger is always SELLER.
  - `isInTraderRiskWindow(purchaseRisk: FilePrincipal | null, saleRisk: FilePrincipal | null): boolean` — `purchaseRisk === "BUYER" && saleRisk === "SELLER"`.
  - `SegmentInput` gains `purchaseArranges: FilePrincipal | null`; `SegmentOwnershipResult` gains `party: TraderParty | null` (null on non-trader files).
  - `computeOwnership` no longer throws for `TRADER`; `assertSupported` and `ROLE_NOT_YET_SUPPORTED` are deleted.
  - `canEditMilestone`: on `TRADER`, returns `segmentOwnership === "OWN"`; the provider `COMMERCIAL_ORDER` branch is removed.

- [ ] **Step 1: Write the failing tests** (build segments from `splitForRule(sale)` and `splitForRule(purchase)`; order of the nine expectations is `ORIGIN_LOADING, EXPORT_CLEARANCE, PRE_CARRIAGE, MAIN_CARRIAGE, CARGO_INSURANCE, DEST_UNLOADING, IMPORT_CLEARANCE, ON_CARRIAGE, FINAL_UNLOADING`)
  - `traderParty`: `("SELLER","SELLER")→"SUPPLIER"`, `("SELLER","BUYER")→"CONFLICT"`, `("BUYER","SELLER")→"TRADER"`, `("BUYER","BUYER")→"CUSTOMER"`, `(null,"SELLER")→null`, `("BUYER",null)→null`.
  - `trader FOB→DAP parties`: `SUPPLIER, SUPPLIER, SUPPLIER, TRADER, TRADER, TRADER, CUSTOMER, TRADER, CUSTOMER`; `COMMERCIAL_ORDER` party `TRADER`/ownership `OWN`; `PRODUCTION` `SUPPLIER`/`COUNTERPARTY`; every `TRADER` phase `OWN`, every other `COUNTERPARTY`.
  - `trader EXW→CIF parties`: `TRADER` ×5 then `CUSTOMER` ×4.
  - `trader DAP→FOB (clash)`: `SUPPLIER, SUPPLIER, SUPPLIER, CONFLICT, CONFLICT, CONFLICT, CUSTOMER, CONFLICT, CUSTOMER`; `CONFLICT` phases are `COUNTERPARTY`.
  - `trader with no purchase Incoterm`: every phase ownership `null` except `COMMERCIAL_ORDER` `OWN`.
  - Risk window via `isInTraderRiskWindow(purchaseSplit.risk, saleSplit.risk)` per code: FCA→DAP true exactly on `EXPORT_CLEARANCE, PRE_CARRIAGE, MAIN_CARRIAGE, CARGO_INSURANCE, DEST_UNLOADING, IMPORT_CLEARANCE, ON_CARRIAGE`; FOB→CIF on none; FOB→DAP on `MAIN_CARRIAGE, CARGO_INSURANCE, DEST_UNLOADING, IMPORT_CLEARANCE, ON_CARRIAGE`.
  - `canEditMilestone` for `TRADER`: true for `OWN`, false for `COUNTERPARTY` and `null`, whatever `ownerSide`.
  - Provider table (FORWARDER acting for BUYER on FOB): `EXPORT_CLEARANCE` with `inServiceScope: true` → `PROVIDER_SCOPE` (seller-arranged phase, decision 5); `MAIN_CARRIAGE` scope false → `OUT_OF_SCOPE`; `PRODUCTION` with `inServiceScope: true` → `OUT_OF_SCOPE`; any phase with `arranges: null` → `null`; `actingFor: null` + `inServiceScope: true` on `MAIN_CARRIAGE` → `PROVIDER_SCOPE`.
  - Update existing tests that expected `ROLE_NOT_YET_SUPPORTED` or the provider `COMMERCIAL_ORDER` edit; leave all SELLER/BUYER expectations unchanged.

- [ ] **Step 2: Run to verify failure**
  Run: `pnpm vitest run tests/file-ownership-engine.test.ts`
  Expected: FAIL (`traderParty` not exported; TRADER throws).

- [ ] **Step 3: Implement** the signatures above in `file-ownership.engine.ts`. `defaultServiceScope` is unchanged.

- [ ] **Step 4: Run to verify pass**
  Run: `pnpm vitest run tests/file-ownership-engine.test.ts tests/incoterm-segments-engine.test.ts && pnpm run type-check`
  Expected: PASS. Type-check errors in callers are expected only where `SegmentInput` now needs `purchaseArranges`; pass `null` there for now and leave a one-line note in the task report (Task 3 wires the real value).

- [ ] **Step 5: Commit**: `feat(files): trader party and provider scope in ownership engine`.

---

### Task 3: Trader on the server — segments, create, patch, events, aggregate

**Files:**
- Modify: `src/modules/shipment-files/file-backfill.service.ts`, `shipment-files.schemas.ts`, `shipment-files.service.ts`, `file-milestones.service.ts` (event union, `milestoneFlags`)
- Test: `tests/shipment-files-trader.test.ts` (new, service level), `src/modules/shipment-files/shipment-files.routes.test.ts`

**Interfaces:**
- Consumes: Task 2 engine functions; Task 1 columns.
- Produces:
  - `CreateFileBodySchema` and `PatchFileBodySchema` gain `purchaseIncotermRule: z.enum(INCOTERM_RULES).nullable().optional()`, `purchaseIncotermNamedPlace: z.string().max(200).nullable().optional()`, `purchaseNamedPlaceIsSellerPremises: z.boolean().nullable().optional()`.
  - `ensureFileSegments` writes `purchaseArranges` from `splitForRule(file.purchaseIncotermRule, { namedPlaceIsSellerPremises: file.purchaseNamedPlaceIsSellerPremises ?? false })` when `userRole === "TRADER"` and a purchase rule is set; otherwise null.
  - `type SegmentView = SegmentRow & { party: TraderParty | null; inTraderRiskWindow: boolean }`.
  - `FileAggregate` gains `purchaseRiskTransferPoint: SegmentCode | null`; `segments: SegmentView[]`.
  - `publishFileEvent` union gains `"file.incoterms_changed"`.

- [ ] **Step 1: Write the failing tests** (service tests call `createFile`/`patchFile`/`getFile` with a test caller on company `c-1`; ids `test_sfp2_*`)
  - `creates a trader file with both Incoterms`: role `TRADER`, sale `DAP` Madrid, purchase `FOB` Shanghai → `file.purchaseIncotermVersion === "2020"`; segments' `party` match the FOB→DAP list of Task 2; `purchaseRiskTransferPoint === "MAIN_CARRIAGE"`; the outbox `file.created` payload contains `purchaseIncotermRule: "FOB"`.
  - `refuses purchase Incoterm on a seller file`: role `SELLER` + `purchaseIncotermRule: "FOB"` → `FileDomainError` `PURCHASE_INCOTERM_TRADER_ONLY` 422.
  - `accepts explicit null purchase fields on a seller file` (ruling 3) → 201.
  - `switch SELLER → TRADER → FORWARDER clears purchase`: after the last patch (with `actingFor: "BUYER"`) all four purchase columns and every `purchaseArranges` are null, and `actingFor === "BUYER"`.
  - Review Focus 1: patch a TRADER file with `{ role: "SELLER", purchaseIncotermRule: "FOB" }` → 422 and the row is unchanged; with `{ role: "SELLER", purchaseIncotermRule: null }` → 200 and columns null.
  - `emits file.incoterms_changed on a purchase change` with `previous.purchase.rule === "FOB"` and `next.purchase.rule === "EXW"`.
  - Review Focus 2: resending the same sale and purchase values emits no `file.incoterms_changed` (count outbox rows for the file before/after).
  - `trader file has null actingFor`: create `TRADER` with `actingFor: "BUYER"` → stored `actingFor === null`.
  - `trader can edit a TRADER phase and not a SUPPLIER phase`: on FOB→DAP, `addMilestone` on `MAIN_CARRIAGE` with planned dates succeeds; `patchMilestone` planned date on an `ORIGIN_LOADING` milestone → `403 FILE_SEGMENT_NOT_OWNED`; reporting an actual on `ORIGIN_LOADING` succeeds with counterparty trust 10.
  - Route test: `POST /api/files` with `role: "TRADER"` returns 201 (no more 422).

- [ ] **Step 2: Run to verify failure**
  Run: `pnpm vitest run tests/shipment-files-trader.test.ts src/modules/shipment-files/shipment-files.routes.test.ts`
  Expected: FAIL (`ROLE_NOT_YET_SUPPORTED`).

- [ ] **Step 3: Implement**
  - Remove both TRADER refusals (`createFile`, `patchFile`) and the TRADER refusal in `milestoneFlags`. `isProviderRole` returns false for `SELLER`, `BUYER` and `TRADER`.
  - A helper `assertPurchaseAllowed(role: FileUserRole, body)` throws 422 when `role !== "TRADER"` and any purchase field is non-null.
  - On patch, a resulting role other than `TRADER` writes all four purchase columns as null in the same update; a set rule writes version `"2020"`, a null rule writes version null.
  - "Incoterms changed" compares rule, version and named place of both contracts before and after; when true, re-run `ensureFileSegments`, `emitOwnershipChange("file_updated")` (existing) and publish `file.incoterms_changed`.
  - `loadAggregate` computes both splits once and maps per code: `party = file.userRole === "TRADER" ? segmentParty(code, seg.purchaseArranges, seg.overrideArranges ?? seg.arranges) : null`; `inTraderRiskWindow = file.userRole === "TRADER" && isInTraderRiskWindow(purchaseRisk, saleRisk)`.
  - The backfill never sets a purchase rule.

- [ ] **Step 4: Run to verify pass**
  Run: `pnpm vitest run tests/shipment-files-trader.test.ts tests/shipment-files-service.test.ts tests/shipment-files-review-fixes.test.ts tests/shipment-file-backfill.test.ts src/modules/shipment-files/shipment-files.routes.test.ts && pnpm run type-check`
  Expected: PASS.

- [ ] **Step 5: Commit**: `feat(files): trader files with purchase and sale Incoterms`.

---

### Task 4: Service-scope rules in `patchSegment`

**Files:**
- Modify: `src/modules/shipment-files/shipment-files.service.ts` (`patchSegment`)
- Test: `tests/shipment-files-scope.test.ts` (new)

**Interfaces:**
- Consumes: provider table from Task 2 (`NON_SCOPE_SEGMENTS` exported from the engine).
- Produces: `patchSegment` throws `SERVICE_SCOPE_PROVIDER_ONLY` (422) when `inServiceScope` is sent on a `SELLER`/`BUYER`/`TRADER` file, checked first; then `SEGMENT_NOT_SCOPABLE` (422) when `inServiceScope` is sent for a code in `NON_SCOPE_SEGMENTS`. The override path is unchanged and open to all roles.

- [ ] **Step 1: Write the failing tests**
  - `seller cannot toggle scope` → 422 `SERVICE_SCOPE_PROVIDER_ONLY`.
  - `seller can override arranges with a reason` → 200; without a reason → 422 `OVERRIDE_REASON_REQUIRED`.
  - `forwarder cannot scope PRODUCTION` → 422 `SEGMENT_NOT_SCOPABLE`.
  - `buyer's forwarder on FOB scopes EXPORT_CLEARANCE`: segment ownership becomes `PROVIDER_SCOPE`; `addMilestone` there succeeds and the milestone's `sourceTrustRank === 60`.
  - `scope off makes milestones read-only, on restores editing`: `getFile` milestones on that segment have `editable: false`, then `true`.
  - `role or principal change resets the extra phase`: after scoping `EXPORT_CLEARANCE` on the buyer's forwarder file, patch `role: "CUSTOMS_BROKER"` (still `actingFor: "BUYER"`) → `EXPORT_CLEARANCE.inServiceScope === false` (the default for a buyer principal on FOB).

- [ ] **Step 2: Run to verify failure**
  Run: `pnpm vitest run tests/shipment-files-scope.test.ts`
  Expected: FAIL on the 422 cases.

- [ ] **Step 3: Implement** the two checks.

- [ ] **Step 4: Run to verify pass**
  Run: `pnpm vitest run tests/shipment-files-scope.test.ts tests/shipment-files-service.test.ts`
  Expected: PASS.

- [ ] **Step 5: Commit**: `feat(files): provider-only service scope on any scopable phase`.

---

### Task 5: Corrections history

**Files:**
- Modify: `src/modules/shipment-files/file-milestones.service.ts`, `shipment-files.schemas.ts`, `shipment-files.routes.ts`, `src/db/seeds/shipment-files.seed.ts`
- Test: `tests/shipment-files-history.test.ts` (new), `src/modules/shipment-files/shipment-files.routes.test.ts`, `tests/shipment-files-seed.test.ts`

**Interfaces:**
- Consumes: `fileMilestoneCorrections` (Task 1).
- Produces:
  - `FileCaller.isSystem?: boolean`; `SEED_CALLER.isSystem = true`.
  - `MilestoneView` gains `correctionCount: number` (one grouped count query per aggregate, not per milestone).
  - `getMilestoneHistory(fileId: string, milestoneId: string, caller: FileCaller): Promise<{ corrections: CorrectionView[]; estimates: EstimateRow[] }>` where `CorrectionView = FileMilestoneCorrectionRow & { userEmail: string | null }`; both lists ordered by `createdAt` desc (ties by id desc).
  - Route `GET /:id/milestones/:milestoneId/history` (summary "Milestone corrections and estimates history").

- [ ] **Step 0: Confirm the single writer.** Run `grep -rn "fileMilestones" src --include=*.ts | grep -n "update\|insert"` and confirm the only date updates outside `ensureTemplateMilestones` go through `writeMilestone`. Record the result in the task report; route any other writer through `writeMilestone`.

- [ ] **Step 1: Write the failing tests**
  - `first report writes no history`: actual set from null → 0 rows.
  - `correction writes one ACTUAL row`: owner corrects with `correctionReason: " wrong day "` → 1 row, `field: "ACTUAL"`, `previousAt`/`newAt` set, `previousTrustRank`/`newTrustRank` filled, `reason === "wrong day"`, `userId === caller.userId`.
  - `clear writes one row` with `newAt === null`.
  - `planned change writes one PLANNED row`; a planned set from null writes none.
  - `same value writes nothing`.
  - Review Focus 4: a counterparty write refused with 403, a lower-trust overwrite refused with 409 and a 422 body each leave 0 rows.
  - `system write stores null user`: caller with `isSystem: true` → `userId === null`.
  - `history newest first`: two corrections → `corrections[0].createdAt >= corrections[1].createdAt`; estimates included.
  - `history of another file's milestone` → 404 `NOT_FOUND`.
  - Review Focus 5: cancel the file, history still 200.
  - `correctionCount` on `getFile` equals the number of rows.
  - Route test: `GET /api/files/test_x/milestones/test_m/history` returns 200 with `corrections` and `estimates` arrays.
  - Seed test stays green after re-seeding (seed overwrite rows have `userId === null`).

- [ ] **Step 2: Run to verify failure**
  Run: `pnpm vitest run tests/shipment-files-history.test.ts`
  Expected: FAIL.

- [ ] **Step 3: Implement** — insert history rows in `writeMilestone` after every check passes and inside the same transaction as the update; left join `users` on `users.id = corrections.user_id` for `userEmail`.

- [ ] **Step 4: Run to verify pass**
  Run: `pnpm vitest run tests/shipment-files-history.test.ts tests/shipment-files-seed.test.ts tests/shipment-files-service.test.ts src/modules/shipment-files/shipment-files.routes.test.ts && pnpm run type-check`
  Expected: PASS.

- [ ] **Step 5: Commit**: `feat(files): milestone corrections history`.

---

### Task 6: Shared link predicates and the candidates search

**Files:**
- Modify: `src/modules/shipment-files/file-link-ownership.ts`, `shipment-files.schemas.ts`, `shipment-files.routes.ts`
- Create: `src/modules/shipment-files/file-link-candidates.service.ts`
- Test: `tests/shipment-files-link-candidates.test.ts` (new); existing link tests in `tests/shipment-files-review-fixes.test.ts` and `tests/shipment-files-service.test.ts` stay green.

**Interfaces:**
- Produces:
  - `type LinkTargetType = Exclude<FileLinkRole, "PRIMARY_SHIPMENT" | "HOUSE_SHIPMENT"> | "SHIPMENT"` (both shipment roles share the shipment predicate).
  - `linkTargetPredicate(type: LinkTargetType, fileCompanyId: string, isSuperAdmin: boolean): LinkTargetQuery | null` — a per-type descriptor (source table or join, id and label columns, ownership `where`) carrying the ownership rules of §6.6 (road consignment joins `shipments`). AWB returns `null` (denied) unless `isSuperAdmin`, then a descriptor with no ownership filter. The exact shape of `LinkTargetQuery` is the implementer's call, as long as both callers use it.
  - `assertLinkTargetsOwned` rewritten on top of `linkTargetPredicate` (same signature, same `404 NOT_FOUND` on a foreign target).
  - `LinkCandidatesQuerySchema`: `type` enum (FILE_LINK_ROLES minus `PRIMARY_SHIPMENT`), `q` optional trimmed string max 100, `limit` coerced int ≥ 1 default 20 (capped at 50 in the service, ruling 4).
  - `listLinkCandidates(fileId: string, query: LinkCandidatesQuery, caller: FileCaller): Promise<{ items: { id: string; label: string; sublabel: string | null; alreadyLinked: boolean }[] }>`.
  - Route `GET /:id/link-candidates` (summary "Search records that can be linked to a shipment file").

- [ ] **Step 1: Run the existing link tests first** to pin current behaviour: `pnpm vitest run tests/shipment-files-review-fixes.test.ts tests/shipment-files-service.test.ts` — Expected: PASS.

- [ ] **Step 2: Write the failing tests** (two companies: `c-1` and a `test_sfp2_co_b` company created in `beforeAll`; a record of each type per company where the schema allows)
  - `tenant isolation`: for each type, candidates on a `c-1` file never include company B's record.
  - `every candidate can be linked`: for each type, `addLink` with the first candidate succeeds.
  - `AWB is operator-only`: tenant caller → `403 LINK_TYPE_OPERATOR_ONLY`; super admin → 200.
  - `alreadyLinked`: link a booking, search bookings → that item has `alreadyLinked: true`.
  - `another file's primary shipment is a house candidate`: a `c-1` shipment that is the primary of a second test file appears in `type: "HOUSE_SHIPMENT"` results and `addLink` as `HOUSE_SHIPMENT` succeeds.
  - `empty q returns the most recent`: at most `limit` items.
  - Review Focus 3: two `c-1` bookings with references `SFP2T%REF` and `SFP2TXREF`; `q: "T%R"` returns only `SFP2T%REF`.
  - `limit 500 is capped at 50`.
  - `PRIMARY_SHIPMENT type is rejected` → 400.

- [ ] **Step 3: Run to verify failure**
  Run: `pnpm vitest run tests/shipment-files-link-candidates.test.ts`
  Expected: FAIL.

- [ ] **Step 4: Refactor `assertLinkTargetsOwned`** onto `linkTargetPredicate`, then rerun Step 1's command — Expected: PASS before going on.

- [ ] **Step 5: Implement `listLinkCandidates`** — case-insensitive contains with `LIKE ? ESCAPE '\'` after escaping `\`, `%` and `_`; order by `created_at` desc where the table has it (else id desc); `alreadyLinked` from one query on `file_links` for the file. `sublabel` per type is the builder's call (§8).

- [ ] **Step 6: Run to verify pass**
  Run: `pnpm vitest run tests/shipment-files-link-candidates.test.ts tests/shipment-files-review-fixes.test.ts tests/shipment-files-service.test.ts src/modules/shipment-files/shipment-files.routes.test.ts && pnpm run type-check`
  Expected: PASS.

- [ ] **Step 7: Commit**: `feat(files): shared link ownership predicates and candidates search`.

---

### Task 7: Frontend types, hooks and helpers

**Files:**
- Modify: `packages/frontend/src/components/ShipmentFile/types/index.ts`, `hooks/useShipmentFile.ts`, `hooks/index.ts`, `lib/index.ts`
- Create: `lib/party.ts`, `lib/history.ts`
- Test: `lib/__tests__/party.test.ts`, `lib/__tests__/history.test.ts`, `lib/__tests__/roles.test.ts`

**Interfaces:**
- Consumes: server shapes from Tasks 3, 5, 6.
- Produces:
  - Types: `TraderParty`; `ShipmentFileRow` purchase fields; `FileSegment.party`, `FileSegment.inTraderRiskWindow`, `FileSegment.purchaseArranges`; `FileMilestone.correctionCount`; `FileAggregate.purchaseRiskTransferPoint`; `PatchFileInput` purchase fields; `MilestoneCorrection`, `MilestoneHistory`, `LinkCandidate`.
  - Hooks: `useMilestoneHistory(fileId, milestoneId | null)` (key `["/api/files", fileId, "history", milestoneId]`, disabled when null); `useLinkCandidates(fileId, type, q)`; `useAddLink(fileId)`; `useRemoveLink(fileId)` — mutations invalidate `["/api/files", fileId]`.
  - Lib: `partyTone(party: TraderParty | null): "own" | "counterparty" | "unknown"`; `partyLabelKey(party): string` (`shipmentFile.party.<lower>`); `isProviderRole` excludes `TRADER`; `prefillContracts(previousRole, file): { sale: ContractFields; purchase: ContractFields }` (§6.3 pre-fill: BUYER → purchase, SELLER or provider → sale); `mergeHistory(history): HistoryEntry[]` interleaving corrections and estimates newest first.

- [ ] **Step 1: Write the failing tests**
  - `partyTone("TRADER") === "own"`; `SUPPLIER`/`CUSTOMER`/`CONFLICT` → `"counterparty"`; `null` → `"unknown"`.
  - `isProviderRole("TRADER") === false`.
  - `prefillContracts("BUYER", file with FOB Shanghai)` → `purchase.rule === "FOB"`, `sale.rule === null`; from `"SELLER"` or `"FORWARDER"` → `sale.rule === "FOB"`, `purchase.rule === null`.
  - `mergeHistory` returns entries sorted by date desc with a `kind` of `"correction"` or `"estimate"`.

- [ ] **Step 2: Run to verify failure**
  Run: `pnpm --filter @atlas/frontend exec vitest run src/components/ShipmentFile/lib`
  Expected: FAIL.

- [ ] **Step 3: Implement** types, hooks and helpers.

- [ ] **Step 4: Run to verify pass**
  Run: `pnpm --filter @atlas/frontend exec vitest run src/components/ShipmentFile/lib && pnpm run type-check`
  Expected: PASS.

- [ ] **Step 5: Commit**: `feat(files-ui): phase 2 types, hooks and helpers`.

---

### Task 8: Scope and override controls

**Files:**
- Create: `packages/frontend/src/components/ShipmentFile/Panel/ScopeControls.tsx`
- Modify: `Panel/SegmentMilestones.tsx`, `Panel/index.ts`, `Panel/PhaseStrip.tsx` (override marker), `locales/{en,es,de,fr}.ts`

**Interfaces:**
- Consumes: `usePatchSegment`, `isProviderRole`, `FileSegment`.
- Produces: `<ScopeControls file={ShipmentFileRow} segment={FileSegment} />`, rendered above the milestone list for codes other than `COMMERCIAL_ORDER`/`PRODUCTION`.

- [ ] **Step 1: Implement** per §6.4: the "In my service" switch (provider files only) with the "for the seller/buyer" note when in scope and the effective arranger ≠ `actingFor`; the "Change who arranges this phase" form (SELLER/BUYER + required reason) on every role; "Reset to Incoterm" sends `overrideArranges: null`; the strip shows "manual override" with the reason as tooltip; server errors inline with the workspace's existing error pattern. Keys under `shipmentFile.scope.*` in all four locales.
- [ ] **Step 2: Verify**
  Run: `pnpm run type-check && pnpm run lint && pnpm run audit:innerhtml && pnpm --filter @atlas/frontend exec vitest run src/components/ShipmentFile`
  Expected: all exit 0.
- [ ] **Step 3: Commit**: `feat(files-ui): service scope and override controls`.

---

### Task 9: Trader UI

**Files:**
- Create: `packages/frontend/src/components/ShipmentFile/Banner/MissingPurchaseIncoterm.tsx`
- Modify: `Modal/RoleChange.tsx`, `Panel/Header.tsx`, `Panel/PhaseStrip.tsx`, `Banner/index.ts`, `pages/ShipmentFileWorkspaceModule.tsx`, `locales/{en,es,de,fr}.ts`

**Interfaces:**
- Consumes: `prefillContracts`, `partyTone`, `partyLabelKey`, `usePatchFile`.

- [ ] **Step 1: Implement** per §6.7:
  - RoleChange: when `TRADER` is picked, show "Sale Incoterm (you → customer)" and "Purchase Incoterm (supplier → you)", each with rule, named place and "named place is the seller's premises"; pre-fill with `prefillContracts`; leaving TRADER sends the purchase fields as `null`.
  - Header on trader files: "Buy {purchaseRule} {purchasePlace} · Sell {saleRule} {salePlace}" (placeholders omitted when empty).
  - PhaseStrip on trader files: party label (Supplier / You / Customer) with `partyTone`; `CONFLICT` shows a warning icon with an accessible tooltip (`shipmentFile.party.conflictHint`); `inTraderRiskWindow` shows a "Your risk" badge next to the existing risk badge.
  - Banner on trader files with no purchase rule, with a button that opens RoleChange.
- [ ] **Step 2: Verify**
  Run: `pnpm run type-check && pnpm run lint && pnpm run audit:innerhtml && pnpm run check:file-sizes`
  Expected: all exit 0; the workspace page stays under 700 lines.
- [ ] **Step 3: Commit**: `feat(files-ui): trader Incoterms, parties and risk window`.

---

### Task 10: History drawer and badge

**Files:**
- Create: `packages/frontend/src/components/ShipmentFile/Drawer/MilestoneHistory.tsx`, `Drawer/index.ts`
- Modify: `Panel/SegmentMilestones.tsx`, `ShipmentFile/index.ts`, `locales/{en,es,de,fr}.ts`

- [ ] **Step 1: Implement** per §6.5 UI: a "Corrected manually" badge when `sourceTrustRank === 100`; a history button with `correctionCount` when > 0; the drawer lists `mergeHistory` entries (when, who = `userEmail` or "System", old → new, source, reason). The drawer is a focus-trapped dialog closed by Escape and a close button.
- [ ] **Step 2: Verify**
  Run: `pnpm run type-check && pnpm run lint && pnpm run audit:innerhtml`
  Expected: exit 0.
- [ ] **Step 3: Commit**: `feat(files-ui): milestone history drawer`.

---

### Task 11: Links panel and search

**Files:**
- Create: `packages/frontend/src/components/ShipmentFile/Panel/Links.tsx`, `Modal/LinkSearch.tsx`
- Modify: `Panel/index.ts`, `Modal/index.ts`, `pages/ShipmentFileWorkspaceModule.tsx`, `locales/{en,es,de,fr}.ts`

- [ ] **Step 1: Implement** per §6.6: links grouped by role in the order of `FILE_LINK_ROLES`; each row opens the record via `OpenFileLink`; remove button on every link but the primary, with an in-app confirmation (no browser dialog); the "Link" button opens `LinkSearch` with a type selector (no `PRIMARY_SHIPMENT`) and a debounced text box; already-linked results disabled with "already linked"; a `403 LINK_TYPE_OPERATOR_ONLY` shows "Only operator staff can link air waybills"; `409 SHIPMENT_ALREADY_PRIMARY` shows inline.
- [ ] **Step 2: Verify**
  Run: `pnpm run type-check && pnpm run lint && pnpm run audit:innerhtml && pnpm run check:file-sizes`
  Expected: exit 0.
- [ ] **Step 3: Commit**: `feat(files-ui): links panel with tenant-safe search`.

---

### Task 12: ADR amendment and full verification

**Files:**
- Modify: `docs/adr/0091-role-aware-door-to-door-shipment-file.md` (new section "Amendment: phase 2"), `docs/README.md` (index the phase 2 spec and plan if not already listed)

- [ ] **Step 1: Write the amendment** per §6.8: trader rule and parties, purchase columns and CHECK, provider scope table, corrections table (no FK on `user_id`, ruling 1), shared link predicates, new event and error codes.
- [ ] **Step 2: Run the full gates**
  Run: `pnpm run type-check && pnpm run lint && node scripts/check-ddl-drift.mjs && pnpm run audit:innerhtml && pnpm run check:file-sizes && pnpm run audit:links && pnpm run build && pnpm run test`
  Expected: every command exits 0. If the E2E fixtures allow it without new seed data, add one Playwright check that the links panel and history drawer open; otherwise note in the report that the existing route smoke covers the workspace.
- [ ] **Step 3: Commit**: `docs(adr): record shipment file phase 2 in ADR 0091`.
