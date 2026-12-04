/**
 * @file tenant-scoped-warehouse.test.ts
 * @description Proves warehouse stock and fulfillment tasks belong to an
 * owner company: a tenant-bound caller only sees and changes its own company's
 * stock and tasks, and only receives its own live warehouse events, while
 * operator staff see every company, choose the owner, and default to the
 * operator company.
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
  fulfillmentTasks,
  locations,
  orders,
  warehouseInventory,
} from "../../src/db/schema/index.js";
import { subscribeWarehouseEvents } from "../../src/routes/warehouse-events.js";
import type { WarehouseEvent } from "../../src/routes/warehouse-events.js";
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
const OWNER_STOCK = `${ITEM_PREFIX}_fixture_owner`;
const FOREIGN_STOCK = `${ITEM_PREFIX}_fixture_foreign`;
const OWNER_ORDER = `test_tenant_wh_ord_owner_${suffix}`;
const FOREIGN_ORDER = `test_tenant_wh_ord_foreign_${suffix}`;
const OWNER_TASK = `test_tenant_wh_tsk_owner_${suffix}`;
const FOREIGN_TASK = `test_tenant_wh_tsk_foreign_${suffix}`;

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
const ownerAuth = token({
  id: "test_tenant_wh_owner",
  role: "CUSTOMER",
  companyId: OWNER_CO,
});
const foreignAuth = token({
  id: "test_tenant_wh_foreign",
  role: "CUSTOMER",
  companyId: FOREIGN_CO,
});
const foreignStaffAuth = token({
  id: "test_tenant_wh_foreign_staff",
  role: "OPERATIONS",
  companyId: FOREIGN_CO,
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
  await db.insert(warehouseInventory).values([
    {
      id: OWNER_STOCK,
      companyId: OWNER_CO,
      locationId: LOCATION,
      itemDescription: "Owner fixture stock",
      quantity: 5,
    },
    {
      id: FOREIGN_STOCK,
      companyId: FOREIGN_CO,
      locationId: LOCATION,
      itemDescription: "Foreign fixture stock",
      quantity: 7,
    },
  ]);
  await db.insert(orders).values([
    { id: OWNER_ORDER, companyId: OWNER_CO, customerName: "Owner order" },
    { id: FOREIGN_ORDER, companyId: FOREIGN_CO, customerName: "Foreign order" },
  ]);
  await db.insert(fulfillmentTasks).values([
    { id: OWNER_TASK, orderId: OWNER_ORDER, status: "PICK" },
    { id: FOREIGN_TASK, orderId: FOREIGN_ORDER, status: "PICK" },
  ]);
});

afterAll(async () => {
  await db
    .delete(fulfillmentTasks)
    .where(inArray(fulfillmentTasks.orderId, [OWNER_ORDER, FOREIGN_ORDER]));
  await db
    .delete(orders)
    .where(inArray(orders.id, [OWNER_ORDER, FOREIGN_ORDER]));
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

// ============================================================================
// 3. READ SCOPING
// ============================================================================

const INVENTORY_READS = [
  { name: "warehouse inventory", url: "/api/warehouse/inventory" },
  {
    name: "operations 3D inventory",
    url: "/api/operations/warehouse/inventory",
  },
];

async function inventoryIds(url: string, authorization: string) {
  const res = await app.inject({
    method: "GET",
    url,
    headers: { authorization },
  });
  expect(res.statusCode).toBe(200);
  return (res.json().data as Array<{ id: string }>).map((item) => item.id);
}

describe("Warehouse stock reads (ADR 0076)", () => {
  for (const { name, url } of INVENTORY_READS) {
    it(`shows a company only its own stock in ${name}`, async () => {
      const ownerIds = await inventoryIds(url, ownerAuth);
      expect(ownerIds).toContain(OWNER_STOCK);
      expect(ownerIds).not.toContain(FOREIGN_STOCK);

      const foreignIds = await inventoryIds(url, foreignAuth);
      expect(foreignIds).toContain(FOREIGN_STOCK);
      expect(foreignIds).not.toContain(OWNER_STOCK);
    });

    it(`shows operator staff every company's stock in ${name}`, async () => {
      const ids = await inventoryIds(url, operatorStaffAuth);
      expect(ids).toEqual(expect.arrayContaining([OWNER_STOCK, FOREIGN_STOCK]));
    });
  }

  it("keeps other companies' stock out of the terminal putaway list", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/api/warehouse/terminal/tasks",
      headers: { authorization: ownerAuth },
    });
    expect(res.statusCode).toBe(200);
    expect(res.body).not.toContain(FOREIGN_STOCK);
  });

  it("refuses to overwrite another company's stock through the sync", async () => {
    const res = await syncInventory(foreignStaffAuth, [
      { id: OWNER_STOCK, warehouseId: LOCATION, quantity: 999 },
    ]);
    expect(res.statusCode).toBe(403);
    expect(res.json().code).toBe("TENANT_ACCESS_DENIED");
    const rows = await db
      .select({
        quantity: warehouseInventory.quantity,
        companyId: warehouseInventory.companyId,
      })
      .from(warehouseInventory)
      .where(inArray(warehouseInventory.id, [OWNER_STOCK]));
    expect(rows[0]).toEqual({ quantity: 5, companyId: OWNER_CO });
  });

  it("lets a company update its own stock through the sync", async () => {
    const res = await syncInventory(ownerStaffAuth, [
      { id: OWNER_STOCK, warehouseId: LOCATION, quantity: 6 },
    ]);
    expect(res.statusCode).toBe(200);
    const rows = await db
      .select({ quantity: warehouseInventory.quantity })
      .from(warehouseInventory)
      .where(inArray(warehouseInventory.id, [OWNER_STOCK]));
    expect(rows[0]?.quantity).toBe(6);
  });
});

// ============================================================================
// 4. FULFILLMENT TASKS
// ============================================================================

function get(url: string, authorization: string) {
  return app.inject({ method: "GET", url, headers: { authorization } });
}

async function taskStatus(id: string) {
  const rows = await db
    .select({ status: fulfillmentTasks.status })
    .from(fulfillmentTasks)
    .where(inArray(fulfillmentTasks.id, [id]));
  return rows[0]?.status;
}

describe("Warehouse fulfillment tasks (ADR 0076)", () => {
  it("lists only the caller's own company's tasks", async () => {
    const res = await get("/api/warehouse/tasks", ownerAuth);
    expect(res.statusCode).toBe(200);
    const ids = (res.json() as Array<{ id: string }>).map((t) => t.id);
    expect(ids).not.toContain(FOREIGN_TASK);
  });

  it("lets operator staff list every company's tasks", async () => {
    // The list is capped at 100 rows, so look the fixtures up one by one.
    for (const id of [OWNER_TASK, FOREIGN_TASK]) {
      const res = await get(`/api/warehouse/tasks/${id}`, operatorStaffAuth);
      expect(res.statusCode).toBe(200);
    }
  });

  it("answers 404 for another company's task", async () => {
    expect(
      (await get(`/api/warehouse/tasks/${OWNER_TASK}`, ownerAuth)).statusCode,
    ).toBe(200);
    expect(
      (await get(`/api/warehouse/tasks/${FOREIGN_TASK}`, ownerAuth)).statusCode,
    ).toBe(404);
  });

  it("keeps other companies' tasks out of the terminal wave pick list", async () => {
    const res = await get("/api/warehouse/terminal/tasks", ownerAuth);
    expect(res.statusCode).toBe(200);
    expect(res.body).not.toContain(FOREIGN_TASK);
  });

  it("refuses a task on another company's order", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/warehouse/tasks",
      headers: { authorization: ownerStaffAuth },
      payload: { orderId: FOREIGN_ORDER },
    });
    expect(res.statusCode).toBe(403);
    expect(res.json().code).toBe("TENANT_ACCESS_DENIED");
  });

  it("creates a task on the caller's own order", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/warehouse/tasks",
      headers: { authorization: ownerStaffAuth },
      payload: { orderId: OWNER_ORDER },
    });
    expect(res.statusCode).toBe(201);
  });

  it("refuses to move another company's task", async () => {
    const res = await app.inject({
      method: "PUT",
      url: `/api/warehouse/tasks/${FOREIGN_TASK}/status`,
      headers: { authorization: ownerStaffAuth },
      payload: { status: "PACK" },
    });
    expect(res.statusCode).toBe(403);
    expect(await taskStatus(FOREIGN_TASK)).toBe("PICK");
  });

  it("moves the caller's own task", async () => {
    const res = await app.inject({
      method: "PUT",
      url: `/api/warehouse/tasks/${OWNER_TASK}/status`,
      headers: { authorization: ownerStaffAuth },
      payload: { status: "PACK" },
    });
    expect(res.statusCode).toBe(200);
    expect(await taskStatus(OWNER_TASK)).toBe("PACK");
  });
});

// ============================================================================
// 5. LIVE FEED
// ============================================================================

describe("Warehouse live feed (ADR 0076)", () => {
  it("delivers each task event only to its company and operator staff", async () => {
    const seen: Record<string, WarehouseEvent[]> = {
      owner: [],
      foreign: [],
      operator: [],
    };
    const unsubscribe = [
      subscribeWarehouseEvents(
        { organizationId: OWNER_CO, role: "CUSTOMER", isSuperAdmin: false },
        (e) => seen.owner.push(e),
      ),
      subscribeWarehouseEvents(
        { organizationId: FOREIGN_CO, role: "CUSTOMER", isSuperAdmin: false },
        (e) => seen.foreign.push(e),
      ),
      subscribeWarehouseEvents(
        { organizationId: "c-1", role: "OPERATIONS", isSuperAdmin: true },
        (e) => seen.operator.push(e),
      ),
    ];
    try {
      const res = await app.inject({
        method: "PUT",
        url: `/api/warehouse/tasks/${OWNER_TASK}/status`,
        headers: { authorization: ownerStaffAuth },
        payload: { status: "DISPATCH" },
      });
      expect(res.statusCode).toBe(200);
      // The owner lookup is asynchronous: give the bus a moment.
      await new Promise((resolve) => setTimeout(resolve, 50));

      const mine = (events: WarehouseEvent[]) =>
        events.filter((e) => e.task?.id === OWNER_TASK);
      expect(mine(seen.owner)).toHaveLength(1);
      expect(mine(seen.operator)).toHaveLength(1);
      expect(mine(seen.foreign)).toHaveLength(0);
    } finally {
      for (const off of unsubscribe) off();
    }
  });
});
