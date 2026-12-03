/**
 * @file route-auth-coverage.test.ts
 * @description Deny-by-default guard: every registered route must reject anonymous
 * requests with 401, unless its path is on the explicit, reviewed public list below.
 * Adding a public route means adding it here, so it shows up in code review.
 */

import { describe, it, expect, beforeAll } from "vitest";
import type { RouteOptions } from "fastify";
import app from "../../src/app.js";
import { requiresGlobalApiAuth } from "../../src/middleware/public-routes.js";

/**
 * Reviewed public route patterns (Fastify route syntax). Each must authenticate
 * by other means (signature, API key, magic token) or expose only public data.
 */
const REVIEWED_PUBLIC_ROUTES: ReadonlySet<string> = new Set([
  // Health, probes and static assets
  "/health",
  "/healthz",
  "/readyz",
  "/ready",
  "/api/health",
  "/api/healthz",
  "/api/readyz",
  "/favicon.ico",
  "/favicon.png",
  "/metrics", // production: bearer METRICS_TOKEN required (metrics-access.ts)
  // Login, registration, MFA and passkey ceremonies
  "/api/auth/*",
  // Signed carrier webhooks
  "/api/edi/inbound", // signed webhook (x-edi-timestamp + x-edi-signature, ADR 0073) or session
  "/api/dcsa/v3/events", // DCSA HMAC signature enforced in the route
  "/api/tracking/webhook/ais", // x-api-key enforced in the route
  // Public tracking and document verification
  "/api/tracking/:ref",
  "/api/documents/verify/*",
  "/api/ai/status",
  "/api/ai/config-status",
  // Vendor portal: magic-token auth in each route; token issuance requires a session
  "/api/portal/vendor/*",
  // Real-time: /api/events, /api/dashboard/live and the notifications sockets are
  // NOT listed: the global hook authenticates them (ticket or session, ADR 0074).
  "/api/warehouse/ws/*",
  "/ws/*",
  // Swagger UI (disabled in production unless ENABLE_API_DOCS=true)
  "/docs",
  "/docs/*",
]);

function isReviewedPublic(routePath: string): boolean {
  if (REVIEWED_PUBLIC_ROUTES.has(routePath)) return true;
  for (const pattern of REVIEWED_PUBLIC_ROUTES) {
    if (pattern.endsWith("/*")) {
      const prefix = pattern.slice(0, -2);
      if (routePath === prefix || routePath.startsWith(`${prefix}/`)) {
        return true;
      }
    }
  }
  return false;
}

function concreteUrl(routePath: string): string {
  return routePath
    .replace(/:[A-Za-z0-9_]+(\([^)]*\))?/g, "test-id")
    .replace(/\*/g, "x");
}

interface CollectedRoute {
  method: string;
  url: string;
}

const collected: CollectedRoute[] = [];

describe("Route authentication coverage (deny by default)", () => {
  beforeAll(async () => {
    app.addHook("onRoute", (route: RouteOptions) => {
      const methods = Array.isArray(route.method)
        ? route.method
        : [route.method];
      for (const method of methods) {
        if (method === "HEAD" || method === "OPTIONS") continue;
        collected.push({ method, url: route.url });
      }
    });
    await app.ready();
  }, 120_000);

  it("collects the application's routes", () => {
    expect(collected.length).toBeGreaterThan(500);
  });

  it("every route outside the reviewed public list requires authentication", () => {
    const unreviewedPublic = collected
      .filter((r) => !requiresGlobalApiAuth(concreteUrl(r.url)))
      .filter((r) => !isReviewedPublic(r.url))
      .map((r) => `${r.method} ${r.url}`);

    expect(unreviewedPublic).toEqual([]);
  });

  it("anonymous requests to protected routes are rejected with 401", async () => {
    const leaks: string[] = [];
    for (const route of collected) {
      const url = concreteUrl(route.url);
      if (!requiresGlobalApiAuth(url)) continue;
      const response = await app.inject({
        method: route.method as "GET",
        url,
        ...(route.method === "GET" || route.method === "DELETE"
          ? {}
          : { payload: {} }),
      });
      if (response.statusCode !== 401) {
        leaks.push(`${route.method} ${route.url} -> ${response.statusCode}`);
      }
    }
    expect(leaks).toEqual([]);
  }, 120_000);

  it("previously exposed routes now require authentication", async () => {
    const formerlyPublic: Array<[string, string]> = [
      ["POST", "/api/sync/pull"],
      ["POST", "/api/sync/push"],
      ["GET", "/api/quotes/q-1/pdf"],
      ["GET", "/api/financial/iso20022/transmissions/t-1/xml"],
      ["POST", "/api/dcsa/v3/events/ingest"],
    ];
    for (const [method, url] of formerlyPublic) {
      const response = await app.inject({
        method: method as "GET",
        url,
        ...(method === "POST" ? { payload: {} } : {}),
      });
      expect(response.statusCode, `${method} ${url}`).toBe(401);
    }
  });

  it("anonymous vendor token issuance and unsigned EDI are rejected", async () => {
    const tokens = await app.inject({
      method: "POST",
      url: "/api/portal/vendor/tokens",
      payload: { poId: "po-x", companyId: "c-x" },
    });
    expect(tokens.statusCode).toBe(401);

    const edi = await app.inject({
      method: "POST",
      url: "/api/edi/inbound",
      payload: { rawPayload: "UNA:+.? 'UNB+UNOC:3+X+Y'" },
    });
    expect(edi.statusCode).toBe(401);
  });
});
