# Shipment File — Phase 1 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship the role-aware door-to-door shipment file (`/api/files`, `/files`), where each tenant company owns one file per trade. The user's role and the Incoterm rule decide which of the 11 phase segments the user can edit.

**Architecture:**
- Three pure engines in `src/scm/engines/` (no DB, no Fastify) compute three things:
  - the Incoterm split per segment;
  - who owns each segment for the user's role;
  - the operational status derived from milestones.
- A new module `src/modules/shipment-files/` persists five new tables and federates existing records through `file_links`. It also emits outbox events.
- Existing shipments are backfilled by the migration SQL plus an idempotent `ensureFilesForShipments()`.
- The React workspace reads one aggregate endpoint.

**Tech Stack:**
- Backend: Fastify v5, Drizzle `1.0.0-rc.5` on SQLite WAL, Zod.
- Frontend: React 19 + TanStack Query (`useApiQuery`/`useApiMutation`), Tailwind v4.
- Tests: Vitest; Playwright with `@axe-core/playwright`.

**Spec:** [`docs/superpowers/specs/2026-12-17-shipment-file-design.md`](../specs/2026-12-17-shipment-file-design.md) and [ADR 0091](../../adr/0091-role-aware-door-to-door-shipment-file.md). Read both before starting any task. Each section reference below, such as "§6.7", points into the spec.

## Global Constraints

### Repo rules (AGENTS.md)
- **Tooling:** run tools with `pnpm exec <tool>` or `pnpm run <script>`. Never use `npx`.
- **Language and headers:**
  - All code, comments and docs are in English.
  - Every new `.ts`, `.tsx` and `.mjs` file starts with a JSDoc header (`@file`, `@description`, `@module`, `@see docs/adr/0091-role-aware-door-to-door-shipment-file.md`).
  - Long files use `// ==== N. SECTION ====` banners.
- **Column types:**
  - Timestamp columns take `Date` objects, never ISO strings.
  - `{ mode: "json" }` columns take raw objects, never `JSON.stringify`.
- **Validation:** no `z.any()` anywhere in `src/`, not even in comments. Use `z.record(z.string(), z.unknown())` instead.
- **OpenAPI:** every route has `schema: { tags: ["Shipment Files"], summary, response: { 200|201: OPENAPI_FLEXIBLE_OBJECT_SCHEMA, ...buildErrorResponses([400,401,403,404,409,422,500]) } }`.
- **Engines:** engines never import `drizzle-orm`, `@libsql/client`, `fastify`, `better-sqlite3` or `fs`. ESLint enforces this.
- **Outbox:** `outboxBus.publish` receives a full `SecurityActorContext` built from `DEFAULT_OPERATOR_ACTOR` plus the caller. See `clearance-handlers.ts:354`.
- **Seeds:**
  - Seeds upsert with `.onConflictDoUpdate()`.
  - The defensive parent rows `c-1` and `sh_demo_01` use `.onConflictDoNothing()`.
  - Seeds never touch `admin_user_id`.
- **Tests:**
  - Tests use the `test_*` id prefix.
  - Each test file deletes only the rows it created in `afterAll()`.
  - Never wipe a whole table.
- **Migrations:**
  - Migrations are folder-based and generated with `pnpm run db:generate`.
  - Hand-written backfill SQL is appended to the generated `migration.sql` after a `--> statement-breakpoint`.
  - Never use `drizzle-kit push`.
- **Frontend:**
  - No `dangerouslySetInnerHTML`.
  - Component names are DRY. Write `ShipmentFile/Panel/PhaseStrip.tsx`, not `ShipmentFilePhaseStrip.tsx`.
  - Each component folder has a barrel `index.ts`.
  - Pages stay under 700 lines; the hard limit is 1000.
- **Git:** stage by explicit path. Run `pnpm run audit:leaks:staged` before every commit, and it must exit 0.

### Fixed values from the spec
- **Segment codes, in this order:** `COMMERCIAL_ORDER, PRODUCTION, ORIGIN_LOADING, EXPORT_CLEARANCE, PRE_CARRIAGE, MAIN_CARRIAGE, CARGO_INSURANCE, DEST_UNLOADING, IMPORT_CLEARANCE, ON_CARRIAGE, FINAL_UNLOADING`.
- **Roles:** `SELLER, BUYER, TRADER, FORWARDER, CUSTOMS_BROKER, CARRIER, WAREHOUSE`. `TRADER` returns `422 ROLE_NOT_YET_SUPPORTED`.
- **Status chain (§6.5):** `DRAFT → ORDERED → PLANNED → CARGO_READY → HANDED_OVER → EXPORT_CLEARED → IN_TRANSIT → ARRIVED → IMPORT_CLEARED → RELEASED → DELIVERED → EQUIPMENT_RETURNED → OPS_COMPLETE`, plus `CANCELLED`.
- **Trust ranks (§6.7):**

  | Source | Rank |
  |---|---|
  | Correction | 100 |
  | `AEAT` | 90 |
  | `DCSA`/`IATA` | 80 |
  | `PCS` | 75 |
  | `EDI` | 70 |
  | Owner `MANUAL` | 60 |
  | `SYSTEM` | 50 |
  | `IMPORT` | 40 |
  | Counterparty `MANUAL` | 10 |

- **Error codes (§6.7):** `ROLE_NOT_YET_SUPPORTED`, `ACTING_FOR_REQUIRED`, `FILE_CANCELLED`, `OVERRIDE_REASON_REQUIRED`, `FILE_SEGMENT_NOT_OWNED`, `LOWER_TRUST_SOURCE`, `CORRECTION_REASON_REQUIRED`, `SHIPMENT_ALREADY_PRIMARY`, `FILE_ALREADY_HANDED_OVER`.
- **Seed file:** `file_demo_01` / `FILE-2026-00001`. It is linked as `PRIMARY_SHIPMENT` to `sh_demo_01`, with `FORWARDER` acting for `BUYER` on `FOB`.

### Deviations from the spec (decided in this plan; flagged to the product owner)
1. **`file_milestones.scope_ref_id`:**
   - It is `text NOT NULL DEFAULT ''`, not nullable.
   - A new column `occurrence integer NOT NULL DEFAULT 0` is added, so that the unique index `(file_id, scope_type, scope_ref_id, code, occurrence)` works. SQLite treats NULLs as distinct in unique indexes.
   - `TRANSHIPPED` uses `occurrence` 0, 1, 2 and so on.
2. **`riskTransferPoint` for CPT/CIP is `PRE_CARRIAGE`** (risk passes on handover to the first carrier, per ICC A2). The spec's Appendix B says "C rules → MAIN_CARRIAGE". CFR/CIF stay `MAIN_CARRIAGE`.

## Review Focus

1. **A legacy shipment whose `incoterm` text is free-form** (`"FOB Shanghai"`, `"fob"`, `"DAT"`, `""`, `null`):
   - The backfill must still create a file.
   - `incoterm_rule` is the parsed rule, or `null`; `DAT` maps to `DPU`.
   - Segments 3–11 are left unowned.
   - The API must not return a 500.
   - Tests: Task 1 (`incotermFromLegacy`) and Task 6 (backfill).
2. **The same milestone reported twice:** if the later source has lower trust, the existing `actualAt` stays, the attempt returns `409 LOWER_TRUST_SOURCE`, and a lower-trust `estimatedAt` still appends to the history. Test: Task 7.
3. **The Incoterm changes after milestones exist:**
   - Every milestone stays in place.
   - A segment that turns into `COUNTERPARTY` becomes read-only, so a later PATCH returns `403 FILE_SEGMENT_NOT_OWNED`.
   - Exactly one `file.ownership_changed` event is emitted.
   - Test: Task 7.
4. **Cross-tenant access:**
   - Another company's `GET/PATCH /api/files/:id` returns 404.
   - Linking a shipment that belongs to another company is rejected.
   - Test: Task 8.
5. **`ensureFilesForShipments()` runs twice** (once at startup and once lazily). It creates no duplicate files, segments or file numbers, and `FILE-YYYY-NNNNN` stays dense per company. Test: Task 6.

---

## File Structure

| Path | Responsibility |
|---|---|
| `src/scm/engines/shipment-file.vocabulary.ts` | Enum tuples (roles, modes, rules, segment codes, ownership, statuses, sources, scope types, link roles, milestone codes); `primaryModeFromServiceType`; `incotermFromLegacy` |
| `src/db/schema/shipment-files.ts` | 5 tables + `companies.default_file_role` lives in `core/entities.ts` |
| `drizzle/<ts>_adr_0091_shipment_files/migration.sql` | Generated DDL + appended backfill |
| `src/scm/engines/incoterm-segments.engine.ts` | Rule → per-segment arranges/pays/risk + transfer points |
| `src/scm/engines/file-ownership.engine.ts` | Role × acting-for × split → ownership per segment; milestone-level ownership for COMMERCIAL_ORDER |
| `src/scm/engines/file-status.engine.ts` | `deriveOpsStatus`, `trustRankFor`, `canOverwriteActual` |
| `src/scm/engines/file-milestone-templates.ts` | Template milestones per segment/mode/rule |
| `src/modules/shipment-files/file-backfill.service.ts` | `ensureFilesForShipments`, `ensureFileSegments`, `fileIdForShipment`, `nextFileNumber` |
| `src/modules/shipment-files/shipment-files.service.ts` | Create/read/list/patch/segment patch/links/cancel + outbox |
| `src/modules/shipment-files/file-milestones.service.ts` | Add/patch milestones, estimate history, status recompute |
| `src/modules/shipment-files/shipment-files.schemas.ts` | Zod bodies + error-code constants |
| `src/modules/shipment-files/shipment-files.routes.ts` | Fastify routes under `/api/files` |
| `src/db/seeds/shipment-files.seed.ts` | `seedShipmentFiles()` |
| `packages/frontend/src/components/ShipmentFile/**` | types, hooks, panels, banners, modals, barrel |
| `packages/frontend/src/pages/ShipmentFilesModule.tsx`, `ShipmentFileWorkspaceModule.tsx` | List + workspace pages |

---

### Task 1: Vocabulary, schema, migration and backfill SQL

**Files:**
- Create: `src/scm/engines/shipment-file.vocabulary.ts`, `src/db/schema/shipment-files.ts`, `drizzle/<generated>_adr_0091_shipment_files/` (generated)
- Modify: `src/db/schema/core/entities.ts` (add `defaultFileRole`), `src/db/schema/index.ts` (add `export * from "./shipment-files.js";`), `tests/db-reproducibility-and-integrity.test.ts:76` (`307` → `312`)
- Test: `tests/shipment-file-vocabulary.test.ts`

**Interfaces:**
- Produces (vocabulary):
  - tuples, each `as const`, with a type of the same name in PascalCase: `FILE_USER_ROLES`, `FILE_PRINCIPALS` (`SELLER`, `BUYER`), `FILE_PRIMARY_MODES`, `INCOTERM_RULES` (the 11 rules), `SEGMENT_CODES` (in the order given above), `SEGMENT_OWNERSHIPS`, `FILE_OPS_STATUSES`, `FILE_FINANCIAL_STATUSES` (`OPEN`), `MILESTONE_SCOPE_TYPES`, `MILESTONE_OWNER_SIDES`, `MILESTONE_SOURCES`, `FILE_LINK_ROLES`, `MILESTONE_CODES` (the 45 codes of Appendix B);
  - `primaryModeFromServiceType(serviceType: string | null): FilePrimaryMode`;
  - `incotermFromLegacy(raw: string | null): IncotermRule | null`.
- Produces (schema exports): `shipmentFiles`, `filePhaseSegments`, `fileMilestones`, `fileMilestoneEstimates`, `fileLinks`.

- [ ] **Step 1: Write the failing vocabulary tests.**
  - `incotermFromLegacy`:

    | Input | Expected |
    |---|---|
    | `"FOB"` | `"FOB"` |
    | `"fob"` | `"FOB"` |
    | `"FOB Shanghai"` | `"FOB"` |
    | `" cif "` | `"CIF"` |
    | `"DAT"` | `"DPU"` |
    | `"XYZ"` | `null` |
    | `""` | `null` |
    | `null` | `null` |

    Parse the first whitespace-split token. Do not use a regex with optional groups (ReDoS rule).
  - `primaryModeFromServiceType`:
    - `"FCL"` → `SEA_FCL`
    - `"LCL"` → `SEA_LCL`
    - `"AIR"` → `AIR`
    - `"FTL"` and `"LTL"` → `ROAD`
    - `"RAIL"` → `RAIL`
    - anything else, or `null` → `MULTIMODAL`

    Before fixing these mappings, read the distinct `service_type` values with `SELECT DISTINCT service_type FROM shipments` against `data/dev.db` (read-only).
  - `SEGMENT_CODES.length === 11` and `MILESTONE_CODES.length === 45`.
- [ ] **Step 2: Run the test.** Command: `pnpm vitest run tests/shipment-file-vocabulary.test.ts`. Expected: FAIL (module not found).
- [ ] **Step 3: Implement the vocabulary.** Then write `src/db/schema/shipment-files.ts` from §6.1–6.4 with these points:
  - every table spreads `...commonAuditFields`;
  - `segments`: unique index `(file_id, segment_code)`, and `ownership` is nullable;
  - `milestones`:
    - unique index `(file_id, scope_type, scope_ref_id, code, occurrence)`; `scope_ref_id` is `text NOT NULL DEFAULT ''` (deviation 1);
    - index `(file_id, segment_id)`;
    - `segment_id` FK uses `onDelete: "cascade"`;
  - `estimates`: FK → milestone with cascade;
  - `shipment_files`: unique `(company_id, file_number)` and index `(company_id, ops_status)`;
  - `links`:
    - nullable FKs `shipment_id`, `purchase_order_id`, `booking_id`, `airway_bill_id`, `road_consignment_id`, `customs_clearance_id` and `commercial_contract_id`, each with `onDelete: "restrict"`;
    - a `check("file_links_one_target", sql\`...\`)` that requires exactly one non-null target, matching `link_role`. `HOUSE_SHIPMENT` and `PRIMARY_SHIPMENT` both use `shipment_id`;
    - a partial unique index on `shipment_id WHERE link_role = 'PRIMARY_SHIPMENT'` (`uniqueIndex(...).on(t.shipmentId).where(sql\`link_role = 'PRIMARY_SHIPMENT'\`)`).
  - Import parent tables from their canonical submodules (`purchaseOrders` from `./po.js`, and so on).
- [ ] **Step 4: Generate the migration.**
  - Run `pnpm run db:generate --name adr_0091_shipment_files`.
  - Append the backfill after `--> statement-breakpoint`, as in `drizzle/20261204081403_warehouse_owner_company`. It has two statements:
    1. `INSERT INTO shipment_files (...) SELECT ...` from `shipments`:
       - `id = CASE WHEN s.id='sh_demo_01' THEN 'file_demo_01' ELSE 'file_'||s.id END`;
       - `file_number = 'FILE-' || strftime('%Y', s.created_at,'unixepoch') || '-' || printf('%05d', ROW_NUMBER() OVER (PARTITION BY s.company_id ORDER BY (s.id='sh_demo_01') DESC, s.created_at, s.id))`;
       - `user_role = COALESCE(c.default_file_role,'FORWARDER')`;
       - `acting_for = 'BUYER'` only when `s.id='sh_demo_01'`, otherwise `NULL`;
       - `incoterm_rule = NULL`, because the TS ensure fills it via `incotermFromLegacy`.
    2. `INSERT INTO file_links` with one `PRIMARY_SHIPMENT` row per file.

    Segments are not created in SQL. `ensureFileSegments` (Task 6) creates them.
- [ ] **Step 5: Run the checks.**
  - `pnpm run db:migrate`
  - `node scripts/check-ddl-drift.mjs`, expected `0 drift`
  - `pnpm vitest run tests/shipment-file-vocabulary.test.ts tests/db-reproducibility-and-integrity.test.ts`, expected PASS (312 tables)
- [ ] **Step 6: Commit.** Stage the vocabulary, the schema files, the migration folder and the two tests by explicit path. Message: `feat(files): add shipment file schema, vocabulary and backfill migration (ADR 0091)`.

### Task 2: Incoterm segments engine

**Files:**
- Create: `src/scm/engines/incoterm-segments.engine.ts`
- Test: `tests/incoterm-segments-engine.test.ts`

**Interfaces:**
- Consumes: Task 1 tuples.
- Produces:
  - `type Side = FilePrincipal`
  - `interface SegmentSplit { code: SegmentCode; arranges: Side | null; pays: Side | null; risk: Side | null; isObligation: boolean }`
  - `splitForRule(rule: IncotermRule | null, opts: { namedPlaceIsSellerPremises: boolean | null }): SegmentSplit[]`. It always returns 11 entries in `SEGMENT_CODES` order.
  - `riskTransferPoint(rule, opts): SegmentCode | null`
  - `costTransferPoint(rule, opts): SegmentCode | null`
  - `isCRule(rule): boolean`. It returns true for CFR, CIF, CPT and CIP, and drives the "risk: buyer" badge.

- [ ] **Step 1: Write the failing table test.** The matrix below fixes `arranges` for segments OL EC PC MC INS DU IC OC FU (S = SELLER, B = BUYER):

  | Rule | OL EC PC MC INS DU IC OC FU | risk | riskTransferPoint |
  |---|---|---|---|
  | EXW | B B B B B B B B B | all B | ORIGIN_LOADING |
  | FCA, seller premises | S S B B B B B B B | S then B | ORIGIN_LOADING |
  | FCA, elsewhere | B S S B B B B B B | B S S B… | PRE_CARRIAGE |
  | FAS | S S S B B B B B B | = arranges | PRE_CARRIAGE |
  | FOB | S S S B B B B B B | = arranges | MAIN_CARRIAGE |
  | CFR | S S S S B B B B B | S S S B… | MAIN_CARRIAGE |
  | CIF | S S S S S B B B B | S S S B… | MAIN_CARRIAGE |
  | CPT | S S S S B B B S B | S S B… | PRE_CARRIAGE |
  | CIP | S S S S S B B S B | S S B… | PRE_CARRIAGE |
  | DAP | S S S S S S B S B | S×8, B | ON_CARRIAGE |
  | DPU | S S S S S S B S S | all S | FINAL_UNLOADING |
  | DDP | S S S S S S S S B | S×8, B | ON_CARRIAGE |

  - Pays and arranges are equal, except for EXW `ORIGIN_LOADING`, where `pays` is `null`.
  - `COMMERCIAL_ORDER` is `{arranges: BUYER, pays: null, risk: null}`.
  - `PRODUCTION` is `S/S/S` for every rule.
  - `CARGO_INSURANCE.isObligation` is true only for CIF and CIP. Otherwise insurance goes to whoever bears the main-carriage risk.
  - `costTransferPoint`: CFR and CIF → `MAIN_CARRIAGE`; CPT and CIP → `ON_CARRIAGE`; every other rule equals its `riskTransferPoint`.
  - When `rule` is `null`, segments 3–11 have all three fields `null`.
  - When FCA has `namedPlaceIsSellerPremises === null`, treat it as seller premises.
- [ ] **Step 2: Write the cross-check test.** Import the rule rows that `src/db/seeds/incoterms.seed.ts` exports. If that seed exports only a function, extract its data array into an exported `const`. Then assert, for every rule:
  - `EXPORT_CLEARANCE.arranges` equals `customsExportBy`;
  - `IMPORT_CLEARANCE.arranges` equals `customsImportBy`.

  Normalize the seed's casing.
- [ ] **Step 3: Run the tests.** Command: `pnpm vitest run tests/incoterm-segments-engine.test.ts`. Expected: FAIL.
- [ ] **Step 4: Implement.** Use a static `Record<IncotermRule, string>` of 9 letters per rule, plus two FCA variants. Do not write per-rule branching code.
- [ ] **Step 5: Run the checks.** Run the same command, expected PASS. Then run `pnpm exec eslint src/scm/engines/incoterm-segments.engine.ts`.
- [ ] **Step 6: Commit.** Message: `feat(files): incoterm 2020 segment split engine`.

### Task 3: Ownership engine

**Files:**
- Create: `src/scm/engines/file-ownership.engine.ts`
- Test: `tests/file-ownership-engine.test.ts`

**Interfaces:**
- Consumes: `SegmentSplit[]` (Task 2).
- Produces:
  - `interface SegmentInput { code: SegmentCode; arranges: Side | null; overrideArranges: Side | null; inServiceScope: boolean | null }`
  - `computeOwnership(input: { role: FileUserRole; actingFor: FilePrincipal | null; segments: SegmentInput[] }): Array<{ code: SegmentCode; ownership: SegmentOwnership | null; inServiceScope: boolean }>`
  - `defaultServiceScope(code: SegmentCode, arranges: Side | null, actingFor: FilePrincipal | null): boolean`. It is true when `arranges === actingFor` and `code` is not `COMMERCIAL_ORDER` or `PRODUCTION`.
  - `canEditMilestone(input: { role; actingFor; segmentOwnership: SegmentOwnership | null; segmentCode: SegmentCode; ownerSide: MilestoneOwnerSide }): boolean`
  - `isEditableOwnership(o: SegmentOwnership | null): boolean`. It is true for `OWN` and `PROVIDER_SCOPE`.

- [ ] **Step 1: Write the failing tests.**
  - With FOB, a SELLER owns segments `ORIGIN_LOADING` through `PRE_CARRIAGE`, and `MAIN_CARRIAGE` is `COUNTERPARTY`.
  - With FOB, a BUYER mirrors that result.
  - With FOB, a FORWARDER acting for BUYER:
    - `MAIN_CARRIAGE` through `FINAL_UNLOADING` are `PROVIDER_SCOPE`;
    - `ORIGIN_LOADING` is `OUT_OF_SCOPE`;
    - `COMMERCIAL_ORDER` and `PRODUCTION` are `OUT_OF_SCOPE`.
  - A provider with `actingFor: null` gets `OUT_OF_SCOPE` on every segment.
  - When the rule is null, `arranges` is null and ownership is `null`.
  - With FOB, a SELLER with `overrideArranges: SELLER` on `MAIN_CARRIAGE` owns it (`OWN`).
  - With `inServiceScope: false`, a provider gets `OUT_OF_SCOPE`.
  - `computeOwnership` with `role: "TRADER"` throws `Error("ROLE_NOT_YET_SUPPORTED")`.
  - `canEditMilestone` on `COMMERCIAL_ORDER`:
    - BUYER with `ORDER_PLACED` (`ownerSide` BUYER) → true;
    - BUYER with `ORDER_CONFIRMED` (`ownerSide` SELLER) → false.
- [ ] **Step 2: Run the tests.** Command: `pnpm vitest run tests/file-ownership-engine.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.**
  - Effective arranges is `overrideArranges ?? arranges`.
  - For SELLER and BUYER: `OWN` when the effective arranges equals the role, otherwise `COUNTERPARTY`.
  - For providers: `PROVIDER_SCOPE` when `inServiceScope` holds and the effective arranges equals `actingFor`; otherwise `OUT_OF_SCOPE`.
  - When `inServiceScope` is `null`, fall back to `defaultServiceScope`.
- [ ] **Step 4: Run the tests again.** Expected: PASS.
- [ ] **Step 5: Commit.** Message: `feat(files): role-aware segment ownership engine`.

### Task 4: Status and trust engine

**Files:**
- Create: `src/scm/engines/file-status.engine.ts`
- Test: `tests/file-status-engine.test.ts`

**Interfaces:**
- Produces:
  - `interface StatusMilestone { code: MilestoneCode; plannedAt: Date | null; actualAt: Date | null }`
  - `deriveOpsStatus(milestones: StatusMilestone[], opts: { cancelledAt: Date | null; hasEquipment: boolean }): FileOpsStatus`
  - `STATUS_GATES: ReadonlyArray<{ status: FileOpsStatus; allOf: MilestoneCode[] }>`. Values:

    | Status | Gate |
    |---|---|
    | `ORDERED` | `ORDER_CONFIRMED` |
    | `PLANNED` | `BOOKING_CONFIRMED` |
    | `CARGO_READY` | `CARGO_READY` |
    | `HANDED_OVER` | `DELIVERED_PER_INCOTERM` |
    | `EXPORT_CLEARED` | `EXPORT_RELEASED` |
    | `IN_TRANSIT` | `DEPARTED` |
    | `ARRIVED` | `ARRIVED` |
    | `IMPORT_CLEARED` | `RELEASED_CUSTOMS` |
    | `RELEASED` | `RELEASED_CUSTOMS` + `RELEASED_CARRIER` (+ `HEALTH_CLEARED` when that milestone exists with a `plannedAt`) |
    | `DELIVERED` | `DELIVERED` |
    | `EQUIPMENT_RETURNED` | `EMPTY_RETURNED` |

    Before coding the gates, check each one against spec §6.5. Where they differ, the spec wins.
  - `trustRankFor(input: { source: MilestoneSource; isCorrection: boolean; isOwner: boolean }): number`
  - `canOverwriteActual(existingRank: number | null, incomingRank: number): boolean`. It returns true when `existingRank` is null or when `incomingRank >= existingRank`.

- [ ] **Step 1: Write the failing tests.**
  - With no milestones, the status is `DRAFT`.
  - When only `DEPARTED` has an actual, the status is `IN_TRANSIT` (furthest gate reached).
  - `RELEASED_CUSTOMS` alone gives `IMPORT_CLEARED`; adding `RELEASED_CARRIER` gives `RELEASED`.
  - When `HEALTH_CLEARED` is planned but has no actual, the status stays `IMPORT_CLEARED`.
  - `OPS_COMPLETE` needs every gate's milestone to have an actual: `DELIVERED`, plus `EMPTY_RETURNED` when `hasEquipment`.
  - When `cancelledAt` is set, the status is `CANCELLED`.
  - Trust ranks:
    - each source returns the rank in the table above;
    - `MANUAL` returns 60 when `isOwner` and 10 otherwise;
    - `isCorrection` returns 100.
  - `canOverwriteActual(80, 60)` is false; `canOverwriteActual(60, 60)` is true.
- [ ] **Step 2: Run the tests.** Command: `pnpm vitest run tests/file-status-engine.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run the tests again.** Expected: PASS.
- [ ] **Step 5: Commit.** Message: `feat(files): derived ops status and source trust engine`.

### Task 5: Milestone templates

**Files:**
- Create: `src/scm/engines/file-milestone-templates.ts`
- Test: `tests/file-milestone-templates-engine.test.ts`

**Interfaces:**
- Consumes: `SegmentSplit[]`, `isCRule` (Task 2).
- Produces:
  - `interface TemplateMilestone { segmentCode: SegmentCode; code: MilestoneCode; ownerSide: MilestoneOwnerSide; isDeadline: boolean; occurrence: 0; plannedAt: Date | null }`
  - `buildTemplateMilestones(input: { rule: IncotermRule | null; mode: FilePrimaryMode; split: SegmentSplit[]; fcaOnboardBlRequested: boolean; cargoReadyAt?: Date; plannedArrivalAt?: Date }): TemplateMilestone[]`

- [ ] **Step 1: Write the failing tests.** Read the codes per segment and the `owner_side` rules from Appendix B.
  - `ownerSide` for "arranges side" milestones equals `split.arranges`. When that is null, it falls back to `SELLER` for segments 1–5 and `BUYER` for segments 6–11.
  - Carrier transit events (`DEPARTED`, `ARRIVED`, `DISCHARGED`, `SHIPPED_ON_BOARD`, `TRANSHIPPED`) have `ownerSide` `CARRIER`.
  - `RELEASED_CUSTOMS` and `HEALTH_CLEARED` are `AUTHORITY`; `RELEASED_CARRIER` is `CARRIER`.
  - `DELIVERED_PER_INCOTERM` is placed in `PRE_CARRIAGE` for F rules and in `MAIN_CARRIAGE` for C rules, and appears only when the rule is non-null.
  - With FCA and `fcaOnboardBlRequested: true`, `SHIPPED_ON_BOARD` has `ownerSide` `BUYER`.
  - Equipment codes (`EMPTY_RELEASED`, `EMPTY_PICKED_UP`, `STUFFED`, `VGM_SUBMITTED`, `GATE_IN_FULL`, `GATE_OUT_FULL`, `EMPTY_RETURNED`, `VGM_CUTOFF`) appear only for `SEA_FCL` and `RAIL`.
  - Cutoffs have `isDeadline: true`.
  - Templates do not include `TRANSHIPPED` or `ORDER_CHANGED`, which are added manually.
  - Optional events (`INSPECTION_DONE`, `HEALTH_CLEARED`, `CIRCUIT_ASSIGNED`) are also excluded from templates.
  - When `cargoReadyAt` is given, `CARGO_READY.plannedAt` equals it; when `plannedArrivalAt` is given, `ARRIVED.plannedAt` equals it.
- [ ] **Step 2: Run the tests.** Command: `pnpm vitest run tests/file-milestone-templates-engine.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.** Use a static table `Record<SegmentCode, Array<{code, owner: "ARRANGES" | MilestoneOwnerSide, equipmentOnly?, deadline?}>>`.
- [ ] **Step 4: Run the tests again.** Expected: PASS.
- [ ] **Step 5: Commit.** Message: `feat(files): milestone templates per segment and mode`.

### Task 6: Backfill and ensure services

**Files:**
- Create: `src/modules/shipment-files/file-backfill.service.ts`
- Test: `tests/shipment-file-backfill.test.ts`

**Interfaces:**
- Consumes: Tasks 1–5.
- Produces:
  - `fileIdForShipment(shipmentId: string): string`. It mirrors the SQL CASE in Task 1.
  - `nextFileNumber(tx: DbTx, companyId: string, year: number): Promise<string>`. It computes `max+1` inside the transaction and returns the format `FILE-YYYY-NNNNN`.
  - `ensureFileSegments(fileId: string, tx?: DbTx): Promise<void>`:
    - it inserts any missing segments;
    - it fills `incoterm_rule` from `incotermFromLegacy(shipment.incoterm)` while that column is null;
    - it recomputes ownership;
    - it inserts template milestones on the first run only. A file whose milestones row count is 0 counts as a first run.
  - `ensureFilesForShipments(opts?: { companyId?: string; shipmentIds?: string[] }): Promise<{ created: number }>`. It creates a file plus a `PRIMARY_SHIPMENT` link for every shipment that has none, then runs `ensureFileSegments` on each.
  - `type DbTx`. Reuse the transaction type that the existing services already use; grep `transaction(async (tx` under `src/services`.

- [ ] **Step 1: Write the failing tests.** Fixtures: `test_file_co_*` and `test_file_sh_*`, each with a random suffix. Teardown deletes only those ids: first links, then files, which cascades to segments and milestones, then shipments.
  - A shipment with `incoterm: "FOB Shanghai"` produces a file with `incotermRule "FOB"`, 11 segments, and a non-empty set of milestones.
  - A shipment with `incoterm: null` produces a file with `incotermRule null`, and segments 3–11 have `ownership null`.
  - Calling `ensureFilesForShipments({ companyId })` twice results in exactly 1 file and 11 segments per shipment, and a second-run `created` of 0.
  - Two shipments in a fresh company produce the file numbers `FILE-<yyyy>-00001` and `FILE-<yyyy>-00002`.
  - `fileIdForShipment("sh_demo_01")` returns `"file_demo_01"`.
- [ ] **Step 2: Run the tests.** Command: `pnpm vitest run tests/shipment-file-backfill.test.ts`. Expected: FAIL. Before relying on the result, check that Vitest collects files inside `.claude/worktrees` (root `vitest.config.ts:13` excludes `**/.claude/**`). If collection is blocked, run with `--config` set to a temporary config that drops that exclude, or run from the main checkout. Never commit a change to the exclude.
- [ ] **Step 3: Implement.** Each shipment is handled in its own `db.transaction`. A conflict on the unique `(company_id, file_number)` is retried once.
- [ ] **Step 4: Run the tests again.** Expected: PASS.
- [ ] **Step 5: Commit.** Message: `feat(files): idempotent file backfill and segment ensure`.

### Task 7: File and milestone services, with outbox

**Files:**
- Create: `src/modules/shipment-files/shipment-files.schemas.ts`, `shipment-files.service.ts`, `file-milestones.service.ts`
- Test: `tests/shipment-files-service.test.ts`

**Interfaces:**
- Consumes: Tasks 1–6, `outboxBus.publish`, `DEFAULT_OPERATOR_ACTOR`.
- Produces:
  - `class FileDomainError extends Error { constructor(public code: FileErrorCode, public status: 403 | 404 | 409 | 422) }`
  - `type FileErrorCode` is the union of the nine §6.7 codes plus `"NOT_FOUND"`.
  - `interface FileCaller { userId: string; companyId: string; role: string; isSuperAdmin: boolean }`
  - `createFile(caller, body: CreateFileBody): Promise<FileAggregate>`
  - `getFile(caller, id): Promise<FileAggregate>`. The aggregate is `{ file, segments, milestones, links, riskTransferPoint, costTransferPoint, isCRule }`.
  - `listFiles(caller, q: ListFilesQuery): Promise<FileListItem[]>`
  - `patchFile(caller, id, body: PatchFileBody): Promise<FileAggregate>`
  - `patchSegment(caller, id, code: SegmentCode, body: PatchSegmentBody): Promise<FileAggregate>`
  - `addLink(caller, id, body: AddLinkBody)` and `removeLink(caller, id, linkId)`
  - `cancelFile(caller, id)`
  - `findFileByShipment(caller, shipmentId): Promise<{ id: string }>`. It calls `ensureFilesForShipments({ shipmentIds: [shipmentId] })` first; this is the lazy path.
  - `addMilestone(caller, fileId, body: AddMilestoneBody)`
  - `patchMilestone(caller, fileId, milestoneId, body: PatchMilestoneBody)`
  - Zod schemas named `CreateFileBodySchema` and so on, with the types inferred from them.
  - Outbox event types: `file.created`, `file.ownership_changed`, `file.milestone_recorded`, `file.status_changed`. Every event uses `aggregateType: "shipment_file"` and has `companyId` in its payload.

- [ ] **Step 1: Write the failing tests.** They call the services directly, using `test_*` fixtures and a spy on `outboxBus.publish`.
  - `createFile`:
    - `role TRADER` → `FileDomainError` with code `ROLE_NOT_YET_SUPPORTED` and status 422;
    - `role FORWARDER` without `actingFor` → `ACTING_FOR_REQUIRED` (422);
    - a valid body → 11 segments, template milestones, one `file.created` event and status `DRAFT`.
  - Review Focus 2:
    - after `actualAt` was set by `DCSA` (rank 80), a `MANUAL` owner patch of `actualAt` → `LOWER_TRUST_SOURCE` (409), and `actualAt` is unchanged;
    - the same patch with `correctionReason` succeeds at rank 100;
    - a `correctionReason` without `actualAt` → `CORRECTION_REASON_REQUIRED` (422);
    - a lower-trust `estimatedAt` appends one row to `file_milestone_estimates`.
  - Review Focus 3:
    - start with a BUYER file on `DAP`, where `MAIN_CARRIAGE` is COUNTERPARTY;
    - `patchFile` with `incotermRule: "FOB"` makes `MAIN_CARRIAGE` OWN, emits exactly one `file.ownership_changed`, and keeps the milestone count unchanged;
    - patching back to `DAP` and then calling `patchMilestone` on a `MAIN_CARRIAGE` milestone `plannedAt` → `FILE_SEGMENT_NOT_OWNED` (403).
  - `patchSegment` with `overrideArranges` and no `overrideReason` → `OVERRIDE_REASON_REQUIRED` (422).
  - `addLink` with a shipment that is already PRIMARY elsewhere → `SHIPMENT_ALREADY_PRIMARY` (409).
  - `cancelFile`:
    - after `DELIVERED_PER_INCOTERM` has an actual → `FILE_ALREADY_HANDED_OVER` (409);
    - otherwise it sets `cancelledAt`, the status becomes `CANCELLED`, and any later `patchFile` → `FILE_CANCELLED` (409).
  - Recording `DEPARTED` emits `file.milestone_recorded` and `file.status_changed` (status `IN_TRANSIT`).
- [ ] **Step 2: Run the tests.** Command: `pnpm vitest run tests/shipment-files-service.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.**
  - Every mutation runs in one `db.transaction`. It recomputes ownership and status inside that transaction and passes `tx` to `outboxBus.publish`.
  - `getFile` and every mutation call `assertTenantAccess(file.companyId)` and translate `TenantAccessDeniedError` to `NOT_FOUND` (404).
  - `listFiles` filters with `scopeByTenant(shipmentFiles.companyId, caller.isSuperAdmin ? undefined : caller.companyId)`.
  - A `plannedAt` change requires an editable segment. An `actualAt` change by a non-owner is allowed at rank 10 (counterparty report).
- [ ] **Step 4: Run the tests again.** Expected: PASS.
- [ ] **Step 5: Commit.** Message: `feat(files): file and milestone services with outbox events`.

### Task 8: Routes, OpenAPI and tenant guard

**Files:**
- Create: `src/modules/shipment-files/shipment-files.routes.ts`
- Modify:
  - `src/routes/index.ts`: register with `prefix: "/api/files"` at the end of `registerAllRoutes`.
  - `src/lib/tenancy/tenant-guard.ts`: add kind `"file"` (owner `shipmentFiles.companyId`), the prefix `["/api/files/:id", "file"]`, and the reference field `fileId`.
- Test: `src/modules/shipment-files/shipment-files.routes.test.ts`, `tests/security/tenant-scoped-shipment-files.test.ts`

**Interfaces:**
- Consumes: the Task 7 services and `FileDomainError`.
- Produces the HTTP routes:

  | Method | Path |
  |---|---|
  | GET | `/api/files` |
  | POST | `/api/files` (201) |
  | GET | `/api/files/by-shipment/:shipmentId` |
  | GET | `/api/files/:id` |
  | PATCH | `/api/files/:id` |
  | PATCH | `/api/files/:id/segments/:segmentCode` |
  | POST | `/api/files/:id/milestones` (201) |
  | PATCH | `/api/files/:id/milestones/:milestoneId` |
  | POST | `/api/files/:id/links` (201) |
  | DELETE | `/api/files/:id/links/:linkId` |
  | POST | `/api/files/:id/cancel` |

- Error body: `{ error: <code>, message }`.

- [ ] **Step 1: Write the failing route tests.** Use the pattern in `src/modules/ocean-booking/ocean-booking.routes.test.ts`: mock `../../middleware/auth.js` with `{ id: "test-admin", role: "ADMIN", companyId: "c-1" }`.
  - POST with TRADER → 422 `{ error: "ROLE_NOT_YET_SUPPORTED" }`.
  - POST with a valid body → 201 with 11 segments.
  - GET `/api/files/file_demo_01` → 200, with `links[0].linkRole === "PRIMARY_SHIPMENT"`.
  - GET `/api/files/by-shipment/sh_demo_01` → `{ id: "file_demo_01" }`.
  - A missing id → 404.
- [ ] **Step 2: Write the failing tenant test (Review Focus 4).** Follow `tests/security/tenant-scoped-*.test.ts`:
  - create two fixture companies `test_co_a_*` and `test_co_b_*`, and sign real JWTs with `role: "OPERATIONS"`;
  - B GETs or PATCHes A's file → 404;
  - B's `GET /api/files` excludes A's file;
  - B POSTs a link to A's shipment → 404.
- [ ] **Step 3: Run the tests.** Command: `pnpm vitest run src/modules/shipment-files tests/security/tenant-scoped-shipment-files.test.ts`. Expected: FAIL.
- [ ] **Step 4: Implement the routes.**
  - Each route has the full `schema:` block described in Global Constraints. The route-call count must equal the number of `schema:` blocks (wave-3 gate).
  - Handlers run Zod `safeParse` and return 400 on failure.
  - `preHandler: [authMiddleware]`.
  - Map `FileDomainError` to `reply.code(e.status).send({ error: e.code, message })`.
- [ ] **Step 5: Run the checks.**
  - Re-run the step 3 tests, plus `tests/wave3-zero-any-and-domain-openapi.test.ts` and `tests/security/tenant-scope-inventory.test.ts`. Expected: PASS.
  - Run `node scripts/check-api-contracts.mjs`.
- [ ] **Step 6: Commit.** Message: `feat(files): /api/files routes with OpenAPI and tenant guard`.

### Task 9: Seed and startup hook

**Files:**
- Create: `src/db/seeds/shipment-files.seed.ts`
- Modify:
  - `src/db/seeds/index.ts`: call `seedShipmentFiles()` at the end of `seedPhase5`.
  - `src/server.ts`: after `createAdmin()` at lines 91–94, call `await ensureFilesForShipments()` inside a try/catch that logs a warning.
- Test: `tests/shipment-files-seed.test.ts`

**Interfaces:**
- Consumes: `ensureFileSegments`, `ensureFilesForShipments` and the Task 7 milestone service internals. Write through the service or the shared helper; do not use raw inserts that bypass the status recompute.
- Produces: `seedShipmentFiles(): Promise<void>`.

- [ ] **Step 1: Write the failing test.** After `seedShipmentFiles()`, `file_demo_01` has:
  - `fileNumber "FILE-2026-00001"`, `userRole "FORWARDER"`, `actingFor "BUYER"` and `incotermRule "FOB"`;
  - one `PRIMARY_SHIPMENT` link to `sh_demo_01`;
  - actuals on `ORDER_CONFIRMED`, `CARGO_READY`, `GATE_IN_FULL`, `EXPORT_RELEASED` and `DEPARTED`, all with fixed `Date` values in 2026;
  - an `estimatedAt` on `ARRIVED`;
  - `opsStatus "IN_TRANSIT"`.

  Running the seed a second time leaves exactly the same counts.
- [ ] **Step 2: Run the test.** Command: `pnpm vitest run tests/shipment-files-seed.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.**
  - Defensively insert `c-1` and `sh_demo_01` with `.onConflictDoNothing()` if they are missing.
  - Upsert `file_demo_01` with `.onConflictDoUpdate({ target: shipmentFiles.id, set: {...binding fields} })`.
  - Run `ensureFileSegments`, then set the milestone actuals with source `SYSTEM`, then call `ensureFilesForShipments()`.
- [ ] **Step 4: Run the checks.**
  - Re-run the test, expected PASS.
  - Run `pnpm run db:seed` twice, with no error.
  - Run `pnpm run test:backup-restore`, expected PASS.
- [ ] **Step 5: Commit.** Message: `feat(files): demo file seed and startup backfill`.

### Task 10: SSE invalidation

**Files:**
- Modify: `packages/frontend/src/lib/realtime/sse-query-invalidation.ts`
- Test: `packages/frontend/src/lib/realtime/__tests__/sse-query-invalidation.test.ts`

**Interfaces:**
- Produces: `resolveInvalidationQueryKeys({ eventType: "file.*", aggregateId })` returns `[["/api/files"], ["/api/files", aggregateId]]`.
  - Task 11 hooks must use exactly these query keys.
  - First check how this function receives the event and match its existing signature.

- [ ] **Step 1: Write a failing case for each of the four `file.*` events.**
- [ ] **Step 2: Run the test.** Command: `pnpm --filter @atlas/frontend exec vitest run src/lib/realtime/__tests__/sse-query-invalidation.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement the rule.**
- [ ] **Step 4: Run the test again.** Expected: PASS.
- [ ] **Step 5: Commit.** Message: `feat(files): invalidate file queries on file.* events`.

### Task 11: Frontend types and hooks

**Files:**
- Create:
  - `packages/frontend/src/components/ShipmentFile/types/index.ts`
  - `hooks/useShipmentFile.ts`
  - `hooks/useShipmentFiles.ts`
  - `hooks/__tests__/useShipmentFile.test.ts`

**Interfaces:**
- Consumes: the response shapes from Task 7 (`FileAggregate`, `FileListItem`).
  - Mirror them as frontend types. Do not import them from `src/`.
  - Restate the enum unions locally.
- Produces:
  - `useShipmentFiles(filters)`: `useApiQuery<FileListItem[]>(["/api/files", filters], "/files?...")`.
  - `useShipmentFile(id)`: `useApiQuery<FileAggregate>(["/api/files", id], `/files/${id}`)`.
  - Mutations, each built with `useApiMutation` and each invalidating `["/api/files", id]` on success:
    - `usePatchFile(id)`
    - `usePatchSegment(id)`
    - `useAddMilestone(id)`
    - `usePatchMilestone(id)`
    - `useCancelFile(id)`
  - Pure helpers:
    - `segmentBadge(ownership: SegmentOwnership | null): { label: string; tone: "own" | "counterparty" | "provider" | "out" | "unknown" }`
    - `isSegmentEditable(ownership): boolean`

- [ ] **Step 1: Write failing tests for `segmentBadge` and `isSegmentEditable`.** Cover all five tones. `null` returns `unknown`, which is not editable.
- [ ] **Step 2: Run the test.** Command: `pnpm --filter @atlas/frontend exec vitest run src/components/ShipmentFile`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run the checks.** Re-run the test, expected PASS. Then run `pnpm --filter @atlas/frontend type-check`.
- [ ] **Step 5: Commit.** Message: `feat(files): frontend types and query hooks`.

### Task 12: Frontend panels, pages, routes, sidebar and i18n

**Files:**
- Create, under `packages/frontend/src/components/ShipmentFile/`:
  - `Panel/Header.tsx`, `Panel/PhaseStrip.tsx`, `Panel/SegmentMilestones.tsx`, `Panel/OpenFileLink.tsx`
  - `Banner/MissingIncoterm.tsx`, `Banner/PrincipalUnset.tsx`
  - `Modal/RoleChange.tsx`, `Modal/ReportMilestone.tsx`
  - `index.ts`
- Create the pages `packages/frontend/src/pages/ShipmentFilesModule.tsx` and `ShipmentFileWorkspaceModule.tsx`.
- Modify:
  - `components/layout/AppRoutes/route-specs.tsx` and `lazy-pages.tsx`: routes `/files` and `/files/:id` with `allowedRoles: ROLE_CORE_STAFF`;
  - `components/layout/Sidebar/Panel/Operations.tsx`: `NavLink` to `/files` labelled `t("sidebar.files")`;
  - `src/locales/{en,es,de,fr}.ts`;
  - `pages/ShipmentWorkspace360Module.tsx`: render `<OpenFileLink shipmentId=… />`.

**Interfaces:**
- Consumes: the Task 11 hooks and helpers.
- `OpenFileLink` calls `GET /api/files/by-shipment/:shipmentId` and then navigates to `/files/:id`.
- i18n keys:
  - `sidebar.files`: en "Shipment files", es "Expedientes", de "Sendungsakten", fr "Dossiers d'expédition".
  - `shipmentFile.*`: `title`, `role`, `actingFor`, `incoterm`, `riskBuyerBadge`, `missingIncoterm`, `principalUnset`, `reportMilestone`, `changeRole`, `cancel`, `openFile`, the `ownership.{own,counterparty,provider,out,unknown}` labels, and one `segment.<CODE>` label per segment code.

- [ ] **Step 1: Build the workspace.**
  - **Header:** file number, title, role and acting-for, Incoterm with its named place, and the status pill.
  - **Phase strip:** 11 segments, each showing its `segmentBadge`. C rules add a "risk: buyer" badge on the risk-transfer segment.
  - **Segment milestones table:** planned, estimated and actual. Editing controls render only when `isSegmentEditable`; a counterparty segment shows "Report" (`ReportMilestone` modal).
  - **Banners:**
    - `MissingIncoterm` shows when `incotermRule` is null;
    - `PrincipalUnset` shows when the role is a provider and `actingFor` is null.
  - Labels come from `t()`; no hard-coded copy. Use no `tabIndex` on `role="region"`.
- [ ] **Step 2: Build the list page.** It has filters for status, role, Incoterm and text, and each row links to `/files/:id`.
- [ ] **Step 3: Run the checks.** All must pass:
  - `pnpm --filter @atlas/frontend type-check`
  - `pnpm exec eslint packages/frontend/src/components/ShipmentFile packages/frontend/src/pages`
  - `pnpm run audit:naming`
  - `pnpm run audit:innerhtml`
  - `pnpm run check:file-sizes`
- [ ] **Step 4: Commit.** Message: `feat(files): shipment file workspace and list UI`.

### Task 13: E2E and accessibility

**Files:**
- Create: `tests/e2e/shipment-file.spec.ts`

- [ ] **Step 1: Write the spec.** It uses `loginAsAdmin(page)` from `tests/e2e/helpers/auth.ts`.
  1. Open `/files`; the `FILE-2026-00001` row is visible.
  2. Open it; the phase strip shows 11 segments and the status reads "In transit".
  3. `MAIN_CARRIAGE` shows the "provider" badge, and `ORIGIN_LOADING` shows "out of scope" with no edit control.
  4. From `/shipment-360`, with `sh_demo_01` selected, "Open file" navigates to `/files/file_demo_01`.
  5. Run AxeBuilder with the tags `wcag2a`, `wcag2aa`, `wcag21a` and `wcag21aa` on both pages. The test fails only on `critical` or `serious` violations, as `tests/e2e/carrier-tracking-eta-slip.spec.ts` does.
- [ ] **Step 2: Run the spec.** Command: `pnpm exec playwright test tests/e2e/shipment-file.spec.ts`. Expected: PASS.
- [ ] **Step 3: Commit.** Message: `test(files): e2e and axe coverage for shipment files`.

### Task 14: Documentation status and full verification

**Files:**
- Modify:
  - `docs/adr/0091-role-aware-door-to-door-shipment-file.md`: Status → Accepted.
  - `docs/superpowers/specs/2026-12-17-shipment-file-design.md`: Status → Approved. Record both deviations in its decision log.
  - `docs/README.md`: the counts become "90 accepted, 0 proposed".
  - `CHANGELOG.md`: add an Unreleased entry.

- [ ] **Step 1: Edit the docs, then run `pnpm run audit:links`.** Expected: PASS.
- [ ] **Step 2: Run full verification.** All of these must pass:
  - `pnpm run type-check`
  - `pnpm run lint`
  - `pnpm run build`
  - `pnpm run test`
  - `pnpm run audit:ddl-drift`
  - `pnpm run audit:leaks`
  - `pnpm run audit:naming`
  - `pnpm run audit:innerhtml`
  - `pnpm run check:file-sizes`
  - `pnpm run test:backup-restore`
- [ ] **Step 3: Commit.** Message: `docs(files): accept ADR 0091 and record phase 1 deviations`.

---

## Legacy milestone stores: phase 2 inventory (not touched in phase 1)

Phase 1 adds `file_milestones` alongside the stores below. The spec defers convergence to phase 2. Record these counts in that phase's plan:

| Store | Files | Writers | Readers only | Tests |
|---|---|---|---|---|
| `scmMilestonePlans` / `tracking_events_milestone_plans` | 3 | `tracking-events.context.ts` | `workflow-runtime.ts`, `shipment360/queries.ts` | 0 |
| `scmTrackingEventsStream` / `tracking_events_stream` | 2 | `tracking-events.context.ts` | `shipment360/queries.ts` | 0 |
| `supplyChainMilestoneEvents` | 3 services | `carrier-telemetry-ingestion.service.ts`, `supply-chain-visibility.service.ts` | `portal-vendor.service.ts` | 3 |
| `productionMilestones` | 3 | `po.seed.ts`, `portal-vendor.service.ts`, `purchase-orders.service.ts` | none | 2 |

## Self-review notes

- **Spec coverage:**

  | Spec area | Task |
  |---|---|
  | §6.1–6.4 tables | 1 |
  | Split | 2 |
  | Ownership | 3 |
  | Status and trust | 4 |
  | Templates | 5 |
  | Backfill | 6 |
  | §6.7 API and errors | 7–8 |
  | Outbox | 7 |
  | Seed | 9 |
  | SSE | 10 |
  | UI | 11–12 |
  | E2E | 13 |
  | Status of the docs | 14 |

  Appendix B codes are in Task 1 (vocabulary) and Task 5 (templates).
- **Type names are used consistently across tasks:** `SegmentSplit`, `computeOwnership`, `deriveOpsStatus`, `trustRankFor`, `FileDomainError`, `FileAggregate`, `ensureFileSegments` and `ensureFilesForShipments`.
- **Open checks left to the implementer, each named in its step:**
  - the `service_type` values (Task 1);
  - the exact §6.5 gate list (Task 4);
  - the incoterms seed export (Task 2);
  - the `DbTx` type (Task 6);
  - the SSE function signature (Task 10);
  - Vitest collection inside the worktree (Task 6).
