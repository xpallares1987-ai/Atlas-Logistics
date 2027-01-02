# Public Backend via Tailscale Funnel (Same-Origin Cloudflare Worker Proxy)

## Status (2027-01-01)

- **Not a working production origin.** Requests from the Cloudflare Worker to the Funnel hostname did not reach Fastify during testing: the Worker returned `530` (origin DNS error), then `522` (timeout), and the backend log showed no Worker requests. Direct requests to the Funnel hostname worked (`200` with the origin secret, `403` without it).
- **Current state:** `ORIGIN_BASE_URL` on the Worker is a placeholder, so production `/api/*` returns `530` on purpose. Funnel should be disabled (`tailscale funnel --https=443 off`) while no backend runs behind it.
- **Next step:** pick a stable host for the backend before re-enabling production. The steps below remain valid for local or test use only.

Operational runbook for publishing the workstation Fastify backend (`127.0.0.1:3001`) over HTTPS with [Tailscale Funnel](https://tailscale.com/kb/1223/funnel) as the private upstream for the single-origin **Cloudflare Worker** deployment (`https://atlas-logistics.x-pallares1987.workers.dev`) behind **Cloudflare Access**, at **`$0.00/month`** ([ADR 0004](../adr/0004-zero-cost-local-architecture.md)).

See [`docs/deployment/cloudflare-workers-spa.md`](../deployment/cloudflare-workers-spa.md) for the Cloudflare Worker and Workers Builds configuration, and [`docs/runbooks/homelab-linux-migration.md`](homelab-linux-migration.md) for moving this backend to a dedicated 24/7 Linux Docker Compose host.

---

## Architecture & Security Model

```mermaid
flowchart LR
  B["Browser (HTTPS / WSS)"] -->|"Same Origin"| A["Cloudflare Access (Zero Trust Free)"]
  A --> W["Worker: atlas-logistics (Static Assets + Proxy)"]
  W -->|"HTTPS + X-Atlas-Origin-Secret"| F["Tailscale Funnel (<host>.<tailnet>.ts.net)"]
  F -->|"HTTP on 127.0.0.1:3001"| S["Fastify v5 (Constant-Time Origin Guard)"]
  S --> D["SQLite WAL (data/dev.db) + ./uploads"]
```

### Mandatory Worker-to-Origin Authentication (`X-Atlas-Origin-Secret`)

Because Tailscale Funnel exposes a public DNS hostname (`https://<host>.<tailnet>.ts.net`), relying on Cloudflare Access alone is insufficient: anyone knowing the `ts.net` hostname could otherwise call Fastify directly.

1. [`cloudflare/worker.ts`](../../cloudflare/worker.ts) strips any caller-supplied `X-Atlas-Origin-Secret` header and injects the Worker's `ATLAS_ORIGIN_SECRET` secret on every proxied `/api/*`, `/ws/*`, `/health*`, and `/ready*` request.
2. [`src/middleware/origin-secret.ts`](../../src/middleware/origin-secret.ts) validates `X-Atlas-Origin-Secret` in fixed 32-byte constant time (`SHA-256` + `crypto.timingSafeEqual`) before any route handler, probe, or WebSocket upgrade executes:
   - **Zero `/api/health` or `/health` exemption**: unauthenticated probes to the Funnel hostname return HTTP `403` (`ORIGIN_AUTH_REQUIRED`).
   - **Fail-closed in production**: if `NODE_ENV=production` and `ATLAS_ORIGIN_SECRET` is unset on the workstation, `src/server.ts` refuses to boot and the Fastify `onRequest` hook returns HTTP `503` (`ORIGIN_AUTH_UNCONFIGURED`).

### Verified Proxy Headers, Cookies & CSRF Across the Two-Hop Chain

When a browser request flows through `Cloudflare Worker → Tailscale Funnel → Fastify (127.0.0.1:3001)`, `tailscaled` terminates Funnel TLS and delivers the following headers on loopback:

| Header / Attribute at Fastify | Value Delivered by `tailscaled` | Required Workstation Configuration |
| --- | --- | --- |
| TCP peer (`socket.remoteAddress`) | `127.0.0.1` | `TRUST_PROXY=loopback` so Fastify trusts `X-Forwarded-*` only from loopback and disables the localhost rate-limit exemption. |
| `X-Forwarded-Proto` | `https` | `ENFORCE_HTTPS=false` avoids redundant loopback redirects while `request.protocol` resolves to `"https"`. |
| `Host` & `X-Forwarded-Host` | `<host>.<tailnet>.ts.net` (`tailscaled` overwrites `X-Forwarded-Host` to the Funnel FQDN) | Set `CORS_ORIGIN=https://atlas-logistics.x-pallares1987.workers.dev` (required because `Origin` is `workers.dev` while `Host` is `ts.net` inside [`src/middleware/csrf-origin.ts`](../../src/middleware/csrf-origin.ts)) and `WEBAUTHN_RP_ID=atlas-logistics.x-pallares1987.workers.dev` for Passkeys. |
| `X-Forwarded-For` / `X-Atlas-Client-Ip` | `X-Forwarded-For` reflects the Cloudflare PoP egress IP connecting to Funnel; the Worker also injects verified `CF-Connecting-IP` in `X-Atlas-Client-Ip` (and `X-Atlas-Forwarded-Host`). | `TRUST_PROXY=loopback` enforces non-exempt rate limiting. |
| `Set-Cookie` (`auth_session`) | Host-only cookie (no `Domain` attribute), `Path=/; HttpOnly; Secure; SameSite=Lax` | `SESSION_COOKIE_SAMESITE=lax` (default). Because the browser communicates exclusively with `https://atlas-logistics.x-pallares1987.workers.dev`, cookies are first-party same-origin (`SameSite=none` is **not** needed). |

---

## One-Time Setup

1. **Install Tailscale and sign in**:
   ```powershell
   winget install --id Tailscale.Tailscale -e
   ```
2. **Enable Funnel on your tailnet**:
   Run `tailscale funnel --bg 3001` once and open the admin-console activation link if prompted (adds the `funnel` node attribute and provisions TLS certificates).
3. **Generate a shared `ATLAS_ORIGIN_SECRET` (>= 32 chars, never commit or share in chat)**:
   Generate a 64-character hex secret locally in PowerShell:
   ```powershell
   $secret = -join ((1..32) | ForEach-Object { "{0:x2}" -f (Get-Random -Maximum 256) })
   ```
   - Store `ATLAS_ORIGIN_SECRET=<generated_value>` in gitignored `.env.local` (or `.env.production`), alongside:
     ```env
     DATABASE_URL=file:./data/dev.db
     USE_REDIS_MOCK=true
     TRUST_PROXY=loopback
     SESSION_COOKIE_SAMESITE=lax
     WEBAUTHN_RP_ID=atlas-logistics.x-pallares1987.workers.dev
     CORS_ORIGIN=https://atlas-logistics.x-pallares1987.workers.dev,http://localhost:5173,http://localhost:3000
     ```
   - Provision the exact same secret on the Cloudflare Worker:
     ```powershell
     pnpm dlx wrangler@4.176.0 secret put ATLAS_ORIGIN_SECRET
     ```
4. **Start Fastify and publish Tailscale Funnel**:
   ```powershell
   pwsh -NoProfile -File scripts/tunnel/Start-PublicBackend.ps1
   ```
   The last log line prints the stable Funnel origin URL: `https://<host>.<tailnet>.ts.net`.
5. **Configure `ORIGIN_BASE_URL` on the Cloudflare Worker**:
   Set the printed Funnel URL (without any `/api` suffix) as a Worker secret:
   ```powershell
   pnpm dlx wrangler@4.176.0 secret put ORIGIN_BASE_URL
   ```
6. **Optional — Register automatic startup at Windows logon**:
   ```powershell
   pwsh -NoProfile -File scripts/tunnel/Start-PublicBackend.ps1 -Install
   ```

> [!TIP]
> **Standalone Cross-Origin Mode (GitHub Pages)**: If you ever expose Funnel directly to `https://xpallares1987-ai.github.io` without the Cloudflare Worker proxy, pass `-AllowedOrigins @("https://xpallares1987-ai.github.io") -SameSite none` to `Start-PublicBackend.ps1`; note that browser requests cannot attach `X-Atlas-Origin-Secret` directly without a Worker proxy in front.

---

## Operations

| Action | Command |
| :--- | :--- |
| Start backend + Funnel | `pwsh -NoProfile -File scripts/tunnel/Start-PublicBackend.ps1` |
| Stop backend + Funnel | `pwsh -NoProfile -File scripts/tunnel/Start-PublicBackend.ps1 -Stop` |
| Install logon task | `pwsh -NoProfile -File scripts/tunnel/Start-PublicBackend.ps1 -Install` |
| Remove logon task | `pwsh -NoProfile -File scripts/tunnel/Start-PublicBackend.ps1 -Uninstall` |
| Check Funnel status | `tailscale funnel status` |
| Inspect logs | `%LOCALAPPDATA%\Atlas-Logistics\` (`public-backend.log`, `backend.out.log`, `backend.err.log`) |

---

## Troubleshooting

- **`Funnel is not enabled on your tailnet`**: Open the tailnet admin URL printed by `tailscale funnel --bg 3001` to enable Funnel ACL attributes.
- **Worker returns `503 SOVEREIGN_ORIGIN_UNCONFIGURED`**: Either `ORIGIN_BASE_URL` (must start with `https://`) or `ATLAS_ORIGIN_SECRET` is missing from the Cloudflare Worker secrets.
- **Worker returns `403 ORIGIN_AUTH_REQUIRED`**: `ATLAS_ORIGIN_SECRET` on the Cloudflare Worker does not match `ATLAS_ORIGIN_SECRET` in the workstation's `.env.local` / `.env.production` (or the backend process needs restarting after rotating the secret).
- **Login succeeds but `POST`/`PATCH` mutations fail with `403 CSRF_ORIGIN_MISMATCH`**: Confirm `CORS_ORIGIN` includes `https://atlas-logistics.x-pallares1987.workers.dev` (required because `tailscaled` sets `Host` to `<host>.<tailnet>.ts.net`).
- **Backend exits at startup**: Check `%LOCALAPPDATA%\Atlas-Logistics\backend.err.log` (verify `JWT_SECRET`, `COOKIE_SECRET` distinct from `JWT_SECRET`, `ATLAS_ORIGIN_SECRET` >= 32 chars, and `USE_REDIS_MOCK=true` when running without Redis).
