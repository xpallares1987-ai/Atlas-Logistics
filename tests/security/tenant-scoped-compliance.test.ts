/**
 * @file tenant-scoped-compliance.test.ts
 * @description Proves e.firma audit stamps only reach a tenant-bound caller
 * for its company's shipments, and that the operator's own compliance and
 * payables books (dangerous goods, ERP mirror, carbon insetting tokens,
 * freight invoice matching, EDI carrier reconciliation) refuse tenant-bound
 * callers while operator staff keep access.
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
  efirmaAuditStamps,
  shipments,
} from "../../src/db/schema/index.js";
import { getJWTConfig } from "../../src/config/jwt.js";

// ============================================================================
// 1. FIXTURES
// ============================================================================

const suffix = randomBytes(4).toString("hex");
const OWNER_CO = `test_tenant_cmp_owner_${suffix}`;
const FOREIGN_CO = `test_tenant_cmp_foreign_${suffix}`;
const ids = {
  shipment: `test_tenant_cmp_shp_${suffix}`,
  stamp: `test_tenant_cmp_stamp_${suffix}`,
};

function token(payload: { id: string; role: string; companyId?: string }) {
  return `Bearer ${jwt.sign(payload, getJWTConfig().secret, { expiresIn: "1h" })}`;
}

const ownerAuth = token({
  id: "test_tenant_cmp_owner",
  role: "OPERATIONS",
  companyId: OWNER_CO,
});
const foreignAuth = token({
  id: "test_tenant_cmp_foreign",
  role: "OPERATIONS",
  companyId: FOREIGN_CO,
});
const operatorStaffAuth = token({
  id: "test_tenant_cmp_staff",
  role: "OPERATIONS",
  companyId: "c-1",
});

beforeAll(async () => {
  await app.ready();
  const now = Date.now();
  await db
    .insert(companies)
    .values([
      { id: OWNER_CO, name: "Tenant Compliance Owner Co" },
      { id: FOREIGN_CO, name: "Tenant Compliance Foreign Co" },
    ])
    .onConflictDoNothing();
  await db.insert(shipments).values({
    id: ids.shipment,
    companyId: OWNER_CO,
    status: "IN_TRANSIT",
    origin: "MXMTY",
    destination: "USLRD",
  });
  await db.insert(efirmaAuditStamps).values({
    id: ids.stamp,
    shipmentId: ids.shipment,
    documentType: "CARTA_PORTE",
    certificateSerial: `SER-TG-${suffix}`,
    rfcTitular: "TGT000000AAA",
    razonSocial: "Tenant Compliance Owner",
    cadenaOriginal: "||tenant||",
    cadenaOriginalSha256: "0".repeat(64),
    selloDigitalBase64: "c2VsbG8=",
    rfc3161TimestampToken: "tsr",
    tamperSealHash: "1".repeat(64),
    verifiedAt: new Date(now).toISOString(),
    createdAt: now,
    updatedAt: now,
  });
}, 60_000);

afterAll(async () => {
  await db.delete(efirmaAuditStamps).where(eq(efirmaAuditStamps.id, ids.stamp));
  await db.delete(shipments).where(eq(shipments.id, ids.shipment));
  await db
    .delete(companies)
    .where(inArray(companies.id, [OWNER_CO, FOREIGN_CO]));
});

async function get(url: string, authorization: string) {
  return app.inject({ method: "GET", url, headers: { authorization } });
}

// ============================================================================
// 2. E.FIRMA AUDIT STAMPS
// ============================================================================

describe("e.firma audit stamps scoped to the caller's company", () => {
  const stampIds = async (url: string, authorization: string) => {
    const res = await get(url, authorization);
    expect(res.statusCode).toBe(200);
    const stamps = (res.json() as { stamps?: { id: string }[] }).stamps ?? [];
    return stamps.map((s) => s.id);
  };

  for (const url of ["/api/efirma/stamps", "/api/efirma/audit-log"]) {
    it(`hides another company's stamps from ${url}`, async () => {
      expect(await stampIds(url, foreignAuth)).not.toContain(ids.stamp);
    });

    it(`lists the owning company's stamps on ${url}`, async () => {
      expect(await stampIds(url, ownerAuth)).toContain(ids.stamp);
    });
  }

  it("lists every company's stamps for operator staff", async () => {
    expect(await stampIds("/api/efirma/stamps", operatorStaffAuth)).toContain(
      ids.stamp,
    );
  });
});

// ============================================================================
// 3. OPERATOR-ONLY BOOKS
// ============================================================================

describe("Operator compliance and payables books refuse tenant-bound callers", () => {
  for (const url of [
    "/api/dangerous-goods/shipments",
    "/api/erp-integrations/orders",
    "/api/carbon-insetting/tokens",
    "/api/financial/freight-matching/extractions",
    "/api/edi/reconciliation/discrepancies",
  ]) {
    it(`refuses ${url} to another company's staff`, async () => {
      const res = await get(url, foreignAuth);
      expect(res.statusCode).toBe(403);
      expect(res.json().code).toBe("TENANT_ACCESS_DENIED");
    });

    it(`serves ${url} to operator staff`, async () => {
      const res = await get(url, operatorStaffAuth);
      expect(res.statusCode).toBe(200);
    });
  }

  it("still lets a tenant-bound caller read its own insetting allocations", async () => {
    const res = await get("/api/carbon-insetting/allocations", foreignAuth);
    expect(res.statusCode).toBe(200);
  });
});
