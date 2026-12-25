# Shipment File eBL (Delivery 3) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An Atlas-issued HBL with release type EBL becomes an MLETR transferable record in the same request. From the document drawer it can then be endorsed, pledged, surrendered (with a real WebAuthn step-up) and voided, and its title chain can be read and verified.

**Architecture:**
- **Pure engine.** `src/scm/engines/transport-documents.engine.ts` gains the eBL rules: which documents may carry EBL, the eBL actions per record status, and the transfer type for a holder role. The DCSA transition table stays in `dcsa-ebl-lifecycle.engine.ts` and is reused, not copied.
- **Link column.** `transport_documents.mletr_record_id` (FK → `mletr_transferable_records.id`, ON DELETE RESTRICT) ships in one folder migration.
- **Ledger.** `MletrLedgerService` (`src/services/mletr/mletr-ledger.service.ts`) gets:
  - an options object `{ tx?, allowFileManaged? }` on every write;
  - a real `voidRecord`;
  - a guard so that generic MLETR, escrow and carrier callers can neither touch nor find records owned by a shipment file.
- **File service.** A new `src/modules/shipment-files/transport-document-ebl.service.ts` does four things:
  - creates the record on issue;
  - runs endorse, surrender and void;
  - builds the read model.
  The lifecycle service calls it inside its existing transactions.
- **Step-up.** `src/lib/webauthn.ts` gains a `step_up` challenge type, bound to user, purpose and document. `src/modules/shipment-files/ebl-step-up.ts` reads the tenant policy and verifies the assertion against the caller's own `user_passkeys` row.
- **UI.** The document drawer gains an "eBL" section with holder, chain, Endorse, Surrender and Verify. Surrender calls `navigator.credentials.get` when the policy requires it.

**Tech Stack:**
- Backend: Fastify v5, Drizzle `1.0.0-rc.5` on SQLite WAL, Zod, Node `crypto` (WebAuthn verify).
- Frontend: React 19, TanStack Query, Tailwind v4, react-i18next.
- Tests: Vitest and Playwright.

**Spec:** [`docs/superpowers/specs/2026-12-21-shipment-file-legs-documents-consolidations-design.md`](../specs/2026-12-21-shipment-file-legs-documents-consolidations-design.md).
- Read §4, §6.3, §6.4, §6.9, §6.10 and §6.11 before any task.
- Also read [ADR 0092](../../adr/0092-file-legs-documents-consolidations.md) §2.2 ("Delivery 2 as built").
- The Delivery 2 plan (`2026-12-24-shipment-file-documents-delivery-2.md`) shows the patterns this plan reuses: lifecycle commits, routes, cleanup and the drawer.

## Global Constraints

### Repo rules (AGENTS.md, spec §4)
- **Tooling:** `pnpm exec <tool>` / `pnpm run <script>`, never `npx`.
- **Headers:** every new `.ts`/`.tsx` file starts with a JSDoc header (`@file`, `@description`, `@module`, `@see docs/adr/0092-file-legs-documents-consolidations.md`). Long files use `// ==== N. SECTION ====` banners. Everything is in English.
- **Column types:**
  - timestamp columns take `Date` objects;
  - JSON columns (`metadataJson`) take raw objects, never `JSON.stringify`;
  - enum parameters use the schema tuple types (`MletrRecordStatus`, `DcsaHolderRole`, …), never `string`.
- **Validation:** no `z.any()` anywhere in `src/`, not even in comments.
- **OpenAPI:** every new route has `schema: { tags: [...FILES_TAG], summary, response: { 200|201: OPENAPI_FLEXIBLE_OBJECT_SCHEMA, ...ERRORS } }`, and every `type: "array"` declares `items`.
- **Engines:** `src/scm/engines/**` never imports `drizzle-orm`, `@libsql/client` or `fastify`.
- **Transactions:**
  - inside a `db.transaction` every read and write goes through `tx`, because the libsql driver is synchronous and a write through the global `db` deadlocks or returns SQLITE_BUSY;
  - file writes go through the lifecycle service's `commit()` (`oneAtATime` + retry);
  - outbox events go through `publishFileEvent(tx, …)`, or `outboxBus.enqueueEvents(events, tx)` in the ledger.
- **Tenancy:**
  - reads go through `loadFileForCaller`, writes through `loadWritableFile`;
  - a document id from another file is `404 NOT_FOUND`.
- **Migrations:**
  - one folder, made with `pnpm exec drizzle-kit generate --name transport_documents_ebl` and applied with `pnpm run db:migrate`;
  - then run `node scripts/check-ddl-drift.mjs`;
  - never use `drizzle-kit push`.
- **Tests:**
  - ids use the `test_` prefix;
  - each file deletes only its own rows in `afterAll()` through `deleteTestShipmentFiles`, which this plan extends to MLETR rows;
  - route tests mock `../../middleware/auth.js`;
  - no personal names in fixtures; use `Atlas Operator`, `TEST_BANK`, `TEST_CONSIGNEE`.
- **Frontend:**
  - no `innerHTML` and no browser dialogs;
  - every string exists in `packages/frontend/src/locales/{en,es,de,fr}.ts` under `shipmentFile.documents.ebl`, with errors under `shipmentFile.documents.errors.*`;
  - WCAG 2.1 AA;
  - no file over 1,000 lines; `Drawer/TransportDocument.tsx` (359 lines) gets a new child component instead of growing past 450.

### Decisions this plan makes (the spec is silent or wrong)
- **D1. The step-up is real WebAuthn, done here.**
  - The spec's "same WebAuthn step-up the escrow handlers use" does not exist: escrow enforces nothing on the server, and `/api/passkeys/step-up/verify` uses the string-only `verifyHardwareSignature`.
  - This delivery verifies a real assertion with `verifyAuthenticationResponse` from `src/lib/webauthn.ts`, against a challenge bound to `{userId, purpose: "ebl_surrender", subjectId: docId}`.
  - A login challenge is not accepted, and a step-up challenge is not accepted by login (`webauthn-handlers.ts:137` already checks `type !== "login"`).
- **D2. Atlas records transfers on behalf of the holder.**
  - `validateEblStateTransition` requires initiator = current holder (MLETR exclusive control), so the file service passes `initiatorName = record.currentHolder`.
  - The Atlas user signs the ledger block as `signerName`.
  - The block's `metadata` records `{ recordedBy: caller.id, onBehalfOf: currentHolder }`.
- **D3. File-managed records are fenced.**
  - The ledger's write methods refuse a record referenced by `transport_documents.mletr_record_id` unless the caller passes `allowFileManaged: true`. Only the file service passes it.
  - Without the fence, `POST /api/mletr/endorse` with a known record id would skip file tenancy and the step-up.
  - `findRecordByShipmentId` skips those records, so escrow and carrier flows never pick up a file eBL.
- **D4. Amending an eBL** is allowed only while the record is `ISSUED` (no transfer yet). The amendment may not change `releaseType`, `issuerAddressId`, `shipperAddressId` or `consigneeAddressId`; any of those gives `409 EBL_AMEND_LOCKED`. The record's `documentId` moves to the new PDF, and nothing else in the ledger changes.
- **D5. Release and void.**
  - An eBL document is released only by surrender: `actions.release` is false.
  - Void first voids the record with `voidRecord`, which sets status VOIDED and keeps the holder.
  - Void is refused with `409 EBL_RECORD_SURRENDERED` once the record is `SURRENDERED` or `ACCOMPLISHED`.
- **D6. Names written to the ledger:**
  - issuer = the issuer address name, else the file company's name;
  - consignee = the consignee address name, else `"TO ORDER"`;
  - surrender carrier = `record.issuerName`;
  - signer = `caller.username ?? caller.id`.
- **D7. Step-up failures answer 403, never 401**, because the SPA treats 401 as a lost session.
- **D8. No reuse of `SmartContracts/Modal/EndorseTitle.tsx`.** Its copy is hardcoded Spanish and its transfer type is free text. The file eBL gets its own i18n modal, and the smart-contracts modal stays untouched.

## Review Focus

1. **Generic endpoints on a file eBL.** `POST /api/mletr/endorse` or `/surrender`, the escrow release, or `EblLifecycleService` aimed at a file-managed record id must fail and leave the record unchanged (D3). Tested in Task 3.
2. **A failure after the record exists rolls everything back.** If anything throws after `createTransferableRecord` inside the issue transaction (event publish, milestone), no `mletr_*` row and no ledger block may remain, and the number stays untaken. Tested in Task 4.
3. **Challenge replay and misuse.** A step-up assertion must fail when:
   - it is re-sent a second time;
   - it was made for another document or another user;
   - it signs a login challenge;
   - the credential belongs to someone else.
   Each answers `403 EBL_STEP_UP_FAILED`, and the document stays unreleased. Tested in Task 5.
4. **A company with no policy row** must still require the step-up (`DEFAULT_STEP_UP_POLICY.requirePasskeyForEblRelease = true`). A user with no passkey gets `409 EBL_PASSKEY_NOT_REGISTERED` from the options call, not a dead-end prompt. Tested in Task 5.
5. **Two endorsements racing** on the same record must produce a linear chain. Both are valid DCSA moves in either order (ISSUED → PLEDGED → ENDORSED, or ISSUED → ENDORSED → PLEDGED), so both commit one after the other: blocks 1, 2 and 3 with no duplicate number, and `verifyChainIntegrity` stays valid. Tested in Task 6.

---

### Task 1: eBL rules in the documents engine

**Files:**
- Modify: `src/scm/engines/transport-documents.engine.ts`
- Test: `src/scm/engines/transport-documents.engine.test.ts` (extend; create the `describe` blocks named below)

**Interfaces:**
- Consumes: `DcsaDocumentStatus`, `DcsaTransferType` and `DcsaHolderRole` from `./dcsa-ebl-lifecycle.engine.js`.
- Produces:
  - `releaseTypeError(input)`: same signature. EBL is allowed when `type === "HBL" && issuedByAtlas` or when `type === "MBL" && !issuedByAtlas`.
  - `DocumentActions` gains `endorse: boolean` and `surrender: boolean`.
  - `documentActions(input)` gains `ebl: { status: DcsaDocumentStatus } | null` (null = the document has no record).
  - `eblTransferFor(toRole: "SHIPPER" | "BANK" | "CONSIGNEE"): DcsaTransferType`: BANK → `PLEDGE_TO_BANK`; the others → `SPECIAL_ENDORSEMENT`.
  - `EBL_OPEN_STATUSES = ["ISSUED", "ENDORSED", "PLEDGED"] as const`.

- [ ] **Step 1: Write the failing tests**

```ts
describe("releaseTypeError — EBL", () => {
  it("allows EBL on an Atlas-issued HBL", () =>
    expect(releaseTypeError({ type: "HBL", releaseType: "EBL", issuedByAtlas: true, targetStatus: "ISSUED" })).toBeNull());
  it("keeps EBL on a registered MBL", () =>
    expect(releaseTypeError({ type: "MBL", releaseType: "EBL", issuedByAtlas: false, targetStatus: "ISSUED" })).toBeNull());
  it("refuses EBL on a registered HBL and an Atlas MBL", () => {
    expect(releaseTypeError({ type: "HBL", releaseType: "EBL", issuedByAtlas: false, targetStatus: "ISSUED" })).toBe("RELEASE_TYPE_NOT_ALLOWED");
    expect(releaseTypeError({ type: "MBL", releaseType: "EBL", issuedByAtlas: true, targetStatus: "ISSUED" })).toBe("RELEASE_TYPE_NOT_ALLOWED");
  });
});

describe("documentActions — eBL", () => {
  const base = { status: "ISSUED", issuedByAtlas: true, canEdit: true, canIssue: true } as const;
  it("without a record, endorse and surrender are off", () =>
    expect(documentActions({ ...base, ebl: null })).toMatchObject({ endorse: false, surrender: false, release: true }));
  it("ISSUED record: endorse, surrender, amend, void on; release off", () =>
    expect(documentActions({ ...base, ebl: { status: "ISSUED" } })).toEqual(
      { edit: false, issue: false, amend: true, release: false, void: true, endorse: true, surrender: true }));
  it("ENDORSED record: amend off", () =>
    expect(documentActions({ ...base, ebl: { status: "ENDORSED" } }).amend).toBe(false));
  it("SURRENDERED record on a RELEASED document: everything off", () =>
    expect(documentActions({ ...base, status: "RELEASED", ebl: { status: "SURRENDERED" } })).toEqual(
      { edit: false, issue: false, amend: false, release: false, void: false, endorse: false, surrender: false }));
  it("a caller who cannot issue cannot endorse or surrender", () =>
    expect(documentActions({ ...base, canIssue: false, ebl: { status: "ISSUED" } })).toMatchObject({ endorse: false, surrender: false }));
});

describe("eblTransferFor", () => {
  it("maps roles", () => {
    expect(eblTransferFor("BANK")).toBe("PLEDGE_TO_BANK");
    expect(eblTransferFor("CONSIGNEE")).toBe("SPECIAL_ENDORSEMENT");
    expect(eblTransferFor("SHIPPER")).toBe("SPECIAL_ENDORSEMENT");
  });
});
```

- [ ] **Step 2: Run them to see them fail.** Run `pnpm vitest run src/scm/engines/transport-documents.engine.test.ts`. Expected: FAIL (`eblTransferFor` is not exported; there is no `endorse` key).
- [ ] **Step 3: Implement.** With a record:
  - `endorse` and `surrender` = `canIssue && status === "ISSUED" && EBL_OPEN_STATUSES.includes(ebl.status)`;
  - `amend` additionally needs `ebl.status === "ISSUED"`;
  - `release` = false;
  - `void` additionally needs `ebl.status` to be neither `SURRENDERED` nor `ACCOMPLISHED`.
  Without a record the existing rules stand, plus the two new keys as false. Update the two existing callers (`transport-document-lifecycle.service.ts:90` and `transport-documents.service.ts:447,592`) to pass `ebl: null` for now; Task 4 passes the real status.
- [ ] **Step 4: Run** the test above, then `pnpm exec tsc --noEmit -p .`. Expected: PASS, 0 errors.
- [ ] **Step 5: Commit** `feat(files): eBL rules in the transport documents engine`.

### Task 2: Link column, migration and cleanup

**Files:**
- Modify: `src/db/schema/shipment-file-transport.ts`
- Create: `drizzle/<timestamp>_transport_documents_ebl/` (generated)
- Modify: `tests/helpers/shipment-file-cleanup.ts`
- Test: `tests/helpers/shipment-file-cleanup.test.ts` (create if absent)

**Interfaces:**
- Produces:
  - `transportDocuments.mletrRecordId: text("mletr_record_id").references(() => mletrTransferableRecords.id, { onDelete: "restrict" })`, nullable, with `uniqueIndex("transport_documents_mletr_record_idx")` (SQLite allows many NULLs; one document per record);
  - `deleteTestShipmentFiles` also deletes the files' MLETR records.

- [ ] **Step 1: Write the failing test.**
  - Insert a `test_` file with a transport document whose `mletrRecordId` points at a `test_`-prefixed `mletr_transferable_records` row plus one ledger block, all inserted directly.
  - Call `deleteTestShipmentFiles([fileId])`.
  - Assert that the record, its blocks and the document are gone, and that a second `mletr_*` row not linked to the file still exists. Delete that row in `afterAll`.
- [ ] **Step 2: Run it to see it fail.** Expected: a FOREIGN KEY failure or a leftover row.
- [ ] **Step 3: Implement.**
  - Add the column and the index, import `mletrTransferableRecords` from `./smart_contracts.js`, then generate and apply the migration and run the drift check.
  - In `deleteTestTransportDocuments`, collect `mletrRecordId`s, delete the documents (RESTRICT forbids the reverse order), then delete `mletrTransferableRecords` where `id IN (…)`; the ledger blocks cascade.
- [ ] **Step 4: Run** the test, `pnpm run db:migrate`, `node scripts/check-ddl-drift.mjs` and `pnpm exec tsc --noEmit -p .`. Expected: PASS, no drift.
- [ ] **Step 5: Commit** `feat(files): link transport documents to MLETR records` (schema, migration folder, journal and helper by path).

### Task 3: Ledger service: transactions, void and the file fence

**Files:**
- Modify: `src/services/mletr/mletr-ledger.service.ts`
- Modify: `src/modules/smart-contracts/mletr-handlers.ts`, `src/modules/smart-contracts/escrow-handlers.ts`, `src/services/carrier/ebl-lifecycle.service.ts` (only to map the new error, if their `catch` needs it)
- Test: `src/services/mletr/mletr-ledger.service.test.ts` (create)

**Interfaces:**
- Consumes: `transportDocuments.mletrRecordId` (Task 2); `DbOrTx` from `src/scm/kernel/outbox-bus.ts`.
- Produces:
  - `type LedgerWriteOptions = { tx?: DbOrTx; allowFileManaged?: boolean }`.
  - `createTransferableRecord(params, opts?: LedgerWriteOptions)`.
  - `endorseRecord(params, opts?)`.
  - `surrenderRecord(recordId, carrierName, signerName, notes?, opts?)`.
  - `voidRecord(recordId: string, signerName: string, reason: string, opts?): Promise<{ recordId: string; newBlockNumber: number; status: "VOIDED" }>`: appends a `VOID_RECORD` block, sets `status = "VOIDED"` and leaves `currentHolder` and `currentHolderRole` unchanged.
  - `isFileManaged(recordId: string, tx?: DbOrTx): Promise<boolean>`.
  - `export const FILE_MANAGED_RECORD = "FILE_MANAGED_RECORD"`: the message of the `Error` the write methods throw when the record is file-managed and `allowFileManaged` is not true.
  - `findRecordByShipmentId` excludes ids that appear in `transport_documents.mletr_record_id`.
  - `getRecordWithLedger(recordId, tx?)` also takes an optional `tx`.

- [ ] **Step 1: Write the failing tests** (use a `test_mlt_` shipment, cleaned up in `afterAll`):
  - `create + endorse inside db.transaction with { tx } commits once`: both rows are visible after commit, and `verifyChainIntegrity(id).isValid === true`.
  - `rolls back with the transaction`: throw after `endorseRecord(…, { tx })` inside the transaction; then the record has `totalEndorsements === 1` and only block 1 exists.
  - `voidRecord keeps the holder`: endorse to `TEST_BANK` / BANK, then void; expect `status === "VOIDED"`, `currentHolder === "TEST_BANK"`, `currentHolderRole === "BANK"`, and a valid chain.
  - `fence`: link the record to a `test_` transport document; `endorseRecord` without `allowFileManaged` rejects with `FILE_MANAGED_RECORD` and leaves the block count unchanged; with `allowFileManaged: true` it succeeds.
  - `findRecordByShipmentId skips file-managed records`: for a shipment with an older free record and a newer file-managed one, it returns the free one, or null when only the file-managed one exists.
  - `handleEndorseMletr answers 400 on a file-managed record`: call the handler with a fake reply and check that the ledger is unchanged.
- [ ] **Step 2: Run** `pnpm vitest run src/services/mletr/mletr-ledger.service.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.** `const q = opts?.tx ?? db` and every read and write in the method uses `q`. The outbox call becomes `outboxBus.enqueueEvents([...], opts?.tx)`. Keep its try/catch only when there is no `tx`: inside a file transaction an enqueue failure must roll back. The stub-shipment insert also uses `q`.
- [ ] **Step 4: Run** the test, `pnpm vitest run src/modules/smart-contracts` and `pnpm exec tsc --noEmit -p .`. Expected: PASS, existing smart-contract tests unchanged.
- [ ] **Step 5: Commit** `feat(mletr): transactional writes, voidRecord and file-managed fence`.

### Task 4: Issue, amend, void and the read model

**Files:**
- Create: `src/modules/shipment-files/transport-document-ebl.service.ts`
- Modify: `src/modules/shipment-files/transport-document-lifecycle.service.ts`, `src/modules/shipment-files/transport-documents.service.ts`, `src/modules/shipment-files/shipment-files.schemas.ts`, `src/modules/shipment-files/file-milestones.service.ts`
- Test: `src/modules/shipment-files/transport-document-ebl.service.test.ts` (create)

**Interfaces:**
- Consumes: Tasks 1–3.
- Produces:
  - **Error codes** added to `FILE_ERROR_CODES`, with statuses:

    | Code | Status |
    |---|---|
    | `EBL_REQUIRES_PRIMARY_SHIPMENT` | 422 |
    | `EBL_NOT_ENABLED` | 409 |
    | `EBL_TRANSITION_INVALID` | 409 |
    | `EBL_RECORD_SURRENDERED` | 409 |
    | `EBL_AMEND_LOCKED` | 409 |
    | `EBL_STEP_UP_REQUIRED` | 403 |
    | `EBL_STEP_UP_FAILED` | 403 |
    | `EBL_PASSKEY_NOT_REGISTERED` | 409 |

  - **Events:** the `publishFileEvent` union gains `"file.ebl_issued" | "file.ebl_endorsed" | "file.ebl_surrendered" | "file.ebl_voided"`.
  - `createEblForIssue(tx: DbTx, caller: FileCaller, file: ShipmentFileRow, doc: TransportDocumentRow, pdfDocumentId: string, primaryShipmentId: string): Promise<string>`: returns the record id and sets `mletrRecordId` on the document.
  - `voidEblForDocument(tx, caller, doc, reason): Promise<void>`: throws `FileDomainError("EBL_RECORD_SURRENDERED", 409)` when the record is SURRENDERED or ACCOMPLISHED.
  - `moveEblToRevision(tx, doc, newPdfDocumentId): Promise<void>`.
  - `assertEblAmendable(tx, doc, body: AmendDocumentBody): Promise<void>` (D4).
  - `type EblSummary = { recordId: string; status: MletrRecordStatus; currentHolder: string; currentHolderRole: DcsaHolderRole; totalEndorsements: number }`.
  - `loadEblSummaries(tx, docIds: string[]): Promise<Map<string, EblSummary>>`.
  - `TransportDocumentView.ebl: EblSummary | null`.
  - `documentActions` is fed `ebl: summary ? { status: summary.status } : null` in both services and in `loadForAction`.

- [ ] **Step 1: Write the failing tests** (a `test_ebl_` company and file with a PRIMARY_SHIPMENT link to a `test_` shipment and an issuer address; deleted via `deleteTestShipmentFiles`):
  - `issuing an EBL HBL creates the record`:
    - the document has `mletrRecordId`;
    - the record has `documentId === doc.pdfDocumentId`, `shipmentId === primaryShipmentId`, `documentReference === doc.number`, `status === "ISSUED"`, `currentHolderRole === "SHIPPER"`;
    - a `file.ebl_issued` outbox row exists.
  - `no primary shipment → 422 EBL_REQUIRES_PRIMARY_SHIPMENT`, thrown before rendering: no number is taken, no PDF row and no record exist.
  - `consignee fallback`: with no consignee address, `consigneeName === "TO ORDER"`.
  - `rollback` (Review Focus 2): `vi.spyOn` `publishFileEvent` to throw on `file.ebl_issued`. The issue rejects; the document is still DRAFT; no `mletr_transferable_records` row has `documentReference` equal to the peeked number; the series counter is unchanged.
  - `amend while ISSUED moves documentId`: the record's `documentId` equals the new `pdfDocumentId` and `totalEndorsements` stays 1.
  - `amend locks`:
    - `{ releaseType: "ORIGINAL" }` → 409 `EBL_AMEND_LOCKED`;
    - `{ consigneeAddressId: other }` → 409 `EBL_AMEND_LOCKED`;
    - after an endorsement (made through the ledger with `allowFileManaged`) → 409 `DOCUMENT_STATUS_INVALID`.
  - `release is refused on an eBL document`: 409 `DOCUMENT_STATUS_INVALID`.
  - `void voids the record`: document VOID, record VOIDED with the holder kept, `file.ebl_voided` published.
  - `void after surrender`: set the record to SURRENDERED through the ledger; then void gives 409 `EBL_RECORD_SURRENDERED` and changes nothing.
  - `the view carries the summary`: `getDocumentView(...).ebl` has `status: "ISSUED"` and `actions.endorse` is true.
- [ ] **Step 2: Run** `pnpm vitest run src/modules/shipment-files/transport-document-ebl.service.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.**
  - **Issue.** In `issueDocument`, when `releaseType === "EBL"`, check the primary shipment beside `validateDocument` (before rendering). Inside the commit, call `createEblForIssue` right after `insertPdfRow`, reusing the primary id `insertPdfRow` read; return it from `insertPdfRow` if needed.
  - **Amend.** `amendDocument` calls `assertEblAmendable` before rendering and `moveEblToRevision` after its `insertPdfRow`.
  - **Void.** `voidDocument` calls `voidEblForDocument` before setting VOID.
  - **Ledger calls.** Every ledger call passes `{ tx, allowFileManaged: true }`.
  - **Names.** Issuer and consignee names follow D6.
- [ ] **Step 4: Run** this test plus `pnpm vitest run src/modules/shipment-files` and `pnpm exec tsc --noEmit -p .`. Expected: PASS, and the Delivery 2 tests are unchanged.
- [ ] **Step 5: Commit** `feat(files): issue, amend and void eBL transport documents`.

### Task 5: WebAuthn step-up for eBL surrender

**Files:**
- Modify: `src/lib/webauthn.ts`
- Create: `src/modules/passkeys/step-up-policy.ts` (extract `toPolicyDto` and the row read from `passkeys.routes.ts`, then import it there)
- Create: `src/modules/shipment-files/ebl-step-up.ts`
- Create: `tests/helpers/webauthn-assertion.ts`
- Test: `src/modules/shipment-files/ebl-step-up.test.ts`

**Interfaces:**
- Produces:
  - **`ChallengeRecord`.** Its `type` becomes `"register" | "login" | "step_up"`, and it gains optional `purpose?: "ebl_surrender"` and `subjectId?: string`.
  - `createStepUpOptions(rpId: string, scope: { userId: string; purpose: "ebl_surrender"; subjectId: string }, credentialIds: string[]): WebAuthnAuthenticationOptions` (TTL 120 s).
  - `getStepUpPolicy(companyId: string): Promise<StepUpSecurityPolicy>`: falls back to `DEFAULT_STEP_UP_POLICY` when there is no row.
  - `type EblStepUpInput = { credentialId: string; challenge: string; clientDataJSON: string; authenticatorData: string; signature: string }`.
  - `eblStepUpOptions(caller: FileCaller, companyId: string, docId: string, hostname: string): Promise<{ required: false } | { required: true; options: WebAuthnAuthenticationOptions }>`: throws 409 `EBL_PASSKEY_NOT_REGISTERED` when required and the caller has no passkey.
  - `verifyEblStepUp(caller, companyId, docId, hostname, input?: EblStepUpInput): Promise<{ passkeyId: string; newCounter: number } | null>`:
    - returns null when the policy does not require a step-up;
    - throws 403 `EBL_STEP_UP_REQUIRED` when it is required and `input` is missing;
    - throws 403 `EBL_STEP_UP_FAILED` on any verification failure.
  - `bumpPasskeyCounter(tx, passkeyId, newCounter, now: Date)`: also sets `lastUsedAt`.
  - Test helper `makeTestPasskey(): { credentialId; publicKeyPem; sign(challenge, rpId, origin, counter): { clientDataJSON; authenticatorData; signature } }`:
    - Node `generateKeyPairSync("ec", { namedCurve: "P-256" })`;
    - `authenticatorData` = `sha256(rpId) ‖ flags 0x05 ‖ counter (u32 BE)`;
    - signs `authData ‖ sha256(clientDataJSON)` with `createSign("sha256")`.

- [ ] **Step 1: Write the failing tests** (a `test_` user with a `user_passkeys` row from `makeTestPasskey`; a `test_` company with no policy row):
  - `default policy requires the step-up`: `verifyEblStepUp(..., undefined)` → 403 `EBL_STEP_UP_REQUIRED`.
  - `policy off`: insert a `tenantSecurityPolicies` row with `requirePasskeyForEblRelease: false`; the result is `null`.
  - `valid assertion`: options → sign → verify returns `{ passkeyId, newCounter: 1 }`.
  - Each of these fails with 403 `EBL_STEP_UP_FAILED` (Review Focus 3):
    - `replay`: the same input a second time;
    - `other document`: a challenge made for docId A, used for docId B;
    - `other user`: the signed credential belongs to another `test_` user;
    - `login challenge`: the challenge comes from `createAuthenticationOptions`;
    - `bad signature`: one flipped byte.
  - `no passkey`: `eblStepUpOptions` for a user without passkeys → 409 `EBL_PASSKEY_NOT_REGISTERED`.
  - `login rejects a step-up challenge`: `consumeChallenge` on a step-up challenge has `type === "step_up"`, which the existing login check refuses.
- [ ] **Step 2: Run** `pnpm vitest run src/modules/shipment-files/ebl-step-up.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.**
  - Verification order: consume the challenge, then check `type === "step_up"`, `purpose`, `subjectId === docId` and `userId === caller.id`.
  - Then load the passkey by `credentialId` *and* `userId = caller.id`, run `verifyAuthenticationResponse(…, resolveWebAuthnRpId(hostname))`, and map any thrown error to `EBL_STEP_UP_FAILED`.
  - Keep `passkeys.routes.ts` behaviour identical after the extraction.
- [ ] **Step 4: Run** this test, `pnpm vitest run src/modules/passkeys src/routes/auth` and `pnpm exec tsc --noEmit -p .`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(files): WebAuthn step-up bound to eBL surrender`.

### Task 6: Endorse, surrender, read and verify routes

**Files:**
- Modify: `src/modules/shipment-files/transport-document-ebl.service.ts`, `src/modules/shipment-files/transport-documents.routes.ts`, `src/modules/shipment-files/shipment-files.schemas.ts`
- Test: `src/modules/shipment-files/transport-document-ebl.routes.test.ts` (create; same auth mock and fixtures pattern as `transport-documents.routes.test.ts`)

**Interfaces:**
- **Body schemas:**
  - `EndorseEblBodySchema = z.object({ toParty: z.string().trim().min(1).max(200), toRole: z.enum(["SHIPPER", "BANK", "CONSIGNEE"]) }).strict()`;
  - `SurrenderEblBodySchema = z.object({ notes: z.string().max(500).optional(), stepUp: z.object({ credentialId, challenge, clientDataJSON, authenticatorData, signature }, each z.string().min(1).max(4096)).strict().optional() }).strict()`.
- **Service:**
  - `endorseEbl(caller, fileId, docId, body): Promise<TransportDocumentView>`. Uses `loadForAction(…, "endorse")`, `eblTransferFor` and `validateEblStateTransition(record.status, transfer, record.currentHolder, record.currentHolder)` (D2); invalid → 409 `EBL_TRANSITION_INVALID` with the engine message as `details`. Then `endorseRecord(…, { tx, allowFileManaged: true })` and `file.ebl_endorsed`.
  - `surrenderEbl(caller, fileId, docId, body, hostname): Promise<TransportDocumentView>`. Runs `verifyEblStepUp` before `commit`. Inside the commit, in this order:
    - `bumpPasskeyCounter`;
    - `surrenderRecord(…, { tx, allowFileManaged: true })`;
    - the document goes to RELEASED with `releasedAt = now`;
    - the `DOCUMENT_RELEASED` milestone (source MANUAL);
    - `file.ebl_surrendered` and `file.document_released`.
  - `getEbl(caller, fileId, docId): Promise<{ record; blocks; verification }>` via `getRecordWithLedger`.
  - `verifyEbl(caller, fileId, docId)` via `verifyChainIntegrity`.
  - A document without a record → 409 `EBL_NOT_ENABLED`.
- **Routes** (all `preHandler: [authMiddleware]`, `FILES_TAG`, `buildErrorResponses([400, 401, 403, 404, 409, 422, 500])`):

  | Route | Answer |
  |---|---|
  | `GET /api/files/:id/documents/:docId/ebl` | 200 |
  | `POST …/ebl/endorse` | 200 view |
  | `POST …/ebl/surrender/options` | 200 `{ required, options? }` |
  | `POST …/ebl/surrender` | 200 view |
  | `POST …/ebl/verify` | 200 verification |

- [ ] **Step 1: Write the failing tests:**
  - `endorse to BANK then CONSIGNEE`:
    - after BANK, `ebl.currentHolderRole === "BANK"` and `ebl.status === "PLEDGED"`;
    - after CONSIGNEE, `"CONSIGNEE"` / `"ENDORSED"` and `totalEndorsements === 3`;
    - GET `…/ebl` returns 3 blocks and `verification.isValid === true`.
  - `surrender with step-up`: options → `makeTestPasskey().sign` → surrender gives 200; the document is RELEASED; the record is SURRENDERED; a `DOCUMENT_RELEASED` milestone and a `file.ebl_surrendered` outbox row exist.
  - `surrender without stepUp under the default policy` → 403 `EBL_STEP_UP_REQUIRED`; the document stays ISSUED.
  - `endorse after surrender` → 409 `DOCUMENT_STATUS_INVALID` (the actions are off).
  - `concurrent endorsements` (Review Focus 5): `Promise.all` of two endorse calls from the ISSUED record, one to BANK and one to CONSIGNEE. Both answer 200; the ledger has blocks numbered exactly 1, 2 and 3; `totalEndorsements === 3`; the chain is valid.
  - `another file's document` → 404; `a document without a record` → 409 `EBL_NOT_ENABLED`.
  - `body validation`: an empty `toParty` → 400; `toRole: "CARRIER"` → 400.
- [ ] **Step 2: Run** `pnpm vitest run src/modules/shipment-files/transport-document-ebl.routes.test.ts`. Expected: FAIL (404 route).
- [ ] **Step 3: Implement.** Re-read the record inside the serialised commit and validate against that fresh status, never against a status read before `commit`. Map a ledger `Error` thrown inside the commit to 409 `EBL_TRANSITION_INVALID`.
- [ ] **Step 4: Run** this test, `pnpm vitest run tests/wave3-zero-any-and-domain-openapi.test.ts src/modules/shipment-files` and `pnpm exec tsc --noEmit -p .`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(files): eBL endorse, surrender, read and verify routes`.

### Task 7: Drawer eBL section, modals and copy

**Files:**
- Modify: `packages/frontend/src/components/ShipmentFile/types/documents.ts` (`DocumentActions.endorse/surrender`, `TransportDocument.ebl: EblSummary | null`, plus `EblLedger` and `EblBlock` types matching `getRecordWithLedger`)
- Modify: `packages/frontend/src/components/ShipmentFile/hooks/useTransportDocuments.ts` (`useEbl(fileId, docId)`, `useEndorseEbl`, `useSurrenderEbl`, `useVerifyEbl`)
- Create: `packages/frontend/src/lib/webauthnClient.ts`. Move `base64UrlToBuffer` and `bufferToBase64Url` out of `hooks/usePasskey.ts` and import them back there; add `getStepUpAssertion(options): Promise<EblStepUpInput>`.
- Create: `packages/frontend/src/components/ShipmentFile/Drawer/EblSection.tsx`, `Modal/EblEndorse.tsx`, `Modal/EblSurrender.tsx` (+ barrels)
- Modify: `packages/frontend/src/components/ShipmentFile/Drawer/TransportDocument.tsx` (render `<EblSection>` when `doc.ebl`), `Panel/DocumentRow.tsx` (holder-role badge)
- Modify: `packages/frontend/src/components/ShipmentFile/lib/documents.ts` (error keys for the eight new codes)
- Modify: `packages/frontend/src/locales/{en,es,de,fr}.ts`
- Test: `packages/frontend/src/components/ShipmentFile/Drawer/EblSection.test.tsx`, `packages/frontend/src/lib/webauthnClient.test.ts`, `e2e/shipment-file-ebl.spec.ts`

**Interfaces:**
- Consumes: the routes and view from Task 6.
- **Section.** `EblSection({ fileId, doc })` shows:
  - holder, role, status and endorsement count;
  - an ordered list of blocks (from → to, transfer type, date);
  - a "Verify chain" button, with the result announced in a `role="status"` region;
  - Endorse and Surrender buttons gated on `doc.actions`.
- **Surrender modal flow.** It calls `…/surrender/options`:
  - if `required`, it calls `getStepUpAssertion` and then surrenders;
  - on `EBL_PASSKEY_NOT_REGISTERED` it shows the localized hint linking to Settings → Security;
  - a user cancel (`NotAllowedError`) leaves the modal open with a localized message.

- [ ] **Step 1: Write the failing tests:**
  - `EblSection` with a PLEDGED summary renders the holder and the role label from the copy; hides Endorse when `actions.endorse` is false; Verify shows the success text.
  - `webauthnClient`: base64url round trip; `getStepUpAssertion` maps a mocked `navigator.credentials.get` result to the five base64url fields.
  - **E2E.** Seed is not touched; the test creates its own file through the API:
    - issue an EBL HBL;
    - open the drawer, endorse to BANK, and see "Bank" as holder role;
    - give the test company a policy row with `requirePasskeyForEblRelease: false`, then surrender and see status Released;
    - delete the rows in teardown.
- [ ] **Step 2: Run** `pnpm --filter @atlas/frontend exec vitest run src/components/ShipmentFile src/lib/webauthnClient.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.** Keep the copy in all four locales: every key present in `en` exists in `es`, `de` and `fr` (`pnpm vitest run tests/i18n*` if present). Accessibility:
  - modals trap focus and restore it on close;
  - buttons have names;
  - the block list is a `<ol>`.
- [ ] **Step 4: Run** the frontend tests, `pnpm --filter @atlas/frontend run type-check`, `pnpm run lint` and `pnpm run test:e2e -- e2e/shipment-file-ebl.spec.ts` (against servers on 3001/3100 started for the run, never the user's prod backend). Expected: PASS.
- [ ] **Step 5: Commit** `feat(frontend): eBL section in the transport document drawer`.

### Task 8: ADR, changelog and full verification

**Files:**
- Modify: `docs/adr/0092-file-legs-documents-consolidations.md` (new §2.3 "Delivery 3 as built", with decisions D1–D8 and known gaps)
- Modify: `CHANGELOG.md`, `docs/README.md` (if the index lists plans)

- [ ] **Step 1: Write §2.3.** List what was built, D1–D8 with one line each, and these known gaps:
  - `ACCOMPLISH_CARGO_RELEASE` is not wired;
  - an Atlas-issued MBL cannot be an eBL;
  - escrow still has no server-side step-up (pre-existing; out of scope).
- [ ] **Step 2: Run the full gate:**
  - `pnpm run type-check`
  - `pnpm run build`
  - `pnpm vitest run`
  - `node scripts/check-ddl-drift.mjs`
  - `node scripts/check-file-sizes.mjs`
  - `pnpm run audit:links`
  - `pnpm run audit:leaks`

  Expected: every command exits 0. Report any pre-existing failure with its output rather than masking it.
- [ ] **Step 3: Commit** `docs(adr): record shipment file eBL delivery 3`.
