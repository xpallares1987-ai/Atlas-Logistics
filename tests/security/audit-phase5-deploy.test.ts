/**
 * @file audit-phase5-deploy.test.ts
 * @description Regression tests for phase 5 of the 2026-12-08 audit: health probes are never
 * redirected to HTTPS (the production healthcheck failed on a 308), the public /health answers
 * only up/down in production, and production never falls back to the in-memory Redis mock.
 * @module @atlas/tests/security/audit-phase5-deploy
 */

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import Fastify from "fastify";
import app from "../../src/app.js";
import {
  enforceHTTPS,
  isHealthProbePath,
} from "../../src/config/security-headers.js";
import { shouldUseRedisMock } from "../../src/config/redis.js";

describe("HTTPS enforcement (M2)", () => {
  const server = Fastify();

  beforeAll(async () => {
    enforceHTTPS(server, true);
    server.get("/health", async () => ({ status: "healthy" }));
    server.get("/api/ping", async () => ({ ok: true }));
    await server.ready();
  });

  afterAll(async () => {
    await server.close();
  });

  it("lets plain-HTTP health probes through", async () => {
    expect(isHealthProbePath("/healthz?verbose=1")).toBe(true);
    const res = await server.inject({ method: "GET", url: "/health" });
    expect(res.statusCode).toBe(200);
  });

  it("still redirects application traffic to HTTPS", async () => {
    const res = await server.inject({ method: "GET", url: "/api/ping" });
    expect(res.statusCode).toBe(308);
  });
});

describe("public /health in production (L5)", () => {
  beforeAll(async () => {
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
  });

  it("fails closed on /health and /api/health without X-Atlas-Origin-Secret and answers only up/down when authenticated by the Worker", async () => {
    const previousEnv = process.env.NODE_ENV;
    const previousSecret = process.env.ATLAS_ORIGIN_SECRET;
    const testSecret = "phase5-worker-origin-secret-minimum-32-characters";
    process.env.NODE_ENV = "production";
    try {
      delete process.env.ATLAS_ORIGIN_SECRET;
      const unconfigured = await app.inject({ method: "GET", url: "/health" });
      expect(unconfigured.statusCode).toBe(503);

      process.env.ATLAS_ORIGIN_SECRET = testSecret;
      const directBypass = await app.inject({
        method: "GET",
        url: "/api/health",
      });
      expect(directBypass.statusCode).toBe(403);

      const res = await app.inject({
        method: "GET",
        url: "/health",
        headers: { "x-atlas-origin-secret": testSecret },
      });
      expect(res.statusCode).toBe(200);
      const body = res.json();
      expect(Object.keys(body).sort()).toEqual([
        "checks",
        "status",
        "timestamp",
      ]);
      expect(JSON.stringify(body)).not.toMatch(/sizeMB|memory|loadAvg|env/);
    } finally {
      process.env.NODE_ENV = previousEnv;
      if (previousSecret === undefined) {
        delete process.env.ATLAS_ORIGIN_SECRET;
      } else {
        process.env.ATLAS_ORIGIN_SECRET = previousSecret;
      }
    }
  });
});

describe("Redis mock fallback (L4)", () => {
  it("is never chosen silently in production", () => {
    expect(shouldUseRedisMock({ NODE_ENV: "production" })).toBe(false);
    expect(shouldUseRedisMock({ NODE_ENV: "development" })).toBe(true);
    expect(
      shouldUseRedisMock({ NODE_ENV: "development", REDIS_URL: "redis://r" }),
    ).toBe(false);
    expect(
      shouldUseRedisMock({ NODE_ENV: "production", USE_REDIS_MOCK: "true" }),
    ).toBe(true);
  });
});
