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
    const assetsFetch = vi.fn(
      async () => new Response("<html>SPA</html>", { status: 200 }),
    );
    const backendFetch = vi.fn();
    const env: AtlasWorkerEnv = {
      ASSETS: { fetch: assetsFetch },
      ATLAS_BACKEND: { fetch: backendFetch },
    };

    const req = new Request(
      "https://atlas-logistics.x-pallares1987.workers.dev/apiary?tab=1",
    );
    const res = await worker.fetch(req, env);

    expect(res.status).toBe(200);
    expect(await res.text()).toBe("<html>SPA</html>");
    expect(assetsFetch).toHaveBeenCalledTimes(1);
    expect(backendFetch).not.toHaveBeenCalled();
  });

  it("overwrites spoofed X-Forwarded-For with CF-Connecting-IP and strips it when CF-Connecting-IP is absent", () => {
    const withCfIp = buildBackendForwardedRequest(
      new Request(
        "https://atlas-logistics.x-pallares1987.workers.dev/api/health",
        {
          headers: {
            "CF-Connecting-IP": "198.51.100.42",
            "X-Forwarded-For": "10.0.0.1, 203.0.113.9",
          },
        },
      ),
    );
    expect(withCfIp.url).toBe(
      "http://atlas-logistics.x-pallares1987.workers.dev/api/health",
    );
    expect(withCfIp.redirect).toBe("manual");
    expect(withCfIp.headers.get("x-forwarded-for")).toBe("198.51.100.42");
    expect(withCfIp.headers.get("x-forwarded-proto")).toBe("https");
    expect(withCfIp.headers.get("x-forwarded-host")).toBe(
      "atlas-logistics.x-pallares1987.workers.dev",
    );

    const withoutCfIp = buildBackendForwardedRequest(
      new Request(
        "https://atlas-logistics.x-pallares1987.workers.dev/api/health",
        {
          headers: {
            "X-Forwarded-For": "203.0.113.99",
          },
        },
      ),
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

    const res = await worker.fetch(req, env);
    expect(res.status).toBe(200);
    expect(capturedRequest).toBeDefined();
    expect(capturedRequest!.method).toBe("POST");
    expect(capturedRequest!.headers.get("cookie")).toBe("auth_session=tok_123");
    expect(capturedRequest!.headers.get("origin")).toBe(
      "https://atlas-logistics.x-pallares1987.workers.dev",
    );
    expect(capturedRequest!.headers.get("x-atlas-encrypted-payload")).toBe(
      "true",
    );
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
    expect(new URL(capturedRequest!.url).searchParams.get("ticket")).toBe(
      "tkt_99",
    );
    expect(capturedRequest!.headers.get("upgrade")).toBe("websocket");
    expect(capturedRequest!.headers.get("sec-websocket-key")).toBe(
      "dGhlIHNhbXBsZSBub25jZQ==",
    );
  });

  it("returns 503 SOVEREIGN_ORIGIN_UNCONFIGURED with no-store when ATLAS_BACKEND binding is absent", async () => {
    const env: AtlasWorkerEnv = {
      ASSETS: { fetch: vi.fn() },
    };

    const res = await worker.fetch(
      new Request(
        "https://atlas-logistics.x-pallares1987.workers.dev/api/health",
      ),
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
          throw new Error(
            "vpc connection_refused tunnel=f70ff985-a4ef-4643-bbbc-4a0ed4fc8415 host=127.0.0.1:3001",
          );
        }),
      },
    };

    const res = await worker.fetch(
      new Request(
        "https://atlas-logistics.x-pallares1987.workers.dev/api/shipments?ticket=secret_jwt_123",
      ),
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

    expect(errorSpy).toHaveBeenCalledTimes(1);
    const loggedRaw = String(errorSpy.mock.calls[0]?.[0] ?? "");
    expect(loggedRaw).not.toContain("secret_jwt_123");
    expect(loggedRaw).not.toContain("f70ff985-a4ef-4643-bbbc-4a0ed4fc8415");
    expect(loggedRaw).toContain("[UUID]");
    const loggedJson = JSON.parse(loggedRaw) as Record<string, unknown>;
    expect(loggedJson).toMatchObject({
      event: "vpc_upstream_unreachable",
      method: "GET",
      path: "/api/shipments",
      errorName: "Error",
    });
    errorSpy.mockRestore();
  });
});
