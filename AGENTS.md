# Atlas Logistics - Development Guidelines and Repository Guardrails

## 1. Database Integrity & Seeders (SQLite & Drizzle `1.0.0-rc.6`)
- **WAL & Foreign Keys**: SQLite runs in WAL mode with `PRAGMA foreign_keys = ON;` and `PRAGMA busy_timeout = 5000;`.
- **Deterministic Seeds**: Generate canonical shipment `sh_demo_01` (`BK-2026-67116`, company `c-1`, container `MSKU9284712`) in Phase 1 (`seedPhase1` / `operations.seed.ts`). Never assume parent rows exist; defensively initialize missing parents and use `.onConflictDoUpdate()` for regular seed upserts.
- **Master Admin Sovereignty & Auth**: `admin_user_id` (`admin@atlas.com`) MUST use `.onConflictDoNothing()` so custom credentials/profile persist across `pnpm run db:seed`. Zero hardcoded password backdoors; verify strictly against Scrypt hash in `users.hashedPassword`.
- **Drizzle Boundaries & Migrations**: Import FK parent tables from their exact `src/db/schema/` submodule (e.g. `documents` in `./support.js`). Migrations under `drizzle/` MUST use folder-based snapshots (`drizzle/<timestamp>_<tag>/migration.sql` + `drizzle/meta/_journal.json`), applied via `pnpm run db:migrate` (never flat `.sql` files or `drizzle-kit push`).
- **Test Isolation & Hash Chains**: Track created IDs or use `test_*` prefixes and delete only scoped rows in `afterAll()` (never unconstrained `delete(table)`). On chained SHA-256 tables (`carbon_insetting_allocations`), clean up with `.where(ne(table.id, "alloc_sh_demo_01"))` to preserve genesis linkage.
- **Pnpm Runner**: Never use `npx <tool>`; always run `pnpm exec <tool>` or `pnpm run ...`.
- **Online Backup & DR**: Take snapshots via `VACUUM INTO '<backup_path>'` (never raw copy of `data/dev.db`). `pnpm run test:backup-restore` must assert 100% row-count parity across all `sqlite_master` tables + SHA-256 checksums, restore into an isolated DB with WAL/FK enabled, and query `sh_demo_01`.
- **Column Coercion**: Pass `Date` objects (`new Date()`) to `mode: "timestamp"` columns (never ISO strings). Pass raw JS objects/arrays directly to `{ mode: "json" }` columns (never `JSON.stringify(...)`, which double-serializes).

## 2. Git Workflow & Code Security
- **PR Governance**: Never commit/push directly to `main`; use feature branches + `gh pr create`. Never force-push or add unofficial remotes. On Windows, stage explicit paths (`git add <file1> <file2>`), never `git add -A`.
- **Zero-Cost Infrastructure & CI ($0.00)**: Use only free runners (`ubuntu-24.04`), GitHub Pages, GHCR, Advisory DB, and OpenSSF Scorecard. No automatic pushes to paid cloud compute and no external SaaS reporting/charting/BPM (**Codecov**, **Grafana**, external **Prometheus**, **Camunda 8**); publish coverage to `$GITHUB_STEP_SUMMARY` from `coverage/coverage-summary.json`. Add standalone governance workflows to `ci.yml` `paths-ignore`.
- **Cloudflare Workers & Tailscale Funnel (`wrangler.jsonc`)**: Single-origin target `atlas-logistics.x-pallares1987.workers.dev` behind Cloudflare Access (no route bypasses; `Tailscale Funnel` is explicitly exempted as public ingress protected by `X-Atlas-Origin-Secret`, not Cloudflare Access). Deploy strictly via `pnpm dlx wrangler@4.176.0 deploy`/`preview` (never `npx`/`npm` — `EOVERRIDE` on `esbuild`), keep `auto_build_enabled: false`, `"previews": {}`, `observability.redact_query_string: true`, bare `"/api"`/`"/ws"` in `run_worker_first`, and `VITE_API_URL` empty in Workers Builds.
- **GitHub Pages (retired)**: `.github/workflows/pages-deploy.yml` was removed in favor of the single-origin Cloudflare Workers target (`workers.dev`); ADR 0024 is `Superseded`. Never re-add `pages-deploy.yml` or a `gh-pages` branch mirror (rejected with `GH013` by rulesets targeting `~ALL`). SPA bundle/PWA checks remain enforced by `node ./scripts/verify-spa-bundle.mjs` in `.github/workflows/ci.yml`.
- **Leak Prevention**: Never commit customer/partner identifiers or real names/usernames in tests or seeds (use `Master Administrator`, `TEST_USER`, `Atlas Operator`). Keep secrets in gitignored `.env.local` and GitHub Secrets (`${VAR:-default}`). Run `pnpm run audit:leaks:staged` before committing.
- **ReDoS Prevention (`O(N)`)**: Avoid nested/adjacent optional quantifier regexes in OCR/text parsing (`js/polynomial-redos`). Use deterministic linear splitting (`line.split(/[:#\t]/)`, `line.split(/\s+/)`).
- **Isolation of `C:\PowerShell`**: Never create git repos or modify remotes in `C:\PowerShell`.
- **Dependabot PR Lifecycle**: Bot PRs lack repo secrets (e.g. Bitwarden tokens). Bump dependency groups on a feature branch from `origin/main` via `pnpm update <pkg>@<ver>`, run `type-check`, `build`, `vitest run`, `audit:leaks`, open a PR, and close superseded Dependabot PRs after merge.

## 3. Architecture & Verification
- **Real Persistence**: Bind API endpoints to relational SQLite entities over in-memory mocks.
- **Origin-Secret Guard (`src/middleware/origin-secret.ts`)**: Enforce constant-time SHA-256 + `crypto.timingSafeEqual` validation of `X-Atlas-Origin-Secret` fail-closed in production with zero exemption for `/api/health`, `/health`, or `/ws/*` upgrades. Always register `createOriginSecretGuard()` **after** `@fastify/rate-limit` in `src/app.ts` (and standalone test harnesses) to satisfy CodeQL rate-limiting checks.
- **Public-Route Auth Hook (`src/middleware/public-routes.ts`)**: Never check `request.url.includes("/pdf" | "/xml" | "/csv")`. Strip `?query`/`#fragment`, reject `..`, `%2e`, `\`, `%5c`, `%00`, enforce segment-bounded prefixes, and anchor export suffixes (`/(?:\/pdf|-pdf|\/xml|-xml|\/csv|-csv|\/xfwb|\/fwb)$/i`) at the end of normalized `pathname`.
- **Fastify v5 Hook Semantics**: Always `return reply;` after sending a response in `onRequest`/`preHandler` hooks (avoids `ERR_HTTP_HEADERS_SENT`), and always `return payload;` in `onSend` hooks.
- **Fastify v5 OpenAPI (`src/routes/openapi.schemas.ts`)**: Use literal status keys via `buildErrorResponses(...)`, `additionalProperties: true` on flexible object responses, omit `200` JSON schemas on binary PDF/XML endpoints, use `anyOf` instead of `type: ["string", "number"]`, and ALWAYS define `items` on `type: "array"` schemas (otherwise `fast-json-stringify` throws 500).
- **100% OpenAPI Route Parity & Zero `z.any()`**: Every route in `src/modules/**/*.routes.ts` requires `tags`, `summary`, and `response` schemas (enforced by `tests/wave3-zero-any-and-domain-openapi.test.ts`). Never write `z.any()` (even in comments inside `src/`); use `z.record(z.string(), z.unknown())` or `z.unknown()`.
- **Outbox Actor Context**: `outboxBus.publish()` requires a full `SecurityActorContext` (`{ userId, organizationId, legalEntityId, branchId, teamIds, roles }`) — use `DEFAULT_OPERATOR_ACTOR` (`src/scm/kernel/primitives.js`) or map the authenticated user.
- **Proportional TDD**: Targeted `pnpm vitest run <file>` + `tsc --noEmit` for isolated edits; mandatory `check-ddl-drift.mjs` for schema/migration changes; full guardrails + `pnpm run build` + tests before PRs or dep bumps.
- **Controller Test Auth Mocks**: Mock `../../middleware/auth.js` (`authMiddleware: vi.fn()`, `requireRole: vi.fn()`) in `app.inject()` suites to prevent `401`.
- **Prometheus Registry**: Use `@prometheus-io/client` (not `prom-client`). Never re-declare `http_request_duration_seconds` (owned by `fastify-metrics`); retrieve via `register.getSingleMetric()` and narrow numeric args (`typeof x === "number"`).
- **Environment Contract (`src/config/env.ts`)**: 3 strict buckets mirrored in `.env.example` and validated by `tests/env-contract-validation.test.ts` (including anti-zombie check): `frontend-public` (`VITE_*`, never secrets), `backend-config` (`FRONTEND_PORT`, non-secret runtime), `backend-secret` (Secret Manager / `.env.local`). Pure engines (`src/scm/engines/**`) may not import `drizzle-orm`, `@libsql/client`, or `fastify`.
- **Drizzle Enum Strict Typing**: Type filter/mutation params with exact schema enum tuple or `typeof schemaTable.$inferSelect['col']`, never loose `string`.
- **pnpm v11 Peer Rules**: Place `peerDependencyRules.allowedVersions` exclusively in `pnpm-workspace.yaml` (not root `package.json`).

## 4. UI/Frontend: Live Data Binding & Zero Mocks
- **Live Endpoints Only**: Bind every UI action/view to live Fastify + Drizzle + SQLite endpoints; zero artificial mock/simulation buttons. Use dynamic DB-backed selectors (fallback `sh_demo_01`).
- **Vite 8 (Rolldown) + Module Federation (`packages/frontend/vite.config.ts`)**: Isolate `federation-runtime`, `react-core` (`react` + `scheduler`), and `react-dom-core` in `manualChunks` so `__federation_shared_*` never statically imports TLA vendor chunks (prevents silent production deadlocks; enforced by `scripts/verify-spa-bundle.mjs` in `.github/workflows/ci.yml`). Keep `NODE_ENV=production`, `engines.node: ">=22.0.0"`, and `VitePWA({ useCredentials: true })`.
- **Zero-`innerHTML` & A11y**: Never use `innerHTML` or `dangerouslySetInnerHTML` (CWE-79/116); build DOM via `document.createElement()`, `textContent`, and sanitized `setAttribute()`. Never set `tabIndex={0}` on non-interactive `<div role="region">` (`jsx-a11y/no-noninteractive-tabindex`).

## 5. Diátaxis Documentation & Root Hygiene
- **Root Markdown**: Keep strictly 6 root markdown files (`README.md`, `AGENTS.md`, `CONTRIBUTING.md`, `SECURITY.md`, `CHANGELOG.md`, `CODE_OF_CONDUCT.md`).
- **Diátaxis (`docs/`)**: Tutorials (`tutorials/`), How-To (`setup-guides/`, `runbooks/`, `deployment/`), Reference (`reference/`, `api/`, `superpowers/specs/`), Explanation/ADRs (`architecture/`, `adr/`). Use relative links only (verify via `pnpm run audit:links`), index new docs in `docs/README.md`, and keep GitHub Pages (SPA), `docs/` (source of truth), and Wiki (`pnpm run wiki:sync`) distinct.

## 6. Language & Code Documentation
- **Technical English Only**: Code, comments, ADRs, `docs/`, Wiki, and Conventional Commits in standard technical English.
- **File Structure**: Start every `.ts`/`.tsx`/`.mjs` with a JSDoc header (`@file`, `@description`, `@module`, `@see`), divide long files with `// ==== N. SECTION ====` banners, and document formulas/assumptions on complex financial/ESG/crypto logic.

## 7. Frontend Hierarchy & File Sizes
- **DRY Naming**: Use `Tab/`, `Modal/`, `Banner/`, `Drawer/`, `Queue/`, `Panel/` without repeating parent names in child filenames (e.g. `components/Shipment/Tab/Overview.tsx`), re-exported via `index.ts` barrels.
- **Size Guardrail (ADR 0020)**: Keep `packages/frontend/src/pages/*.tsx` `< 1,000` lines (target `< 700`), enforced by `node scripts/check-file-sizes.mjs`.

## 8. Windows Process & Concurrency Guardrails
- Stop background Vite dev daemons before `git mv`/renaming dirs, and suspend background Fastify daemons before heavy SQLite WAL integration tests (`data/dev.db`), restarting afterwards.

## 9. Diagramming & ADR Indexing
- Quote Mermaid node labels containing `()`, `[]`, `/`, `:`, or `-`. Query `docs/adr/` for the highest `NNNN` prefix before creating a new ADR.

## 10. Logistics Entity Taxonomy & Master Data
- **Holdings vs. Operational Addresses**: Holdings belong strictly in `companies` (`company_type = 'HOLDING'`) and never appear as operational addresses/terminals.
- **Canonical `addresses` Registry**: Store all operational entities in `addresses` with 3-letter `address_type` codes (`MCC`, `OCA`, `ACA`, `RCA`, `CLA`, `CBA`, `OAG`, `DAG`, `FFC`, `SPT`, `RST`, `OIC`, `DIC`, `OEW`, `DEW`, `OWO`, `DWO`, `OHA`, `DHA`, `INS`, `PLL`, `PDL`, `POL`, `POD`, `TSP`) and official IDs (`SCAC`, `IATA`, `EORI`, `AEO`, `UN/LOCODE`, `IMO`, `UIC`) in `address_identifiers`. See skill `atlas-schema-architecture` (`references/master-data-governance.md`).
- **Master Catalogs**: Reference `container_iso_types` (`@atlas/shared/iso6346` modulus-11) and `unlocodes`.
