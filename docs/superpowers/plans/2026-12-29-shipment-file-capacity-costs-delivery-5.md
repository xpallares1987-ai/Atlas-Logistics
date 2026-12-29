# Shipment File Capacity and Cost Allocation, Delivery 5 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give a consolidation its loading capacity (containers, ULDs, trucks) with a warning above 90% and a block above 100%, and split its master costs across the member files as `costs` rows that always add up to the master amount.

**Architecture:** Three new tables hang off `consolidations`: capacity units, master cost lines and computed shares. Every change that can alter weight, volume or membership ends in one function, `settleConsolidation`, inside the caller's transaction: it checks capacity, then voids and recomputes the shares. Pure rules (utilisation, thresholds, basis mode) live in the existing engine; the split itself is the existing `prorateMasterCosts` of `@atlas/shared`.

**Tech Stack:** TypeScript, Fastify v5, Drizzle ORM 1.0.0-rc.5 on SQLite (WAL, FKs on), Zod, Vitest, React 19 + TanStack Query, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-21-shipment-file-legs-documents-consolidations-design.md`. Read §6.5 (joining and leaving), §6.7 (capacity), §6.8 (cost allocation), §6.9, §6.11 (delivery 5 tests), §7 and §9. Read ADR 0092 §2.4 for what delivery 4 built.

## Global Constraints

- `AGENTS.md` binds every task. The rules that bite here:
  - No `z.any()`, not even in comments. No partial actor literals.
  - Every route has `schema` with `tags`, `summary` and `response: { ..., ...ERRORS }`; every array schema has `items`.
  - Timestamp columns take `Date`. Enum parameters use the vocabulary types, never `string`.
  - `pnpm exec`, never npx. Migrations come from `pnpm exec drizzle-kit generate` and are applied with `pnpm run db:migrate`; never `push`.
  - Every new `.ts`/`.tsx` file starts with a JSDoc header (`@file`, `@description`, `@module`, `@see`).
  - Code, comments and docs in English. Frontend: no `innerHTML`, i18n keys in en/es/de/fr, files under 1,000 lines, no parent name repeated in file names (`pnpm run audit:naming`).
- Toolchain: Node >= 24 and pnpm 11.5.1.
- `src/modules/shipment-files/shipment-files.service.ts` is at 915 lines. Only the one-call hook of Task 5 goes in it.
- Errors are thrown as `FileDomainError(code, status, details?)` and mapped by `respond()`.
- Tests use `test_` ids and delete only what they created. Controller tests mock `../../middleware/auth.js` as `consolidation-members.routes.test.ts:13-26` does.
- Id prefixes: `ccap_` (unit), `cmc_` (master cost), `calc_` (share).

### Decisions this plan makes

- **D1: One cargo source.** The spec allows one source of cargo figures per member. Delivery 4 copies the house document's figures onto the member at join, so they go stale when the document changes.
  - `effectiveCargo(member, houseDocument)` is the only reader: a house document that is not VOID supplies each figure, and the member row supplies the figures it leaves null. A VOID or missing document leaves the member row alone.
  - The aggregate's member view returns the effective figures plus `cargoSource: "HOUSE_DOCUMENT" | "MEMBER"`.
  - A member with no weight or no volume counts as 0 for that figure and carries `cargoIncomplete: true`, which the UI shows.
- **D2: New route to change a member's cargo.** Spec §6.7 and §6.8 react to "a cargo change on a member", but delivery 4 has no such route. `PATCH /api/consolidations/:id/members/:memberId` takes `{ cargo, forceCapacity?, capacityReason? }`. It answers `409 MEMBER_CARGO_FROM_DOCUMENT` when a live house document supplies the figures. It works while OPEN or CLOSED.
- **D3: When capacity blocks.** A change is refused with `409 CAPACITY_EXCEEDED` only when utilisation afterwards is above 100% **and** higher than before. A change that reduces an overload always passes.
  - Checked: join, member cargo change, house document patch or amend that changes weight or volume, unit removal, and a unit edit that lowers its limits.
  - Not checked: leaving, voiding a house document, and adding a unit. Adding the first unit to an overloaded console is allowed and shows red.
  - No units means no utilisation and no block, including after the last unit is removed.
- **D4: Forcing.** The same request with `forceCapacity: true` and a non-blank `capacityReason` succeeds. The spec calls the field `reason`; it is `capacityReason` everywhere because document bodies already use `reason` for voiding. Force without a reason is `422 CAPACITY_REASON_REQUIRED`.
  - The reason, user id and time go to `consolidations.capacity_override_*`, and are cleared as soon as utilisation is 100% or lower. A force on a change that did not need it stores nothing.
- **D5: 409 carries the figures.** `FileDomainError.details` widens to `string | Record<string, unknown>`; `CAPACITY_EXCEEDED` sends `{ weightPercent, volumePercent, percent }`. The frontend `apiFetch` attaches the body's `details` to the error it throws.
- **D6: When shares are recalculated.** On join, leave, any change of a member's effective cargo, any master cost write, and a change of the shared leg's mode (it changes the chargeable weight of a buyer's consolidation). A document patch that leaves weight and volume alone does not recalculate.
  - A COMPLETED consolidation is frozen: a later change to a member's house document neither checks capacity nor moves its shares.
- **D7: Finance reads.** Shares are ordinary `costs` rows, and two finance services read every cost of a shipment:
  - `ap-approval.service.ts` marks **all** open costs of a shipment as reconciled when any AP invoice on it is approved. A haulier's invoice would absorb the ocean share, drop it from the P&L and lock the whole console.
  - `three-way-match.service.ts` adds every cost to the expected AP amount, so the same invoice would show a false variance.
  - Both exclude `source_type = 'CONSOLIDATION_PRORATE'`: the carrier bills the master, not the member shipment. The Job P&L keeps counting the shares as open cost.
  - The spec's `409 ALLOCATION_RECONCILED` guard stays for any share that finance reconciles by other means.
- **D8: Rounding.** `prorateMasterCosts` already gives an exact sum by handing leftover cents to the largest shares, one each. No new rounding code. `share_ratio` is computed from the basis values, because the library's percentage is rounded to 2 decimals. If every basis is 0 the library splits equally; that is kept, and `cargoIncomplete` explains it.
- **D9: Basis mode.** `LCL_CONSOLE` → `OCEAN_LCL`, `AIR_CONSOLE` → `AIR`, `ROAD_GROUPAGE` → `ROAD`; `BUYERS_CONSOLIDATION` follows its mode, with SEA, RAIL and BARGE → `OCEAN_LCL`. The factors are the library's (166.667 and 333.333), not the spec's rounded 167 and 333.
- **D10: Foreign keys the spec left open.** `consolidation_cost_allocations.shipment_id` is `ON DELETE SET NULL`; otherwise a VOID share would block deleting its shipment. `capacity_override_by` is plain text, so adding the columns does not rebuild `consolidations`.
- **D11: Limits.** 50 master cost lines and 50 units per consolidation (`413 CONSOLIDATION_TOO_LARGE`). Shares are inserted in chunks of 500.
- **D12: Status.** Units and master costs can be written while OPEN or CLOSED (`loadWritableConsolidation`). A CLOSED consolidation still recalculates.

## Review Focus

1. **Shares always add up.** After any sequence of joins, leaves and cargo changes, the active shares of each line sum to its amount to the cent, and exactly one `costs` row exists per POSTED share. Test with 100.00 over 3 equal members, and 0.01 over 3. Task 4.
2. **A refused change leaves nothing behind.** A join refused for capacity or for a reconciled share leaves no member, lock, share or cost change. Tasks 3 and 4.
3. **Deleting a member's shipment.** Its share is voided and its `costs` row deleted before the shipment goes, and the others are recomputed. With a reconciled share it answers 409 and deletes nothing. Task 5.
4. **Two files join at the same time.** Both succeed or one answers a domain error; never a 500 and never two active shares for one file and line. If the second hits `SQLITE_BUSY`, run settling writes through the existing `oneAtATime` queue. Task 4.
5. **Approving an AP invoice on a member shipment** leaves that shipment's share unreconciled. Task 6.

---

### Task 1: Engine and vocabulary

**Files:** modify `src/scm/engines/shipment-file.vocabulary.ts`, `src/scm/engines/consolidations.engine.ts`, `src/scm/engines/consolidations.engine.test.ts`.

**Interfaces**
- Vocabulary: `CAPACITY_UNIT_KINDS = ["CONTAINER","ULD","TRUCK"]`, `ALLOCATION_STATUSES = ["POSTED","PENDING_NO_SHIPMENT","VOID"]`, `ALLOCATION_BASES = ["CHARGEABLE_WEIGHT","VOLUME_CBM","GROSS_WEIGHT"]`, `COST_CATEGORIES = ["FREIGHT_BUY","DEMURRAGE","DETENTION","WMS_STORAGE","CFS_HANDLING","CUSTOMS_DISBURSEMENT","OTHER"]` (the values in the comment on `costs.cost_category`), each `as const` with its type.
- Engine:
  - `consolidationUtilisation(units, cargo): Utilisation | null`, with `Utilisation = { weightKg, volumeCbm, maxPayloadKg, maxVolumeCbm, weightPercent, volumePercent, percent, level: "ok" | "warning" | "blocked" }`; null without units. Compare unrounded values; round percentages to 1 decimal for output only.
  - `exceedsCapacity(before: Utilisation | null, after: Utilisation | null): boolean` (D3)
  - `effectiveCargo(member, house)` (D1)
  - `basisModeFor(type, mode): "AIR" | "OCEAN_LCL" | "ROAD"` (D9)

- [ ] **Step 1: Write the failing tests.**
  - 9,000 kg and 10 m³ in one unit of 10,000 kg and 100 m³ is 90% and `ok`; 9,001 kg is `warning`; exactly 10,000 kg is `warning`; 10,000.01 kg is `blocked`.
  - Volume can be the higher figure; two units add up; no units is null.
  - `exceedsCapacity`: 95→105 true, 120→110 false, 120→125 true, any→null false.
  - `effectiveCargo`: a live document wins, its null volume falls back to the member's, and a VOID document is ignored.
  - `basisModeFor("BUYERS_CONSOLIDATION","RAIL")` is `OCEAN_LCL`, and `("BUYERS_CONSOLIDATION","AIR")` is `AIR`.
- [ ] **Step 2: Run** `pnpm vitest run src/scm/engines/consolidations.engine.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.** The engine stays free of DB and Fastify imports.
- [ ] **Step 4: Run** the test and `pnpm exec tsc --noEmit`. Expected: PASS, 0 errors.
- [ ] **Step 5: Commit** `feat(consolidations): capacity and allocation rules (ADR 0092 delivery 5)`.

### Task 2: Schema and migration

**Files:** create `src/db/schema/consolidation-costing.ts` and `src/db/schema/consolidation-costing.schema.test.ts`; modify `src/db/schema/consolidations.ts`, `src/db/schema/index.ts`, `src/db/schema/finance.ts` (comment on `source_type` only), `tests/helpers/shipment-file-cleanup.ts`, `tests/db-reproducibility-and-integrity.test.ts`; generate `drizzle/<timestamp>_consolidation_costing/`.

**Tables** (columns as spec §6.7 and §6.8, with D10)
- `consolidation_capacity_units`. CHECKs: `unit_kind` in the tuple; `max_payload_kg > 0 AND max_volume_cbm > 0`; `(unit_kind = 'CONTAINER') = (container_iso_code IS NOT NULL)`. Audit fields.
- `consolidation_master_costs`. CHECKs: `amount > 0`, `length(currency) = 3`, category and basis in their tuples. Audit fields.
- `consolidation_cost_allocations`. CHECKs: status in the tuple; `amount >= 0`; `(status = 'VOID') = (voided_at IS NOT NULL)`. Partial UNIQUE index on `(master_cost_id, file_id) WHERE status <> 'VOID'`. Indexes on `file_id`, `member_id` and `cost_id`. Do not add a CHECK that POSTED implies `cost_id`: that FK is `SET NULL`.
- `consolidations` gains `capacity_override_reason`, `capacity_override_by`, `capacity_override_at`.

- [ ] **Step 1: Write the failing test**: one insert per CHECK that must fail, the partial UNIQUE index, and a second share accepted once the first is VOID.
- [ ] **Step 2: Implement** the schema and generate the migration. Read the SQL: it must only `CREATE TABLE`, `CREATE INDEX` and `ALTER TABLE consolidations ADD`. If it rebuilds `consolidations` or `costs`, stop and report.
- [ ] **Step 3: Extend** `deleteTestConsolidations`: before the members, delete the `costs` rows named by the shares, then the shares, lines and units. Do the same for the files in `deleteTestShipmentFiles`. Add the 3 tables to the integrity test's list and update any pinned table count.
- [ ] **Step 4: Run** `pnpm run db:migrate`, the new test, `pnpm vitest run tests/db-reproducibility-and-integrity.test.ts`, `node scripts/check-ddl-drift.mjs`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(consolidations): capacity unit, master cost and share tables`.

### Task 3: Capacity

**Files:** create `src/modules/consolidations/capacity.service.ts`, `src/modules/consolidations/settlement.service.ts`, `src/modules/consolidations/capacity.routes.test.ts`; modify `consolidations.schemas.ts`, `consolidations.routes.ts`, `consolidations.service.ts`, `consolidation-members.service.ts`, `src/modules/shipment-files/shipment-files.schemas.ts`.

**Interfaces**
- `settlement.service.ts`:
  - `type CapacityForce = { forceCapacity?: boolean; capacityReason?: string }`
  - `loadMemberCargo(tx, consolidationId)`: members joined to their house documents, through `effectiveCargo`
  - `measure(tx, consolidationId): Promise<Utilisation | null>`
  - `settleConsolidation(tx, caller, consolidationId, opts: { before: Utilisation | null; checkCapacity: boolean; reallocate: boolean; force?: CapacityForce }): Promise<void>`. Callers call `measure` before they write and `settleConsolidation` after. Task 4 fills in the reallocation half.
- Error codes, added to `CONSOLIDATION_ERROR_CODES`: `CAPACITY_EXCEEDED`, `CAPACITY_REASON_REQUIRED`, `CAPACITY_UNIT_INVALID`, `MEMBER_CARGO_FROM_DOCUMENT`, `ALLOCATION_RECONCILED`.
- Routes:
  - `POST /:id/capacity-units`, `PATCH` and `DELETE /:id/capacity-units/:unitId`. The DELETE takes the force fields in its JSON body.
  - `PATCH /:id/members/:memberId` (D2)
  - `GET /container-types`: ISO code, industry code, description, payload and volume of `container_iso_types`, for the unit picker. It is static, so the tenant guard's `/:id` rule does not apply to it.
- Unit rules:
  - CONTAINER needs a known `containerIsoCode`; payload and volume are copied from the catalogue and refused in the body. `unitRef`, when sent, must pass `isValidIso6346`.
  - ULD and TRUCK need `maxPayloadKg` and `maxVolumeCbm`, and refuse `containerIsoCode`.
  - `shipmentContainerId` must belong to the primary shipment of a member file. It names a tenant-owned row, so a foreign one gets the same answer as an unknown one.
  - Each failure is `422 CAPACITY_UNIT_INVALID` with `details` naming the field.
- The aggregate gains `capacity: { units, utilisation, override }`.
- Events: `consolidation.capacity_changed`, and `consolidation.capacity_forced` with reason and percent.

- [ ] **Step 1: Write the failing route tests**:
  - a unit copied from the catalogue; an unknown ISO code; a bad container number; a foreign `shipmentContainerId`;
  - join to 95% gives `level: "warning"`; join above 100% is 409 with figures, and the file has no member and no locked leg; the same join forced succeeds and stores reason, user and time; force without a reason is 422;
  - leaving back to 100% or less clears the override;
  - removing a unit that overloads the rest is 409; removing the last unit passes;
  - member cargo patch: free member, member with a live house document (409), and COMPLETED (`409 CONSOLIDATION_READ_ONLY`);
  - a foreign company gets 403 from the guard.
- [ ] **Step 2: Run** them. Expected: FAIL.
- [ ] **Step 3: Implement.** Wire join and leave to `measure` and `settleConsolidation`.
- [ ] **Step 4: Run** `pnpm vitest run src/modules/consolidations tests/wave3-zero-any-and-domain-openapi.test.ts tests/security/tenant-scope-inventory.test.ts` and `pnpm exec tsc --noEmit`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(consolidations): capacity units, utilisation and forced overload`.

### Task 4: Master costs and shares

**Files:** create `src/modules/consolidations/allocation.service.ts`, `src/modules/consolidations/master-costs.service.ts`, `src/modules/consolidations/allocation.routes.test.ts`; modify `settlement.service.ts`, `consolidations.schemas.ts`, `consolidations.routes.ts`, `consolidations.service.ts`.

**Interfaces**
- `reallocate(tx, caller, cons)`, called by `settleConsolidation`:
  1. Load the active shares. If any `costs` row has `reconciled_ap_invoice_id`, throw `409 ALLOCATION_RECONCILED`.
  2. Mark them VOID with `voided_at` and `cost_id = null`, then delete their `costs` rows.
  3. For each line, call `prorateMasterCosts` with the member id as the item key and `calculateChargeableWeight` under `basisModeFor`.
  4. Insert the `costs` rows of files that have a `PRIMARY_SHIPMENT` link: `source_type = 'CONSOLIDATION_PRORATE'`, `source_entity_id` = the share id, description `"<line description> (CONS-… share)"`, plus vendor, category, amount and currency.
  5. Insert the shares: POSTED with `cost_id`, or PENDING_NO_SHIPMENT.
  - No lines or no members: steps 1 and 2 only.
- `POST /:id/master-costs`, `PATCH` and `DELETE /:id/master-costs/:costId`, and `GET /:id/allocations` (active shares per line and member).
- Body: `description` 1–200, `costCategory`, `vendorAddressId` (existing address, else `422 ADDRESS_NOT_FOUND`), `amount` positive with at most 2 decimals, `currency` three capitals, `allocationBasis` default `CHARGEABLE_WEIGHT`.
- `patchConsolidation` recalculates when `mode` changes (D6).
- The aggregate gains `masterCosts` and `allocations`.
- Event: `consolidation.costs_allocated`, once per recalculation, with line and share counts.

- [ ] **Step 1: Write the failing tests**:
  - Review Focus 1, checked against the `costs` table;
  - each basis gives the hand-computed split for two members (1,000 kg and 2 m³; 500 kg and 4 m³) in SEA;
  - two lines in EUR and USD stay apart;
  - a member without a primary shipment gets PENDING_NO_SHIPMENT and no cost;
  - join, leave, cargo patch, line edit and line delete void the old shares, delete their costs and post new ones;
  - with one share reconciled, join, leave, cargo patch and line edit all answer 409 and change nothing (Review Focus 2);
  - two parallel joins of different files (Review Focus 4);
  - a mode change on a buyer's consolidation moves the shares.
- [ ] **Step 2: Run** them. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `pnpm vitest run src/modules/consolidations` and `pnpm exec tsc --noEmit`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(consolidations): master costs prorated and posted per member file`.

### Task 5: Hooks in the shipment file

**Files:** create `src/modules/consolidations/cargo-change.service.ts` and `src/modules/consolidations/cargo-change.test.ts`; modify `transport-documents.service.ts`, `transport-document-lifecycle.service.ts`, `shipment-files.service.ts`, `shipment-files.schemas.ts` and `file-legs.service.ts` (all in `src/modules/shipment-files/`), and `file-shipment-cascade.test.ts`.

**Interfaces**
- `withCargoChange(tx, caller, docId, opts, write)`: finds the member of an OPEN or CLOSED consolidation that uses the document, measures, runs `write`, and settles only if the effective weight or volume changed. Without such a member it just runs `write`.
  - `patchDocument` and `amendDocument` pass the force fields and check capacity. `voidDocument` does not check it.
  - In `amendDocument` it wraps the writes inside `commit`, so a refusal writes no PDF row and no revision.
- `PatchDocumentBodySchema` and `AmendDocumentBodySchema` gain `forceCapacity` and `capacityReason`. Strip both before building `changes`; they are not columns. A patch with only those two is still a 400.
- `postPendingShares(tx, caller, fileId, shipmentId)`: turns the file's PENDING shares into POSTED with their `costs` rows. `addLink` calls it for `PRIMARY_SHIPMENT`. It also runs for COMPLETED consolidations.
- `LegView.consolidation` gains `pendingShares: number`.
- The shipment delete cascade already leaves OPEN consolidations through `leaveConsolidationInTx`. Settle there, so both paths share it.
- Watch for an import cycle: `cargo-change.service.ts` must not import `transport-documents.service.ts` or `shipment-files.service.ts`.

- [ ] **Step 1: Write the failing tests**: a draft HBL patched to a higher weight moves the shares; the same patch above 100% is 409 and the document is unchanged; forced, it passes; an amend above 100% keeps the revision; a patch of only the marks leaves the share ids as they were; a void falls back to the member's figures; a COMPLETED consolidation does not move; a new primary link posts the pending share; and Review Focus 3 over HTTP.
- [ ] **Step 2: Run** them. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `pnpm vitest run src/modules/consolidations src/modules/shipment-files`, `pnpm exec tsc --noEmit`, `pnpm run check:file-sizes`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(files): house document and shipment changes settle the consolidation`.

### Task 6: Finance reads

**Files:** modify `src/services/accounting/ap-approval.service.ts`, `three-way-match.service.ts` and `job-pnl.service.ts`; test in `tests/p2p-phase1-three-way-match.test.ts` and `tests/p2p-phase3-job-pnl-closure.test.ts`.

- Export `CONSOLIDATION_PRORATE_SOURCE = "CONSOLIDATION_PRORATE"` from the vocabulary; no string literals.
- Exclude it in the AP approval's open-cost query and in `resolveShipmentApBenchmark` (D7). `source_type` is nullable: the filter must keep NULL rows (`source_type IS NULL OR source_type <> …`).
- The Job P&L keeps counting shares and gains `consolidationShares: { costId, consolidationId, consolidationNumber, amount, currency }[]`.

- [ ] **Step 1: Write the failing tests**: Review Focus 5; a cost with a NULL source is still reconciled; the benchmark is the same with and without a share; the P&L lists the share.
- [ ] **Step 2: Run** them. Expected: FAIL.
- [ ] **Step 3: Implement**, then **run** both files and `pnpm exec tsc --noEmit`. Expected: PASS.
- [ ] **Step 4: Commit** `fix(accounting): keep consolidation shares out of AP matching`.

### Task 7: Frontend

**Files**
- Create in `packages/frontend/src/components/Consolidation/`: `Panel/Capacity.tsx`, `Panel/Costs.tsx`, `Modal/CapacityUnit.tsx`, `Modal/MasterCost.tsx`, `Modal/MemberCargo.tsx`, `Modal/ForceCapacity.tsx`, `lib/capacity.ts`, `lib/capacity.test.ts`, `hooks/useCosting.ts`.
- Modify: `types/index.ts`, `lib/consolidations.ts` (error codes), `hooks/useConsolidations.ts`, `Panel/Members.tsx`, `Modal/AddMember.tsx`, `index.ts`, `pages/ConsolidationWorkspaceModule.tsx`, `ShipmentFile/Modal/AddToConsolidation.tsx`, `ShipmentFile/Panel/LegRow.tsx`, the document drawer and amend dialog, `Lifecycle/Panel/JobPnlClosure.tsx`, `components/ContainerPlanner/hooks/useContainerPlanner.ts`, `src/hooks/useApiQuery.ts` (D5), and the 4 locales.
- Test: `tests/e2e/consolidations.spec.ts`.

**UI rules**
- Capacity card: one bar for weight and one for volume, amber above 90% and red above 100%, each with its percentage as text and `role="meter"`. It shows the override's reason and time when present. Units table below.
- `ForceCapacity` is a React modal with a mandatory reason. It opens on `CAPACITY_EXCEEDED` from a join, a cargo change, a document patch or amend, or a unit change, shows the figures, and repeats the same request with the force fields.
- Costs card: master lines, then a member × line table with basis value, ratio and amount, a total row per line, and a warning for pending shares and incomplete cargo.
- A container unit linked to a shipment container offers "Plan stowage", a link to `/stowage-3d?container=<shipmentContainerId>`; `useContainerPlanner` reads that parameter as its first selected container. The spec points at the LCL page, but `/lcl` works on a fixed sample container (`LclConsolidationModule.tsx:13`) and cannot open a real one. No stowage or LCL endpoint changes.
- The leg badge warns when `pendingShares > 0`. The Job P&L panel lists each share as "from CONS-…", linking to the consolidation.
- When `canEdit` is false, all write actions are hidden.

- [ ] **Step 1: Write the failing Vitest** for `capacityTone(percent)` (90 ok, 90.1 warning, 100 warning, 100.1 blocked) and `allocationRows(lines, members, allocations)`, including a pending share.
- [ ] **Step 2: Run** it. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Extend the E2E spec**: add a unit, join the demo leg, see the bar, add a master cost and see its full amount as the only share. Teardown through the API: delete the cost line, remove the member, cancel the consolidation.
- [ ] **Step 5: Run** the Vitest file, `pnpm --filter @atlas/frontend run type-check`, `pnpm run lint`, `pnpm run audit:innerhtml`, `pnpm run audit:naming`, `pnpm run check:file-sizes`. Run Playwright only against a backend you started, never the user's on :3001. Expected: PASS.
- [ ] **Step 6: Commit** `feat(frontend): consolidation capacity and cost allocation`.

### Task 8: ADR, CHANGELOG and full verification

- [ ] **Step 1: Write** ADR 0092 `### 2.5 Delivery 5 as built` with D1–D12 and the known gaps below. Update §1 ("built so far") and the delivery 4 gap that points here. Add the CHANGELOG entry: new API and UI, `pnpm run db:migrate`, and the AP matching change.
- [ ] **Step 2: Run** `pnpm run type-check`, `pnpm run lint`, `node scripts/check-ddl-drift.mjs`, `pnpm run audit:innerhtml`, `pnpm run audit:naming`, `pnpm run check:file-sizes`, `pnpm run audit:links`, `pnpm run build`, `pnpm vitest run`. Expected: each exits 0.
- [ ] **Step 3: Run** `pnpm run audit:leaks:staged` after staging by explicit path. Expected: exit 0.
- [ ] **Step 4: Commit** `docs(adr): ADR 0092 delivery 5 as built; changelog`.

#### Known gaps to record

- The Job P&L adds amounts without looking at currency. This is not new, but a USD master line on an EUR shipment makes it visible.
- A shipment whose booking already posted a `QUOTE_ACCRUAL` freight cost counts that accrual and its share. Atlas cannot tell whether they are the same freight.
- The `/lcl` page still runs on sample data; "Plan stowage" opens the 3D planner instead.
- Shares are rounded to 2 decimals for every currency, including those without decimals.
- Capacity is the total of all units; which member goes in which unit is the stowage tool's job.
- Reversal postings for reconciled shares are out of scope (spec §6.8).
