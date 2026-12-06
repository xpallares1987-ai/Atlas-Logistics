/**
 * @file trust-proxy-rate-limit.test.ts
 * @description Unit and integration tests for opt-in `TRUST_PROXY` parsing, Fastify `request.ip`
 * resolution behind Tailscale Funnel (`127.0.0.1` proxy), and `@fastify/rate-limit` allowList removal.
 * @module @atlas/tests/trust-proxy-rate-limit
 * @see {@link docs/deployment/DEPLOYMENT.md}
 */

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import Fastify from "fastify";
import fastifyRateLimit from "@fastify/rate-limit";
import {
  buildRateLimitOptions,
  resolveTrustProxyConfig,
  validateEnv,
} from "../src/config/env.js";

const hoistedEnv = vi.hoisted(() => {
  const originalTrustProxy = process.env.TRUST_PROXY;
  process.env.TRUST_PROXY = "loopback";
  return { originalTrustProxy };
});

import app from "../src/app.js";

describe("T-117: TRUST_PROXY resolution and Tailscale Funnel rate-limit hardening", () => {
  let observedAppRequestIp: string | undefined;

  beforeAll(async () => {
    app.addHook("onRequest", async (req) => {
      observedAppRequestIp = req.ip;
    });
    await app.ready();
  }, 30000);

  afterAll(async () => {
    if (hoistedEnv.originalTrustProxy === undefined) {
      delete process.env.TRUST_PROXY;
    } else {
      process.env.TRUST_PROXY = hoistedEnv.originalTrustProxy;
    }
    await app.close();
  });

  it("parses TRUST_PROXY values safely and fails closed on disabled or bare hop-count inputs", () => {
    expect(resolveTrustProxyConfig(undefined)).toBe(false);
    expect(resolveTrustProxyConfig("")).toBe(false);
    expect(resolveTrustProxyConfig("   ")).toBe(false);
    expect(resolveTrustProxyConfig("false")).toBe(false);
    expect(resolveTrustProxyConfig("0")).toBe(false);
    expect(resolveTrustProxyConfig("off")).toBe(false);
    expect(resolveTrustProxyConfig("1")).toBe(false);
    expect(resolveTrustProxyConfig("2")).toBe(false);

    expect(resolveTrustProxyConfig("true")).toBe(true);
    expect(resolveTrustProxyConfig("loopback")).toBe("loopback");
    expect(resolveTrustProxyConfig("127.0.0.1, ::1 , 10.0.0.0/8")).toBe(
      "127.0.0.1,::1,10.0.0.0/8",
    );
  });

  it("validates TRUST_PROXY in validateEnv and rejects bare positive integers", () => {
    const valid = validateEnv({
      NODE_ENV: "development",
      DATABASE_URL: "file:./data/dev.db",
      JWT_SECRET: "a-very-strong-development-jwt-secret-key-2026",
      TRUST_PROXY: "loopback",
    });
    expect(valid.TRUST_PROXY).toBe("loopback");

    expect(() =>
      validateEnv({
        NODE_ENV: "development",
        DATABASE_URL: "file:./data/dev.db",
        JWT_SECRET: "a-very-strong-development-jwt-secret-key-2026",
        TRUST_PROXY: "1",
      }),
    ).toThrow(/TRUST_PROXY/);
  });

  it("disables localhost rate-limit allowList whenever TRUST_PROXY is active", () => {
    const unproxied = buildRateLimitOptions({
      trustProxy: false,
      isTestEnvironment: false,
    });
    expect(unproxied.allowList).toEqual(["127.0.0.1", "::1"]);

    const loopbackProxy = buildRateLimitOptions({
      trustProxy: "loopback",
      isTestEnvironment: false,
    });
    expect(loopbackProxy.allowList).toBeUndefined();

    const wildcardProxy = buildRateLimitOptions({
      trustProxy: true,
      isTestEnvironment: true,
    });
    expect(wildcardProxy.allowList).toBeUndefined();
    expect(wildcardProxy.max).toBe(1000);
  });

  it("exempts unproxied 127.0.0.1 and ignores X-Forwarded-For when TRUST_PROXY is disabled", async () => {
    const trustProxy = resolveTrustProxyConfig(undefined);
    const localApp = Fastify({ trustProxy });
    await localApp.register(fastifyRateLimit, {
      ...buildRateLimitOptions({ trustProxy, isTestEnvironment: true }),
      max: 2,
    });
    localApp.get("/probe", async (req) => ({ ip: req.ip }));
    await localApp.ready();

    try {
      for (let i = 0; i < 3; i++) {
        const res = await localApp.inject({
          method: "GET",
          url: "/probe",
          remoteAddress: "127.0.0.1",
          headers: { "x-forwarded-for": "203.0.113.10" },
        });
        expect(res.statusCode).toBe(200);
        expect(res.json().ip).toBe("127.0.0.1");
      }
    } finally {
      await localApp.close();
    }
  });

  it("extracts client IP from X-Forwarded-For and enforces rate limits for Tailscale Funnel traffic", async () => {
    const trustProxy = resolveTrustProxyConfig("loopback");
    const proxyApp = Fastify({ trustProxy });
    await proxyApp.register(fastifyRateLimit, {
      ...buildRateLimitOptions({ trustProxy, isTestEnvironment: true }),
      max: 2,
    });
    proxyApp.get("/probe", async (req) => ({ ip: req.ip, ips: req.ips }));
    await proxyApp.ready();

    try {
      // Client A proxied by local tailscaled (127.0.0.1) is tracked under 203.0.113.10 and limited at max=2
      const a1 = await proxyApp.inject({
        method: "GET",
        url: "/probe",
        remoteAddress: "127.0.0.1",
        headers: { "x-forwarded-for": "203.0.113.10" },
      });
      const a2 = await proxyApp.inject({
        method: "GET",
        url: "/probe",
        remoteAddress: "127.0.0.1",
        headers: { "x-forwarded-for": "203.0.113.10" },
      });
      const a3 = await proxyApp.inject({
        method: "GET",
        url: "/probe",
        remoteAddress: "127.0.0.1",
        headers: { "x-forwarded-for": "203.0.113.10" },
      });
      expect(a1.statusCode).toBe(200);
      expect(a1.json().ip).toBe("203.0.113.10");
      expect(a2.statusCode).toBe(200);
      expect(a3.statusCode).toBe(429);

      // Client B spoofing an inner XFF hop gets its outer untrusted IP (198.51.100.77)
      const b1 = await proxyApp.inject({
        method: "GET",
        url: "/probe",
        remoteAddress: "127.0.0.1",
        headers: { "x-forwarded-for": "10.0.0.99, 198.51.100.77" },
      });
      expect(b1.statusCode).toBe(200);
      expect(b1.json().ip).toBe("198.51.100.77");

      // Direct loopback or spoofed loopback X-Forwarded-For is NO LONGER exempted when TRUST_PROXY is active
      for (let i = 0; i < 2; i++) {
        const res = await proxyApp.inject({
          method: "GET",
          url: "/probe",
          remoteAddress: "127.0.0.1",
          headers: { "x-forwarded-for": "127.0.0.1" },
        });
        expect(res.statusCode).toBe(200);
      }
      const loopbackLimited = await proxyApp.inject({
        method: "GET",
        url: "/probe",
        remoteAddress: "127.0.0.1",
      });
      expect(loopbackLimited.statusCode).toBe(429);
    } finally {
      await proxyApp.close();
    }
  });

  it("wires TRUST_PROXY=loopback into src/app.ts Fastify instance and applies rate-limit headers", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/health",
      remoteAddress: "127.0.0.1",
      headers: { "x-forwarded-for": "203.0.113.55" },
    });
    expect(res.statusCode).toBe(200);
    expect(observedAppRequestIp).toBe("203.0.113.55");
    expect(res.headers["x-ratelimit-limit"]).toBeDefined();
    expect(res.headers["x-ratelimit-remaining"]).toBeDefined();
  });
});
