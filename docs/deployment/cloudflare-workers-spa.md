# Cloudflare Workers SPA & Sovereign VPC Backend Deployment

The production React SPA and its live Fastify API can be served under a single origin (`https://atlas-logistics.x-pallares1987.workers.dev`) behind **Cloudflare Access** at **`$0.00/month`** with **zero external SaaS dependencies** ([ADR 0004](../adr/0004-zero-cost-local-architecture.md)).

- **Static SPA & PWA (`/*`)**: Served directly at the edge by Cloudflare Workers Static Assets (`ASSETS` binding, `not_found_handling: "single-page-application"`, free and unlimited requests).
- **Dynamic Backend (`/api/*`, `/ws/*`, `/health*`, `/ready*`)**: Carved out via `assets.run_worker_first` in [`wrangler.jsonc`](../../wrangler.jsonc) so [`cloudflare/worker.ts`](../../cloudflare/worker.ts) forwards requests privately through **Workers VPC** (`ATLAS_BACKEND` HTTP service binding) over an outbound post-quantum **Cloudflare Tunnel** (`cloudflared`) to the workstation Fastify server (`127.0.0.1:3001`) and local SQLite WAL (`file:./data/dev.db`).
- **Offline Degradation**: When the workstation or tunnel is stopped, the SPA/PWA continues loading from Cloudflare's edge and backend paths return an uncached HTTP `503` JSON payload (`code: "SOVEREIGN_ORIGIN_OFFLINE"`).

See the full architectural specification in [`2026-12-21-cloudflare-workers-vpc-tunnel-design.md`](../superpowers/specs/2026-12-21-cloudflare-workers-vpc-tunnel-design.md).

---

## Architecture

```mermaid
flowchart LR
  Browser["Browser (HTTPS)"] --> Access["Cloudflare Access (Zero Trust Free)"]
  Access --> Worker["Worker: atlas-logistics (Workers Free)"]
  Worker -->|"/* (SPA & Static Assets)"| Assets["Workers Static Assets (Unlimited Free)"]
  Worker -->|"/api/*, /ws/*, /health*, /ready*"| VPC["Workers VPC Service (ATLAS_BACKEND)"]
  VPC -->|"Outbound Cloudflare Tunnel"| Cloudflared["cloudflared Daemon (Workstation)"]
  Cloudflared -->|"http://127.0.0.1:3001"| Fastify["Fastify v5 + SQLite WAL (data/dev.db)"]
```

---

## Why `pnpm` Is Mandatory for Deployments (`npm EOVERRIDE`)

Never invoke `npx wrangler deploy` or any `npm` command in this workspace. On 2026-12-21, the initial Workers Builds deploy step failed before Wrangler ran:

```text
Executing user deploy command: npx wrangler deploy
npm error code EOVERRIDE
npm error Override for esbuild@^0.28.2 conflicts with direct dependency
```

`npx` invokes `npm`, which rejects `package.json` because `esbuild ^0.28.2` is a direct devDependency while `overrides` pins `esbuild ^0.25.0`. `pnpm` resolves the override cleanly through `pnpm-workspace.yaml`. Do not remove the `esbuild` override; always run Wrangler via `pnpm dlx wrangler@4.176.0 ...` (or `pnpm exec wrangler ...` if installed locally).

---

## Phase 0: Provision Cloudflare Tunnel & Workers VPC Service (`$0.00`)

Run these one-time provisioning commands from an authenticated terminal (requires the **Connectivity Directory Admin** role on your Cloudflare account; ensure the Workers Builds deploy token also holds **Connectivity Directory Bind**):

1. **Create a remotely-managed Cloudflare Tunnel**:
   ```bash
   pnpm dlx wrangler@4.176.0 tunnel create atlas-sovereign
   ```
   Record the returned `<TUNNEL_ID>` UUID (never commit tunnel tokens to git).

2. **Create an HTTP Workers VPC Service pointing to local Fastify (`127.0.0.1:3001`)**:
   ```bash
   pnpm dlx wrangler@4.176.0 vpc service create atlas-backend \
     --type http \
     --tunnel-id <TUNNEL_ID> \
     --ipv4 127.0.0.1 \
     --http-port 3001
   ```
   Record the returned `<VPC_SERVICE_ID>` UUID.

3. **Bind `ATLAS_BACKEND` in [`wrangler.jsonc`](../../wrangler.jsonc)**:
   Uncomment the `vpc_services` block in [`wrangler.jsonc`](../../wrangler.jsonc) and insert `<VPC_SERVICE_ID>`:
   ```jsonc
   "vpc_services": [
     {
       "binding": "ATLAS_BACKEND",
       "service_id": "<YOUR_REAL_VPC_SERVICE_ID>",
       "remote": true
     }
   ]
   ```

> [!IMPORTANT]
> Wrangler validates `service_id` against the Cloudflare account during `wrangler deploy`. Keep `vpc_services` commented until a real UUID has been provisioned; while unconfigured, [`cloudflare/worker.ts`](../../cloudflare/worker.ts) safely returns HTTP `503` (`SOVEREIGN_ORIGIN_UNCONFIGURED`).

---

## Workers Builds Settings (Cloudflare Dashboard)

Configure these build settings on the `atlas-logistics` Worker in the Cloudflare dashboard:

| Setting | Value |
| --- | --- |
| Build command | `pnpm run build` |
| Deploy command (production) | `pnpm dlx wrangler@4.176.0 deploy` |
| Preview command (Previews Base) | `pnpm dlx wrangler@4.176.0 preview` |
| Root directory | `/` (repository root) |
| `VITE_BASE_PATH` (build variable, production & previews) | `/` |
| `VITE_API_URL` (build variable) | *(leave empty / unset)* |

Notes:
- Leaving `VITE_API_URL` empty makes `resolveApiBaseUrl()` in [`packages/frontend/src/lib/api.ts`](../../packages/frontend/src/lib/api.ts) fall back to `window.location.origin` (`https://atlas-logistics.x-pallares1987.workers.dev`), routing both REST (`/api/*`) and WebSocket (`/ws/notifications`) requests to the same origin behind Cloudflare Access.
- `VITE_BASE_PATH=/` is required because the Worker serves at the root origin (unlike GitHub Pages, which uses `/Atlas-Logistics/`).
- No database, Redis, or JWT secrets are stored in Cloudflare: Fastify executes locally on the sovereign workstation.

---

## Local Workstation Configuration (`.env.local` & Tunnel Runtime)

### 1. Required `.env.local` Settings

Add or verify the following settings in gitignored `.env.local` on the workstation running Fastify:

```env
DATABASE_URL=file:./data/dev.db
USE_REDIS_MOCK=true
TRUST_PROXY=loopback
CORS_ORIGIN=https://atlas-logistics.x-pallares1987.workers.dev,http://localhost:5173,http://localhost:3000
```

- **`TRUST_PROXY=loopback`**: Instructs Fastify to trust `X-Forwarded-Proto`, `X-Forwarded-Host`, and `X-Forwarded-For` (populated by [`cloudflare/worker.ts`](../../cloudflare/worker.ts) from `CF-Connecting-IP`) exclusively from the local `127.0.0.1` `cloudflared` hop. This preserves real-IP rate limiting, `Secure; HttpOnly; SameSite=Lax` cookies, HTTPS enforcement, and WebAuthn passkey `rpId` matching.
- **`CORS_ORIGIN`**: Allows [`src/middleware/csrf-origin.ts`](../../src/middleware/csrf-origin.ts) to authorize cookie-authenticated state mutations from both the Workers origin and local development servers simultaneously.
- **`USE_REDIS_MOCK=true`**: Enables the in-process Redis mock when running with `NODE_ENV=production` without a local Docker Redis container.

### 2. Running the Cloudflare Tunnel

Choose either on-demand execution or a persistent Windows background service:

- **Option A — On-demand (during active operational sessions)**:
  ```bash
  pnpm dlx wrangler@4.176.0 tunnel run <TUNNEL_ID>
  ```
- **Option B — Persistent Windows Service (automatic startup)**:
  Install `cloudflared` on Windows and register the tunnel token issued in the Cloudflare Zero Trust / Workers VPC dashboard from an elevated PowerShell prompt:
  ```powershell
  cloudflared service install <TUNNEL_TOKEN>
  ```

---

## Live Verification & Rollback

### Verification Checklist

1. **Access perimeter (unauthenticated)**: Visiting `/` and `/api/health` in an incognito browser redirects to the Cloudflare Access login challenge.
2. **SPA & Static Assets (authenticated)**: `/` loads the SPA, deep client routes return `index.html`, and hashed `/assets/*` bundles return HTTP `200`.
3. **Live API & Session Persistence (tunnel + Fastify running)**:
   - `GET /api/health` returns HTTP `200` JSON (never `index.html`).
   - Application sign-in sets the same-origin `auth_session` cookie and reads/writes persist to local `data/dev.db`.
   - Real-time notifications: verify SSE (`/api/events`) and WebSocket (`/ws/notifications`). *(Note: Workers VPC is in free Open Beta; if `vpc_services` HTTP forwarding does not upgrade `101 Switching Protocols` in a given beta release, SSE continues delivering events over HTTP and `useAppWebSocket` circuit-breaks cleanly after 6 attempts.)*
4. **Clean Offline Degradation (tunnel stopped)**: Stop `cloudflared`; confirm `/` still serves the SPA from Cloudflare Static Assets while `GET /api/health` returns HTTP `503` JSON with `"code": "SOVEREIGN_ORIGIN_OFFLINE"` and `Cache-Control: no-store`.

### Rollback

Revert the Worker proxy PR (or remove `main` and `vpc_services` from [`wrangler.jsonc`](../../wrangler.jsonc)) and redeploy. The Worker immediately returns to assets-only mode; because `data/dev.db` and `./uploads` never leave the local workstation, rollback requires zero database migration.
