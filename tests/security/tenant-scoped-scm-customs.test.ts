/**
 * @file tenant-scoped-scm-customs.test.ts
 * @description Proves disruption resolution plans pin a tenant-bound caller to
 * its own company whatever tenantId it sends, and that the operator's customs
 * gateway and brokerage books refuse tenant-bound callers.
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
  disruptionResolutionPlans,
  purchaseOrders,
  supplyChainExceptions,
} from "../../src/db/schema/index.js";
import { getJWTConfig } from "../../src/config/jwt.js";

// ============================================================================
// 1. FIXTURES
// ============================================================================

const suffix = randomBytes(4).toString("hex");
const OWNER_CO = `test_tenant_scm_owner_${suffix}`;
const FOREIGN_CO = `test_tenant_scm_foreign_${suffix}`;
const ids = {
  po: `test_tenant_scm_po_${suffix}`,
  exception: `test_tenant_scm_exc_${suffix}`,
};

function token(payload: { id: string; role: string; companyId?: string }) {
  return `Bearer ${jwt.sign(payload, getJWTConfig().secret, { expiresIn: "1h" })}`;
}

const ownerAuth = token({
  id: "test_tenant_scm_owner",
  role: "OPERATIONS",
  companyId: OWNER_CO,
});
const foreignAuth = token({
  id: "test_tenant_scm_foreign",
  role: "OPERATIONS",
  companyId: FOREIGN_CO,
});
const operatorStaffAuth = token({
  id: "test_tenant_scm_staff",
  role: "CUSTOMS",
  companyId: "c-1",
});

beforeAll(async () => {
  await app.ready();
  const now = new Date();
  await db
    .insert(companies)
    .values([
      { id: OWNER_CO, name: "Tenant SCM Owner Co" },
      { id: FOREIGN_CO, name: "Tenant SCM Foreign Co" },
    ])
    .onConflictDoNothing();
  await db.insert(purchaseOrders).values({
    id: ids.po,
    tenantId: OWNER_CO,
    buyerId: OWNER_CO,
    supplierId: OWNER_CO,
    poNumber: `PO-TG-${suffix}`,
    incoterm: "FOB",
    expectedCargoReadyDate: "2026-12-20",
    status: "ISSUED",
    createdAt: now,
    updatedAt: now,
  });
  await db.insert(supplyChainExceptions).values({
    id: ids.exception,
    tenantId: OWNER_CO,
    poId: ids.po,
    exceptionCode: "EXC_PORT_CONGESTION",
    exceptionCategory: "CARRIER_DELAY",
    severity: "HIGH",
    status: "OPEN",
    title: "Tenant congestion",
    description: "Berth wait grew by 48 hours.",
    delayEstimateHours: 48,
    financialRiskAmount: "1000.00",
    financialRiskCurrency: "USD",
    createdAt: now,
    updatedAt: now,
  });
}, 60_000);

afterAll(async () => {
  await db
    .delete(disruptionResolutionPlans)
    .where(eq(disruptionResolutionPlans.poId, ids.po));
  await db
    .delete(supplyChainExceptions)
    .where(eq(supplyChainExceptions.id, ids.exception));
  await db.delete(purchaseOrders).where(eq(purchaseOrders.id, ids.po));
  await db
    .delete(companies)
    .where(inArray(companies.id, [OWNER_CO, FOREIGN_CO]));
});

// ============================================================================
// 2. DISRUPTION RESOLUTION PLANS
// ============================================================================

describe("Disruption resolution plans pin the caller's company", () => {
  const planPoIds = async (authorization: string) => {
    const res = await app.inject({
      method: "GET",
      url: `/api/scm/disruptions/plans?tenantId=${OWNER_CO}`,
      headers: { authorization },
    });
    expect(res.statusCode).toBe(200);
    return (res.json() as { poId: string }[]).map((p) => p.poId);
  };

  it("refuses to synthesize plans for another company's exception", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/scm/disruptions/plans/synthesize",
      headers: { authorization: foreignAuth },
      payload: { exceptionId: ids.exception, tenantId: OWNER_CO },
    });
    expect(res.statusCode).toBe(400);
  });

  it("lets the owner synthesize plans for its exception", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/scm/disruptions/plans/synthesize",
      headers: { authorization: ownerAuth },
      payload: { exceptionId: ids.exception },
    });
    expect(res.statusCode).toBe(200);
    expect(await planPoIds(ownerAuth)).toContain(ids.po);
  });

  it("ignores another company's tenantId in the list query", async () => {
    expect(await planPoIds(foreignAuth)).not.toContain(ids.po);
  });
});

// ============================================================================
// 3. OPERATOR CUSTOMS BOOKS
// ============================================================================

describe("Customs gateway and brokerage refuse tenant-bound callers", () => {
  for (const url of [
    "/api/customs/filings",
    "/api/customs/certificates",
    "/api/customs/brokerage/clearances/test_tenant_scm_none",
  ]) {
    it(`refuses ${url} to another company's staff`, async () => {
      const res = await app.inject({
        method: "GET",
        url,
        headers: { authorization: foreignAuth },
      });
      expect(res.statusCode).toBe(403);
      expect(res.json().code).toBe("TENANT_ACCESS_DENIED");
    });
  }

  it("serves the customs filings list to operator staff", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/api/customs/filings",
      headers: { authorization: operatorStaffAuth },
    });
    expect(res.statusCode).toBe(200);
  });
});
