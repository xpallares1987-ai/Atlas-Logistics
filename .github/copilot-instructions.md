# Atlas Logistics — GitHub Copilot Custom Instructions

Always treat [`AGENTS.md`](../AGENTS.md) in the repository root (and the `atlas-*` skills for domain details) as the authoritative policy baseline.

## Stack Snapshot
- **Monorepo**: `pnpm@11.5.1` + Turborepo, **Node.js `22.x`**, 7 workspace packages (`@atlas/frontend`, `@atlas/dashboard`, `@atlas/rate-comparer`, `@atlas/bpmn-modeler`, `@atlas/warehouse-ops`, `@atlas/ui`, `@atlas/shared`).
- **Backend**: Fastify v5 (`src/app.ts`), TypeScript strict (0 explicit `any`, 0 `z.any()`), 100% OpenAPI 3.x coverage (`src/routes/openapi.schemas.ts`), Drizzle ORM `1.0.0-rc.6` + SQLite WAL (`better-sqlite3` / `@libsql/client`), BullMQ workers, `@prometheus-io/client`.
- **Hosting**: Single-origin Cloudflare Workers SPA & proxy (`wrangler.jsonc`, `pnpm dlx wrangler@4.176.0 deploy`, empty `VITE_API_URL`) behind Cloudflare Access. GitHub Pages is retired.

## Core Commands
```bash
pnpm install --frozen-lockfile   # Install dependencies
pnpm run build                   # Turborepo build across all packages
pnpm run type-check              # TypeScript check
pnpm run lint                    # ESLint
pnpm run test                    # Vitest (--fileParallelism=false)
pnpm run test:e2e                # Playwright E2E
pnpm run audit:leaks             # Leak scanner
pnpm run audit:innerhtml         # Zero-innerHTML safety check
pnpm run audit:naming            # DRY naming check
pnpm run audit:ddl-drift         # SQLite DDL drift check
pnpm run audit:links             # Markdown relative link check
pnpm run check:file-sizes        # <1,000 lines guardrail (ADR 0020)
pnpm run test:backup-restore     # SQLite VACUUM INTO DR test
```

## Key Reminders
- **Environment contract (`src/config/env.ts`)**: Keep 3 strict buckets mirrored in `.env.example` — `frontend-public` (`VITE_*`, never secrets), `backend-config` (non-secret runtime), and `backend-secret` (`.env.local` / GitHub Actions Secrets). Zero zombie variables.
- **No external paid SaaS**: No PostgreSQL, MongoDB, Grafana Cloud, Codecov, or Camunda 8.
- **Windows Git**: Stage explicit paths (`git add <file1> <file2>`), never `git add -A`.
