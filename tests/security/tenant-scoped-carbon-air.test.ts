/**
 * @file tenant-scoped-carbon-air.test.ts
 * @description Proves GLEC carbon calculations and offset certificates only
 * reach a tenant-bound caller for its company's shipments, and that the
 * operator's unowned books (air waybills, external data governance) refuse
 * tenant-bound callers while reference data and calculators stay open.
 * @see {@link docs/adr/0076-central-tenant-isolation-guard.md}
 */

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import jwt from "jsonwebtoken";
import { randomBytes } from "node:crypto";
import { eq, inArray } from "drizzle-orm";

if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32) {
  process.env.JWT_SECRET = "atlas-tenant-guard-test-jwt-secret-32chars-min";
}

import app from "../../src/app.js";
import { db } from "../../src/db/index.js";
import {
  carbonCalculationLegs,
  carbonCalculations,
  companies,
  shipments,
} from "../../src/db/schema/index.js";
import { getJWTConfig } from "../../src/config/jwt.js";

const suffix = randomBytes(4).toString("hex");
const OWNER_CO = `test_tenant_co2_owner_${suffix}`;
const FOREIGN_CO = `test_tenant_co2_foreign_${suffix}`;
const shipmentId = `test_tenant_co2_shp_${suffix}`;
const calculationId = `test_tenant_co2_calc_${suffix}`;

const auth = (companyId: string) =>
  `Bearer ${jwt.sign(
    { id: `test_tenant_co2_${companyId}`, role: "OPERATIONS", companyId },
    getJWTConfig().secret,
    { expiresIn: "1h" },
  )}`;

const ownerAuth = auth(OWNER_CO);
const foreignAuth = auth(FOREIGN_CO);
const operatorStaffAuth = auth("c-1");

beforeAll(async () => {
  await app.ready();
  await db
    .insert(companies)
    .values([
      { id: OWNER_CO, name: "Tenant Carbon Owner Co" },
      { id: FOREIGN_CO, name: "Tenant Carbon Foreign Co" },
    ])
    .onConflictDoNothing();
  await db.insert(shipments).values({
    id: shipmentId,
    companyId: OWNER_CO,
    status: "IN_TRANSIT",
    origin: "ESBCN",
    destination: "DEHAM",
  });
  await db.insert(carbonCalculations).values({
    id: calculationId,
    entityType: "SHIPMENT",
    entityId: shipmentId,
    referenceCode: `SH-TG-${suffix}`,
    originCity: "Barcelona",
    destinationCity: "Hamburg",
    totalWeightKg: 1000,
    totalDistanceKm: 1800,
    totalTco2eWtw: 0.2,
    totalTco2eTtw: 0.15,
    totalTco2eWtt: 0.05,
    carbonIntensityGco2ePerTkm: 110,
    status: "CALCULATED",
  });
}, 60_000);

afterAll(async () => {
  await db
    .delete(carbonCalculationLegs)
    .where(eq(carbonCalculationLegs.calculationId, calculationId));
  await db
    .delete(carbonCalculations)
    .where(eq(carbonCalculations.entityId, shipmentId));
  await db.delete(shipments).where(eq(shipments.id, shipmentId));
  await db
    .delete(companies)
    .where(inArray(companies.id, [OWNER_CO, FOREIGN_CO]));
});

async function call(
  method: "GET" | "POST",
  url: string,
  authorization: string,
  payload?: object,
) {
  return app.inject({ method, url, headers: { authorization }, payload });
}

// ============================================================================
// 1. GLEC CARBON CALCULATIONS
// ============================================================================

describe("Carbon calculations scoped to the caller's company", () => {
  const listed = async (authorization: string) => {
    const res = await call("GET", "/api/carbon/calculations", authorization);
    expect(res.statusCode).toBe(200);
    return (res.json() as { id: string }[]).map((c) => c.id);
  };

  it("hides another company's calculations", async () => {
    expect(await listed(foreignAuth)).not.toContain(calculationId);
    const res = await call(
      "GET",
      `/api/carbon/calculations/${calculationId}`,
      foreignAuth,
    );
    expect(res.statusCode).toBe(404);
  });

  it("lists the owner's calculations and every one for operator staff", async () => {
    expect(await listed(ownerAuth)).toContain(calculationId);
    expect(await listed(operatorStaffAuth)).toContain(calculationId);
  });

  it("refuses to offset another company's calculation", async () => {
    const res = await call("POST", "/api/carbon/offset", foreignAuth, {
      calculationId,
      projectId: "any",
      beneficiaryName: "Foreign",
    });
    expect(res.statusCode).toBe(404);
  });

  it("refuses to file a calculation against another company's shipment", async () => {
    const res = await call("POST", "/api/carbon/calculate", foreignAuth, {
      entityType: "SHIPMENT",
      entityId: shipmentId,
      originCity: "Barcelona",
      destinationCity: "Hamburg",
      legs: [
        {
          legOrder: 1,
          originName: "Barcelona",
          destinationName: "Hamburg",
          mode: "ROAD",
          distanceKm: 1800,
          weightKg: 1000,
        },
      ],
    });
    expect(res.statusCode).toBe(404);
  });
});

// ============================================================================
// 2. OPERATOR-ONLY BOOKS
// ============================================================================

describe("Air waybills and data governance refuse tenant-bound callers", () => {
  for (const url of [
    "/api/air-cargo/awb",
    "/api/external-governance/sources",
    "/api/external-governance/records",
  ]) {
    it(`refuses ${url} to another company's staff`, async () => {
      const res = await call("GET", url, foreignAuth);
      expect(res.statusCode).toBe(403);
      expect(res.json().code).toBe("TENANT_ACCESS_DENIED");
    });

    it(`serves ${url} to operator staff`, async () => {
      expect((await call("GET", url, operatorStaffAuth)).statusCode).toBe(200);
    });
  }

  for (const url of [
    "/api/air-cargo/airports",
    "/api/air-cargo/dgr-registry",
    "/api/external-governance/unlocode/countries",
  ]) {
    it(`keeps reference data ${url} open`, async () => {
      expect((await call("GET", url, foreignAuth)).statusCode).toBe(200);
    });
  }
});
