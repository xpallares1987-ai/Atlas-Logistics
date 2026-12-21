/**
 * @file cloudflare-worker-proxy.test.ts
 * @description Unit tests for the zero-cost Cloudflare Worker edge proxy (Static Assets + Tailscale Funnel origin with mandatory X-Atlas-Origin-Secret).
 * @module @atlas/tests/cloudflare-worker-proxy
 * @see {@link docs/deployment/cloudflare-workers-spa.md}
 */

import { describe, expect, it, vi } from "vitest";
import worker, {
  ORIGIN_SECRET_HEADER,
  buildBackendForwardedRequest,
  handleWorkerFetch,
  isBackendProxyPath,
  parseOriginBaseUrl,
  type AtlasWorkerEnv,
} from "../cloudflare/worker.js";

const TEST_FUNNEL_ORIGIN = "https://node-01.tailnet-example.ts.net";
const TEST_ORIGIN_SECRET =
  "worker-to-origin-shared-secret-minimum-32-chars-2026";

describe("cloudflare/worker edge proxy (Tailscale Funnel + Origin Secret)", () => {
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

  it("validates ORIGIN_BASE_URL strictly: requires HTTPS (or loopback HTTP for local dev) and strips path suffixes", () => {
    expect(parseOriginBaseUrl(TEST_FUNNEL_ORIGIN)?.origin).toBe(
      TEST_FUNNEL_ORIGIN,
    );
    expect(parseOriginBaseUrl(`${TEST_FUNNEL_ORIGIN}/api/`)?.origin).toBe(
      TEST_FUNNEL_ORIGIN,
    );
    expect(parseOriginBaseUrl("http://127.0.0.1:3001")?.origin).toBe(
      "http://127.0.0.1:3001",
    );
    expect(parseOriginBaseUrl("http://localhost:3001")?.origin).toBe(
      "http://localhost:3001",
    );

    // Rejects cleartext non-loopback HTTP so X-Atlas-Origin-Secret never travels unencrypted
    expect(
      parseOriginBaseUrl("http://node-01.tailnet-example.ts.net"),
    ).toBeNull();
    // Rejects embedded credentials and malformed URLs
    expect(
      parseOriginBaseUrl("https://user:pass@node-01.tailnet-example.ts.net"),
    ).toBeNull();
    expect(parseOriginBaseUrl("")).toBeNull();
    expect(parseOriginBaseUrl("not-a-url")).toBeNull();
  });

  it("delegates SPA and static asset requests to env.ASSETS without calling upstream fetch", async () => {
    const assetsFetch = vi.fn(
      async () => new Response("<html>SPA</html>", { status: 200 }),
    );
    const upstreamFetch = vi.fn();
    const env: AtlasWorkerEnv = {
      ASSETS: { fetch: assetsFetch },
      ORIGIN_BASE_URL: TEST_FUNNEL_ORIGIN,
      ATLAS_ORIGIN_SECRET: TEST_ORIGIN_SECRET,
    };

    const req = new Request(
      "https://atlas-logistics.x-pallares1987.workers.dev/apiary?tab=1",
    );
    const res = await handleWorkerFetch(req, env, upstreamFetch);

    expect(res.status).toBe(200);
    expect(await res.text()).toBe("<html>SPA</html>");
    expect(assetsFetch).toHaveBeenCalledTimes(1);
    expect(upstreamFetch).not.toHaveBeenCalled();
  });

  it("strips attacker origin-secret/client-ip headers, injects Worker secret, and normalizes proxy headers", () => {
    const originBase = parseOriginBaseUrl(TEST_FUNNEL_ORIGIN)!;
    const withCfIp = buildBackendForwardedRequest(
      new Request(
        "https://atlas-logistics.x-pallares1987.workers.dev/api/health?probe=1",
        {
          headers: {
            Host: "atlas-logistics.x-pallares1987.workers.dev",
            "CF-Connecting-IP": "198.51.100.42",
            "X-Forwarded-For": "10.0.0.1, 203.0.113.9",
            "x-atlas-origin-secret": "attacker-forged-secret",
            "x-atlas-client-ip": "1.2.3.4",
            "x-atlas-forwarded-host": "evil.example",
          },
        },
      ),
      originBase,
      TEST_ORIGIN_SECRET,
    );

    expect(withCfIp.url).toBe(`${TEST_FUNNEL_ORIGIN}/api/health?probe=1`);
    expect(withCfIp.redirect).toBe("manual");
    expect(withCfIp.headers.get(ORIGIN_SECRET_HEADER)).toBe(TEST_ORIGIN_SECRET);
    expect(withCfIp.headers.get("host")).toBeNull();
    expect(withCfIp.headers.get("x-forwarded-for")).toBe("198.51.100.42");
    expect(withCfIp.headers.get("x-atlas-client-ip")).toBe("198.51.100.42");
    expect(withCfIp.headers.get("x-forwarded-proto")).toBe("https");
    expect(withCfIp.headers.get("x-forwarded-host")).toBe(
      "atlas-logistics.x-pallares1987.workers.dev",
    );
    expect(withCfIp.headers.get("x-atlas-forwarded-host")).toBe(
      "atlas-logistics.x-pallares1987.workers.dev",
    );

    const withoutCfIp = buildBackendForwardedRequest(
      new Request(
        "https://atlas-logistics.x-pallares1987.workers.dev/api/health",
        {
          headers: {
            "CF-Connecting-IP": "   ",
            "X-Forwarded-For": "203.0.113.99",
            "X-Atlas-Client-Ip": "203.0.113.99",
          },
        },
      ),
      originBase,
      TEST_ORIGIN_SECRET,
    );
    expect(withoutCfIp.headers.get("x-forwarded-for")).toBeNull();
    expect(withoutCfIp.headers.get("x-atlas-client-ip")).toBeNull();
  });

  it("preserves POST JSON body and E2EE/session headers when forwarding to Funnel origin", async () => {
    let capturedRequest: Request | undefined;
    const upstreamFetch = vi.fn(async (input: RequestInfo | URL) => {
      capturedRequest = input as Request;
      return Response.json({ ok: true }, { status: 200 });
    });
    const env: AtlasWorkerEnv = {
      ASSETS: { fetch: vi.fn() },
      ORIGIN_BASE_URL: TEST_FUNNEL_ORIGIN,
      ATLAS_ORIGIN_SECRET: TEST_ORIGIN_SECRET,
    };

    const payload = JSON.stringify({
      encrypted: "envelope_v1",
      ciphertext: "abc123",
    });
    const req = new Request(
      "https://atlas-logistics.x-pallares1987.workers.dev/api/auth/login",
      {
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
      },
    );

    const res = await handleWorkerFetch(req, env, upstreamFetch);
    expect(res.status).toBe(200);
    expect(capturedRequest).toBeDefined();
    expect(capturedRequest!.url).toBe(`${TEST_FUNNEL_ORIGIN}/api/auth/login`);
    expect(capturedRequest!.method).toBe("POST");
    expect(capturedRequest!.headers.get("content-type")).toBe(
      "application/json",
    );
    expect(capturedRequest!.headers.get("cookie")).toBe("auth_session=tok_123");
    expect(capturedRequest!.headers.get("origin")).toBe(
      "https://atlas-logistics.x-pallares1987.workers.dev",
    );
    expect(capturedRequest!.headers.get("x-atlas-encrypted-payload")).toBe(
      "true",
    );
    expect(capturedRequest!.headers.get("x-station-context")).toBe("ESBCN");
    expect(capturedRequest!.headers.get("x-forwarded-for")).toBe(
      "198.51.100.7",
    );
    expect(capturedRequest!.headers.get(ORIGIN_SECRET_HEADER)).toBe(
      TEST_ORIGIN_SECRET,
    );
    expect(await capturedRequest!.text()).toBe(payload);
  });

  it("forwards WebSocket upgrade requests on /ws/notifications with ticket query and origin secret intact", async () => {
    let capturedRequest: Request | undefined;
    const upstreamFetch = vi.fn(async (input: RequestInfo | URL) => {
      capturedRequest = input as Request;
      return new Response(null, { status: 200 });
    });
    const env: AtlasWorkerEnv = {
      ASSETS: { fetch: vi.fn() },
      ORIGIN_BASE_URL: TEST_FUNNEL_ORIGIN,
      ATLAS_ORIGIN_SECRET: TEST_ORIGIN_SECRET,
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

    await handleWorkerFetch(req, env, upstreamFetch);
    expect(capturedRequest).toBeDefined();
    expect(capturedRequest!.url).toBe(
      `${TEST_FUNNEL_ORIGIN}/ws/notifications?ticket=tkt_99`,
    );
    expect(capturedRequest!.method).toBe("GET");
    expect(capturedRequest!.body).toBeNull();
    expect(capturedRequest!.headers.get("upgrade")).toBe("websocket");
    expect(capturedRequest!.headers.get("connection")).toBe("Upgrade");
    expect(capturedRequest!.headers.get("sec-websocket-key")).toBe(
      "dGhlIHNhbXBsZSBub25jZQ==",
    );
    expect(capturedRequest!.headers.get(ORIGIN_SECRET_HEADER)).toBe(
      TEST_ORIGIN_SECRET,
    );
  });

  it("fails closed with 503 SOVEREIGN_ORIGIN_UNCONFIGURED when ORIGIN_BASE_URL or ATLAS_ORIGIN_SECRET is missing or non-HTTPS", async () => {
    for (const partialEnv of [
      { ASSETS: { fetch: vi.fn() } },
      { ASSETS: { fetch: vi.fn() }, ORIGIN_BASE_URL: TEST_FUNNEL_ORIGIN },
      { ASSETS: { fetch: vi.fn() }, ATLAS_ORIGIN_SECRET: TEST_ORIGIN_SECRET },
      {
        ASSETS: { fetch: vi.fn() },
        ORIGIN_BASE_URL: "http://node-01.tailnet-example.ts.net",
        ATLAS_ORIGIN_SECRET: TEST_ORIGIN_SECRET,
      },
    ] satisfies AtlasWorkerEnv[]) {
      const res = await worker.fetch(
        new Request(
          "https://atlas-logistics.x-pallares1987.workers.dev/api/health",
        ),
        partialEnv,
      );
      expect(res.status).toBe(503);
      expect(res.headers.get("cache-control")).toBe("no-store");
      expect(await res.json()).toEqual({
        statusCode: 503,
        error: "Service Unavailable",
        code: "SOVEREIGN_ORIGIN_UNCONFIGURED",
        message:
          "Sovereign Funnel origin (ORIGIN_BASE_URL and ATLAS_ORIGIN_SECRET) is not configured.",
      });
    }
  });

  it("returns sanitized 503 SOVEREIGN_ORIGIN_OFFLINE on network failure or Funnel plain-text 502/504 without leaking secrets", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const env: AtlasWorkerEnv = {
      ASSETS: { fetch: vi.fn() },
      ORIGIN_BASE_URL: TEST_FUNNEL_ORIGIN,
      ATLAS_ORIGIN_SECRET: TEST_ORIGIN_SECRET,
    };

    // Case A: Funnel / workstation unreachable (fetch rejects)
    const resThrown = await handleWorkerFetch(
      new Request(
        "https://atlas-logistics.x-pallares1987.workers.dev/api/shipments?ticket=secret_jwt_123",
      ),
      env,
      vi.fn(async () => {
        throw new Error(
          `connect ECONNREFUSED ${TEST_FUNNEL_ORIGIN} secret=${TEST_ORIGIN_SECRET}`,
        );
      }),
    );

    expect(resThrown.status).toBe(503);
    expect(resThrown.headers.get("cache-control")).toBe("no-store");
    const thrownBody = await resThrown.json();
    expect(thrownBody).toEqual({
      statusCode: 503,
      error: "Service Unavailable",
      code: "SOVEREIGN_ORIGIN_OFFLINE",
      message: "Sovereign local backend is currently offline.",
    });

    expect(errorSpy).toHaveBeenCalledTimes(1);
    const loggedRaw = String(errorSpy.mock.calls[0]?.[0] ?? "");
    expect(loggedRaw).not.toContain("secret_jwt_123");
    expect(loggedRaw).not.toContain(TEST_ORIGIN_SECRET);
    expect(loggedRaw).not.toContain("tailnet-example.ts.net");
    expect(JSON.parse(loggedRaw)).toMatchObject({
      event: "funnel_upstream_unreachable",
      method: "GET",
      path: "/api/shipments",
      errorName: "Error",
    });

    // Case B: tailscaled running while Fastify :3001 is stopped (Funnel returns plain-text 502 Bad Gateway)
    const res502 = await handleWorkerFetch(
      new Request(
        "https://atlas-logistics.x-pallares1987.workers.dev/api/health",
      ),
      env,
      vi.fn(
        async () =>
          new Response("502 Bad Gateway", {
            status: 502,
            headers: { "Content-Type": "text/plain; charset=utf-8" },
          }),
      ),
    );
    expect(res502.status).toBe(503);
    expect(res502.headers.get("cache-control")).toBe("no-store");
    expect(await res502.json()).toEqual({
      statusCode: 503,
      error: "Service Unavailable",
      code: "SOVEREIGN_ORIGIN_OFFLINE",
      message: "Sovereign local backend is currently offline.",
    });

    errorSpy.mockRestore();
  });
});
