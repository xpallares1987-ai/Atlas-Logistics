# Shipment File Transport Documents (Delivery 2) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [x]`) syntax for tracking.

**Goal:** Give every shipment file its transport documents:
- third-party documents are registered with their number;
- Atlas-issued documents go from draft to issued, with a number from a per-company series and a sealed PDF;
- documents are amended, released and voided;
- issuing or registering a HAWB or MAWB gives its air waybill an owner.

**Architecture:**
- **Pure engine.** `src/scm/engines/transport-documents.engine.ts` holds the rules that need no DB:
  - level/type and type/mode matching;
  - the release-type rule;
  - the allowed actions per status;
  - number formatting and series prefixes;
  - the leg range.
- **Tables.** `transport_documents` and `document_number_series` live in a new `src/db/schema/shipment-file-transport.ts` and ship in one migration.
- **Services**, all in `src/modules/shipment-files/`:
  - `transport-documents.service.ts` for create, patch and the read model;
  - `transport-document-lifecycle.service.ts` for issue, amend, release and void;
  - `transport-document-pdf.ts` for the render payload, storage and the PDF read;
  - `transport-document-awb.ts` for air waybill ownership;
  - `document-number-series.service.ts` for numbering.
- **Milestones.** `DOCUMENT_ISSUED` and `DOCUMENT_RELEASED` are ordinary `file_milestones` rows with `scope_type = 'DOCUMENT'`, written through `writeMilestone`.
- **UI.** A Documents panel, a document drawer, and issue/release/void modals join the shipment file workspace.

**Tech Stack:**
- Backend: Fastify v5, Drizzle `1.0.0-rc.5` on SQLite WAL, Zod, pdfkit (through `DocumentSignerService` / `PDFService`).
- Frontend: React 19, TanStack Query (`apiFetch` hooks), Tailwind v4, react-i18next.
- Tests: Vitest (pure engines, services on the dev DB, `app.inject` routes) and Playwright.

**Spec:** [`docs/superpowers/specs/2026-12-21-shipment-file-legs-documents-consolidations-design.md`](../specs/2026-12-21-shipment-file-legs-documents-consolidations-design.md).
- Read §4, §6.0, §6.1, §6.3, §6.9 and §6.11 before any task, plus [ADR 0092](../../adr/0092-file-legs-documents-consolidations.md) §2.1 ("Delivery 1 as built"). "§6.3" points into the spec.
- The Delivery 1 plan (`2026-12-21-shipment-file-legs-delivery-1.md`) shows the patterns this plan reuses: the leg service, the routes, the cleanup and the drawer.

## Global Constraints

### Repo rules (AGENTS.md, spec §4)
- **Tooling:** `pnpm exec <tool>` or `pnpm run <script>`, never `npx`.
- **Headers:** every new `.ts`/`.tsx` file starts with a JSDoc header (`@file`, `@description`, `@module`, `@see docs/adr/0092-file-legs-documents-consolidations.md`). Long files use `// ==== N. SECTION ====` banners. All code, comments and docs are in English.
- **Column types:**
  - timestamp columns take `Date` objects;
  - enum parameters use the vocabulary tuple types (`TransportDocumentType`, `TransportDocumentStatus`, …), never `string`;
  - no JSON column for keyed structure. `documents.payload_data` is an existing JSON column and stays the render payload store.
- **Validation:** no `z.any()` anywhere in `src/`, not even in comments.
- **OpenAPI:** every new route has `schema: { tags: [...FILES_TAG], summary, response: { 200|201: OPENAPI_FLEXIBLE_OBJECT_SCHEMA, ...ERRORS } }`. Every `type: "array"` declares `items`. The PDF route declares `200: { type: "string", format: "binary" }`.
- **Engines:** `src/scm/engines/**` never imports `drizzle-orm`, `@libsql/client` or `fastify`.
- **Outbox:** events go through `publishFileEvent(tx, caller, type, file, payload)`. Its `eventType` union gains the five document events.
- **Tenancy:**
  - reads go through `loadFileForCaller` and writes through `loadWritableFile`;
  - a document id that belongs to another file is `404 NOT_FOUND`;
  - routes are registered centrally in `src/routes/index.ts`; over HTTP, a cross-tenant call gets 403 from the central guard, while the services alone answer 404 (ADR 0092 §2.1).
- **Migrations:**
  - one folder, generated with `pnpm run db:generate` and applied with `pnpm run db:migrate`;
  - never use `drizzle-kit push`;
  - run `node scripts/check-ddl-drift.mjs` afterwards.
- **Tests:**
  - ids use the `test_` prefix;
  - each file deletes only its own rows in `afterAll()` through `deleteTestShipmentFiles`, which this plan extends to transport documents, their PDF rows and their air waybills;
  - never wipe a table;
  - route tests mock `../../middleware/auth.js`;
  - no personal names in fixtures.
- **Frontend:**
  - no `innerHTML`, no `dangerouslySetInnerHTML`, no browser dialogs;
  - components go under `components/ShipmentFile/` with barrel `index.ts` files;
  - every string exists in en/es/de/fr under `shipmentFile.documents`, with errors under `shipmentFile.documents.errors.*`;
  - WCAG 2.1 AA;
  - `pages/*.tsx` stay under 700 lines;
  - no file over 1,000 lines.
- **File sizes:** `shipment-files.service.ts` is at 908 lines. It gains only an import and one aggregate field; every document part goes in the new files.
- **Git:**
  - stage by explicit path;
  - `pnpm run audit:leaks:staged` exits 0 before every commit;
  - commits carry the session trailers.

### Fixed values from the spec
- **Vocabulary** (`shipment-file.vocabulary.ts`):
  - `TRANSPORT_DOCUMENT_LEVELS = ["HOUSE","MASTER","SUBMASTER"]`;
  - `TRANSPORT_DOCUMENT_TYPES = ["HBL","FBL","HAWB","CMR","CIM","MBL","SWB","MAWB"]`;
  - `TRANSPORT_DOCUMENT_STATUSES = ["DRAFT","ISSUED","RELEASED","VOID"]`;
  - `RELEASE_TYPES = ["ORIGINAL","TELEX","SEAWAY","EBL"]`;
  - `FREIGHT_TERMS = ["PREPAID","COLLECT"]`;
  - helper tuples: `HOUSE_DOCUMENT_TYPES = ["HBL","FBL","HAWB","CMR","CIM"]`, `MASTER_DOCUMENT_TYPES = ["MBL","SWB","MAWB"]`, `SEA_DOCUMENT_TYPES = ["HBL","FBL","MBL","SWB"]`;
  - `MILESTONE_CODES` += `DOCUMENT_ISSUED`, `DOCUMENT_RELEASED` (the comment becomes 47 codes);
  - `DOCUMENT_ALLOWED_CODES = ["DOCUMENT_ISSUED","DOCUMENT_RELEASED"]` in `file-milestone-templates.ts`.
- **Ids:** documents `tdoc_`, series `dns_`, PDF rows in `documents` `doc_tdoc_<uuid>` (full UUID, not the vault's 8 characters).
- **Type to mode:** HBL, MBL, SWB → SEA or BARGE; HAWB, MAWB → AIR; CMR → ROAD; CIM → RAIL; FBL → any.
- **Mode check without legs** uses the file's `primary_mode`:
  - SEA_FCL and SEA_LCL → SEA;
  - AIR → AIR; ROAD → ROAD; RAIL → RAIL;
  - MULTIMODAL → every mode.
- **Release type:**
  - required on SEA_DOCUMENT_TYPES before ISSUED;
  - must be null on the other types;
  - in Delivery 2, `EBL` is accepted only on a registered MBL. Atlas-issued HBL eBL is Delivery 3. Record this in the ADR.
- **Lifecycle:**
  - register → ISSUED, needs a number;
  - draft → DRAFT, no number;
  - issue: DRAFT → ISSUED;
  - amend: ISSUED and `issued_by_atlas`; revision + 1; number kept;
  - release: ISSUED → RELEASED;
  - void: DRAFT, ISSUED or RELEASED → VOID, reason required. The §6.3 rule "after RELEASED only void remains" overrides the table row "DRAFT or ISSUED → void"; record this in the ADR.
- **Who may issue:** file `user_role` FORWARDER or CARRIER, plus the editing rule.
- **Editing rule:** `canEditTransportItem({ segmentOwnership, lockedByConsolidation: false })` on the segment of `from_leg`, or MAIN_CARRIAGE when the document has no legs.
- **Milestone owner side:** PROVIDER for HOUSE, CARRIER for MASTER and SUBMASTER.
- **Series:**
  - unique `(company_id, document_type, year)`;
  - default prefix `<TYPE>-<YYYY>-`; HAWB uses `HAWB-<companyCode>-<YYYY>-`;
  - `next_number` default 1, `padding` default 5;
  - number = prefix + `next_number` left-padded with zeros to `padding` digits (`HBL-2026-00001`).
- **Company code** (the spec leaves it open; `companies` has no code column):
  - `group_code` uppercased with non-alphanumerics removed, when it is not empty;
  - otherwise the first 6 alphanumerics of `companies.id`, uppercased.
  - Record this in the ADR.
- **Issue order:**
  1. Render (pure); a failure gives `500 DOCUMENT_RENDER_FAILED` and writes nothing.
  2. One transaction: take the number, set ISSUED, insert the `documents` row (`type` = document type, `document_reference` = number, `shipment_id` = primary shipment or null), insert the milestone.
  3. Write the bytes to storage after the commit; on failure, `GET …/pdf` re-renders.
- **AWB airports:** the last 3 letters of the AIR leg's from/to address `un_locode` (`ESMAD` → `MAD`), else `"---"`. `flight_number` = that leg's `transport_ref`.
- **Events:** `file.document_registered`, `file.document_issued`, `file.document_amended`, `file.document_released`, `file.document_voided`.

### New error codes (`FILE_ERROR_CODES`)

| Code | Status | When |
|---|---|---|
| `DOCUMENT_LEVEL_TYPE_MISMATCH` | 422 | type not allowed for the level |
| `DOCUMENT_MODE_MISMATCH` | 422 | no leg in range (or primary mode) matches the type |
| `DOCUMENT_NUMBER_REQUIRED` | 422 | register without a number |
| `DOCUMENT_NUMBER_NOT_ALLOWED` | 422 | a draft carries a number |
| `DOCUMENT_NUMBER_TAKEN` | 409 | unique `(file_id, type, number)` or `(company_id, type, number)` violated |
| `DOCUMENT_NUMBER_CONFLICT` | 409 | the series kept moving through 3 issue attempts |
| `DOCUMENT_RANGE_REQUIRED` | 422 | issuing a HOUSE document without `from_leg_id` and `to_leg_id` |
| `DOCUMENT_RANGE_INVALID` | 422 | a range leg is not on the file, or only one end is set |
| `DOCUMENT_STATUS_INVALID` | 409 | the action is not allowed from the current status |
| `DOCUMENT_ISSUE_NOT_ALLOWED` | 403 | issue or amend on a file whose role is not FORWARDER/CARRIER |
| `RELEASE_TYPE_REQUIRED` | 422 | sea document without a release type before ISSUED |
| `RELEASE_TYPE_NOT_ALLOWED` | 422 | release type on a non-sea document, or EBL outside a registered MBL |
| `VOID_REASON_REQUIRED` | 422 | void without a non-blank reason |
| `DOCUMENT_RENDER_FAILED` | 500 | the PDF renderer threw |
| `AWB_NUMBER_TAKEN` | 409 | a HAWB/MAWB number already exists in `airway_bills` |
| `LEG_IN_USE_BY_DOCUMENT` | 409 | deleting a leg that a non-void document uses as `from_leg_id` or `to_leg_id` |

`FileDomainError`'s status union widens to `403 | 404 | 409 | 422 | 500`.

## Review Focus

1. **Two drafts issued at the same moment** on the same series. Expected: two different consecutive numbers, none skipped and none repeated. Task 5 has `issues two drafts concurrently with consecutive numbers`.
2. **The storage write fails after the commit.** Expected: the document stays ISSUED, and `GET …/pdf` still answers a PDF by re-rendering. Task 5 has `re-renders the PDF when the stored file is missing`.
3. **A leg that a document uses is deleted, or the legs are reordered so the range runs backwards.**
   - Delete: `409 LEG_IN_USE_BY_DOCUMENT`; a VOID document does not block.
   - Reorder: the range is min..max of the two sequences, so it never breaks.
   - Tasks 1 and 4.
4. **A sparse draft is issued** (no notify party, no vessel). Expected: the PDF shows "—" for missing boxes and never the renderer's demo fallbacks ("Global Shipper S.L.", "MSC Vessel", "001A", "General Multimodal Cargo"). Task 5 has `buildRenderPayload never falls back to demo values`.
5. **Another company asks the vault route** `GET /api/documents/:id/pdf` for a transport-document PDF id. Expected: 404, because transport PDFs are served only through the file route. Task 7 has `vault PDF route refuses transport document ids`.

---

### Task 1: Vocabulary and the documents engine

**Files:**
- Modify: `src/scm/engines/shipment-file.vocabulary.ts`, `src/scm/engines/file-milestone-templates.ts`
- Create: `src/scm/engines/transport-documents.engine.ts`
- Test: `tests/transport-documents-engine.test.ts`; modify `tests/shipment-file-vocabulary.test.ts`

**Interfaces:**
- Produces (vocabulary): the tuples and helper tuples listed in Fixed values, with the types `TransportDocumentLevel`, `TransportDocumentType`, `TransportDocumentStatus`, `ReleaseType`, `FreightTerm`. Also `DOCUMENT_ALLOWED_CODES`.
- Produces (engine):
  - `levelAllowsType(level: TransportDocumentLevel, type: TransportDocumentType): boolean`
  - `isSeaDocument(type: TransportDocumentType): boolean`
  - `modesForPrimaryMode(mode: FilePrimaryMode): readonly LegMode[]`.
  - `documentModeMatches(type: TransportDocumentType, modes: readonly LegMode[]): boolean`. FBL is always true; an empty list is false for every other type.
  - `releaseTypeError(input: { type: TransportDocumentType; releaseType: ReleaseType | null; issuedByAtlas: boolean; targetStatus: TransportDocumentStatus }): "RELEASE_TYPE_REQUIRED" | "RELEASE_TYPE_NOT_ALLOWED" | null`
  - `interface DocumentActions { edit: boolean; issue: boolean; amend: boolean; release: boolean; void: boolean }`
  - `documentActions(input: { status: TransportDocumentStatus; issuedByAtlas: boolean; canEdit: boolean; canIssue: boolean }): DocumentActions`. The rules:
    - edit = canEdit and (DRAFT, or ISSUED and not issuedByAtlas);
    - issue = canIssue and DRAFT;
    - amend = canIssue, ISSUED and issuedByAtlas;
    - release = canEdit and ISSUED;
    - void = canEdit and status ≠ VOID.
  - `canIssueOnRole(role: FileUserRole): boolean`
  - `documentOwnerSide(level: TransportDocumentLevel): "PROVIDER" | "CARRIER"`
  - `formatDocumentNumber(prefix: string, n: number, padding: number): string`
  - `companySeriesCode(company: { id: string; groupCode: string | null }): string`
  - `defaultSeriesPrefix(type: TransportDocumentType, year: number, companyCode: string): string`
  - `legRange<L extends { id: string; sequence: number }>(legs: readonly L[], fromLegId: string, toLegId: string): L[] | null`. It returns the legs with sequence in [min, max] of the two ends, ordered by sequence, or null when either end is missing.

- [x] **Step 1: Write the failing engine tests** in `tests/transport-documents-engine.test.ts`, one `describe` per function:
  - `levelAllowsType`: HOUSE accepts HBL, FBL, HAWB, CMR, CIM and refuses MBL; MASTER and SUBMASTER accept MBL, SWB, MAWB and refuse HBL.
  - `documentModeMatches`:
    - `("HBL",["ROAD","BARGE"])` → true; `("HBL",["AIR"])` → false;
    - `("MAWB",["AIR"])` → true; `("CMR",["RAIL"])` → false; `("CIM",["RAIL"])` → true;
    - `("FBL",[])` → true; `("HBL",[])` → false.
  - `modesForPrimaryMode`: `SEA_LCL` → `["SEA"]`; `MULTIMODAL` → all five modes.
  - `releaseTypeError`:
    - HBL with null and target ISSUED → `RELEASE_TYPE_REQUIRED`;
    - HBL with null and target DRAFT → null;
    - HAWB with `TELEX` → `RELEASE_TYPE_NOT_ALLOWED`;
    - MBL registered (issuedByAtlas false) with `EBL` → null;
    - HBL with issuedByAtlas true and `EBL` → `RELEASE_TYPE_NOT_ALLOWED`.
  - `documentActions`: one case per status × issuedByAtlas, plus a RELEASED row whose only true action is `void`.
  - `canIssueOnRole`: FORWARDER and CARRIER → true; SELLER → false.
  - `formatDocumentNumber("HBL-2026-", 7, 5)` → `"HBL-2026-00007"`; `formatDocumentNumber("X-", 123456, 5)` → `"X-123456"`.
  - `companySeriesCode`:
    - `{id:"comp_atlas_01", groupCode:null}` → `"COMPAT"`;
    - `{id:"x", groupCode:" ac-me "}` → `"ACME"`.
  - `defaultSeriesPrefix`: `("HBL",2026,"ACME")` → `"HBL-2026-"`; `("HAWB",2026,"ACME")` → `"HAWB-ACME-2026-"`.
  - `legRange`:
    - from sequence 3, to sequence 1 → legs 1, 2, 3 in order;
    - an unknown id → null.
- [x] **Step 2: Run them and see them fail.** Run `pnpm vitest run tests/transport-documents-engine.test.ts`. Expected: FAIL, module not found.
- [x] **Step 3: Add the vocabulary, `DOCUMENT_ALLOWED_CODES` and the engine.** Update `tests/shipment-file-vocabulary.test.ts`: the milestone code count becomes 47, and the two new codes are present.
- [x] **Step 4: Run them and see them pass.** Run `pnpm vitest run tests/transport-documents-engine.test.ts tests/shipment-file-vocabulary.test.ts tests/file-legs-engine.test.ts`. Expected: PASS.
- [x] **Step 5: Commit** with `feat(files): transport document vocabulary and engine (ADR 0092)`.

### Task 2: Schema and migration

**Files:**
- Create: `src/db/schema/shipment-file-transport.ts`, the folder `drizzle/<timestamp>_transport_documents/` (generated)
- Modify: `src/db/schema/index.ts` (export the new file), `tests/helpers/shipment-file-cleanup.ts`
- Test: `tests/shipment-file-documents-migration.test.ts`

**Interfaces:**
- Consumes: Task 1 tuples. Use `sql` lists built from them for the CHECKs, as `legModesSql` does in `shipment-files.ts`.
- Produces: `transportDocuments`, `documentNumberSeries`, `TransportDocumentRow = typeof transportDocuments.$inferSelect`, and `DocumentSeriesRow`.

**`transport_documents`** has the columns of spec §6.3, without `consolidation_id` (Delivery 4) and `mletr_record_id` (Delivery 3):
- `file_id` is nullable, with FK ON DELETE CASCADE.
- `revision` is NOT NULL default 0; `number_of_originals` defaults to 3; `issued_by_atlas` is integer boolean NOT NULL.
- `pdf_document_id` references `documents.id` ON DELETE SET NULL.
- `airway_bill_id` references `airway_bills.id` ON DELETE RESTRICT and is unique.
- `road_consignment_id` references `road_consignments.id` ON DELETE RESTRICT.
- `from_leg_id` and `to_leg_id` reference `file_legs.id` with no cascade, so that SQLite refuses a raw delete of a leg in use.
- `...commonAuditFields`.
- **CHECKs:**
  - `file_id IS NOT NULL`. Delivery 4 replaces it with "exactly one of file and consolidation";
  - `level` in the levels; `document_type` in the types; `status` in the statuses; `release_type` null or in the release types; `freight_terms` null or in the freight terms;
  - `level <> 'HOUSE' OR document_type IN (house types)`;
  - `level = 'HOUSE' OR document_type IN (master types)`;
  - `status = 'DRAFT' OR number IS NOT NULL`.
- **Indexes:**
  - partial unique `(company_id, document_type, number) WHERE issued_by_atlas = 1`;
  - unique `(file_id, document_type, number)`;
  - index `(file_id)`.

**`document_number_series`** has the columns of spec §6.3, a unique `(company_id, document_type, year)`, and `...commonAuditFields`.

- [x] **Step 1: Write the failing migration test** `tests/shipment-file-documents-migration.test.ts`. Copy the setup of `tests/shipment-file-legs-migration.test.ts`: create a `test_` file, then insert raw rows. Assertions:
  - inserting a HOUSE row with `file_id` null rejects (CHECK);
  - a MASTER row with type HBL rejects;
  - an ISSUED row with a null number rejects;
  - a release type `FOO` rejects;
  - two `issued_by_atlas = 1` rows with the same company, type and number reject (unique), while two `issued_by_atlas = 0` rows on different files with the same number insert;
  - deleting a `file_legs` row referenced by `from_leg_id` rejects (FK);
  - two series rows for the same company, type and year reject.
- [x] **Step 2: Run it and see it fail.** Run `pnpm vitest run tests/shipment-file-documents-migration.test.ts`. Expected: FAIL, table not found.
- [x] **Step 3: Write the schema.** Run `pnpm run db:generate`, check that the generated SQL holds exactly the two tables, their CHECKs and their indexes, then run `pnpm run db:migrate`.
- [x] **Step 4: Extend the cleanup.** In `deleteTestShipmentFiles`, before deleting the files, collect each `transport_documents` row of the files. Then delete, in this order:
  1. the documents rows;
  2. their `airway_bills` rows (`airway_bill_id`);
  3. every `documents` row whose id starts with `doc_tdoc_` and whose `url` contains `/api/files/<fileId>/documents/`;
  4. the series rows of `test_` companies only.

  Also delete the PDF files under `data/documents/` that those rows name (`fs.rmSync(path, { force: true })`).
- [x] **Step 5: Run the checks and see them pass.** Run `pnpm vitest run tests/shipment-file-documents-migration.test.ts` and `node scripts/check-ddl-drift.mjs`. Expected: PASS, and no drift.
- [x] **Step 6: Commit** with `feat(files): transport_documents and document_number_series tables (ADR 0092)`.

### Task 3: Number series

**Files:**
- Create: `src/modules/shipment-files/document-number-series.service.ts`, `src/modules/shipment-files/document-number-series.routes.ts`
- Modify: `src/modules/shipment-files/shipment-files.schemas.ts` (`PatchSeriesBodySchema`, error codes table, `FileDomainError` 500), `src/routes/index.ts` (register at prefix `/api/document-number-series`), `tests/security/tenant-scope-inventory.test.ts` (map the routes to `document-number-series.service.ts`, which uses `assertTenantAccess`)
- Test: `tests/document-number-series.test.ts`

**Interfaces:**
- Consumes: `formatDocumentNumber`, `defaultSeriesPrefix`, `companySeriesCode` (Task 1); `documentNumberSeries` (Task 2).
- Produces:
  - `peekNextNumber(tx: DbTx, companyId: string, type: TransportDocumentType, year: number): Promise<{ number: string; seq: number }>`. It reads the row, or the defaults when no row exists. It writes nothing.
  - `takeNumber(tx: DbTx, companyId: string, type: TransportDocumentType, year: number, expectedSeq: number): Promise<string | null>`.
    - It first runs `INSERT … ON CONFLICT DO NOTHING` with the defaults.
    - Then it runs `UPDATE document_number_series SET next_number = next_number + 1, updated_at = ? WHERE company_id = ? AND document_type = ? AND year = ? AND next_number = ? RETURNING prefix, next_number - 1 AS seq, padding`.
    - It returns the formatted number, or null when no row matched because another issue took the number first.
  - `patchSeries(caller: FileCaller, id: string, body: PatchSeriesBody): Promise<DocumentSeriesRow>`. It applies `assertTenantAccess(series.companyId, …)` and maps a denial to 404.
  - `PatchSeriesBodySchema`: `{ prefix?: string (1..20, trimmed), padding?: int 1..10 }` with at least one key.
  - Route `PATCH /api/document-number-series/:id` with `preHandler: [authMiddleware, requireRole(["ADMIN"])]`.

- [x] **Step 1: Write the failing tests** in `tests/document-number-series.test.ts`:
  - `first number of the year is <TYPE>-<YYYY>-00001`: peek and take on a `test_` company give `HBL-2026-00001`, then the next peek gives `HBL-2026-00002`.
  - `series are per company, type and year`: HBL 2026, HBL 2027 and MBL 2026 each start at 00001.
  - `HAWB default prefix carries the company code`.
  - `take with a stale expectedSeq returns null and does not move the series`.
  - `peek writes nothing`: no row exists after a peek on a fresh type.
  - `patchSeries changes prefix and padding for future numbers only`.
  - `patchSeries on another company's series is NOT_FOUND`.
  - Route test (`app.inject`, auth mocked): a non-ADMIN role gets 403.
- [x] **Step 2: Run them and see them fail.** Run `pnpm vitest run tests/document-number-series.test.ts`. Expected: FAIL.
- [x] **Step 3: Implement the service, the route, the schema, the error codes table and the inventory entry.**
- [x] **Step 4: Run them and see them pass.** Run `pnpm vitest run tests/document-number-series.test.ts tests/security/tenant-scope-inventory.test.ts`. Expected: PASS.
- [x] **Step 5: Commit** with `feat(files): per-company document number series (ADR 0092)`.

### Task 4: Register, draft, patch and the read model

**Files:**
- Create: `src/modules/shipment-files/transport-documents.service.ts`
- Modify:
  - `shipment-files.schemas.ts`: `CreateDocumentBodySchema` and `PatchDocumentBodySchema`;
  - `file-milestones.service.ts`: the event union;
  - `file-legs.service.ts`: `deleteLeg` refuses `LEG_IN_USE_BY_DOCUMENT`;
  - `shipment-files.service.ts`: `FileAggregate.documents` filled by `listDocumentsForFile`.
- Test: `tests/shipment-file-documents-service.test.ts`

**Interfaces:**
- Consumes:
  - Task 1 engine;
  - `loadFileForCaller`, `loadWritableFile`, `writeMilestone`, `publishFileEvent` (file-milestones service);
  - `canEditTransportItem` (file-legs engine);
  - `isUniqueViolation` (file-backfill service);
  - `assertLinkTargetsOwned`'s `ROAD_CONSIGNMENT` predicate, for `roadConsignmentId`.
- Produces:
  - `CreateDocumentBodySchema`:
    - `level`, `documentType`, `issuedByAtlas: boolean`;
    - optional: `number`, `issuedAt` (ISO datetime, register only), `releaseType`, `issuerAddressId`, `shipperAddressId`, `consigneeAddressId`, `notifyAddressId`, `fromLegId`, `toLegId`, `packages` (int ≥ 0), `packageType`, `grossWeightKg` (≥ 0), `volumeCbm` (≥ 0), `goodsDescription` (≤ 2000), `marksAndNumbers` (≤ 2000), `freightTerms`, `placeOfIssue`, `numberOfOriginals` (int 1..10), `airwayBillId`, `roadConsignmentId`.
  - `PatchDocumentBodySchema`: the optional fields above, each also nullable, except `level`, `documentType` and `issuedByAtlas`. At least one key.
  - `type TransportDocumentView = TransportDocumentRow & { canEdit: boolean; canIssue: boolean; actions: DocumentActions; segmentCode: TransportSegmentCode; milestones: MilestoneView[]; issuerLabel: string | null; shipperLabel: string | null; consigneeLabel: string | null; notifyLabel: string | null }`. Labels are built like `LegView.fromLabel`.
  - `listDocumentsForFile(tx: DbTx, file: FileRow, caller: FileCaller): Promise<TransportDocumentView[]>`, ordered by level (HOUSE, MASTER, SUBMASTER), then `created_at`.
  - `createDocument(caller: FileCaller, fileId: string, body: CreateDocumentBody): Promise<TransportDocumentView>`
  - `patchDocument(caller: FileCaller, fileId: string, docId: string, body: PatchDocumentBody): Promise<TransportDocumentView>`
  - `getDocumentView(tx: DbTx, file: FileRow, caller: FileCaller, docId: string): Promise<TransportDocumentView>`, which answers NOT_FOUND when the document is not on the file.
  - These internal helpers, exported for Task 5:
    - `loadDocument(tx: DbTx, fileId: string, docId: string): Promise<TransportDocumentRow>`;
    - `documentSegment(tx: DbTx, file: FileRow, doc: Pick<TransportDocumentRow, "fromLegId">): Promise<SegmentRow>`;
    - `assertDocumentEditable(file: FileRow, segment: SegmentRow): void`, which throws 403 FILE_SEGMENT_NOT_OWNED;
    - `validateDocument(tx: DbTx, file: FileRow, values: DocumentValues, targetStatus: TransportDocumentStatus): Promise<void>`;
    - `recordDocumentMilestone(tx: DbTx, caller: FileCaller, file: FileRow, doc: TransportDocumentRow, code: "DOCUMENT_ISSUED" | "DOCUMENT_RELEASED", at: Date, source: "MANUAL" | "SYSTEM"): Promise<void>`.
  - `FileAggregate.documents: TransportDocumentView[]`.

**Rules:**
- **`validateDocument` checks, in this order:**
  1. level against type;
  2. the range: both ends set or neither, and both on the file (`DOCUMENT_RANGE_INVALID`);
  3. the mode: the modes of the range legs, or `modesForPrimaryMode(file.primaryMode)` without legs;
  4. `releaseTypeError`;
  5. `roadConsignmentId` only on CMR, and owned through the ROAD_CONSIGNMENT predicate (404 otherwise);
  6. `airwayBillId` only on HAWB/MAWB and only for a super admin (403 `LINK_TYPE_OPERATOR_ONLY` otherwise).
- **Create:**
  - `issuedByAtlas: false` is a register. The number is required, the status is ISSUED, `issued_at` = `issuedAt ?? now`, the milestone DOCUMENT_ISSUED is written with source MANUAL, and `file.document_registered` is emitted. HAWB/MAWB call `ensureAirwayBill` (Task 6). Until Task 6 lands, that call is a no-op stub exported from `transport-document-awb.ts`.
  - `issuedByAtlas: true` is a draft. A number gives `DOCUMENT_NUMBER_NOT_ALLOWED`, and the status is DRAFT. Drafts need the file role to allow issuing (`DOCUMENT_ISSUE_NOT_ALLOWED`).
  - The edit right follows `documentSegment`.
  - A unique violation maps to `DOCUMENT_NUMBER_TAKEN`.
- **Patch:** allowed only when `documentActions(...).edit` is true, otherwise `DOCUMENT_STATUS_INVALID`. It merges the body over the row and re-runs `validateDocument` with the row's status as the target.
- **`recordDocumentMilestone`:**
  - It finds the DOCUMENT milestone row of that code for the document, or inserts it with `scopeType "DOCUMENT"`, `scopeRefId` = the document id, the segment of `documentSegment`, and `ownerSide = documentOwnerSide(level)`. Use the same id scheme as `insertLegInTx`.
  - It then calls `writeMilestone(tx, caller, file, segment, row, { actualAt: at }, { source })`.
- **`deleteLeg`:** before deleting, it refuses with 409 `LEG_IN_USE_BY_DOCUMENT` when a `transport_documents` row with status ≠ VOID has `from_leg_id` or `to_leg_id` = the leg. Before deleting a leg that only VOID documents use, it sets those documents' leg ids to null.

- [x] **Step 1: Write the failing service tests** in `tests/shipment-file-documents-service.test.ts`. Set up like `tests/shipment-file-legs-service.test.ts`: a `test_` FORWARDER file with an OWN MAIN_CARRIAGE segment, a ROAD pre-carriage leg 1 and a SEA main leg 2.
  - `registers an MBL with its number`: status ISSUED, `issuedByAtlas` false, one DOCUMENT_ISSUED milestone whose actual equals `issuedAt`, scope ref = the document id, owner side CARRIER, and a `file.document_registered` outbox row.
  - `register without a number is DOCUMENT_NUMBER_REQUIRED`.
  - `creates an HBL draft without a number`; a draft with a number is `DOCUMENT_NUMBER_NOT_ALLOWED`.
  - `refuses a MASTER typed HBL` → `DOCUMENT_LEVEL_TYPE_MISMATCH`.
  - `HBL over a ROAD-only range is DOCUMENT_MODE_MISMATCH`; the same HBL over legs 1–2 passes.
  - `registered HAWB without legs on a SEA_FCL file is DOCUMENT_MODE_MISMATCH`.
  - `sea document registered without release type is RELEASE_TYPE_REQUIRED`; `CMR with TELEX is RELEASE_TYPE_NOT_ALLOWED`.
  - `registering the same HBL number twice on one file is DOCUMENT_NUMBER_TAKEN`.
  - `draft on a SELLER-role file is DOCUMENT_ISSUE_NOT_ALLOWED`; register on the same file passes.
  - `range starting in a counterparty segment is FILE_SEGMENT_NOT_OWNED`.
  - `patch edits a draft; patch on a RELEASED document is DOCUMENT_STATUS_INVALID`.
  - `deleting a leg used by a document is LEG_IN_USE_BY_DOCUMENT; after void it deletes`.
  - `reordering legs keeps the range readable` (`legRange` from the view's leg ids still returns both legs).
  - `another company's caller gets NOT_FOUND on create and patch`.
  - `getFile aggregate lists documents with canEdit, canIssue and actions`.
- [x] **Step 2: Run them and see them fail.** Run `pnpm vitest run tests/shipment-file-documents-service.test.ts`. Expected: FAIL.
- [x] **Step 3: Implement** the schemas, the service, the `deleteLeg` guard, the event union and the aggregate field. Check that `wc -l src/modules/shipment-files/shipment-files.service.ts` stays under 930.
- [x] **Step 4: Run them and see them pass.** Run `pnpm vitest run tests/shipment-file-documents-service.test.ts tests/shipment-file-legs-service.test.ts`. Expected: PASS.
- [x] **Step 5: Commit** with `feat(files): register and draft transport documents (ADR 0092)`.

### Task 5: Issue, amend, release, void and the PDF

**Files:**
- Create: `src/modules/shipment-files/transport-document-lifecycle.service.ts`, `src/modules/shipment-files/transport-document-pdf.ts`
- Modify:
  - `src/services/pdf/generators/core-operations.pdf.ts`: optional `HBLData` fields;
  - `src/services/documents/document-signer.service.ts`: the HBL case maps them; new statics `buildSeal` and `storagePath`;
  - `shipment-files.schemas.ts`: `ReleaseDocumentBodySchema`, `VoidDocumentBodySchema`.
- Test: `tests/shipment-file-documents-lifecycle.test.ts`, `tests/transport-document-pdf.test.ts`

**Interfaces:**
- Consumes: Task 3 `peekNextNumber` and `takeNumber`; Task 4 helpers; `DocumentSignerService.renderPdf`.
- Produces:
  - `HBLData` gains these optional fields; `generateHBL` prints each box only when it is set, and prints `blNumber` instead of the derived `HBL-<id>` when given. Existing callers are unchanged.
    - `title?: string`;
    - `blNumber?: string`;
    - `placeOfReceipt?: string`;
    - `placeOfDelivery?: string`;
    - `routing?: string[]` (one line per leg in range: `"<n>. <MODE> <from> → <to> <means/ref>"`);
    - `freightTerms?: string`;
    - `numberOfOriginals?: number`;
    - `placeOfIssue?: string`;
    - `releaseType?: string`;
    - `amendment?: number` (printed as `"Amendment N"` when > 0).
  - `DocumentSignerService.buildSeal(pdf: Buffer, signer: { signedBy: string; signerTitle: string }): { sha256Hash: string; status: "SIGNED"; signedBy: string; signerTitle: string; signerCertificate: string; signedAt: Date }`. It is pure, and its certificate format is the one `signDocument` already uses.
  - `DocumentSignerService.storagePath(documentId: string): string`, extracted from `getDocumentPdf`'s traversal guard and reused there.
  - In `transport-document-pdf.ts`:
    - `renderTypeFor(type: TransportDocumentType): "HBL" | "AWB" | "ECMR" | "CIM"`. HBL, FBL, MBL and SWB give `"HBL"`, each with its own `title` ("HOUSE BILL OF LADING", "FIATA MULTIMODAL BILL OF LADING", "MASTER BILL OF LADING", "SEA WAYBILL"). HAWB and MAWB give `"AWB"`, CMR gives `"ECMR"` and CIM gives `"CIM"`.
    - `buildRenderPayload(input: RenderInput): { renderType: "HBL" | "AWB" | "ECMR" | "CIM"; payload: Record<string, unknown> }`. It is pure. `RenderInput` = the document row, the number, the revision, the party labels, the range legs with their address labels, and `issuedAt`. Every string box the renderer has a demo fallback for is filled, with "—" when unknown.
    - `renderDocumentPdf(input: RenderInput): Promise<{ bytes: Buffer; payload: Record<string, unknown> }>`. Any throw becomes `FileDomainError("DOCUMENT_RENDER_FAILED", 500)`.
    - `writeDocumentPdf(documentId: string, bytes: Buffer): void`. It writes to `storagePath`; the caller logs a failure and does not rethrow it.
    - `readDocumentPdf(caller: FileCaller, fileId: string, docId: string): Promise<Buffer>`.
      - It loads the file for the caller and the document on the file.
      - It answers 404 when `pdf_document_id` is null.
      - Otherwise it reads the stored file, or re-renders with `renderPdf(payload.renderType, payload)` and caches the bytes.
    - `TRANSPORT_PDF_ID_PREFIX = "doc_tdoc_"`.
  - In `transport-document-lifecycle.service.ts`, each function returns the view:
    - `issueDocument(caller, fileId, docId, opts?: { now?: Date }): Promise<TransportDocumentView>`;
    - `amendDocument(caller, fileId, docId): Promise<TransportDocumentView>`;
    - `releaseDocument(caller, fileId, docId, body: { releasedAt?: Date }): Promise<TransportDocumentView>`;
    - `voidDocument(caller, fileId, docId, body: { reason: string }): Promise<TransportDocumentView>`.

**Issue algorithm.** This is the only non-obvious body. It keeps "render first" while the number printed on the PDF must be the one taken:
```
for attempt in 1..3:
  read (no tx): file = loadWritableFile; doc = loadDocument; require DRAFT and actions.issue
    (DOCUMENT_STATUS_INVALID / DOCUMENT_ISSUE_NOT_ALLOWED); HOUSE needs a range (DOCUMENT_RANGE_REQUIRED);
    validateDocument(..., "ISSUED"); year = (opts.now ?? new Date()).getUTCFullYear()
  { number, seq } = peekNextNumber(db, file.companyId, doc.documentType, year)
  { bytes, payload } = renderDocumentPdf(... number, revision 0 ...)      // throws 500, nothing written
  seal = buildSeal(bytes, { signedBy: caller.userId, signerTitle: <company name> })
  committed = db.transaction(tx =>
    taken = takeNumber(tx, ..., seq); if taken === null return null     // lost the race: retry
    insert documents { id: doc_tdoc_<uuid>, type: documentType, name: number, documentReference: number,
      shipmentId: primary shipment or null, payloadData: { ...payload, renderType }, url:
      /api/files/<fileId>/documents/<docId>/pdf, fileSize: bytes.length, uploadedBy: caller.userId, ...seal }
    update transport_documents set status ISSUED, number, issued_at = now, pdf_document_id
    recordDocumentMilestone(DOCUMENT_ISSUED, now, SYSTEM); HAWB/MAWB → ensureAirwayBill (Task 6)
    publishFileEvent("file.document_issued", { documentId, documentType, number })
    return pdfId)
  if committed: try writeDocumentPdf(committed, bytes) catch log; return view
throw DOCUMENT_NUMBER_CONFLICT (409)
```

- **Amend** follows the same pattern without the series:
  - it needs `actions.amend`;
  - it renders with revision + 1 and `amendment: revision + 1`;
  - in one transaction, it inserts a new `documents` row, sets `revision` and `pdf_document_id`, and emits `file.document_amended`;
  - the previous `documents` row stays.
- **Release** needs `actions.release`. It sets RELEASED and `released_at = releasedAt ?? now`, records DOCUMENT_RELEASED with source MANUAL when `releasedAt` is given and SYSTEM otherwise, and emits `file.document_released`.
- **Void** needs `actions.void`. A blank reason after trimming is `VOID_REASON_REQUIRED`. It sets VOID, `voided_at` and `void_reason`, emits `file.document_voided`, and leaves the number and the milestones as they are.

- [x] **Step 1: Write the failing PDF tests** in `tests/transport-document-pdf.test.ts`:
  - `renderTypeFor maps every type`.
  - `buildRenderPayload never falls back to demo values`: render a sparse HBL draft (no notify, no vessel) and check that the stringified payload contains none of `Global Shipper S.L.`, `Atlas Client Corp`, `MSC Vessel`, `001A`, `General Multimodal Cargo`, and that `blNumber` equals the given number.
  - `HAWB payload takes airports from the AIR leg un_locode`: from `ESMAD` and to `USMIA` give `MAD` and `MIA`.
  - `renders a PDF buffer for HBL, HAWB, CMR and CIM`: each result starts with `%PDF`.
  - `buildSeal hashes the bytes`: `sha256Hash` equals `crypto.createHash("sha256").update(bytes).digest("hex")`.
- [x] **Step 2: Write the failing lifecycle tests** in `tests/shipment-file-documents-lifecycle.test.ts`, using the Task 4 setup and a `test_` company:
  - `issues a draft with the next series number`: number `HBL-<year>-00001`, status ISSUED, `issued_at` set, a `documents` row with `document_reference` = number, `status` SIGNED and `url` under `/api/files/`, one DOCUMENT_ISSUED milestone with source SYSTEM, and a `file.document_issued` event.
  - `second issue takes 00002; a different year starts at 00001` (`opts.now`).
  - `a failed render consumes no number`: `vi.spyOn(DocumentSignerService, "renderPdf").mockRejectedValueOnce(new Error("boom"))` gives a rejection with `DOCUMENT_RENDER_FAILED` (500), the document stays DRAFT, no `documents` row exists, and the next issue still gets 00001.
  - `issues two drafts concurrently with consecutive numbers`: `Promise.all` over two drafts gives the sorted numbers `[…00001, …00002]`.
  - `re-renders the PDF when the stored file is missing`: issue, delete the stored file, then `readDocumentPdf` returns a buffer starting with `%PDF` and the file exists again.
  - `amend raises the revision and keeps the number`: revision 1, the same number, a new `pdf_document_id`, and the old `documents` row still present.
  - `amend on a registered document is DOCUMENT_STATUS_INVALID`.
  - `release sets RELEASED and writes DOCUMENT_RELEASED`; after release, patch is `DOCUMENT_STATUS_INVALID` and void is still allowed.
  - `void needs a reason`: `"  "` gives `VOID_REASON_REQUIRED`; a real reason gives VOID, with the number kept.
  - `issue a HOUSE draft without a range is DOCUMENT_RANGE_REQUIRED`.
  - `issue on a SELLER-role file is DOCUMENT_ISSUE_NOT_ALLOWED`.
- [x] **Step 3: Run them and see them fail.** Run `pnpm vitest run tests/transport-document-pdf.test.ts tests/shipment-file-documents-lifecycle.test.ts`. Expected: FAIL.
- [x] **Step 4: Implement** the HBLData extension, `buildSeal` and `storagePath`, the PDF module and the lifecycle service.
- [x] **Step 5: Run them and see them pass.** Run `pnpm vitest run tests/transport-document-pdf.test.ts tests/shipment-file-documents-lifecycle.test.ts`, then `pnpm vitest run pdf document-signer documents` (Vitest filters test files by those name fragments). Expected: PASS.
- [x] **Step 6: Commit** with `feat(files): issue, amend, release and void transport documents with sealed PDF (ADR 0092)`.

### Task 6: Air waybill ownership

**Files:**
- Modify: `src/modules/shipment-files/transport-document-awb.ts` (replace the Task 4 stub), `src/modules/shipment-files/file-link-ownership.ts`, `src/modules/shipment-files/file-link-candidates.service.ts` (only if it special-cases AWB for tenants), and every frontend reference to `LINK_TYPE_OPERATOR_ONLY` for AWB in `components/ShipmentFile/lib/links.ts`
- Test: `tests/shipment-file-documents-awb.test.ts`

**Interfaces:**
- Consumes: `airwayBills`; Task 4 `loadDocument`; `legRange` (Task 1).
- Produces:
  - `ensureAirwayBill(tx: DbTx, caller: FileCaller, file: FileRow, doc: TransportDocumentRow): Promise<string | null>`.
    - It returns the linked AWB id, or null for types other than HAWB/MAWB.
    - When `doc.airwayBillId` is set, it returns it.
    - When `airway_bills.awb_number = doc.number` exists, it throws 409 `AWB_NUMBER_TAKEN`. The message names no holder.
    - Otherwise it inserts the AWB and sets `transport_documents.airway_bill_id`. The fields:
      - `type` = HAWB or MAWB; `awbNumber` = the number;
      - airports and `flightNumber` from the first AIR leg in range (Fixed values);
      - `pieces` = packages ?? 1; `grossWeightKg` and `volumeCbm` ?? 0;
      - `status` DRAFT, which is the column default.
  - `linkTargetPredicate("AIRWAY_BILL", company, isSuperAdmin)` always returns a descriptor.
    - For a super admin, `where` is undefined, as today.
    - For anyone else, `where` = `EXISTS (SELECT 1 FROM transport_documents td WHERE td.airway_bill_id = airway_bills.id AND td.company_id = <company>)`.
    - `assertOwned` therefore answers NOT_FOUND for an unowned AWB and a tenant. The `LINK_TYPE_OPERATOR_ONLY` throw is removed from the link path; it stays for a tenant passing `airwayBillId` on a document (Task 4).
    - Update the JSDoc of both functions.

- [x] **Step 1: Write the failing tests** in `tests/shipment-file-documents-awb.test.ts`, on a `test_` file with an AIR main leg from `ESMAD` to `USMIA`:
  - `registering a HAWB creates its airway bill`: one `airway_bills` row with `awb_number` = number, type HAWB, origin MAD, destination MIA, and `transport_documents.airway_bill_id` set.
  - `issuing a HAWB draft creates the airway bill with the series number` (`HAWB-<code>-<year>-00001`).
  - `a number already in airway_bills is AWB_NUMBER_TAKEN`. Pre-insert a `test_` AWB with no document; the body contains no other company id.
  - `tenant link candidates include the owned AWB`: run `file-link-candidates` for the tenant caller with type AIRWAY_BILL and find the AWB; an unrelated `test_` AWB is absent.
  - `tenant can link the owned AWB`: `addLink` with `airwayBillId` passes; with the unrelated AWB it is NOT_FOUND.
  - `a tenant passing airwayBillId on a document is LINK_TYPE_OPERATOR_ONLY`.
- [x] **Step 2: Run them and see them fail.** Run `pnpm vitest run tests/shipment-file-documents-awb.test.ts`. Expected: FAIL.
- [x] **Step 3: Implement** the AWB module, the predicate and any frontend copy or lib change that still says AWB links are operator-only.
- [x] **Step 4: Run them and see them pass.** Run `pnpm vitest run tests/shipment-file-documents-awb.test.ts` and every existing test file under `tests/` and `src/modules/shipment-files/` that mentions `AIRWAY_BILL` (find them with `grep -rl AIRWAY_BILL tests src/modules/shipment-files`). Expected: PASS. An existing assertion that a tenant gets `LINK_TYPE_OPERATOR_ONLY` on a link changes to NOT_FOUND for an unowned AWB.
- [x] **Step 5: Commit** with `feat(files): air waybills owned through their transport document (ADR 0092)`.

### Task 7: Routes

**Files:**
- Create: `src/modules/shipment-files/transport-documents.routes.ts`, `src/modules/shipment-files/transport-documents.routes.test.ts`
- Modify: `src/routes/index.ts` (register at `/api/files`, next to `fileLegsRoutes`), `tests/security/tenant-scope-inventory.test.ts` (map to `src/modules/shipment-files/file-milestones.service.ts`, as for the legs routes), `src/routes/documents.routes.ts` (the vault `GET /:id/pdf` answers 404 for ids starting with `TRANSPORT_PDF_ID_PREFIX`)

**Interfaces:**
- Consumes: Tasks 4–5 services; `callerOf`, `parseOrReply`, `respond`, `ERRORS`, `FILES_TAG` (route helpers).
- Produces these routes. Every one has `preHandler: [authMiddleware]`, and `DOC_PARAMS = buildParamsSchema({ id, docId })`.

  | Route | Body | Success |
  |---|---|---|
  | `POST /api/files/:id/documents` | `CreateDocumentBodySchema` | 201 view |
  | `PATCH /api/files/:id/documents/:docId` | `PatchDocumentBodySchema` | 200 view |
  | `GET /api/files/:id/documents/:docId/issue-preview` | — | 200 `{ number }` from `peekNextNumber`, which writes nothing; it answers `DOCUMENT_STATUS_INVALID` unless the document is DRAFT and `actions.issue` is true |
  | `POST …/:docId/issue` | — | 200 view |
  | `POST …/:docId/amend` | — | 200 view |
  | `POST …/:docId/release` | `ReleaseDocumentBodySchema` `{ releasedAt?: ISO datetime }` | 200 view |
  | `POST …/:docId/void` | `VoidDocumentBodySchema` `{ reason: string 1..500 }` | 200 view |
  | `GET …/:docId/pdf` | — | 200 `application/pdf`, `Content-Disposition: inline; filename="<number>.pdf"` |

  The `issue-preview` route is not in the spec's table. It backs the spec's "confirmation that shows the next number"; record it in the ADR.

- [x] **Step 1: Write the failing route tests.** Copy the mock setup of `file-legs.routes.test.ts`:
  - `POST documents registers (201)`, and an invalid body gives 400.
  - `draft → issue-preview → issue`: the preview number equals the issued number.
  - `amend, release and void answer 200`; void without a reason gives 400 (schema) or 422.
  - `PDF route answers application/pdf for the owner`: the content-type header and a body starting with `%PDF`.
  - `PDF route is 404 for another company`: with the company mocked to another `test_` company, the answer is 404 from the service, or 403 from the central guard over HTTP. Assert the status the legs route test observes for a cross-tenant call and note which one it is.
  - `vault PDF route refuses transport document ids`: `GET /api/documents/<doc_tdoc_ id>/pdf` gives 404.
  - `GET /api/files/:id includes documents` with `canEdit`, `canIssue` and `actions`.
- [x] **Step 2: Run them and see them fail.** Run `pnpm vitest run src/modules/shipment-files/transport-documents.routes.test.ts`. Expected: FAIL.
- [x] **Step 3: Implement** the routes, the registration, the inventory entry and the vault guard.
- [x] **Step 4: Run them and see them pass.** Run `pnpm vitest run src/modules/shipment-files tests/security/tenant-scope-inventory.test.ts`. Expected: PASS. Then run `pnpm run type-check`, `pnpm run lint` and `pnpm run check:file-sizes`; all must pass.
- [x] **Step 5: Commit** with `feat(files): transport document routes and protected PDF (ADR 0092)`.

### Task 8: Demo seed

**Files:**
- Create: `src/db/seeds/transport-documents.seed.ts`
- Modify: `src/db/seeds/shipment-files.seed.ts` (call it after `seedDemoLegs`), `tests/shipment-files-seed.test.ts`

**Interfaces:**
- Consumes: `createDocument` (Task 4) with a system caller, as `seedDemoLegs` builds one.
- Produces: `seedDemoTransportDocuments(): Promise<void>`. It is idempotent: it skips a document id that already exists. On the `sh_demo_01` file it creates:
  - `tdoc_demo_01_mbl`: a registered MBL with number `DEMO-MBL-0001`, release type `ORIGINAL`, range = the SEA leg, and `issuedAt` = the leg's planned departure or the seed's fixed date;
  - `tdoc_demo_01_hbl`: an HBL draft with range = the first leg to the last leg, the demo file's shipper and consignee, goods, packages and weight, and release type `ORIGINAL`.

  The seed does not issue documents, so it never writes PDFs or consumes series numbers.
  - If the demo file's role is not FORWARDER or CARRIER, the draft is created anyway, since a draft needs only the seed's system caller.
  - Check whether `createDocument` refuses a draft for a system caller on that role. If it does, give the demo file the FORWARDER role in the seed and say so in the commit body.

- [x] **Step 1: Write the failing seed test.** Extend `tests/shipment-files-seed.test.ts`: after `seedShipmentFiles`, the demo file has exactly those two documents, and a second seed run adds none.
- [x] **Step 2: Run it and see it fail.** Run `pnpm vitest run tests/shipment-files-seed.test.ts`. Expected: FAIL.
- [x] **Step 3: Implement the seed.**
- [x] **Step 4: Run it and see it pass.** Run `pnpm vitest run tests/shipment-files-seed.test.ts`. Expected: PASS.
- [x] **Step 5: Commit** with `feat(files): seed demo transport documents (ADR 0092)`.

### Task 9: Frontend types, hooks, helpers and copy

**Files:**
- Create:
  - `packages/frontend/src/components/ShipmentFile/types/documents.ts` (re-exported from `types/index.ts`, which is at 527 lines);
  - `components/ShipmentFile/hooks/useTransportDocuments.ts`;
  - `components/ShipmentFile/lib/documents.ts` and `components/ShipmentFile/lib/documentForm.ts`;
  - `lib/__tests__/documents.test.ts` and `lib/__tests__/documentForm.test.ts`.
- Modify: `types/index.ts` (`FileAggregate.documents`), the `hooks/index.ts` and `lib/index.ts` barrels, `packages/frontend/src/locales/{en,es,de,fr}.ts` (`shipmentFile.documents`)

**Interfaces:**
- Consumes: the response shapes of Tasks 4, 5 and 7. Mirror `TransportDocumentView` and `DocumentActions` field for field, with the vocabulary as string-literal unions.
- Produces:
  - Hooks, each invalidating the file query as the leg hooks do:
    - `useCreateDocument(fileId)`, `usePatchDocument(fileId)`, `useIssueDocument(fileId)`, `useAmendDocument(fileId)`, `useReleaseDocument(fileId)`, `useVoidDocument(fileId)`;
    - `useIssuePreview(fileId, docId, enabled)`;
    - `downloadDocumentPdf(fileId, docId, filename): Promise<void>`, built on `authFetch` and a blob download. Move `triggerBlobDownload` out of `hooks/useShipmentWorkspace360.ts` into `packages/frontend/src/lib/download.ts` and use it from both places.
  - `lib/documents.ts`:
    - `groupDocumentsByLevel(docs): Array<{ level: TransportDocumentLevel; docs: TransportDocument[] }>`, in the order HOUSE, MASTER, SUBMASTER, omitting empty groups;
    - `legRangeText(legs: FileLeg[], fromLegId: string | null, toLegId: string | null, t: TFunction): string | null`. It gives `"Legs 2–3: Singapore → Valencia"`, built from the first leg's from label and the last leg's to label, or `"Leg 2: …"` when both ends are one leg. It gives null without a range, and uses `"?"` for a missing label;
    - `typesForLevel(level): TransportDocumentType[]`;
    - `isSeaDocumentType(type): boolean`;
    - `documentErrorKey(code: string): string`, which maps the new error codes to `shipmentFile.documents.errors.<code>` and falls back to the generic file error.
  - `lib/documentForm.ts`, following the `legForm.ts` pattern:
    - `DocumentFormState`;
    - `emptyDocumentForm(level)`;
    - `documentFormFromView(doc)`;
    - `documentFormToCreateBody(state, issuedByAtlas)` and `documentFormToPatchBody(state, original)`, which sends changed keys only, with null for cleared fields;
    - `validateDocumentForm(state, mode: "register" | "draft"): Record<string, string>`, returning i18n keys:
      - a number is required in register mode;
      - a release type is required for sea types in register mode;
      - range ends both set or both empty;
      - numbers ≥ 0.
- **Copy** in all four locales:
  - the panel title "Transport documents" and its empty text;
  - level, type, status, release type and freight term labels;
  - the actions "Register", "New draft", "Edit", "Issue", "Amend", "Release", "Void" and "Download PDF";
  - the issue confirmation "Issue {{type}} number {{number}}? The number cannot be reused.";
  - the void reason label;
  - the range text keys;
  - one error message per new error code.

- [x] **Step 1: Write the failing helper tests:**
  - `legRangeText`: range 2–3 gives `"Legs 2–3: Singapore → Valencia"`; one leg gives `"Leg 2: …"`; no range gives null; a reversed from/to gives the same text as the ordered one.
  - `groupDocumentsByLevel`: the group order, and empty groups left out.
  - `documentFormToPatchBody` sends only changed keys and null for a cleared field.
  - `validateDocumentForm`: a register without a number, an HBL register without a release type, and a single range end.
- [x] **Step 2: Run them and see them fail.** Run `pnpm --filter @atlas/frontend exec vitest run src/components/ShipmentFile/lib/__tests__/documents.test.ts src/components/ShipmentFile/lib/__tests__/documentForm.test.ts`. Expected: FAIL.
- [x] **Step 3: Implement** the types, hooks, helpers, the download move and the copy in all four locales.
- [x] **Step 4: Run them and see them pass.** Run the same command, then `pnpm run type-check`. Expected: PASS.
- [x] **Step 5: Commit** with `feat(files): frontend transport document model, hooks and copy (ADR 0092)`.

### Task 10: Documents panel, drawer, modals and E2E

**Files:**
- Create:
  - `components/ShipmentFile/Panel/Documents.tsx` and `Panel/DocumentRow.tsx`;
  - `components/ShipmentFile/Drawer/TransportDocument.tsx`;
  - `components/ShipmentFile/Modal/IssueDocument.tsx` and `Modal/DocumentStatusAction.tsx` (release with an optional date, and void with a required reason, in one modal with a `kind` prop).
- Modify: the `Panel`, `Drawer` and `Modal` barrels, `pages/ShipmentFileWorkspaceModule.tsx` (render `<Documents>` after `<Legs>`), `tests/e2e/shipment-file.spec.ts`

**Interfaces:**
- Consumes: Task 9 hooks and helpers; `AddressPicker` (Drawer) for the parties, as `Drawer/Leg.tsx` does; the focus trap and modal pattern of `Modal/ReportMilestone.tsx`.
- Produces: the UI of spec §6.3:
  - Documents are grouped by level.
  - Each row shows the type, the number (or "Draft"), the status badge (tone as in the existing badges), the release type, `legRangeText`, and one button per true value in `actions`, plus "Download PDF" when `pdfDocumentId` is set.
  - Header buttons: "Register" always appears when the user may edit any transport segment (`editableLegSegments` not empty). "New draft" appears only when it does and the file role is FORWARDER or CARRIER.
  - The drawer:
    - shows the level and type selects, filtered with `typesForLevel`;
    - shows the number in register mode only;
    - shows the release type only for sea types;
    - offers range selects listing the file's legs ("Leg n: from → to");
    - shows the cargo fields for HOUSE only;
    - shows errors with `documentErrorKey`.
  - The issue modal loads `useIssuePreview` and shows the confirmation copy with the number. Confirm calls `useIssueDocument`, then offers "Download PDF".

- [x] **Step 1: Extend the E2E.** In `tests/e2e/shipment-file.spec.ts`, add `documents panel lists the seeded documents`. It opens the `sh_demo_01` file and expects the "Transport documents" region to show `DEMO-MBL-0001` and an HBL row in Draft status. It then runs the axe check the spec already runs, on the region.
- [x] **Step 2: Build the components and wire the page.** Keep each file under 400 lines, split as listed, and keep `ShipmentFileWorkspaceModule.tsx` under 700.
- [x] **Step 3: Run the frontend checks.** Run `pnpm run type-check`, `pnpm run lint`, `pnpm run audit:innerhtml` and `pnpm run check:file-sizes`. Expected: PASS.
- [x] **Step 4: Run the E2E** with ephemeral secrets:
  ```bash
  gen(){ node -e "process.stdout.write(require('crypto').randomBytes(32).toString('hex'))"; }
  export JWT_SECRET="$(gen)" COOKIE_SECRET="$(gen)"
  pnpm exec playwright test tests/e2e/shipment-file.spec.ts | sed -E 's/[0-9a-f]{40,}/[REDACTED]/g'
  ```
  Expected: 4/4 pass.
- [x] **Step 5: Commit** with `feat(files): documents panel, drawer and issue flow (ADR 0092)`.

### Task 11: ADR, changelog and full verification

**Files:**
- Modify: `docs/adr/0092-file-legs-documents-consolidations.md` (new §2.2 "Delivery 2 as built"), `CHANGELOG.md`, and this plan (tick the boxes, note deviations)

- [x] **Step 1: Write ADR §2.2.** Cover:
  - the files and tables;
  - the decisions this plan made where the spec was open or self-contradictory:
    - the company code for the HAWB prefix;
    - void allowed from RELEASED;
    - EBL limited to registered MBL until Delivery 3;
    - the `issue-preview` route;
    - the peek-render-take issue loop and `DOCUMENT_NUMBER_CONFLICT`;
    - the vault route refusing `doc_tdoc_` ids;
    - AWB airports from `un_locode`;
  - the new error codes;
  - a pre-existing finding to raise separately: the vault `GET /api/documents/:id/pdf` and the list route are not tenant-scoped for other document ids. This is not fixed here.
- [x] **Step 2: Add the CHANGELOG entry** under Unreleased.
- [x] **Step 3: Run the full gate:**
  - `pnpm run type-check`, `pnpm run lint`, `node scripts/check-ddl-drift.mjs`;
  - `pnpm run audit:innerhtml`, `pnpm run check:file-sizes`, `pnpm run build`, `pnpm run test`;
  - then stage by path and run `pnpm run audit:leaks:staged`.

  Expected: all green. Report the real numbers.
- [x] **Step 4: Commit** with `docs(files): ADR 0092 delivery 2 as built`.

---

## Deviations

Where execution differed from this plan (held AWB numbers are skipped, a re-rendered PDF is not stored, the vault refuses writes on sealed rows, amend takes content changes), [ADR 0092](../../adr/0092-file-legs-documents-consolidations.md) §2.2 "Delivery 2 as built" is the record.
