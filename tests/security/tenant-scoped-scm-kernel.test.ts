/**
 * @file tenant-scoped-scm-kernel.test.ts
 * @description Proves the SCM v1 operational kernel (orders, consolidations,
 * cockpit, exceptions, workflows, outbox) refuses tenant-bound callers, and
 * that the per-shipment read views it keeps open only reach the shipment's
 * own company.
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
import { companies, shipments } from "../../src/db/schema/index.js";
import { getJWTConfig } from "../../src/config/jwt.js";

// ============================================================================
// 1. FIXTURES
// ============================================================================

const suffix = randomBytes(4).toString("hex");
const OWNER_CO = `test_tenant_scmk_owner_${suffix}`;
const FOREIGN_CO = `test_tenant_scmk_foreign_${suffix}`;
const shipmentId = `test_tenant_scmk_shp_${suffix}`;

function token(payload: { id: string; role: string; companyId?: string }) {
  return `Bearer ${jwt.sign(payload, getJWTConfig().secret, { expiresIn: "1h" })}`;
}

// Staff roles so write probes pass route-rbac; all but c-1 stay tenant-bound.
const ownerAuth = token({
  id: "test_tenant_scmk_owner",
  role: "OPERATIONS",
  companyId: OWNER_CO,
});
const foreignAuth = token({
  id: "test_tenant_scmk_foreign",
  role: "OPERATIONS",
  companyId: FOREIGN_CO,
});
const operatorStaffAuth = token({
  id: "test_tenant_scmk_staff",
  role: "OPERATIONS",
  companyId: "c-1",
});

beforeAll(async () => {
  await app.ready();
  await db
    .insert(companies)
    .values([
      { id: OWNER_CO, name: "Tenant SCM Kernel Owner Co" },
      { id: FOREIGN_CO, name: "Tenant SCM Kernel Foreign Co" },
    ])
    .onConflictDoNothing();
  await db.insert(shipments).values({
    id: shipmentId,
    companyId: OWNER_CO,
    status: "IN_TRANSIT",
    origin: "ESBCN",
    destination: "USNYC",
  });
}, 60_000);

afterAll(async () => {
  await db.delete(shipments).where(eq(shipments.id, shipmentId));
  await db
    .delete(companies)
    .where(inArray(companies.id, [OWNER_CO, FOREIGN_CO]));
});

const BASE = "/api/scm/v1";

async function get(url: string, authorization: string) {
  return app.inject({ method: "GET", url, headers: { authorization } });
}

// ============================================================================
// 2. OPERATOR BACK OFFICE
// ============================================================================

describe("SCM v1 back office refuses tenant-bound callers", () => {
  const reads = [
    "/cockpit",
    "/shipments-360",
    "/consolidations",
    "/decisions",
    "/outbox",
    "/operational/exceptions",
    "/operational/cockpit",
    "/operational/my-work",
    "/operational/shipments-360",
    "/operational/outbox/dlq",
    "/workflow-engine/definitions",
  ];

  for (const path of reads) {
    it(`refuses GET ${path} to another company's staff`, async () => {
      const res = await get(`${BASE}${path}`, foreignAuth);
      expect(res.statusCode).toBe(403);
      expect(res.json().code).toBe("TENANT_ACCESS_DENIED");
    });
  }

  it("refuses to create an order for a tenant-bound caller", async () => {
    const res = await app.inject({
      method: "POST",
      url: `${BASE}/orders`,
      headers: { authorization: foreignAuth },
      payload: { customerId: FOREIGN_CO },
    });
    expect(res.statusCode).toBe(403);
    expect(res.json().code).toBe("TENANT_ACCESS_DENIED");
  });

  it("refuses a tenant-bound caller's update to its own shipment's core record", async () => {
    const res = await app.inject({
      method: "PUT",
      url: `${BASE}/operational/shipments/${shipmentId}`,
      headers: { authorization: ownerAuth },
      payload: { expectedVersion: 1 },
    });
    expect(res.statusCode).toBe(403);
  });

  for (const path of [
    "/operational/exceptions",
    "/workflow-engine/definitions",
  ]) {
    it(`serves GET ${path} to operator staff`, async () => {
      const res = await get(`${BASE}${path}`, operatorStaffAuth);
      expect(res.statusCode).toBe(200);
    });
  }
});

// ============================================================================
// 3. PER-SHIPMENT READ VIEWS
// ============================================================================

describe("SCM v1 shipment views only reach the shipment's company", () => {
  for (const view of ["360", "timeline", "green-compliance"]) {
    const url = () => `${BASE}/operational/shipments/${shipmentId}/${view}`;

    it(`refuses the ${view} view of another company's shipment`, async () => {
      const res = await get(url(), foreignAuth);
      expect(res.statusCode).toBe(403);
      expect(res.json().code).toBe("TENANT_ACCESS_DENIED");
    });

    it(`lets the owner past the tenant checks on the ${view} view`, async () => {
      const res = await get(url(), ownerAuth);
      expect(res.statusCode).not.toBe(403);
    });
  }
});
