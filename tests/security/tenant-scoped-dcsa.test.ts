/**
 * @file tenant-scoped-dcsa.test.ts
 * @description Proves DCSA electronic bills of lading only reach a tenant-bound
 * caller for its company's shipments, and that carrier webhook subscriptions
 * and simulated carrier events refuse tenant-bound callers.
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
  mletrTransferableRecords,
  shipments,
} from "../../src/db/schema/index.js";
import { getJWTConfig } from "../../src/config/jwt.js";

const suffix = randomBytes(4).toString("hex");
const OWNER_CO = `test_tenant_dcsa_owner_${suffix}`;
const FOREIGN_CO = `test_tenant_dcsa_foreign_${suffix}`;
const shipmentId = `test_tenant_dcsa_shp_${suffix}`;
const eblId = `test_tenant_dcsa_ebl_${suffix}`;

const auth = (companyId: string) =>
  `Bearer ${jwt.sign(
    { id: `test_tenant_dcsa_${companyId}`, role: "OPERATIONS", companyId },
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
      { id: OWNER_CO, name: "Tenant DCSA Owner Co" },
      { id: FOREIGN_CO, name: "Tenant DCSA Foreign Co" },
    ])
    .onConflictDoNothing();
  await db.insert(shipments).values({
    id: shipmentId,
    companyId: OWNER_CO,
    status: "IN_TRANSIT",
    origin: "ESVLC",
    destination: "USNYC",
  });
  await db.insert(mletrTransferableRecords).values({
    id: eblId,
    shipmentId,
    documentReference: `HBL-TG-${suffix}`,
    currentHolder: "Tenant DCSA Owner Co",
    issuerName: "Tenant Carrier",
    consigneeName: "Tenant Consignee",
    genesisHash: "0".repeat(64),
    latestTxHash: "0".repeat(64),
    createdAt: new Date(),
    updatedAt: new Date(),
  });
}, 60_000);

afterAll(async () => {
  await db
    .delete(mletrTransferableRecords)
    .where(eq(mletrTransferableRecords.id, eblId));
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

describe("DCSA e-BLs scoped to the caller's company", () => {
  const listed = async (authorization: string) => {
    const res = await call("GET", "/api/dcsa/ebl", authorization);
    expect(res.statusCode).toBe(200);
    return (res.json().data as { id: string }[]).map((e) => e.id);
  };

  it("hides another company's e-BLs", async () => {
    expect(await listed(foreignAuth)).not.toContain(eblId);
  });

  it("lists the owner's e-BLs and every one for operator staff", async () => {
    expect(await listed(ownerAuth)).toContain(eblId);
    expect(await listed(operatorStaffAuth)).toContain(eblId);
  });

  it("answers 404 to another company's e-BL by id", async () => {
    for (const [method, url] of [
      ["GET", `/api/dcsa/ebl/${eblId}`],
      ["GET", `/api/dcsa/ebl/${eblId}/verify`],
      ["POST", `/api/dcsa/ebl/${eblId}/surrender`],
    ] as const) {
      const res = await call(
        method,
        url,
        foreignAuth,
        method === "POST" ? {} : undefined,
      );
      expect(res.statusCode).toBe(404);
    }
    const [row] = await db
      .select({ status: mletrTransferableRecords.status })
      .from(mletrTransferableRecords)
      .where(eq(mletrTransferableRecords.id, eblId));
    expect(row.status).toBe("ISSUED");
  });
});

describe("Carrier subscriptions refuse tenant-bound callers", () => {
  for (const [method, url] of [
    ["GET", "/api/dcsa/event-subscriptions"],
    ["POST", "/api/dcsa/simulate-event"],
  ] as const) {
    it(`refuses ${method} ${url} to another company's staff`, async () => {
      const res = await call(
        method,
        url,
        foreignAuth,
        method === "POST" ? {} : undefined,
      );
      expect(res.statusCode).toBe(403);
      expect(res.json().code).toBe("TENANT_ACCESS_DENIED");
    });
  }

  it("serves subscriptions to operator staff", async () => {
    const res = await call(
      "GET",
      "/api/dcsa/event-subscriptions",
      operatorStaffAuth,
    );
    expect(res.statusCode).toBe(200);
  });
});
