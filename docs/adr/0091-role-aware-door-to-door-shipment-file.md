# ADR 0091: Role-Aware Door-to-Door Shipment File with Incoterm-Driven Phase Ownership

- **Status**: Accepted
- **Date**: 2026-12-17
- **Deciders**: Atlas Logistics Operations & Platform Engineering
- **Supersedes**: None
- **Related**: [ADR 0076](0076-central-tenant-isolation-guard.md), [ADR 0020](0020-frontend-modular-decomposition-and-file-size-guardrails.md), [Design spec](../superpowers/specs/2026-12-17-shipment-file-design.md)

---

## 1. Context

`shipments` (`src/db/schema/operations.ts`) is a flat, transport-centric record. It has no legs, no planned-versus-actual dates and no house/master hierarchy, and no notion of who is operating the file or which phases they control. Planned and actual dates live in three unconnected stores:

- `production_milestones`;
- `supply_chain_milestone_events`;
- the SCM foundation tracking tables.

A human operator therefore cannot run one door-to-door trade end to end.

Industry research (summarised in the design spec, Appendix A) shows that every actor runs its own unit of work: the PO, the booking, the house B/L, the customs declaration, the terminal visit. Incoterms 2020 decide which party arranges, pays and bears the risk of each phase.

## 2. Decision

Introduce a new relational **shipment file** ("expediente") that federates the existing records rather than replacing them. This is approach B in the design spec.

1. **`shipment_files`** is the root. There is **one file per tenant company**: when two Atlas tenants take part in the same trade, each keeps its own file, and the two are never shared rows. The file carries:
   - the operating company's **role in this file** (default from `companies.default_file_role`);
   - the principal it acts for;
   - the Incoterm as rule + version + named place.
2. **`file_phase_segments`** holds a fixed chain of 11 segments, from commercial order to final unloading. Each segment carries:
   - `arranges`, `pays` and `risk` (seller or buyer), resolved by a pure Incoterm engine;
   - `ownership` (`OWN`, `COUNTERPARTY`, `PROVIDER_SCOPE`, `OUT_OF_SCOPE`), resolved by a pure ownership engine.
3. **`file_milestones`** is the single milestone store. Each milestone has planned, estimated and actual timestamps, with an append-only estimate history and a source trust rank. The file's operational status is **derived** from milestones and is never edited directly.
4. **`file_links`** federates existing shipments, POs, bookings, AWBs, road consignments, customs clearances and contracts. It uses one real foreign key per target type, not a polymorphic id.
5. **Editability is enforced on the server.** Planned dates can be set only on segments the user owns. Counterparty segments accept only low-trust "reported by you" estimates and actuals.
6. **Backfill.** Each existing shipment gets a file, so the ~210 consumers of `shipments` do not change in phase 1.
7. **Delivery in three phases:**
   - Phase 1: the file, roles, segments, milestones and links.
   - Phase 2: legs, house/master transport documents, consolidations across files, and trader files.
   - Phase 3: event adapters, generated tasks, and retirement of the parallel milestone stores.

   Legs, transport documents and consolidations are decided in [ADR 0092](0092-file-legs-documents-consolidations.md).

## 3. Considered Options

| Option | Summary | Outcome |
|---|---|---|
| A. Grow `shipments` | Add role and Incoterm columns to the legacy table, and reuse `route_segments` as legs. | Rejected. It cannot express the commercial pre-phase, several houses per file, or consolidation across files. |
| **B. New federating file** | New keyed tables; existing records are linked. | **Accepted** |
| C. Finish the SCM foundation layer | Normalise `scm_foundation.ts` JSON columns and add role/Incoterm. | Rejected. It is shipment-centric and JSON-heavy, and disconnected from the UI's `shipments`. Its coordinator-aggregate and trust-rank ideas are reused. |

## 4. Consequences

### Positive
- One workspace per trade, with clear ownership per phase, driven by the Incoterm and the user's role.
- One canonical place for planned, estimated and actual dates, with ETA drift measurable from the history.
- No big-bang rewrite: existing modules connect to files incrementally.

### Negative / Risks
- **"File" and "shipment" coexist.** The UI must label both, and the backfill guarantees that no shipment is left without a file.
- **The Incoterm matrix follows the ICC text but keeps a contract escape hatch.** The nine inferred cells were checked against the ICC's online edition of the Incoterms® 2020 rules (articles listed in the spec, section 6.3). Cells that the ICC phrases as "unless … under the contract of carriage", together with contract variants such as "DDP VAT unpaid", are handled through a per-file segment override with a required reason.
- **Three legacy milestone stores remain until phase 3.** Their retirement is scheduled in the design spec, and an amendment to this ADR records it.

## Amendment: phase 2

Date: 2026-12-19. Status: Accepted. Spec: [shipment file phase 2 design](../superpowers/specs/2026-12-19-shipment-file-phase-2-design.md). Plan: [shipment file phase 2 plan](../superpowers/plans/2026-12-19-shipment-file-phase-2.md).

Phase 2 extends this decision; it does not change the direction. The root, the 11 segments, the single milestone store and the keyed links stay as decided above. The amendment covers the trader role, provider scope, the corrections history and the shared link predicates.

### A1. Trader role and the party per phase
- A file with `user_role = 'TRADER'` carries two Incoterm contracts: the existing `incoterm_*` columns hold the **sale** contract (trader to customer), and new `purchase_incoterm_*` columns hold the **purchase** contract (supplier to trader).
- `file_phase_segments` gains `purchase_arranges`. The pure engine (`src/scm/engines/file-ownership.engine.ts`) resolves a **party** per phase with `traderParty`. The sale input is the effective value `overrideArranges ?? arranges`:

| Purchase arranges | Sale arranges | Party | Ownership |
|---|---|---|---|
| SELLER | SELLER | `SUPPLIER` | `COUNTERPARTY` |
| BUYER | SELLER | `TRADER` | `OWN` |
| BUYER | BUYER | `CUSTOMER` | `COUNTERPARTY` |
| SELLER | BUYER | `CONFLICT` | `COUNTERPARTY` (read-only, warning in the UI) |

- Either input null gives a null party and null ownership. `COMMERCIAL_ORDER` is `OWN` on every trader file, even when an Incoterm is missing.
- `isInTraderRiskWindow` marks the phases where the purchase risk is on the buyer (the trader) and the sale risk is still on the seller (the trader). The UI shows a "Your risk" badge there.
- `ROLE_NOT_YET_SUPPORTED` no longer exists.

### A2. Purchase columns and CHECK
- New nullable columns on `shipment_files`: `purchase_incoterm_rule`, `purchase_incoterm_version` (`"2020"` whenever a rule is set), `purchase_incoterm_named_place` (max 200) and `purchase_named_place_is_seller_premises`.
- CHECK `shipment_files_purchase_incoterm_trader_only`: `user_role = 'TRADER'` or all four columns are null.
- The service answers `422 PURCHASE_INCOTERM_TRADER_ONLY` for non-null purchase values on a non-trader file, so the CHECK is never what rejects a request. Explicit nulls are accepted. Switching away from TRADER nulls all four columns.
- The migration is the folder `drizzle/20261219174752_shipment_file_phase_2/`.

### A3. Provider service scope
- A forwarder or customs broker (`actingFor` set) performs services in phases that the other party organises. The contracted scope is a per-segment flag, `in_service_scope`: the existing phase-1 column on `file_phase_segments` (no new table), changed with the segment PATCH (`inServiceScope`).
- Provider ownership: `COMMERCIAL_ORDER` and `PRODUCTION` are always `OUT_OF_SCOPE` (`NON_SCOPE_SEGMENTS`); a null effective `arranges` gives null; an in-scope segment is `PROVIDER_SCOPE`; otherwise `OUT_OF_SCOPE`. A manual scope counts even when `actingFor` is null.
- `422 SERVICE_SCOPE_PROVIDER_ONLY` is returned for a SELLER, BUYER or TRADER file; `422 SEGMENT_NOT_SCOPABLE` for `COMMERCIAL_ORDER` and `PRODUCTION`. A role or principal change resets the extra scope.

### A4. Corrections history
- New append-only table `file_milestone_corrections`: field (planned or actual), previous and new value, previous and new source and trust rank, reason, user and time.
- **PLANNED semantics.** Source and trust rank describe the actual date only, so a PLANNED row stores null `previous_source`, `previous_trust_rank`, `new_source` and `new_trust_rank`; ACTUAL rows fill them. The caller's reason, when one is sent with the PATCH, is kept on both rows. `new_source` and `new_trust_rank` were NOT NULL in the phase 2 migration; the follow-up migration `drizzle/20261220185428_shipment_file_corrections_nullable_new/` rebuilds the table with both nullable (data, index and foreign keys kept). The phase 2 migration is not edited, because the runner tracks applied migrations by name. `writeMilestone` writes the row in the same transaction as the update. A first report writes no row, and a refused write leaves none.
- **`user_id` has no foreign key (ruling).** The seed caller and the test auth mocks are not rows of `users`, and the id must survive user deletion. An FK would break seeds. `FileCaller.isSystem` marks system writes, which store a null user. The API labels the row with `userEmail` from a left join, null for system writes or deleted users.
- `GET /api/files/:id/milestones/:milestoneId/history` returns `{ corrections, estimates }` merged newest first. It uses `loadFileForCaller`, so a cancelled file is still readable.

### A5. Shared link predicates
- `file-link-ownership.ts` exposes `linkTargetPredicate` per link target type. The link check and the new `GET /api/files/:id/link-candidates` search both use it, so every candidate returned can be linked. Search text is matched literally (`LIKE` with escaped `%`, `_`).
- AWB candidates and links stay operator-only: a tenant caller gets `403 LINK_TYPE_OPERATOR_ONLY` on both the candidates search and adding an AWB link (a super admin is unchanged; a missing AWB is still `404`).
  - **Superseded by [ADR 0092](0092-file-legs-documents-consolidations.md) §2.2:** a tenant now sees and links the air waybills owned by its own transport documents.
- `attachLinkLabels` adds a `label` (the record number, using the same label expression as the candidates search) to each link in the file aggregate. It runs one `inArray` query per target type with the same ownership filter as the link check (the file's company and the real caller), and returns a null label when the record is gone, was reassigned to another company, or is an AWB seen by a tenant.

### A6. Events and error codes
- New event `file.incoterms_changed`, payload `{ previous: { sale, purchase }, next: { sale, purchase } }`. It is not emitted when a PATCH resends identical values.
- New error codes: `PURCHASE_INCOTERM_TRADER_ONLY`, `SERVICE_SCOPE_PROVIDER_ONLY`, `SEGMENT_NOT_SCOPABLE` (all 422) and `LINK_TYPE_OPERATOR_ONLY` (403).

### A7. Frontend
The workspace (`packages/frontend/src/components/ShipmentFile/`) gains service-scope controls, trader Incoterms with parties and the risk window, a milestone history drawer, and a links panel with a tenant-safe search modal. Strings exist in en, es, de and fr.

### A8. Consequences
- Positive: traders get per-phase ownership from their two contracts; providers can cover phases outside the default; every date change is auditable; the link check and the search cannot drift apart.
- Negative: on trader files `incoterm_*` means the sale contract, so API docs and labels say so. `file_milestone_corrections` rows can reference a deleted user, shown without a label.
