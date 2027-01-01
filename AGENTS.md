# Atlas Logistics - Development Guidelines and Repository Guardrails

> Cross-repo rules (Zero-`innerHTML`, WCAG 2.1 AA, DRY naming, `pnpm exec`, Windows `git add` & worktree cleanup, no-Git in `C:\PowerShell`) live in `~/.gemini/GEMINI.md`. Domain details live in the `atlas-*` skills.

## 1. Database Integrity & Seeders (SQLite & Drizzle `1.0.0-rc.6`)
- **WAL & Foreign Keys**: SQLite runs in WAL mode with `PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;`.
- **Deterministic Seeds & Admin Sovereignty**: Generate `sh_demo_01` (`BK-2026-67116`, `c-1`, `MSKU9284712`) in Phase 1 (`seedPhase1` / `operations.seed.ts`) with `.onConflictDoUpdate()`. `admin_user_id` (`admin@atlas.com`) MUST use `.onConflictDoNothing()`, verifying strictly against Scrypt hash in `users.hashedPassword`.
- **Drizzle Boundaries & Migrations**: Import FK parent tables from their exact `src/db/schema/` submodule. Migrations under `drizzle/` MUST be folder-based (`drizzle/<timestamp>_<tag>/migration.sql` + `drizzle/meta/_journal.json`), applied via `pnpm run db:migrate` (never flat `.sql` or `drizzle-kit push`).
- **Column Coercion & Hash Chains**: Pass `Date` objects to `mode: "timestamp"` columns and raw JS objects/arrays to `{ mode: "json" }` (never `JSON.stringify`). In tests, delete only scoped `test_*` rows in `afterAll()`, preserving `alloc_sh_demo_01` on `carbon_insetting_allocations`.
- **Online Backup & DR**: Use `VACUUM INTO '<backup_path>'` (never raw copy of `data/dev.db`); verify with `pnpm run test:backup-restore`.

## 2. Git Workflow, Zero-Cost CI & Deployments
- **Zero-Cost Infrastructure ($0.00)**: Free runners (`ubuntu-24.04`), GHCR, Advisory DB, OpenSSF Scorecard only. No Codecov, Grafana Cloud, external Prometheus, or Camunda 8. Publish coverage to `$GITHUB_STEP_SUMMARY`.
- **Cloudflare Workers (`wrangler.jsonc`)**: Single-origin `atlas-logistics.x-pallares1987.workers.dev` behind Cloudflare Access (`Tailscale Funnel` exempted, guarded by `X-Atlas-Origin-Secret`). Deploy via `pnpm dlx wrangler@4.176.0 deploy` (never `npx`/`npm`). Keep `auto_build_enabled: false`, `"previews": {}`, `observability.redact_query_string: true`, bare `"/api"`/`"/ws"` in `run_worker_first`, empty `VITE_API_URL`. GitHub Pages (`pages-deploy.yml`) is retired (ADR 0024 `Superseded`); never re-add it.
- **Leak & ReDoS Prevention**: Run `pnpm run audit:leaks:staged` before committing; use generic identities (`Master Administrator`, `TEST_USER`, `Atlas Operator`). Avoid nested/adjacent optional quantifier regexes (`js/polynomial-redos`); use linear splitting.
- **Dependabot PRs**: Bump dependency groups on a feature branch from `origin/main` via `pnpm update <pkg>@<ver>`, verify (`type-check`, `build`, `vitest run`, `audit:leaks`), open PR, and close superseded bot PRs after merge.

## 3. Architecture & Verification
- **Origin-Secret & Public-Route Guards**: `createOriginSecretGuard()` (`src/middleware/origin-secret.ts`) uses constant-time SHA-256 + `crypto.timingSafeEqual` fail-closed in prod (no exemptions for `/health` or `/ws/*`), registered **after** `@fastify/rate-limit`. In `src/middleware/public-routes.ts`, strip query/fragment, reject `..`/`%2e`/`\`/`%5c`/`%00`, and anchor export suffixes at the end of normalized `pathname`.
- **Fastify v5 Hooks & OpenAPI**: Always `return reply;` after sending in `onRequest`/`preHandler`, and `return payload;` in `onSend`. Every route in `src/modules/**/*.routes.ts` requires `tags`, `summary`, `response` schemas with `buildErrorResponses(...)`, `additionalProperties: true` on flexible objects, `anyOf` instead of type arrays, and `items` on arrays. Zero `z.any()` anywhere in `src/` (including comments).
- **Outbox, Metrics & Env Contract**: Pass full `SecurityActorContext` (`DEFAULT_OPERATOR_ACTOR`) to `outboxBus.publish()`. Use `@prometheus-io/client` (`register.getSingleMetric()`, never re-declare `http_request_duration_seconds`). Mirror the 3 env buckets in `src/config/env.ts` and `.env.example` (anti-zombie enforced). Pure engines (`src/scm/engines/**`) must not import `drizzle-orm`, `@libsql/client`, or `fastify`.
- **Testing & pnpm**: Mock `../../middleware/auth.js` in `app.inject()` suites; type Drizzle enum filters strictly; keep `peerDependencyRules.allowedVersions` in `pnpm-workspace.yaml`. Run targeted `pnpm vitest run <file>` + `tsc --noEmit` (plus `check-ddl-drift.mjs` for schema changes).

## 4. UI/Frontend: Live Data Binding & Module Federation
- **Live Endpoints Only**: Bind every UI action to live Fastify + Drizzle + SQLite endpoints (fallback `sh_demo_01`). Never set `tabIndex={0}` on non-interactive `<div role="region">`.
- **Vite 8 + Module Federation (`packages/frontend/vite.config.ts`)**: Keep `federation-runtime`, `react-core` (`react` + `scheduler`), and `react-dom-core` isolated in `manualChunks` to avoid circular TLA deadlocks (`scripts/verify-spa-bundle.mjs`). Keep `NODE_ENV=production`, `engines.node: ">=22.0.0"`, `VitePWA({ useCredentials: true })`.

## 5. Diátaxis Documentation & Root Hygiene
- Strictly 6 root markdown files (`README.md`, `AGENTS.md`, `CONTRIBUTING.md`, `SECURITY.md`, `CHANGELOG.md`, `CODE_OF_CONDUCT.md`). All other docs go under `docs/` with relative links (`pnpm run audit:links`), indexed in `docs/README.md`.

## 6. Language & Code Documentation
- Technical English only (code, comments, ADRs, `docs/`, Conventional Commits). Start every `.ts`/`.tsx`/`.mjs` with a JSDoc header (`@file`, `@description`, `@module`, `@see`) and divide long files with `// ==== N. SECTION ====`.

## 7. Frontend Hierarchy & File Sizes
- Keep `packages/frontend/src/pages/*.tsx` `< 1,000` lines (target `< 700`), enforced by `node scripts/check-file-sizes.mjs`.

## 8. Windows Process & Concurrency Guardrails
- Stop background Vite dev daemons before `git mv`/renaming dirs, and suspend Fastify daemons before heavy SQLite WAL integration tests on `data/dev.db`.

## 9. Diagramming & ADR Indexing
- Quote Mermaid node labels containing `()`, `[]`, `/`, `:`, or `-`. Check `docs/adr/` for the highest `NNNN` prefix before adding an ADR.

## 10. Logistics Entity Taxonomy & Master Data
- Holdings go strictly in `companies` (`company_type = 'HOLDING'`). Operational entities go in `addresses` with 3-letter `address_type` codes and official IDs in `address_identifiers`. See skill `atlas-schema-architecture` (`references/master-data-governance.md`).
