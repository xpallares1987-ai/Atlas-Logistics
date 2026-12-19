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
