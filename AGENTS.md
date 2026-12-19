# Atlas Logistics - Development Guidelines and Repository Guardrails

## 1. Database Integrity & Seeders (SQLite & Drizzle)
- **Mandatory Foreign Keys**: SQLite operates in WAL mode with active foreign key constraints (`PRAGMA foreign_keys = ON;`).
- **Deterministic Seeds & Referential Integrity**:
  - When implementing or modifying seeders in `src/db/seeds/`, never assume parent records exist randomly or asynchronously.
  - The canonical shipment `sh_demo_01` (`BK-2026-67116`, company `c-1`, container `MSKU9284712`) must be generated deterministically in Phase 1 (`seedPhase1` or `operations.seed.ts`).
  - Any seeder depending on base entities must implement defensive check/initialization of the parent record if it does not exist.
  - For upserts in seeds, always use `.onConflictDoUpdate()` with binding fields rather than `.onConflictDoNothing()`, preventing null or stale references on existing records.
  - **Master Admin Account Sovereignty**:
    - The master administration account (`admin_user_id` / `admin@atlas.com`) belongs uniquely to the system owner and MUST use `.onConflictDoNothing()` in seeders.
    - Never execute `.onConflictDoUpdate()` on `admin_user_id` credentials or personal profile fields during seed execution (`pnpm run db:seed`), ensuring custom user passwords and profile contact details persist permanently across resets.
  - **Zero Hardcoded Credential Backdoors**:
    - Strictly prohibited from introducing or retaining fallback password checks in auth handlers (e.g., `if (password === 'admin' || password === 'password123')`). Password verification must evaluate strictly against the Scrypt cryptographic hash in `users.hashedPassword`.
  - **Drizzle Schema Boundaries**: When defining relational foreign keys (`references(() => table.id)`), import the parent table from its exact canonical submodule in `src/db/schema/` (e.g. `documents` resides in `./support.js`, not `./core.js`), avoiding `undefined` type errors during `drizzle-kit generate`.
  - **Drizzle v1.0.0-rc.5 Migration Hierarchy**: Migrations under `drizzle/` must strictly use folder-based snapshots (`drizzle/<timestamp>_<tag>/migration.sql` accompanied by `drizzle/meta/_journal.json` or snapshot). Flat `.sql` migration files placed directly in `drizzle/` are rejected by Drizzle migrator with `No migration found`. Schema evolutions must be applied via `pnpm run db:migrate`, never via `drizzle-kit push` which breaks on SQLite views.
  - **Scoped Test Teardown & Seed Fixture Preservation**: Integration tests that insert records into persistent SQLite WAL tables must track their created entity IDs or use namespaced test prefixes (`test_*`), and clean up strictly those records in `afterAll()`. Never execute unconstrained table wipes (`delete(table)` without `where`), which destroys canonical seed entities (`sh_demo_01`, `ves_atlas_med`, canonical accounts).
  - **Cryptographic & Blockchain Hash Chain Test Isolation**: Tables implementing sequential SHA-256 block hash chaining (such as `carbon_insetting_allocations` with `previous_block_hash` -> `block_hash_sha256`) depend on unbroken linkage back to the canonical genesis block (`alloc_sh_demo_01`). Integration tests creating interim allocation blocks must clean up test records in `afterAll()` using `.where(ne(table.id, "alloc_sh_demo_01"))`, ensuring subsequent test runs or verification suites find an unbroken chain from genesis.
  - **Pnpm Runner Standard**: Never use `npx <tool>` (`npx tsx`, `npx drizzle-kit`). Always execute tools via `pnpm exec <tool>` or workspace package scripts (`pnpm run ...`) to avoid npm engine warnings and ensure pinned monorepo binaries are resolved.
- **SQLite Online Backup & Disaster Recovery Verification**:
  - **Concurrency Timeout**: Always execute `PRAGMA busy_timeout = 5000;` on all database connection handles before running checkpoints or backups, preventing lock aborts when writers are active.
  - **Atomic Online Snapshot**: Use `VACUUM INTO '<backup_path>'` for online backups rather than file-copying `data/dev.db` while WAL frames are pending.
  - **Full Inventory & Parity Check**: Backup verification must assert 100% table row count parity across **all physical tables** in `sqlite_master` (not just sample tables), accompanied by deterministic SHA-256 checksums of core domain tables.
  - **Disaster Recovery Simulation**: Automated test suites (`pnpm run test:backup-restore`) must mount the restored snapshot in an isolated database file, re-enable `PRAGMA journal_mode = WAL;` and `PRAGMA foreign_keys = ON;`, and assert successful query execution against canonical entities (e.g. `sh_demo_01`).
- **Timestamp Mode Date Coercion**:
  - Columns using `mode: "timestamp"` (such as `commonAuditFields.createdAt` and `updatedAt`) expect JavaScript `Date` objects (`new Date()`).
  - Prohibited from passing ISO 8601 strings (`new Date().toISOString()`) to timestamp columns in inserts/updates, which triggers `TypeError: value.getTime is not a function`.
- **Typed JSON Column Insertion Semantics (`{ mode: "json" }`)**:
  - Columns declared with `{ mode: "json" }` (e.g. `text("metadata", { mode: "json" })`, `suggestedMitigations`, or `tags`) automatically serialize and parse JSON payloads.
  - Strictly prohibited from passing `JSON.stringify(...)` into inserts or updates for `{ mode: "json" }` columns. Always pass raw JavaScript objects or arrays directly. Passing a stringified literal causes double-serialization (stored as a quoted string literal) and breaks Fastify response schema validation and type guards.

## 2. Git Workflow & Code Security
- **Git Flow & Pull Request Governance**:
  - Never push or commit directly to `main`; all changes to `main` MUST go through a dedicated feature branch and Pull Request (`git checkout -b ...`, `gh pr create`), awaiting PR status checks and review/merge.
  - Never configure unofficial remote repositories or force push to protected branches.
  - **Explicit File Staging on Windows**: Always stage modified files by explicit path (`git add <file1> <file2>`) rather than `git add -A` or `git add .`, preventing `core.autocrlf` stat-cache refreshes from marking untouched files dirty.
- **Zero-Cost Infrastructure & CI Mandate**:
  - Every GitHub Actions workflow, security scanner, and deployment target must operate at **$0.00 cost** (standard `ubuntu-24.04` runners on public GitHub, GitHub Pages, GHCR, native Advisory DB, OpenSSF Scorecard). Never wire automatic `push` triggers to paid cloud compute (e.g., Cloud Run / Railway auto-deploys), and add standalone governance workflows to `ci.yml` `paths-ignore`.
  - **Zero External Reporting, Charting, or BPM SaaS**: Strictly prohibited from integrating external reporting, charting, coverage, or workflow SaaS services (such as **Codecov**, **Grafana**, external **Prometheus** SaaS, or **Camunda 8**). Test coverage summaries must be published natively to GitHub Actions `$GITHUB_STEP_SUMMARY` from Vitest's `coverage/coverage-summary.json`, and telemetry/workflows must use the native SQLite/Fastify engines.
  - **GitHub Pages Artifact-Only Deployment (`pages-deploy.yml`)**: Production is published exclusively through `actions/upload-pages-artifact` + `actions/deploy-pages` (Pages `build_type: workflow`). Never re-add a `gh-pages` branch mirror (e.g. `peaceiris/actions-gh-pages`): the `Main Ruleset` and `Copilot review for default branch` rulesets target `~ALL` branches, so bot pushes to `gh-pages` are rejected with `GH013`, and Pages does not serve that branch anyway. Keep the job at `contents: read` with `persist-credentials: false`.
- **Information Leak Prevention**:
  - Never commit reserved real-world customer or partner identifiers.
  - When provided live credentials or tokens, store them exclusively in gitignored `.env.local` and GitHub Actions Secrets (`gh secret set`), referencing `${VAR:-default}` in tracked configuration files.
  - Before every commit, verify that `pnpm run audit:leaks:staged` (or the guardrail script) exits with code 0 without alerts.
  - **Leak Prevention Guardrail in Test Fixtures**:
    - Never use personal real names, surnames, or developer usernames in test assertions or seed fixtures (e.g., in `expect(...).toBe(...)`). Always use generic system aliases (`Master Administrator`, `TEST_USER`, `Atlas Operator`) to prevent Husky pre-commit `[PERSONAL_NAME]` blocks.
  - **Deterministic O(N) Text & OCR Parsing (ReDoS Prevention)**:
    - Text extraction and OCR parsing algorithms (such as invoice, BL, or customs telemetry matchers) must avoid nested, adjacent, or overlapping optional quantifier groups (e.g., `(?:A\s+B)?\s*`). Such patterns trigger CodeQL `js/polynomial-redos` alerts and catastrophic backtracking on malformed input.
    - Always use deterministic linear token splitting (`line.split(/[:#\t]/)`, `line.split(/\s+/)`) and single-pass iteration rather than complex multiline regular expressions.
- **Isolation of C:\PowerShell**: Strictly prohibited from creating git repositories or modifying remotes in `C:\PowerShell`.
- **Dependabot Pull Request Lifecycle & Local Integration**:
  - Dependabot bot PRs do not inherit repository secrets (e.g., Bitwarden Secrets Manager tokens) and will report CI failures on secret-dependent steps.
  - Rather than merging failing bot PRs or modifying workflow security boundaries, dependency groups must be validated on a clean feature branch:
    1. Create a branch from `origin/main` and bump package versions via `pnpm update <package>@<version>`.
    2. Run full verification (`pnpm run type-check`, `pnpm run build`, `pnpm vitest run`, `pnpm run audit:leaks`).
    3. Push the feature branch and open a Pull Request (`gh pr create`).
    4. Once merged via PR, close any superseded Dependabot PR (`gh pr close <number> --comment 'Superseded by #<pr> with full verification.'`).

## 3. Architecture & Verification
- **Fastify & API Contracts**: All endpoints serving data to the UI must prioritize real relational SQLite entities over in-memory mocks.
  - **Hardened Public-Route Auth Hook (`src/middleware/public-routes.ts`)**: Never evaluate public or document-export routes using `request.url.includes("/pdf" | "/xml" | "/csv")` on the raw URL (which includes query strings and enables `?x=/pdf` auth bypass). Always strip `?query` and `#fragment`, reject traversal/encoded separators (`..`, `%2e`, `\`, `%5c`, `%00`), enforce segment-bounded prefixes, and match export suffixes (`/(?:\/pdf|-pdf|\/xml|-xml|\/csv|-csv|\/xfwb|\/fwb)$/i`) strictly at the end of the normalized `pathname`.
  - **Fastify v5 Hook Reply & Return Semantics**: In `onRequest` and `preHandler` hooks, if a reply is dispatched (e.g. `reply.code(401).send(...)`), the hook handler MUST `return reply`. Omitting `return reply` allows Fastify to proceed into route handlers, causing `ERR_HTTP_HEADERS_SENT` and `"Reply was already sent"`. In `onSend` hooks (`async (request, reply, payload) => payload`), the hook MUST return `payload`. Omitting the return replaces the HTTP response body with `undefined`.
  - **Fastify v5 OpenAPI Route Schemas (`src/routes/openapi.schemas.ts`)**: When declaring `schema.response`, preserve literal HTTP status-code keys (`{ [K in T[number]]: ... }` via `buildErrorResponses`) so `reply.code(400|404|500)` satisfies Fastify v5 strict type inference. Use `additionalProperties: true` on object response schemas so `fast-json-stringify` does not strip relational fields, and omit `200` JSON object schemas on binary PDF (`Buffer`) and XML endpoints. Avoid union arrays like `type: ["string", "number"]` which fail Ajv strict mode; use `anyOf: [{ type: "string" }, { type: "number" }]` instead. Every array schema (`type: "array"`) in responses MUST include an explicit `items` definition (e.g. `items: { type: "object", additionalProperties: true }`); omitting `items` causes `fast-json-stringify` to reject payloads at runtime with 500 Internal Server Error (`The value of '#/properties/...' does not match schema definition.`).
  - **SCM Transactional Outbox Security Actor Context**: When invoking `outboxBus.publish()`, the `actor` field strictly requires a full `SecurityActorContext` (`{ userId, organizationId, legalEntityId, branchId, teamIds, roles }`). Never construct partial actor literals (`{ userId, role }`); use `DEFAULT_OPERATOR_ACTOR` from `src/scm/kernel/primitives.js` or map the complete authenticated user context.
- **Proportional TDD & Verification**: Match verification scope to change risk—run targeted `pnpm vitest run <file>` + `tsc --noEmit` for isolated edits, mandatory `check-ddl-drift.mjs` for schema/migration changes, and full static guardrails + `pnpm run build` + test suites before dependency bumps or opening/updating Pull Requests against `main`. Read-only audits and pure doc edits do not require redundant full builds.
- **Auth Mocks in Fastify Controller Tests**: In controller test suites (`app.inject()`), explicitly mock `../../middleware/auth.js` (`authMiddleware: vi.fn()`, `requireRole: vi.fn()`) to prevent `401 Unauthorized` failures on protected routes.
- **Prometheus Registry Ownership**: Metrics use `@prometheus-io/client` (not `prom-client`). `fastify-metrics` owns `http_request_duration_seconds` on the shared global registry — never re-declare it; resolve it via `register.getSingleMetric()`. Proxy wrappers around metric methods must narrow arguments (`typeof x === "number"`) before calling `observe`/`inc`, because the library's strict overloads reject `any` pass-through.
- **Environment Contract Parity (`src/config/env.ts`)**: Enforce strict 3-bucket separation across `ENV_CONTRACT_CATALOG` and `.env.example`: `frontend-public` (`VITE_*`, plaintext in browser — NEVER secrets), `backend-config` (non-secret runtime/dev settings using `FRONTEND_PORT` instead of `VITE_PORT`), and `backend-secret` (encrypted in Secret Manager / gitignored `.env.local`). `tests/env-contract-validation.test.ts` enforces 100% parity, zero secrets in `VITE_*`, and an anti-zombie guard failing CI if any catalogued variable has zero active code references. Pure domain engines (`src/scm/engines/**`) must never import `drizzle-orm`, `@libsql/client`, or `fastify` (enforced by ESLint `no-restricted-imports`).
- **Drizzle SQLite Enum Strict Typing in Services & Routes**:
  - Service functions filtering or mutating tables with enum columns (`text("col", { enum: [...] })`) must declare parameter types using the exact schema enum tuple type or `typeof schemaTable.$inferSelect['col']` rather than loose `string`.
  - Prohibited from comparing or setting enum values that are not declared in the canonical schema definition.
- **Zod Request Validation Zero-`any` Invariant**:
  - Prohibited from using `z.any()` in request body, parameter, or query Zod schemas within Fastify route modules. Do not write the literal token `z.any()` even inside comments in `src/`, as `tests/wave3-zero-any-and-domain-openapi.test.ts` scans raw source text.
  - When accepting structured dynamic payloads or engine outputs without strict sub-schemas, always declare `z.record(z.string(), z.unknown())` (or `z.unknown()`), and narrow types using type guards or double assertion (`payload as unknown as TargetType`) in the handler.
- **Pnpm v11 Workspace Peer Dependency Configuration**: In `pnpm` v11+, the `"pnpm.peerDependencyRules"` block in root `package.json` is deprecated and ignored. All workspace peer dependency exceptions, version overrides, or allowances (e.g. `allowedVersions` for `ioredis: "6.x"`, `eslint: "10.x"`, or `typescript: ">=4.8.4"`) must reside exclusively in `pnpm-workspace.yaml` under `peerDependencyRules.allowedVersions`.
- **Fastify 100% OpenAPI Schema Route Parity**: Every route defined in `src/modules/**/*.routes.ts` (`app.get`, `app.post`, `app.put`, `app.patch`, `app.delete`) MUST provide a corresponding `schema: { ... }` object specifying domain `tags: [...]`, a descriptive `summary`, and explicit `response` contracts utilizing `buildErrorResponses([400, 401, 403, 404, 500])` and `OPENAPI_FLEXIBLE_OBJECT_SCHEMA` / TypeBox schemas. Enforced by repository-wide static AST gates in `tests/wave3-zero-any-and-domain-openapi.test.ts`.

## 4. UI/Frontend: Live Data Binding & Zero Mocks Standard
- **Exclusive Consumption of SQLite/Fastify**: Every action, mutation, or visualization in the UI must query and send data to real Fastify endpoints backed by Drizzle ORM and SQLite.
- **Elimination of Artificial Mock Buttons**: Prohibited from adding or maintaining mock/simulation data buttons when operational domain endpoints exist.
- **Dynamic Entity Selectors**: Views requiring an active shipment or operational entity must provide dynamic selectors populated from the database (with fallback to the canonical shipment `sh_demo_01`), rather than hardcoded IDs or static states.
- **Vite 8 (Rolldown) + Module Federation Chunk Isolation (`packages/frontend/vite.config.ts`)**: Always keep `federation-runtime` (`__federation_fn_import` / `__federation_fn_satisfy`), `react-core` (`react` + `scheduler`), and `react-dom-core` isolated in `manualChunks` so `__federation_shared_*` chunks never statically import TLA vendor chunks (`recharts-vendor`, `lucide-icons`, etc.) and cause silent production deadlocks (enforced by `.github/workflows/pages-deploy.yml`). Keep `NODE_ENV=production` in production builds, `engines.node: ">=22.0.0"`, and `VitePWA({ useCredentials: true })`.
- **Strict Zero-innerHTML Standard & Safe DOM Construction**:
  - When rendering dynamic, library, or model-derived data in frontend, sidebar, or canvas extension views, NEVER interpolate raw concatenated strings directly into `innerHTML` sinks (violates CWE-79 / CWE-116 and flags `js/html-constructed-from-input`).
  - Prohibited from using `dangerouslySetInnerHTML` in React or string concatenation into `innerHTML` in vanilla DOM helpers.
  - Always construct DOM nodes programmatically using `document.createElement()` and assign untrusted or external strings to `element.textContent`, or use `setAttribute()` with sanitized attributes. `textContent` is a native browser boundary that guarantees zero script execution and permanently severs taint-tracking flows in CodeQL AST analysis.
  - **Accessible Containers (`jsx-a11y`)**: Never place `tabIndex={0}` on non-interactive `<div role="region">` elements (`jsx-a11y/no-noninteractive-tabindex` fails Husky pre-commit).

## 5. Diátaxis Documentation Governance & Root Hygiene
- **Root Directory Hygiene**: Keep only the 6 canonical markdown docs at root (`README.md`, `AGENTS.md`, `CONTRIBUTING.md`, `SECURITY.md`, `CHANGELOG.md`, `CODE_OF_CONDUCT.md`); no loose specs or scratch files.
- **Four-Quadrant Diátaxis (`docs/`)**: Tutorials (`docs/tutorials/`), How-To (`docs/setup-guides/`, `docs/runbooks/`, `docs/deployment/`), Reference (`docs/reference/`, `docs/api/`, `docs/superpowers/specs/`), Explanation & numbered ADRs (`docs/architecture/`, `docs/adr/`).
- **Relative Link Integrity & ADRs**: Document architectural decisions via sequential ADRs in `docs/adr/`, index new docs in `docs/README.md`, use strictly relative links (never `file:///...`), and verify via `pnpm run audit:links` prior to commit.
- **Tripartite Distinction**: Keep distinct: (1) **GitHub Pages** (live production SPA), (2) **Diátaxis `docs/`** (technical source of truth), and (3) **GitHub Wiki** (public mirror synced via `pnpm run wiki:sync`).

## 6. Language Standards & Code Documentation
- **Strict English Technical Standard**: 100% of source code, comments, ADRs, `docs/`, Wiki pages, and commit messages must use standard technical English.
- **Headers, Sections & Domain Formulas**: Begin every `.ts`/`.tsx`/`.mjs` file with a JSDoc header (`@file`, `@description`, `@module`, `@see`), organize long files with `// ==== N. SECTION ====` banners, and document parameters, return values, and assumptions on complex financial/ESG/crypto logic.

## 7. Frontend Architecture & Non-Redundant (DRY) Hierarchy
- **Semantic Subdirectories & DRY Naming**: Segregate components into `Tab/`, `Modal/`, `Banner/`, `Drawer/`, `Queue/`, and `Panel/` without repeating parent folder or bucket names in child filenames (e.g., `components/Shipment/Tab/Overview.tsx`, NOT `ShipmentOverviewTab.tsx`), re-exported via barrel `index.ts`.
- **Modular File Size Guardrails (ADR 0020)**: Keep `packages/frontend/src/pages/*.tsx` strictly `< 1,000` lines (target `< 700`), enforced by `node scripts/check-file-sizes.mjs`.

## 8. Windows Process & Concurrency Guardrails (Daemons & File Locks)
- **Filesystem Locking & SQLite Concurrency**: Stop background Vite dev daemons before `git mv`/renaming directories on Windows, and suspend background Fastify backend daemons before heavy SQLite WAL integration tests (`data/dev.db`), restarting them afterwards.

## 9. Documentation & Diagramming Formatting Guardrails (GitHub & Wiki)
- **Quoted Node Labels in Mermaid**: Enclose Mermaid labels containing `()`, `[]`, `/`, `:`, or `-` in double quotes (e.g., `D["Append Log (data/dev.db-wal)"]`) to avoid GitHub Mermaid parser errors.
- **Strict ADR Sequential Indexing**: Always query `docs/adr/` for the highest existing `NNNN` prefix before creating a new ADR so indices never collide.

## 10. Logistics Entity Taxonomy & Master Catalog Governance
- **Corporate Holding Groups vs. Operational Addresses**: Holding entities reside strictly in `companies` (`company_type = 'HOLDING'`) and must NEVER be selectable or displayed as operational addresses, pickup/delivery facilities, or terminals.
- **Single Canonical Registry (`addresses`)**: Never scatter trading partners into legacy tables (`carriers`, `customs_brokers`, `destination_agents`). Store all operational entities in `addresses` with unique 3-letter `address_type` tags from the 25-code canonical taxonomy (`MCC`, `OCA`, `ACA`, `RCA`, `CLA`, `CBA`, `OAG`, `DAG`, `FFC`, `SPT`, `RST`, `OIC`, `DIC`, `OEW`, `DEW`, `OWO`, `DWO`, `OHA`, `DHA`, `INS`, `PLL`, `PDL`, `POL`, `POD`, `TSP`), with official codes (`SCAC`, `IATA`, `EORI`, `AEO`, `UN/LOCODE`, `IMO`, `UIC`) in `address_identifiers`. See skill `atlas-schema-architecture` (`references/master-data-governance.md`) for full definitions.
- **Master Catalogs & Seeding**: Reference `container_iso_types` (validated via `@atlas/shared/iso6346` modulus-11) and `unlocodes`, prioritizing top-tier realistic carriers and AEO brokers over synthetic noise.


