/**
 * @file tenant-scoped-warehouse.test.ts
 * @description Proves warehouse stock records its owner company: a
 * tenant-bound caller's stock is stamped with its own company and it cannot
 * write stock for another company, while operator staff choose the owner and
 * default to the operator company.
 * @see {@link docs/adr/0076-central-tenant-isolation-guard.md}
 */

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import jwt from "jsonwebtoken";
import { randomBytes } from "node:crypto";
import { inArray, like } from "drizzle-orm";

if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32) {
  process.env.JWT_SECRET = "atlas-tenant-guard-test-jwt-secret-32chars-min";
}

import app from "../../src/app.js";
import { db } from "../../src/db/index.js";
import {
  companies,
  locations,
  warehouseInventory,
} from "../../src/db/schema/index.js";
import { getJWTConfig } from "../../src/config/jwt.js";
import { getOperatorCompanyId } from "../../src/lib/tenancy/tenancy-context.js";

// ============================================================================
// 1. FIXTURES
// ============================================================================

const suffix = randomBytes(4).toString("hex");
const OWNER_CO = `test_tenant_wh_owner_${suffix}`;
const FOREIGN_CO = `test_tenant_wh_foreign_${suffix}`;
const LOCATION = `test_tenant_wh_loc_${suffix}`;
const ITEM_PREFIX = `test_tenant_wh_inv_${suffix}`;

function token(payload: { id: string; role: string; companyId?: string }) {
  return `Bearer ${jwt.sign(payload, getJWTConfig().secret, { expiresIn: "1h" })}`;
}

// Write routes require a staff role (route-rbac), so writes are probed with
// staff of a customer company, who stay bound to that company.
const ownerStaffAuth = token({
  id: "test_tenant_wh_owner_staff",
  role: "OPERATIONS",
  companyId: OWNER_CO,
});
const operatorStaffAuth = token({
  id: "test_tenant_wh_staff",
  role: "OPERATIONS",
  companyId: "c-1",
});

beforeAll(async () => {
  await app.ready();
  await db
    .insert(companies)
    .values([
      { id: OWNER_CO, name: "Tenant Warehouse Owner Co" },
      { id: FOREIGN_CO, name: "Tenant Warehouse Foreign Co" },
    ])
    .onConflictDoNothing();
  await db
    .insert(locations)
    .values({ id: LOCATION, name: "Tenant Warehouse DC", type: "WAREHOUSE" })
    .onConflictDoNothing();
});

afterAll(async () => {
  await db
    .delete(warehouseInventory)
    .where(like(warehouseInventory.id, `${ITEM_PREFIX}%`));
  await db.delete(locations).where(inArray(locations.id, [LOCATION]));
  await db
    .delete(companies)
    .where(inArray(companies.id, [OWNER_CO, FOREIGN_CO]));
});

async function syncInventory(
  authorization: string,
  items: Array<Record<string, unknown>>,
) {
  return app.inject({
    method: "POST",
    url: "/api/operations/warehouse/inventory",
    headers: { authorization },
    payload: { items },
  });
}

async function ownerOf(id: string): Promise<string | undefined> {
  const rows = await db
    .select({ companyId: warehouseInventory.companyId })
    .from(warehouseInventory)
    .where(inArray(warehouseInventory.id, [id]));
  return rows[0]?.companyId;
}

// ============================================================================
// 2. OWNER STAMPING ON WRITE
// ============================================================================

describe("Warehouse stock owner company (ADR 0076)", () => {
  it("stamps a tenant-bound caller's stock with its own company", async () => {
    const id = `${ITEM_PREFIX}_own`;
    const res = await syncInventory(ownerStaffAuth, [
      { id, warehouseId: LOCATION, description: "Owner pallets", quantity: 3 },
    ]);
    expect(res.statusCode).toBe(200);
    expect(await ownerOf(id)).toBe(OWNER_CO);
  });

  it("refuses stock written for another company and writes nothing", async () => {
    const mine = `${ITEM_PREFIX}_batch_mine`;
    const theirs = `${ITEM_PREFIX}_batch_theirs`;
    const res = await syncInventory(ownerStaffAuth, [
      { id: mine, warehouseId: LOCATION, quantity: 1 },
      { id: theirs, warehouseId: LOCATION, quantity: 1, companyId: FOREIGN_CO },
    ]);
    expect(res.statusCode).toBe(403);
    expect(res.json().code).toBe("TENANT_ACCESS_DENIED");
    expect(await ownerOf(mine)).toBeUndefined();
    expect(await ownerOf(theirs)).toBeUndefined();
  });

  it("lets operator staff pick the owner, defaulting to the operator company", async () => {
    const forCustomer = `${ITEM_PREFIX}_op_customer`;
    const own = `${ITEM_PREFIX}_op_own`;
    const res = await syncInventory(operatorStaffAuth, [
      {
        id: forCustomer,
        warehouseId: LOCATION,
        quantity: 2,
        companyId: FOREIGN_CO,
      },
      { id: own, warehouseId: LOCATION, quantity: 2 },
    ]);
    expect(res.statusCode).toBe(200);
    expect(await ownerOf(forCustomer)).toBe(FOREIGN_CO);
    expect(await ownerOf(own)).toBe(getOperatorCompanyId());
  });
});
