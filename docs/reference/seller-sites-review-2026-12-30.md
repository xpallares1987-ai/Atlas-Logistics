# SELLER sites review (2026-12-30)

Review record for every non-test occurrence of `SELLER` in `src/` and `packages/frontend/src/`. It sorts each site by what the word means there. Decision: no code change, because none of the sites compares the signed-in user's role against `SELLER` except the authorization alias.

## Why `SELLER` appears in two different senses

- **User access role.** `src/middleware/roles.ts` maps `SELLER` to `["SELLER", "SUPPLIER"]`. A supplier user passes any check that names `SELLER`. This is the only user-role comparison.
- **File party role.** The shipment file, Incoterm and milestone engines use `SELLER` as the commercial party of a file (the seller of the goods). A `SUPPLIER` user takes this role when they act on a file. The engines never receive `SUPPLIER`.
- **Incoterm term.** `SELLER` is the party named by an Incoterm rule (for example, EXW, FOB, CIF). These are legal terms, not access roles.

## Inventory

Counts are non-test occurrences per file, from `grep -c` at commit `93797167d`.

| Area | File | Count | Sense | Change needed |
|---|---|---|---|---|
| Authorization | `src/middleware/roles.ts` | 2 | User access (alias) | No. Covered by `roles.supplier.test.ts` |
| Incoterm matrix | `src/modules/incoterms/matrix/rules-any-mode.ts` | 92 | Incoterm term | No |
| Incoterm matrix | `src/modules/incoterms/matrix/rules-maritime.ts` | 45 | Incoterm term | No |
| Incoterm seed | `src/db/seeds/incoterms.seed.ts` | 11 | Incoterm term | No |
| Incoterm types and schema | `src/modules/incoterms/matrix/types.ts`, `src/db/schema/incoterms.ts`, `src/modules/incoterms/contract.service.ts`, `src/modules/incoterms/incoterms.pdf.ts` | 6 | Incoterm term | No |
| File ownership | `src/scm/engines/file-ownership.engine.ts` | 9 | File party | No. Receives file roles only |
| Milestone templates | `src/scm/engines/file-milestone-templates.ts` | 7 | File party | No |
| Segments | `src/scm/engines/incoterm-segments.engine.ts` | 5 | File party and Incoterm | No |
| File vocabulary | `src/scm/engines/shipment-file.vocabulary.ts` | 5 | File party (documents `SUPPLIER` mapping) | No |
| File helpers | `src/modules/shipment-files/shipment-files.helpers.ts` | 1 | File party | No |
| Frontend file UI | `ScopeControls.tsx` (4), `types/index.ts` (3), `RoleChange.tsx` (2), `lib/party.ts` (1) | 10 | File party | No |
| Frontend Incoterms UI | `IncotermsContracts/types/index.ts` (2), `IncotermsContracts/Tab/Matrix.tsx` (2) | 4 | Incoterm term | No |
| Frontend routing | `ShipmentFilesModule.tsx` | 1 | Access (`SUPPLIER` in `EXTERNAL_PARTY_ROLES`) | No |
| Locales | `es.ts`, `en.ts`, `fr.ts`, `de.ts` | 4 | UI label | No |

## Risk to watch

- A future check that compares `req.user.role` with `"SELLER"` directly (instead of using `requireRole` or `isRoleAuthorized`) would skip the `SUPPLIER` alias. Use `isRoleAuthorized` for every new access check.
- Adding `SUPPLIER` to `FILE_USER_ROLES` would change the file engines. Do not do it without a new ADR.

## Verification

- `roles.supplier.test.ts` pins the alias.
- Consolidation isolation probe (seeded data): SUPPLIER sees 0 consolidations; FORWARDER and CARRIER see only their own company's.

## Decision record: carrier and forwarder bookings

- **Status:** closed by default. `/bookings` stays staff-only (`ROLE_CORE_STAFF`). Carriers and forwarders see no bookings.
- **Why:** external bookings are scoped to the customer (`bookings.customerId`). The data model does not link a booking to a carrier or forwarder, so opening the screen would show nothing and an invented link would be a product decision.
- **Reopen when:** product defines what a booking means for a carrier or forwarder (for example, bookings linked to a file they take part in). That needs a schema change, a tenancy rule, and isolation tests with seeded data.
