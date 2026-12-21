# Design: Zero-Cost Sovereign Backend via Cloudflare Workers Free, Workers VPC, and Cloudflare Tunnel

- **Date**: 2026-12-21
- **Status**: Superseded on 2026-12-21 (retained as recorded alternative; superseded by Tailscale Funnel + constant-time `X-Atlas-Origin-Secret` proxy documented in [Cloudflare Workers SPA Deployment](../../deployment/cloudflare-workers-spa.md) and [Tailscale Funnel Runbook](../../runbooks/public-backend-tailscale-funnel.md))
- **Builds on**: [ADR 0004 (Zero-Cost Local Architecture)](../../adr/0004-zero-cost-local-architecture.md) and [Cloudflare Workers SPA Deployment](../../deployment/cloudflare-workers-spa.md)
- **Scope**: Edge Worker proxy (`cloudflare/worker.ts`), Wrangler configuration ([`wrangler.jsonc`](../../../wrangler.jsonc)), root TypeScript verification ([`tsconfig.json`](../../../tsconfig.json)), unit/contract tests (`tests/`), and Diátaxis deployment documentation ([`docs/deployment/cloudflare-workers-spa.md`](../../deployment/cloudflare-workers-spa.md), [`docs/README.md`](../../README.md))

---

## 1. Intent and the why

The production React SPA is deployed to Cloudflare Workers Static Assets at `https://atlas-logistics.x-pallares1987.workers.dev` behind Cloudflare Access (PR #294). However, the Worker is currently assets-only, and its build-time `VITE_API_URL` points to an inactive external endpoint that returns HTTP 404. As a result, the SPA loads without a live API.

Atlas-Logistics enforces two non-negotiable architectural invariants ([`AGENTS.md`](../../../AGENTS.md) §2 and [ADR 0004](../../adr/0004-zero-cost-local-architecture.md)):

1. **Zero Cost (`$0.00/month`)**: Every build, security check, and deployment target must operate on free tiers without paid subscriptions or credit-card-gated usage charges.
2. **Zero External SaaS Dependencies**: Sovereign operational data must remain in local SQLite WAL (`file:./data/dev.db`) and local filesystem storage (`./uploads`) without third-party managed databases, queues, or object stores.

**Success looks like this:**
- A single origin (`https://atlas-logistics.x-pallares1987.workers.dev`) protected end-to-end by Cloudflare Access serves both the static SPA and the live Fastify backend (`127.0.0.1:3001`) at `$0.00/month`.
- `VITE_API_URL` is left empty so `resolveApiBaseUrl()` in [`packages/frontend/src/lib/api.ts`](../../../packages/frontend/src/lib/api.ts) resolves to `window.location.origin` with zero frontend code changes.
- Outbound connectivity uses Cloudflare Tunnel (`cloudflared`) bound privately to the Worker via **Workers VPC** (`vpc_services`), requiring zero open router ports, zero DNS zones/custom domains, and zero backend code rewrites.
- When the sovereign workstation or tunnel is powered off, the SPA/PWA continues loading from Cloudflare's edge and API calls receive a clean, uncached HTTP `503` JSON response (`SOVEREIGN_ORIGIN_OFFLINE`) rather than an unhandled Worker exception.

---

## 2. Decisions confirmed by the repository owner

1. **Approach selected**: Worker Free + Workers VPC + Cloudflare Tunnel (`cloudflared`) routing to the local sovereign Fastify/SQLite backend (Approach 1).
2. **Zero Cost & Zero Dependencies**: No `Workers Paid` plan, no Cloudflare Containers, no Turso, no Upstash, and no R2 billing profile.
3. **Full Access Perimeter**: Both the SPA (`/*`) and the entire API (`/api/*`, `/ws/*`, `/health*`, `/ready*`) remain behind Cloudflare Access with no public webhook bypasses.
4. **Domain**: Continue serving on `https://atlas-logistics.x-pallares1987.workers.dev` (no custom DNS zone required).

---

## 3. Goals, non-goals, and anti-goals

### Goals
1. Route `/api/*`, `/ws/*`, `/health`, `/healthz`, `/ready`, and `/readyz` through a lightweight Worker script (`cloudflare/worker.ts`) to a Workers VPC HTTP service binding (`ATLAS_BACKEND`) targeting `127.0.0.1:3001` over Cloudflare Tunnel.
2. Preserve SPA client-side routing (`not_found_handling: "single-page-application"`) while carving out backend paths via `assets.run_worker_first` so direct browser navigations to `/api/health` or `/api/documents/.../pdf` never return `index.html`.
3. Propagate accurate reverse-proxy headers (`X-Forwarded-Proto`, `X-Forwarded-Host`, `X-Forwarded-For` from `CF-Connecting-IP`) so local Fastify with `TRUST_PROXY=loopback` enforces real-client rate limiting, `Secure; HttpOnly; SameSite=Lax` session cookies, CSRF origin checks, and WebAuthn `rpId` matching.
4. Degrade deterministically with structured HTTP `503` JSON (`Cache-Control: no-store`) when `ATLAS_BACKEND` is unconfigured (`SOVEREIGN_ORIGIN_UNCONFIGURED`) or unreachable (`SOVEREIGN_ORIGIN_OFFLINE`).

### Non-goals
1. 24/7 live API availability while the sovereign host machine is powered off.
2. Multi-instance horizontal scaling or external queue workers (in-process `USE_REDIS_MOCK=true` or local Docker Redis handles rate limits, SSE tickets, and queues on the sovereign host).
3. Modifying Fastify business routes, Drizzle SQLite schemas, or React frontend components.

### Anti-goals
1. Introducing any paid Cloudflare feature (`containers`, `Workers Paid`) or third-party cloud SDK/dependency (`@cloudflare/workers-types` is avoided in favor of zero-dependency Web Fetch interfaces compatible with Node 26 TypeScript types).
2. Exposing local port `3001` to the public Internet outside Cloudflare Access.
3. Trusting client-supplied `X-Forwarded-For` headers over `CF-Connecting-IP`, or leaking internal Cloudflare Tunnel / VPC identifiers in `503` error payloads.

---

## 4. Constraints

- **Workers Free plan limits**: `100,000` Worker invocations/day (static asset hits are free and unlimited; only `run_worker_first` routes invoke the Worker) and `10 ms` CPU time per invocation (`cloudflare/worker.ts` performs pure header forwarding in `< 1 ms` CPU).
- **Package manager & workspace rules**: Never invoke `npx` or `npm` (triggers `EOVERRIDE` on `esbuild`); use `pnpm exec`, `pnpm run`, or `pnpm dlx wrangler@4.176.0`.
- **Observability standard**: `wrangler.jsonc` must enable both `observability.enabled: true` and `observability.traces.enabled: true`.
- **Wrangler `vpc_services` deploy validation**: Wrangler validates `service_id` against the target Cloudflare account during `wrangler deploy`. Until the account owner creates the Tunnel and VPC Service in Phase 0, `vpc_services` remains a documented commented block in `wrangler.jsonc`, and `cloudflare/worker.ts` treats `ATLAS_BACKEND` as optional (`503 SOVEREIGN_ORIGIN_UNCONFIGURED`).

---

## 5. Approaches considered

| Approach | Summary | Trade-offs | Verdict |
| :--- | :--- | :--- | :--- |
| **1. Workers Free + Workers VPC + Cloudflare Tunnel -> Local Sovereign Backend** | Static Assets at edge; `/api/*` and `/ws/*` proxied via `vpc_services` over outbound `cloudflared` to local Fastify + SQLite WAL (`127.0.0.1:3001`). | `$0.00`, zero external SaaS, single origin behind Access, zero backend rewrite. Live API follows host workstation uptime; Workers VPC is in free Open Beta. | **Selected** |
| **2. Cloudflare Containers + Turso + Upstash** | Run `Dockerfile.backend` inside a container-enabled Durable Object backed by remote libSQL and managed Redis. | Always available on demand, but requires `Workers Paid` (`$5/month` + usage) and external SaaS dependencies, violating `$0.00` and Zero Dependencies. | Rejected |
| **3. Port Backend to Native Workers Free Runtime + D1** | Rewrite Fastify/Node backend to run directly in `workerd` against Cloudflare D1 / DO SQLite. | 24/7 edge availability at `$0.00`, but hits the hard `10 ms` CPU/request cap on Scrypt, PDFKit, and E2EE envelopes, and requires replacing `fs`, `node-cron`, and WebSocket servers. | Rejected |
| **4. Workers Free SPA + Tailscale Funnel** | Keep Worker assets-only and point `VITE_API_URL` to `https://<host>.<tailnet>.ts.net`. | `$0.00` and local SQLite, but adds Tailscale dependency, breaks single-origin cookies (`SameSite=None`), and exposes the API outside Cloudflare Access. | Rejected |

---

## 6. Architecture and technical specification

```mermaid
flowchart LR
  Browser["Browser (HTTPS)"] --> Access["Cloudflare Access (Zero Trust Free)"]
  Access --> Worker["Worker: atlas-logistics (Workers Free)"]
  Worker -->|"/* (SPA & Static Assets)"| Assets["Workers Static Assets (Unlimited Free)"]
  Worker -->|"/api/*, /ws/*, /health*, /ready*"| VPC["Workers VPC Service (ATLAS_BACKEND)"]
  VPC -->|"Post-Quantum Outbound Tunnel"| Cloudflared["cloudflared Daemon (Workstation)"]
  Cloudflared -->|"http://127.0.0.1:3001"| Fastify["Fastify v5 + SQLite WAL (data/dev.db)"]
```

### 6.1 Path routing contract (`cloudflare/worker.ts` & `wrangler.jsonc`)

- **`wrangler.jsonc` `assets.run_worker_first`**:
  `["/api", "/api/*", "/ws", "/ws/*", "/health", "/healthz", "/ready", "/readyz"]`
- **`isBackendProxyPath(pathname: string): boolean`**:
  Matches segment-bounded backend paths only:
  - `pathname === "/api"` or `pathname.startsWith("/api/")`
  - `pathname === "/ws"` or `pathname.startsWith("/ws/")` (required because [`useNotificationsWebSocket.ts`](../../../packages/frontend/src/hooks/useNotificationsWebSocket.ts) opens `/ws/notifications` without an `/api` prefix)
  - Exact probes: `"/health"`, `"/healthz"`, `"/ready"`, `"/readyz"`
  - Sibling SPA routes such as `/apiary`, `/workshop`, or `/health-dashboard` must return `false` and fall through to `env.ASSETS.fetch(request)`.

### 6.2 Header propagation & Fastify trust contract

`buildBackendForwardedRequest(request: Request): Request` clones the incoming request for `env.ATLAS_BACKEND.fetch()`:
- Preserves HTTP method, full URL (pathname + query string), body stream, and operational headers (`Cookie`, `Origin`, `Referer`, `Authorization`, `Content-Type`, `X-Atlas-Encrypted-Payload`, `X-Station-Context`, `Upgrade`, `Connection`, `Sec-WebSocket-Key`, `Sec-WebSocket-Version`, `Sec-WebSocket-Protocol`, `Sec-WebSocket-Extensions`).
- Sets `X-Forwarded-Proto` to `"https"` when incoming URL scheme is `https:` or `wss:` (else `"http"`).
- Sets `X-Forwarded-Host` to incoming `Host` header (falling back to `url.host`).
- Sets `X-Forwarded-For` deterministically:
  - If `CF-Connecting-IP` is present on the incoming request, sets `X-Forwarded-For` to that exact IP (overwriting any client-spoofed `X-Forwarded-For`).
  - Otherwise deletes any untrusted client `X-Forwarded-For` header.

On the local workstation (`.env.local`):
- `TRUST_PROXY=loopback` tells Fastify ([`src/app.ts`](../../../src/app.ts)) to trust `X-Forwarded-*` exclusively from `127.0.0.1` (`cloudflared`), resolving real caller IPs for `@fastify/rate-limit`, recognizing `request.protocol === "https"` for `Secure` cookies and `enforceHTTPS`, and resolving `request.hostname` to `atlas-logistics.x-pallares1987.workers.dev` for WebAuthn passkeys.
- `CORS_ORIGIN=https://atlas-logistics.x-pallares1987.workers.dev,http://localhost:5173,http://localhost:3000` satisfies [`src/middleware/csrf-origin.ts`](../../../src/middleware/csrf-origin.ts) for both Cloudflare Workers and local Vite sessions concurrently.
- `USE_REDIS_MOCK=true` prevents production startup failure in [`src/config/redis.ts`](../../../src/config/redis.ts) when local Docker Redis is not running.

### 6.3 Offline & unconfigured `503` degradation

All Worker-generated `503` responses include `Content-Type: application/json; charset=utf-8` and `Cache-Control: no-store`:

1. Missing `env.ATLAS_BACKEND` binding -> HTTP `503`:
   ```json
   {
     "statusCode": 503,
     "error": "Service Unavailable",
     "code": "SOVEREIGN_ORIGIN_UNCONFIGURED",
     "message": "Workers VPC service binding (ATLAS_BACKEND) is not configured."
   }
   ```
2. `env.ATLAS_BACKEND.fetch()` throws (tunnel disconnected, workstation asleep, or Fastify stopped) -> log sanitized error name/message to Workers Logs (`console.error`) and return HTTP `503`:
   ```json
   {
     "statusCode": 503,
     "error": "Service Unavailable",
     "code": "SOVEREIGN_ORIGIN_OFFLINE",
     "message": "Sovereign local backend is currently offline."
   }
   ```

### 6.4 WebSocket vs SSE behavior over Workers VPC Beta

- `cloudflare/worker.ts` forwards WebSocket upgrade requests (`Upgrade: websocket`) untouched to `env.ATLAS_BACKEND.fetch()`.
- During Phase 3 live verification, confirm whether Workers VPC HTTP bindings forward `101 Switching Protocols` upgrades end-to-end. If the Open Beta limits `vpc_services` to standard HTTP streaming, Server-Sent Events (`/api/events`) continue delivering real-time operational events over HTTP, and `useAppWebSocket` circuit-breaks cleanly after 6 attempts.

---

## 7. Rollout phases & verification

1. **Phase 0 (Account & Tunnel setup, `$0.00`)**:
   - Create tunnel: `pnpm dlx wrangler@4.176.0 tunnel create atlas-sovereign` -> `<TUNNEL_ID>`.
   - Create HTTP VPC service: `pnpm dlx wrangler@4.176.0 vpc service create atlas-backend --type http --tunnel-id <TUNNEL_ID> --ipv4 127.0.0.1 --http-port 3001` -> `<VPC_SERVICE_ID>`.
   - Clear `VITE_API_URL` in Cloudflare Workers Builds settings (keep `VITE_BASE_PATH=/`).
2. **Phase 1 (Reviewable PR on feature branch, unmerged)**:
   - Land `cloudflare/worker.ts`, `tsconfig.json`, `wrangler.jsonc`, Vitest unit/contract suites, and updated Diátaxis docs (`docs/deployment/cloudflare-workers-spa.md` + `docs/README.md`).
3. **Phase 2 (Bind & deploy)**:
   - Uncomment `vpc_services` in `wrangler.jsonc` with `<VPC_SERVICE_ID>`, merge PR, and let Workers Builds deploy.
4. **Phase 3 (Live verification & rollback readiness)**:
   - Verify Cloudflare Access gate on `/` and `/api/health` when unauthenticated.
   - Start local Fastify + `cloudflared` (on-demand `wrangler tunnel run` or persistent Windows service `cloudflared service install`), verify `/api/health` returns `200`, verify same-origin session login and SQLite persistence across restarts, and test SSE + WebSocket notifications.
   - Stop `cloudflared` and verify `/` still loads the SPA while `/api/health` returns `503 SOVEREIGN_ORIGIN_OFFLINE`.
   - **Rollback**: Reverting the PR restores the assets-only Worker in one deploy; local `data/dev.db` requires zero rollback or data migration.
