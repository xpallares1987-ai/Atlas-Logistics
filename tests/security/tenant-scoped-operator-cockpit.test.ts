/**
 * @file tenant-scoped-operator-cockpit.test.ts
 * @description Proves the operator's cockpit (control tower, port congestion
 * operations, Teams and Telegram notification channels, marine telemetry
 * feeds) refuses tenant-bound callers, while public port data and static
 * templates stay readable and operator staff keep access.
 * @see {@link docs/adr/0076-central-tenant-isolation-guard.md}
 */

import { beforeAll, describe, expect, it } from "vitest";
import jwt from "jsonwebtoken";

if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32) {
  process.env.JWT_SECRET = "atlas-tenant-guard-test-jwt-secret-32chars-min";
}

import app from "../../src/app.js";
import { getJWTConfig } from "../../src/config/jwt.js";

const auth = (companyId: string) =>
  `Bearer ${jwt.sign(
    { id: `test_tenant_cockpit_${companyId}`, role: "OPERATIONS", companyId },
    getJWTConfig().secret,
    { expiresIn: "1h" },
  )}`;

const foreignAuth = auth("test_tenant_cockpit_foreign");
const operatorStaffAuth = auth("c-1");

beforeAll(async () => {
  await app.ready();
}, 60_000);

async function call(
  method: "GET" | "POST",
  url: string,
  authorization: string,
) {
  return app.inject({
    method,
    url,
    headers: { authorization },
    ...(method === "POST" ? { payload: {} } : {}),
  });
}

describe("Operator cockpit refuses tenant-bound callers", () => {
  for (const [method, url] of [
    ["GET", "/api/control-tower/kpis"],
    ["GET", "/api/control-tower/incidents"],
    ["GET", "/api/port-congestion/collisions"],
    ["GET", "/api/port-congestion/drayage"],
    ["GET", "/api/port-congestion/dd-notices"],
    ["GET", "/api/notifications/teams/audit-log"],
    ["GET", "/api/notifications/telegram/orders"],
    ["POST", "/api/marine-telemetry/ingest"],
  ] as const) {
    it(`refuses ${method} ${url} to another company's staff`, async () => {
      const res = await call(method, url, foreignAuth);
      expect(res.statusCode).toBe(403);
      expect(res.json().code).toBe("TENANT_ACCESS_DENIED");
    });
  }

  for (const url of [
    "/api/control-tower/kpis",
    "/api/port-congestion/dd-notices",
    "/api/notifications/teams/audit-log",
  ]) {
    it(`serves ${url} to operator staff`, async () => {
      const res = await call("GET", url, operatorStaffAuth);
      expect(res.statusCode).toBe(200);
    });
  }
});

describe("Public port data and static templates stay readable", () => {
  for (const url of [
    "/api/port-congestion/hubs",
    "/api/port-congestion/vessels",
    "/api/notifications/teams/templates",
    "/api/marine-telemetry/fleet/status",
  ]) {
    it(`serves ${url} to another company's staff`, async () => {
      const res = await call("GET", url, foreignAuth);
      expect(res.statusCode).toBe(200);
    });
  }
});
