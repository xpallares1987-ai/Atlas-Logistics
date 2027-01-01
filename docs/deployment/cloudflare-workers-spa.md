# Cloudflare Workers SPA & Sovereign Tailscale Funnel Origin Deployment

> **Status (2027-01-01): production backend offline.** The Worker's `ORIGIN_BASE_URL` points to a placeholder (`https://origen-pendiente.invalid`), so `/api/*` returns `530` by design. In testing, requests from the Worker through Tailscale Funnel never reached Fastify (Cloudflare reported `530`/`522`, while direct Funnel requests returned `200`/`403` as expected). Funnel is not currently a working production origin. Until a stable host is chosen, development and role testing run against the local DEV backend. See the [runbook](../runbooks/public-backend-tailscale-funnel.md#status-2027-01-01).

The production React SPA and its live Fastify API are served under a single origin (`https://atlas-logistics.x-pallares1987.workers.dev`) behind **Cloudflare Access** at **`$0.00/month`** ([ADR 0004](../adr/0004-zero-cost-local-architecture.md)).

- **Static SPA & PWA (`/*`)**: Served directly at the edge by Cloudflare Workers Static Assets (`ASSETS` binding, `not_found_handling: "single-page-application"`, free and unlimited requests).
- **Dynamic Backend (`/api`, `/api/*`, `/ws`, `/ws/*`, `/health*`, `/ready*`)**: Carved out via `assets.run_worker_first` in [`wrangler.jsonc`](../../wrangler.jsonc) so [`cloudflare/worker.ts`](../../cloudflare/worker.ts) proxies requests over HTTPS to the workstation Fastify backend (`127.0.0.1:3001`) published via **Tailscale Funnel** (`ORIGIN_BASE_URL`).
- **Mandatory Worker-to-Origin Authentication (`X-Atlas-Origin-Secret`)**: Because a Tailscale Funnel hostname (`https://<host>.<tailnet>.ts.net`) is publicly routable, [`cloudflare/worker.ts`](../../cloudflare/worker.ts) strips any incoming `X-Atlas-Origin-Secret` header and injects `ATLAS_ORIGIN_SECRET`. On the workstation, [`src/middleware/origin-secret.ts`](../../src/middleware/origin-secret.ts) validates that header in fixed 32-byte constant time across every route, probe (including `/api/health` and `/health`), and `/ws/*` WebSocket upgrade, failing closed in production if the secret is unset.
- **Offline Degradation**: When the workstation, Funnel, or Fastify is stopped, the SPA/PWA continues loading from Cloudflare's edge while backend paths return an uncached HTTP `503` JSON payload (`code: "SOVEREIGN_ORIGIN_OFFLINE"`).

> [!NOTE]
> **Recorded Alternative (Discarded)**: Routing via Cloudflare Workers VPC + `cloudflared` ([`2026-12-21-cloudflare-workers-vpc-tunnel-design.md`](../superpowers/specs/2026-12-21-cloudflare-workers-vpc-tunnel-design.md)) was evaluated and superseded on 2026-12-21 in favor of Tailscale Funnel + constant-time `X-Atlas-Origin-Secret` authentication.

---

## Architecture

```mermaid
flowchart LR
  Browser["Browser (HTTPS)"] --> Access["Cloudflare Access (Zero Trust Free)"]
  Access --> Worker["Worker: atlas-logistics (Workers Free)"]
  Worker -->|"/* (SPA & Static Assets)"| Assets["Workers Static Assets (Unlimited Free)"]
  Worker -->|"/api/*, /ws/*, /health*, /ready* + X-Atlas-Origin-Secret"| Funnel["Tailscale Funnel (https://<host>.<tailnet>.ts.net)"]
  Funnel -->|"http://127.0.0.1:3001 (loopback)"| Fastify["Fastify v5 (Constant-Time Origin Guard) + SQLite WAL"]
```

---

## Why `pnpm` Is Mandatory for Deployments & Previews (`npm EOVERRIDE`)

Never invoke `npx wrangler deploy`, `npx wrangler preview`, or any `npm` command in this workspace. Both the initial production build (prior to PR #294) and the initial preview branch build on PR #296 failed when Cloudflare Workers Builds executed `npx`:

```text
Executing user deploy command: npx wrangler preview
npm error code EOVERRIDE
npm error Override for esbuild@^0.28.2 conflicts with direct dependency
```

`npx` invokes `npm`, which rejects `package.json` because `esbuild ^0.28.2` is a direct devDependency while `overrides` pins `esbuild ^0.25.0`. `pnpm` resolves the override cleanly through `pnpm-workspace.yaml`. Do not modify the `esbuild` override for deployment fixes; always run Wrangler via `pnpm dlx wrangler@4.176.0 deploy` (production) and `pnpm dlx wrangler@4.176.0 preview` (Previews Base).

---

## Workers Builds & Worker Secrets Configuration

### 1. Workers Builds Settings (Cloudflare Dashboard)

Configure both **Production** and **Previews Base** on the `atlas-logistics` Worker:

| Setting | Value |
| --- | --- |
| Build command | `pnpm run build` |
| Deploy command (production) | `pnpm dlx wrangler@4.176.0 deploy` |
| Preview command (Previews Base) | `pnpm dlx wrangler@4.176.0 preview` |
| Root directory | `/` (repository root) |
| `VITE_BASE_PATH` (build variable, production & previews) | `/` |
| `VITE_API_URL` (build variable) | *(leave empty / unset)* |

Notes:
- Leaving `VITE_API_URL` empty in Workers Builds makes `resolveApiBaseUrl()` in [`packages/frontend/src/lib/api.ts`](../../packages/frontend/src/lib/api.ts) fall back to `window.location.origin` (`https://atlas-logistics.x-pallares1987.workers.dev`), keeping REST (`/api/*`), SSE (`/api/events`), and WebSocket (`/ws/notifications`) requests on the single Access-protected origin.
- **GitHub Pages retired**: `.github/workflows/pages-deploy.yml` has been deleted (ADR 0024 `Superseded`), leaving `https://atlas-logistics.x-pallares1987.workers.dev` as the sole canonical origin. SPA bundle and PWA integrity checks remain enforced by `node ./scripts/verify-spa-bundle.mjs` in `.github/workflows/ci.yml`.

### 2. Required Worker Runtime Secrets (Never in Git)

Provision these two runtime secrets on the `atlas-logistics` Worker (via `pnpm dlx wrangler@4.176.0 secret put <NAME>` or **Worker → Settings → Variables and Secrets**):

| Secret Name | Purpose | Format |
| --- | --- | --- |
| `ORIGIN_BASE_URL` | Public HTTPS Tailscale Funnel origin printed when Funnel starts on the workstation | `https://<host>.<tailnet>.ts.net` (no `/api` suffix; HTTPS mandatory) |
| `ATLAS_ORIGIN_SECRET` | Shared >= 32-char random secret injected as `X-Atlas-Origin-Secret` and verified in constant time by Fastify | 64-char hex / >= 32-char CSPRNG token matching workstation `ATLAS_ORIGIN_SECRET` |

While either secret is unconfigured, [`cloudflare/worker.ts`](../../cloudflare/worker.ts) fails closed with HTTP `503` (`code: "SOVEREIGN_ORIGIN_UNCONFIGURED"`).

---

## Workstation Setup & Tailscale Funnel Operation

Follow [`docs/runbooks/public-backend-tailscale-funnel.md`](../runbooks/public-backend-tailscale-funnel.md) to configure `.env.local` (`ATLAS_ORIGIN_SECRET`, `CORS_ORIGIN=https://atlas-logistics.x-pallares1987.workers.dev`, `TRUST_PROXY=loopback`, `SESSION_COOKIE_SAMESITE=lax`, `USE_REDIS_MOCK=true`, `WEBAUTHN_RP_ID=atlas-logistics.x-pallares1987.workers.dev`) and publish port `3001` via [`scripts/tunnel/Start-PublicBackend.ps1`](../../scripts/tunnel/Start-PublicBackend.ps1).

---

## Acceptance Verification Checklist & Rollback

### Acceptance Verification (Post-Deploy)

1. **Cloudflare Access gate (unauthenticated)**: Without an Access session, requests to `/` and `/api/health` on `https://atlas-logistics.x-pallares1987.workers.dev` are blocked by Cloudflare Access.
2. **Direct Funnel bypass blocked**: Calling `https://<host>.<tailnet>.ts.net/api/health` or `https://<host>.<tailnet>.ts.net/health` directly without `X-Atlas-Origin-Secret` returns HTTP `403` (`ORIGIN_AUTH_REQUIRED`).
3. **Health probe via Worker (authenticated Access session)**: `GET /api/health` returns HTTP `200` JSON (never `index.html`).
4. **Same-origin login & persistent cookie**: Signing into Atlas issues the `HttpOnly; Secure; SameSite=Lax` `auth_session` cookie on `atlas-logistics.x-pallares1987.workers.dev` and persists across reloads.
5. **CSRF-validated state mutation**: Authenticated `POST`/`PATCH` write requests succeed with `Origin: https://atlas-logistics.x-pallares1987.workers.dev` and persist to local SQLite WAL (`data/dev.db`).
6. **SSE streaming (`/api/events`)**: Ticket exchange (`POST /api/events/ticket`) and event stream stay connected for >= 5 minutes without premature disconnects.
7. **WebSocket streaming (`/ws/notifications`)**: Connects via `wss://atlas-logistics.x-pallares1987.workers.dev/ws/notifications?ticket=...` and exchanges 25-second `PING`/`PONG` heartbeats for >= 5 minutes.
8. **Document upload & download**: Multipart upload (`POST /api/documents/upload`) writes to local `./uploads` and `GET /api/documents/download/<filename>` streams the binary back through the Worker.
9. **Clean offline degradation**: Stopping local Fastify (or Tailscale Funnel) leaves the SPA loading from Static Assets while `/api/health` returns HTTP `503` JSON (`code: "SOVEREIGN_ORIGIN_OFFLINE"`, `Cache-Control: no-store`).

### Rollback

Revert the Worker proxy PR (or remove `main` from [`wrangler.jsonc`](../../wrangler.jsonc)) and redeploy to return the Worker to assets-only mode. Local `data/dev.db` and `./uploads` never leave the workstation and require zero rollback migration.
