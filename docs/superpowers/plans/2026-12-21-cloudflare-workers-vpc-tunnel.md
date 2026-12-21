# Zero-Cost Sovereign Backend (Cloudflare Workers VPC + Tunnel) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Enable single-origin SPA and API routing on `atlas-logistics.x-pallares1987.workers.dev` behind Cloudflare Access at `$0.00/month` by adding a zero-dependency Cloudflare Worker proxy (`cloudflare/worker.ts`), Wrangler Static Assets + Workers VPC configuration, unit/contract tests, and Diátaxis deployment documentation.

**Architecture:**
- `cloudflare/worker.ts` intercepts segment-bounded backend routes (`/api/*`, `/ws/*`, `/health`, `/healthz`, `/ready`, `/readyz`), normalizes reverse-proxy headers (`X-Forwarded-Proto`, `X-Forwarded-Host`, `X-Forwarded-For` from `CF-Connecting-IP`), forwards requests through the `ATLAS_BACKEND` Workers VPC binding (`127.0.0.1:3001` via outbound `cloudflared`), returns deterministic `503` JSON when unconfigured or offline, and delegates all other routes to `env.ASSETS.fetch()`.
- `wrangler.jsonc` binds Static Assets as `ASSETS` with `not_found_handling: "single-page-application"`, carves out backend paths via `run_worker_first`, enables Workers logs and traces, and provides the ready-to-bind `vpc_services` declaration without paid `containers` resources.
- Diátaxis documentation in `docs/deployment/cloudflare-workers-spa.md` (indexed in `docs/README.md`) documents Phase 0 CLI provisioning, `.env.local` proxy/CORS/Redis-mock settings, on-demand vs Windows-service tunnel operation, verification, and rollback.

**Tech Stack:**
- Edge Runtime: Cloudflare Workers (Workers Free, Static Assets, Workers VPC, Cloudflare Tunnel) using standard WinterCG Fetch APIs (`Request`, `Response`, `Headers`, `URL`).
- Type-Checking & Linting: TypeScript 5.9 (`tsc --noEmit`), ESLint 10 (`pnpm run eslint`).
- Testing: Vitest 5 (`pnpm exec vitest run`).

**Spec:** [`docs/superpowers/specs/2026-12-21-cloudflare-workers-vpc-tunnel-design.md`](../specs/2026-12-21-cloudflare-workers-vpc-tunnel-design.md). Read it alongside [ADR 0004](../../adr/0004-zero-cost-local-architecture.md) before starting any task.

## Global Constraints

- **Zero Cost & Zero Dependencies:** Do not add any npm dependencies (no `@cloudflare/workers-types` or `@cloudflare/containers`), and never configure paid `"containers"` blocks in [`wrangler.jsonc`](../../../wrangler.jsonc).
- **Tooling:** Execute tools via `pnpm exec <tool>` or `pnpm run <script>`, never `npx` or `npm`.
- **Language & Headers (`AGENTS.md` §6):** 100% standard technical English. Every new `.ts` file begins with a JSDoc header (`@file`, `@description`, `@module`, `@see`) and uses `// ==== N. SECTION ====` banners where appropriate.
- **No `z.any()` / No personal names:** Never write personal names or real partner identifiers in code, tests, or docs; verify `pnpm run audit:leaks:staged` exits `0` before every commit.
- **Observability (`workers.md`):** [`wrangler.jsonc`](../../../wrangler.jsonc) must set both `observability.enabled: true` and `observability.traces.enabled: true`.
- **Markdown & Mermaid (`AGENTS.md` §5 & §9):** Use strictly relative links in `docs/` (never `file:///...`), enclose Mermaid labels containing `()`, `[]`, `/`, `:`, or `-` in double quotes, and verify `pnpm run audit:links` exits `0`.
- **Git Staging (`AGENTS.md` §2):** Stage modified files by explicit path (`git add <file1> <file2>`), never `git add -A` or `git add .`.

## Review Focus

1. **Prefix collision on SPA routes (`/apiary`, `/workshop`, `/health-check`)**: Segment-bounded matching must route `/apiary`, `/workshop`, and `/health-check` to `env.ASSETS.fetch()`, never to `ATLAS_BACKEND`. Tested in Task 1.
2. **Client-spoofed `X-Forwarded-For` header**: When `CF-Connecting-IP` is present, `X-Forwarded-For` must equal `CF-Connecting-IP` (overwriting any incoming `X-Forwarded-For`); when `CF-Connecting-IP` is absent, any incoming `X-Forwarded-For` must be stripped so local `TRUST_PROXY=loopback` cannot trust a spoofed IP. Tested in Task 1.
3. **WebSocket upgrade requests (`/ws/notifications` with `Upgrade: websocket`)**: Must forward `GET` requests with `Upgrade: websocket` and `?ticket=...` query parameters intact without attempting to read or re-encode a request body. Tested in Task 1.
4. **Upstream VPC exception leakage**: When `env.ATLAS_BACKEND.fetch()` rejects with an internal error message (e.g. tunnel UUID or internal IP), the `503` JSON payload must return the fixed `"Sovereign local backend is currently offline."` message with `Cache-Control: no-store` and never echo `err.message`. Tested in Task 1.
5. **Non-empty POST body with E2EE headers (`X-Atlas-Encrypted-Payload: true`)**: Must preserve the raw JSON payload bytes, `Content-Type`, `Cookie`, `Origin`, and `X-Station-Context` headers across `buildBackendForwardedRequest()`. Tested in Task 1.

---

### Task 1: Edge Proxy Worker (`cloudflare/worker.ts`) & Unit Test Suite

**Files:**
- Create: `cloudflare/worker.ts`
- Modify: `tsconfig.json:13-18`
- Test: `tests/cloudflare-worker-proxy.test.ts`

**Interfaces:**
- Consumes: Standard Web Fetch globals (`Request`, `Response`, `Headers`, `URL`).
- Produces (`cloudflare/worker.ts`):
  - `export interface WorkerFetcher { fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response>; }`
  - `export interface AtlasWorkerEnv { ASSETS: WorkerFetcher; ATLAS_BACKEND?: WorkerFetcher; }`
  - `export function isBackendProxyPath(pathname: string): boolean`
  - `export function buildBackendForwardedRequest(request: Request): Request`
  - `export default { fetch(request: Request, env: AtlasWorkerEnv): Promise<Response> }`

- [ ] **Step 1: Add `"cloudflare/**/*"` to `tsconfig.json` `include` array**

Update [`tsconfig.json`](../../../tsconfig.json) `include` to `["src/**/*", "cloudflare/**/*", "tests/**/*", "drizzle.config.ts", "vitest.config.ts"]` so both `tsc --noEmit` and ESLint (`parserOptions.project`) validate `cloudflare/worker.ts`.

- [ ] **Step 2: Write the failing unit tests in `tests/cloudflare-worker-proxy.test.ts`**

```typescript
/**
 * @file cloudflare-worker-proxy.test.ts
 * @description Unit tests for the zero-cost Cloudflare Worker edge proxy (Static Assets + Workers VPC).
 * @module @atlas/tests/cloudflare-worker-proxy
 * @see {@link docs/superpowers/specs/2026-12-21-cloudflare-workers-vpc-tunnel-design.md}
 */

import { describe, expect, it, vi } from "vitest";
import worker, {
  buildBackendForwardedRequest,
  isBackendProxyPath,
  type AtlasWorkerEnv,
} from "../cloudflare/worker.js";

describe("cloudflare/worker edge proxy", () => {
  it("matches only segment-bounded backend paths and excludes sibling SPA routes", () => {
    expect(isBackendProxyPath("/api")).toBe(true);
    expect(isBackendProxyPath("/api/health")).toBe(true);
    expect(isBackendProxyPath("/api/documents/doc_1/pdf")).toBe(true);
    expect(isBackendProxyPath("/ws")).toBe(true);
    expect(isBackendProxyPath("/ws/notifications")).toBe(true);
    expect(isBackendProxyPath("/health")).toBe(true);
    expect(isBackendProxyPath("/healthz")).toBe(true);
    expect(isBackendProxyPath("/ready")).toBe(true);
    expect(isBackendProxyPath("/readyz")).toBe(true);

    expect(isBackendProxyPath("/")).toBe(false);
    expect(isBackendProxyPath("/shipments")).toBe(false);
    expect(isBackendProxyPath("/apiary")).toBe(false);
    expect(isBackendProxyPath("/workshop")).toBe(false);
    expect(isBackendProxyPath("/health-check")).toBe(false);
  });

  it("delegates SPA and static asset requests to env.ASSETS without touching ATLAS_BACKEND", async () => {
    const assetsFetch = vi.fn(async () => new Response("<html>SPA</html>", { status: 200 }));
    const backendFetch = vi.fn();
    const env: AtlasWorkerEnv = {
      ASSETS: { fetch: assetsFetch },
      ATLAS_BACKEND: { fetch: backendFetch },
    };

    const req = new Request("https://atlas-logistics.x-pallares1987.workers.dev/apiary?tab=1");
    const res = await worker.fetch(req, env);

    expect(res.status).toBe(200);
    expect(await res.text()).toBe("<html>SPA</html>");
    expect(assetsFetch).toHaveBeenCalledTimes(1);
    expect(backendFetch).not.toHaveBeenCalled();
  });

  it("overwrites spoofed X-Forwarded-For with CF-Connecting-IP and strips it when CF-Connecting-IP is absent", () => {
    const withCfIp = buildBackendForwardedRequest(
      new Request("https://atlas-logistics.x-pallares1987.workers.dev/api/health", {
        headers: {
          "CF-Connecting-IP": "198.51.100.42",
          "X-Forwarded-For": "10.0.0.1, 203.0.113.9",
        },
      }),
    );
    expect(withCfIp.headers.get("x-forwarded-for")).toBe("198.51.100.42");
    expect(withCfIp.headers.get("x-forwarded-proto")).toBe("https");
    expect(withCfIp.headers.get("x-forwarded-host")).toBe(
      "atlas-logistics.x-pallares1987.workers.dev",
    );

    const withoutCfIp = buildBackendForwardedRequest(
      new Request("https://atlas-logistics.x-pallares1987.workers.dev/api/health", {
        headers: {
          "X-Forwarded-For": "203.0.113.99",
        },
      }),
    );
    expect(withoutCfIp.headers.get("x-forwarded-for")).toBeNull();
  });

  it("preserves POST JSON body and E2EE/session headers when forwarding to ATLAS_BACKEND", async () => {
    let capturedRequest: Request | undefined;
    const env: AtlasWorkerEnv = {
      ASSETS: { fetch: vi.fn() },
      ATLAS_BACKEND: {
        fetch: vi.fn(async (input: RequestInfo | URL) => {
          capturedRequest = input as Request;
          return Response.json({ ok: true }, { status: 200 });
        }),
      },
    };

    const payload = JSON.stringify({ encrypted: "envelope_v1", ciphertext: "abc123" });
    const req = new Request("https://atlas-logistics.x-pallares1987.workers.dev/api/auth/login", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Cookie: "auth_session=tok_123",
        Origin: "https://atlas-logistics.x-pallares1987.workers.dev",
        "X-Atlas-Encrypted-Payload": "true",
        "X-Station-Context": "ESBCN",
        "CF-Connecting-IP": "198.51.100.7",
      },
      body: payload,
    });

    const res = await worker.fetch(req, env);
    expect(res.status).toBe(200);
    expect(capturedRequest).toBeDefined();
    expect(capturedRequest!.method).toBe("POST");
    expect(capturedRequest!.headers.get("cookie")).toBe("auth_session=tok_123");
    expect(capturedRequest!.headers.get("origin")).toBe(
      "https://atlas-logistics.x-pallares1987.workers.dev",
    );
    expect(capturedRequest!.headers.get("x-atlas-encrypted-payload")).toBe("true");
    expect(capturedRequest!.headers.get("x-station-context")).toBe("ESBCN");
    expect(await capturedRequest!.text()).toBe(payload);
  });

  it("forwards WebSocket upgrade requests on /ws/notifications with ticket query intact", async () => {
    let capturedRequest: Request | undefined;
    const env: AtlasWorkerEnv = {
      ASSETS: { fetch: vi.fn() },
      ATLAS_BACKEND: {
        fetch: vi.fn(async (input: RequestInfo | URL) => {
          capturedRequest = input as Request;
          return new Response(null, { status: 200 });
        }),
      },
    };

    const req = new Request(
      "https://atlas-logistics.x-pallares1987.workers.dev/ws/notifications?ticket=tkt_99",
      {
        method: "GET",
        headers: {
          Upgrade: "websocket",
          Connection: "Upgrade",
          "Sec-WebSocket-Key": "dGhlIHNhbXBsZSBub25jZQ==",
          "Sec-WebSocket-Version": "13",
        },
      },
    );

    await worker.fetch(req, env);
    expect(capturedRequest).toBeDefined();
    expect(new URL(capturedRequest!.url).searchParams.get("ticket")).toBe("tkt_99");
    expect(capturedRequest!.headers.get("upgrade")).toBe("websocket");
    expect(capturedRequest!.headers.get("sec-websocket-key")).toBe("dGhlIHNhbXBsZSBub25jZQ==");
  });

  it("returns 503 SOVEREIGN_ORIGIN_UNCONFIGURED with no-store when ATLAS_BACKEND binding is absent", async () => {
    const env: AtlasWorkerEnv = {
      ASSETS: { fetch: vi.fn() },
    };

    const res = await worker.fetch(
      new Request("https://atlas-logistics.x-pallares1987.workers.dev/api/health"),
      env,
    );

    expect(res.status).toBe(503);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.json()).toEqual({
      statusCode: 503,
      error: "Service Unavailable",
      code: "SOVEREIGN_ORIGIN_UNCONFIGURED",
      message: "Workers VPC service binding (ATLAS_BACKEND) is not configured.",
    });
  });

  it("returns sanitized 503 SOVEREIGN_ORIGIN_OFFLINE without leaking internal tunnel details when VPC fetch throws", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const env: AtlasWorkerEnv = {
      ASSETS: { fetch: vi.fn() },
      ATLAS_BACKEND: {
        fetch: vi.fn(async () => {
          throw new Error("vpc connection_refused tunnel=f70ff985-secret host=127.0.0.1:3001");
        }),
      },
    };

    const res = await worker.fetch(
      new Request("https://atlas-logistics.x-pallares1987.workers.dev/api/shipments"),
      env,
    );

    expect(res.status).toBe(503);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const body = await res.json();
    expect(body).toEqual({
      statusCode: 503,
      error: "Service Unavailable",
      code: "SOVEREIGN_ORIGIN_OFFLINE",
      message: "Sovereign local backend is currently offline.",
    });
    expect(JSON.stringify(body)).not.toContain("f70ff985");
    errorSpy.mockRestore();
  });
});
```

- [ ] **Step 3: Run test to verify it fails**

Run: `pnpm exec vitest run tests/cloudflare-worker-proxy.test.ts`
Expected: FAIL with module resolution error (`Cannot find module '../cloudflare/worker.js'`).

- [ ] **Step 4: Implement `cloudflare/worker.ts`**

Implement the exports specified in **Interfaces** and Spec §6.1–§6.3:
- `EXACT_BACKEND_PATHS = new Set(["/api", "/ws", "/health", "/healthz", "/ready", "/readyz"])`; `isBackendProxyPath` returns `true` for exact matches or `pathname.startsWith("/api/")` or `pathname.startsWith("/ws/")`.
- `buildBackendForwardedRequest(request)` builds `new Headers(request.headers)`, sets `X-Forwarded-Proto` (`"https"` for `https:`/`wss:`, else `"http"`), sets `X-Forwarded-Host` (`request.headers.get("host") || url.host`), overwrites `X-Forwarded-For` with `CF-Connecting-IP` when present (or `headers.delete("x-forwarded-for")` when absent), and constructs `new Request(request, { headers })` so streaming bodies and `GET` WebSocket upgrades stay intact in both `workerd` and Node 26.
- Default export `fetch(request, env)` checks `isBackendProxyPath(new URL(request.url).pathname)`; if `false`, returns `env.ASSETS.fetch(request)`; if `true`, returns `503` JSON (`SOVEREIGN_ORIGIN_UNCONFIGURED` when `!env.ATLAS_BACKEND`, or `SOVEREIGN_ORIGIN_OFFLINE` on `catch` after `console.error("[atlas-worker] Sovereign VPC upstream unreachable")`).

- [ ] **Step 5: Run tests, type-check, and ESLint**

Run: `pnpm exec vitest run tests/cloudflare-worker-proxy.test.ts && pnpm run type-check:backend && pnpm exec eslint cloudflare/worker.ts tests/cloudflare-worker-proxy.test.ts`
Expected: PASS (`7 passed`, zero TypeScript or ESLint errors).

- [ ] **Step 6: Commit Task 1**

```bash
git add tsconfig.json cloudflare/worker.ts tests/cloudflare-worker-proxy.test.ts
pnpm run audit:leaks:staged
git commit -m "feat(cloudflare): add zero-cost Workers VPC edge proxy entrypoint"
```

---

### Task 2: Wrangler Configuration (`wrangler.jsonc`) & Contract Guardrail Test

**Files:**
- Modify: `wrangler.jsonc:1-21`
- Test: `tests/wrangler-config-contract.test.ts`

**Interfaces:**
- Consumes: `cloudflare/worker.ts` entrypoint path (`./cloudflare/worker.ts`).
- Produces: Schema-valid [`wrangler.jsonc`](../../../wrangler.jsonc) configuring `main`, `observability`, `assets` (`binding: "ASSETS"`, `not_found_handling: "single-page-application"`, `run_worker_first`), and the ready-to-uncomment `vpc_services` binding block for `ATLAS_BACKEND`.

- [ ] **Step 1: Write the failing contract test in `tests/wrangler-config-contract.test.ts`**

```typescript
/**
 * @file wrangler-config-contract.test.ts
 * @description Static contract guardrails for wrangler.jsonc enforcing zero-cost Workers Free + Static Assets + VPC routing invariants.
 * @module @atlas/tests/wrangler-config-contract
 * @see {@link docs/superpowers/specs/2026-12-21-cloudflare-workers-vpc-tunnel-design.md}
 */

import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { describe, expect, it } from "vitest";

function parseJsonc(raw: string): Record<string, unknown> {
  return vm.runInNewContext(`(${raw})`) as Record<string, unknown>;
}

describe("wrangler.jsonc zero-cost deployment contract", () => {
  const wranglerPath = path.resolve(process.cwd(), "wrangler.jsonc");
  const raw = fs.readFileSync(wranglerPath, "utf8");
  const config = parseJsonc(raw);

  it("declares main worker entrypoint and forbids paid containers configuration", () => {
    expect(config.name).toBe("atlas-logistics");
    expect(config.main).toBe("./cloudflare/worker.ts");
    expect(fs.existsSync(path.resolve(process.cwd(), String(config.main)))).toBe(true);
    expect(config).not.toHaveProperty("containers");
  });

  it("enables Workers logs and distributed traces", () => {
    const observability = config.observability as
      | { enabled?: boolean; traces?: { enabled?: boolean } }
      | undefined;
    expect(observability?.enabled).toBe(true);
    expect(observability?.traces?.enabled).toBe(true);
  });

  it("binds static assets as ASSETS with SPA fallback and run_worker_first carve-outs", () => {
    const assets = config.assets as {
      directory?: string;
      binding?: string;
      not_found_handling?: string;
      run_worker_first?: string[];
    };
    expect(assets.directory).toBe("./packages/frontend/dist");
    expect(assets.binding).toBe("ASSETS");
    expect(assets.not_found_handling).toBe("single-page-application");
    expect(assets.run_worker_first).toEqual([
      "/api/*",
      "/ws/*",
      "/health",
      "/healthz",
      "/ready",
      "/readyz",
    ]);
  });

  it("documents or binds ATLAS_BACKEND vpc_services without placeholder UUIDs in active config", () => {
    expect(raw).toContain("ATLAS_BACKEND");
    expect(raw).toContain("vpc_services");
    if (Array.isArray(config.vpc_services)) {
      for (const svc of config.vpc_services as Array<{ binding?: string; service_id?: string }>) {
        expect(svc.binding).toBe("ATLAS_BACKEND");
        expect(svc.service_id).toMatch(
          /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
        );
      }
    }
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm exec vitest run tests/wrangler-config-contract.test.ts`
Expected: FAIL (`config.main` is `undefined`, `observability` is `undefined`, `assets.binding` is `undefined`).

- [ ] **Step 3: Update `wrangler.jsonc`**

Update [`wrangler.jsonc`](../../../wrangler.jsonc) with:
- `"name": "atlas-logistics"`
- `"main": "./cloudflare/worker.ts"`
- `"compatibility_date": "2026-12-21"`
- `"observability": { "enabled": true, "traces": { "enabled": true } }`
- `"assets": { "directory": "./packages/frontend/dist", "binding": "ASSETS", "not_found_handling": "single-page-application", "run_worker_first": ["/api/*", "/ws/*", "/health", "/healthz", "/ready", "/readyz"] }`
- Commented `"vpc_services"` template block (`"binding": "ATLAS_BACKEND"`, `"service_id": "<VPC_SERVICE_ID>"`, `"remote": true`) instructing the operator to uncomment and insert the UUID returned by `pnpm dlx wrangler@4.176.0 vpc service create` in Phase 0/2.

- [ ] **Step 4: Run contract tests**

Run: `pnpm exec vitest run tests/wrangler-config-contract.test.ts tests/cloudflare-worker-proxy.test.ts`
Expected: PASS (`11 passed`).

- [ ] **Step 5: Commit Task 2**

```bash
git add wrangler.jsonc tests/wrangler-config-contract.test.ts
pnpm run audit:leaks:staged
git commit -m "chore(cloudflare): configure Worker assets binding, observability, and VPC routing"
```

---

### Task 3: Diátaxis Deployment Guide & Documentation Hub Index

**Files:**
- Modify: `docs/deployment/cloudflare-workers-spa.md`
- Modify: `docs/README.md`

**Interfaces:**
- Consumes: Final paths, bindings, `.env.local` variables, and rollout steps from Tasks 1–2 and Spec §6–§7.
- Produces: Complete How-To deployment guide in [`docs/deployment/cloudflare-workers-spa.md`](../../deployment/cloudflare-workers-spa.md) and Quadrant 2 index link in [`docs/README.md`](../../README.md).

- [ ] **Step 1: Update `docs/deployment/cloudflare-workers-spa.md`**

Expand [`docs/deployment/cloudflare-workers-spa.md`](../../deployment/cloudflare-workers-spa.md) while preserving the `npm EOVERRIDE` warning section:
1. Document the **Single-Origin Zero-Cost Architecture** (Mermaid `flowchart LR` with double-quoted labels: Browser -> Cloudflare Access -> Worker `atlas-logistics` -> `ASSETS` for `/*` and `ATLAS_BACKEND` Workers VPC Service -> `cloudflared` -> local Fastify `127.0.0.1:3001` + SQLite WAL).
2. Add **Phase 0: Cloudflare Tunnel & Workers VPC Provisioning (`$0.00`)** commands (`pnpm dlx wrangler@4.176.0 tunnel create atlas-sovereign`, `pnpm dlx wrangler@4.176.0 vpc service create atlas-backend --type http --tunnel-id <TUNNEL_ID> --ipv4 127.0.0.1 --http-port 3001`), required roles (`Connectivity Directory Admin` + `Connectivity Directory Bind`), and how to populate `vpc_services[0].service_id` in [`../../wrangler.jsonc`](../../../wrangler.jsonc).
3. Update the **Workers Builds settings** table so `VITE_API_URL` is unset/empty (same-origin fallback in [`packages/frontend/src/lib/api.ts`](../../../packages/frontend/src/lib/api.ts)) and `VITE_BASE_PATH` stays `/`.
4. Add **Local Workstation Configuration (`.env.local` & Tunnel Modes)**:
   - `DATABASE_URL=file:./data/dev.db`, `USE_REDIS_MOCK=true`, `TRUST_PROXY=loopback`, `CORS_ORIGIN=https://atlas-logistics.x-pallares1987.workers.dev,http://localhost:5173,http://localhost:3000`.
   - On-demand tunnel command (`pnpm dlx wrangler@4.176.0 tunnel run <TUNNEL_ID>`) vs persistent Windows service (`cloudflared service install <TUNNEL_TOKEN>`).
5. Update **Verification & Rollback** covering online `200`, same-origin session cookie, SSE `/api/events` + WebSocket `/ws/notifications` check, offline `503 SOVEREIGN_ORIGIN_OFFLINE`, and 1-commit rollback.

- [ ] **Step 2: Index `cloudflare-workers-spa.md` in `docs/README.md`**

In [`docs/README.md`](../../README.md) under `### 2. 🛠️ How-To Guides & Runbooks (*Task- & Problem-Oriented*)`, add a bullet titled `**Cloudflare Workers SPA & Sovereign VPC Backend Guide**` linking to `deployment/cloudflare-workers-spa.md` with description: `Zero-cost single-origin deployment behind Cloudflare Access combining Workers Static Assets, Workers VPC, and an outbound Cloudflare Tunnel to the workstation Fastify/SQLite backend.`

- [ ] **Step 3: Run documentation, link, naming, and leak guardrails**

Run: `pnpm run audit:links && pnpm run audit:legacy-docs && pnpm run audit:naming && pnpm run audit:leaks`
Expected: PASS (exit code `0` across all four repository audits).

- [ ] **Step 4: Commit Task 3**

```bash
git add docs/deployment/cloudflare-workers-spa.md docs/README.md
pnpm run audit:leaks:staged
git commit -m "docs(deployment): document zero-cost Workers VPC and Cloudflare Tunnel backend setup"
```
