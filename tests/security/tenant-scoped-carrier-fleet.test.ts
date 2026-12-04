/**
 * @file tenant-scoped-carrier-fleet.test.ts
 * @description Proves the operator's carrier channel (carrier integrations,
 * carrier telemetry feeds) and fleet compliance book (FuelEU, EU ETS) refuse
 * tenant-bound callers, while sailing schedules, the fuel catalogue and the
 * calculators stay open and operator staff keep access.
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
    { id: `test_tenant_fleet_${companyId}`, role: "OPERATIONS", companyId },
    getJWTConfig().secret,
    { expiresIn: "1h" },
  )}`;

const foreignAuth = auth("test_tenant_fleet_foreign");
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

describe("Carrier channel and fleet compliance refuse tenant-bound callers", () => {
  for (const [method, url] of [
    ["POST", "/api/carrier/bookings/dispatch"],
    ["POST", "/api/carrier/ebl/issue"],
    ["POST", "/api/carrier/webhooks/track-and-trace"],
    ["GET", "/api/scm/telemetry/feed"],
    ["POST", "/api/carrier/track-and-trace/ingress"],
    ["GET", "/api/fueleu/voyages"],
    ["GET", "/api/fueleu/accounts"],
    ["GET", "/api/fueleu/registry/accounts"],
  ] as const) {
    it(`refuses ${method} ${url} to another company's staff`, async () => {
      const res = await call(method, url, foreignAuth);
      expect(res.statusCode).toBe(403);
      expect(res.json().code).toBe("TENANT_ACCESS_DENIED");
    });
  }

  for (const url of ["/api/fueleu/voyages", "/api/scm/telemetry/feed"]) {
    it(`serves ${url} to operator staff`, async () => {
      expect((await call("GET", url, operatorStaffAuth)).statusCode).toBe(200);
    });
  }

  for (const url of [
    "/api/carrier/vessels",
    "/api/carrier/services",
    "/api/fueleu/fuels",
  ]) {
    it(`keeps ${url} readable`, async () => {
      expect((await call("GET", url, foreignAuth)).statusCode).toBe(200);
    });
  }
});
