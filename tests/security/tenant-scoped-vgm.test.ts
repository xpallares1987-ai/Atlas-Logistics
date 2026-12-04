/**
 * @file tenant-scoped-vgm.test.ts
 * @description Proves SOLAS VGM declarations only reach a tenant-bound caller
 * for its company's containers, that a tenant-bound caller cannot declare a
 * VGM on another company's container, and that carrier and terminal feeds
 * (VERMAS acknowledgements, DCSA event ingestion) refuse tenant-bound callers.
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
  companies,
  containerVgm,
  containers,
  shipments,
} from "../../src/db/schema/index.js";
import { getJWTConfig } from "../../src/config/jwt.js";

// ============================================================================
// 1. FIXTURES
// ============================================================================

const suffix = randomBytes(4).toString("hex");
const OWNER_CO = `test_tenant_vgm_owner_${suffix}`;
const FOREIGN_CO = `test_tenant_vgm_foreign_${suffix}`;
const containerNumber = "MSCU1234565";
const ids = {
  shipment: `test_tenant_vgm_shp_${suffix}`,
  container: `test_tenant_vgm_cnt_${suffix}`,
  vgm: `test_tenant_vgm_vgm_${suffix}`,
};

function token(payload: { id: string; role: string; companyId?: string }) {
  return `Bearer ${jwt.sign(payload, getJWTConfig().secret, { expiresIn: "1h" })}`;
}

const auth = (companyId: string) =>
  token({ id: `test_tenant_vgm_${companyId}`, role: "OPERATIONS", companyId });

const ownerAuth = auth(OWNER_CO);
const foreignAuth = auth(FOREIGN_CO);
const operatorStaffAuth = auth("c-1");

beforeAll(async () => {
  await app.ready();
  await db
    .insert(companies)
    .values([
      { id: OWNER_CO, name: "Tenant VGM Owner Co" },
      { id: FOREIGN_CO, name: "Tenant VGM Foreign Co" },
    ])
    .onConflictDoNothing();
  await db.insert(shipments).values({
    id: ids.shipment,
    companyId: OWNER_CO,
    status: "IN_TRANSIT",
    origin: "ESVLC",
    destination: "CNSHA",
  });
  await db.insert(containers).values({
    id: ids.container,
    tenantId: OWNER_CO,
    shipmentId: ids.shipment,
    containerNumber,
  });
  await db.insert(containerVgm).values({
    id: ids.vgm,
    tenantId: OWNER_CO,
    containerId: ids.container,
    shipmentId: ids.shipment,
    containerNumber,
    vgmWeightKg: 18_500,
    weighingMethod: "METHOD_1",
    authorizedPerson: "Tenant Shipper",
    signatureDate: new Date(),
  });
}, 60_000);

afterAll(async () => {
  await db
    .delete(containerVgm)
    .where(eq(containerVgm.containerId, ids.container));
  await db.delete(containers).where(eq(containers.id, ids.container));
  await db.delete(shipments).where(eq(shipments.id, ids.shipment));
  await db
    .delete(companies)
    .where(inArray(companies.id, [OWNER_CO, FOREIGN_CO]));
});

// ============================================================================
// 2. VGM DECLARATIONS
// ============================================================================

describe("SOLAS VGM declarations scoped to the caller's company", () => {
  const vgmIds = async (authorization: string) => {
    const res = await app.inject({
      method: "GET",
      url: `/api/dcsa/v3/vgm?containerId=${ids.container}`,
      headers: { authorization },
    });
    expect(res.statusCode).toBe(200);
    return (res.json() as { id: string }[]).map((v) => v.id);
  };

  it("hides another company's declarations", async () => {
    expect(await vgmIds(foreignAuth)).not.toContain(ids.vgm);
  });

  it("lists the owning company's declarations", async () => {
    expect(await vgmIds(ownerAuth)).toContain(ids.vgm);
  });

  it("lists every company's declarations for operator staff", async () => {
    expect(await vgmIds(operatorStaffAuth)).toContain(ids.vgm);
  });

  it("refuses to declare a VGM on another company's container", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/dcsa/v3/vgm/declare",
      headers: { authorization: foreignAuth },
      payload: {
        containerId: ids.container,
        containerNumber,
        weighingMethod: "METHOD_1",
        scaleGrossWeightKg: 20_000,
        authorizedPerson: "Foreign Shipper",
      },
    });
    expect(res.statusCode).toBe(404);
    const rows = await db
      .select({ id: containerVgm.id })
      .from(containerVgm)
      .where(eq(containerVgm.containerId, ids.container));
    expect(rows.map((r) => r.id)).toEqual([ids.vgm]);
  });
});

// ============================================================================
// 3. CARRIER AND TERMINAL FEEDS
// ============================================================================

describe("Carrier and terminal feeds refuse tenant-bound callers", () => {
  it("refuses a VERMAS acknowledgement from another company's staff", async () => {
    const res = await app.inject({
      method: "POST",
      url: `/api/dcsa/v3/vgm/${ids.vgm}/ack`,
      headers: { authorization: foreignAuth },
      payload: { rawPayload: "{}" },
    });
    expect(res.statusCode).toBe(403);
    expect(res.json().code).toBe("TENANT_ACCESS_DENIED");
  });

  it("refuses DCSA event ingestion from another company's staff", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/dcsa/v3/events/ingest",
      headers: { authorization: foreignAuth },
      payload: {
        eventType: "EQUIPMENT",
        eventClassifierCode: "ACT",
        eventDateTime: new Date().toISOString(),
        equipmentReference: containerNumber,
      },
    });
    expect(res.statusCode).toBe(403);
    expect(res.json().code).toBe("TENANT_ACCESS_DENIED");
  });
});
