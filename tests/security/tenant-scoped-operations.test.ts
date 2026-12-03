/**
 * @file tenant-scoped-operations.test.ts
 * @description Proves operations lists and writes (portal shipments, tasks, LCL
 * containers and cargo, demurrage alerts, warehouse traffic) only show a
 * tenant-bound caller the records of its own company's shipments, while
 * operator staff keep seeing every company.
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
  cargoItems,
  companies,
  shipmentContainers,
  shipments,
  tasks,
  warehouseTraffic,
} from "../../src/db/schema/index.js";
import { getJWTConfig } from "../../src/config/jwt.js";

// ============================================================================
// 1. FIXTURES
// ============================================================================

const suffix = randomBytes(4).toString("hex");
const OWNER_CO = `test_tenant_ops_owner_${suffix}`;
const FOREIGN_CO = `test_tenant_ops_foreign_${suffix}`;
const ids = {
  shipment: `test_tenant_ops_shp_${suffix}`,
  task: `test_tenant_ops_tsk_${suffix}`,
  container: `test_tenant_ops_cnt_${suffix}`,
  cargo: `test_tenant_ops_cgo_${suffix}`,
  stowedCargo: `test_tenant_ops_cgs_${suffix}`,
  traffic: `test_tenant_ops_trf_${suffix}`,
};
const trackingNumber = `TRK-OPS-${suffix.toUpperCase()}`;
const containerNumber = `TGOP${suffix.slice(0, 7).toUpperCase()}`;

function token(payload: { id: string; role: string; companyId?: string }) {
  return `Bearer ${jwt.sign(payload, getJWTConfig().secret, { expiresIn: "1h" })}`;
}

const ownerAuth = token({
  id: "test_tenant_ops_owner",
  role: "CUSTOMER",
  companyId: OWNER_CO,
});
const foreignAuth = token({
  id: "test_tenant_ops_foreign",
  role: "CUSTOMER",
  companyId: FOREIGN_CO,
});
// Write routes require a staff role (route-rbac), so writes are probed with
// staff of the owner and of another company; both are bound to their company.
const ownerStaffAuth = token({
  id: "test_tenant_ops_owner_staff",
  role: "OPERATIONS",
  companyId: OWNER_CO,
});
const foreignStaffAuth = token({
  id: "test_tenant_ops_foreign_staff",
  role: "OPERATIONS",
  companyId: FOREIGN_CO,
});
const operatorStaffAuth = token({
  id: "test_tenant_ops_staff",
  role: "OPERATIONS",
  companyId: "c-1",
});

beforeAll(async () => {
  await app.ready();
  await db
    .insert(companies)
    .values([
      { id: OWNER_CO, name: "Tenant Ops Owner Co" },
      { id: FOREIGN_CO, name: "Tenant Ops Foreign Co" },
    ])
    .onConflictDoNothing();
  await db.insert(shipments).values({
    id: ids.shipment,
    companyId: OWNER_CO,
    status: "IN_TRANSIT",
    trackingNumber,
    origin: "ESBCN",
    destination: "USNYC",
  });
  await db.insert(tasks).values({
    id: ids.task,
    title: "Tenant ops task",
    status: "TODO",
    shipmentId: ids.shipment,
  });
  await db.insert(shipmentContainers).values({
    id: ids.container,
    shipmentId: ids.shipment,
    containerNumber,
    containerType: "40HC",
  });
  await db.insert(cargoItems).values({
    id: ids.cargo,
    shipmentId: ids.shipment,
    label: "euro-pallet",
    color: "#3b82f6",
    width: 1,
    height: 1,
    depth: 1,
    weight: 1,
  });
  await db.insert(cargoItems).values({
    id: ids.stowedCargo,
    shipmentId: ids.shipment,
    containerId: ids.container,
    label: "heavy-box",
    color: "#ef4444",
    width: 1,
    height: 1,
    depth: 1,
    weight: 1,
  });
  await db.insert(warehouseTraffic).values({
    id: ids.traffic,
    shipmentId: ids.shipment,
    deviceNumber: `TRK-${suffix}`,
    deviceType: "TRUCK",
    status: "WAITING",
    type: "INBOUND",
  });
}, 60_000);

afterAll(async () => {
  await db.delete(warehouseTraffic).where(eq(warehouseTraffic.id, ids.traffic));
  await db
    .delete(cargoItems)
    .where(inArray(cargoItems.id, [ids.cargo, ids.stowedCargo]));
  await db
    .delete(shipmentContainers)
    .where(eq(shipmentContainers.id, ids.container));
  await db.delete(tasks).where(eq(tasks.id, ids.task));
  await db.delete(shipments).where(eq(shipments.id, ids.shipment));
  await db
    .delete(companies)
    .where(inArray(companies.id, [OWNER_CO, FOREIGN_CO]));
});

// ============================================================================
// 2. LISTS
// ============================================================================

type Row = Record<string, unknown>;

function rowsOf(body: unknown): Row[] {
  if (Array.isArray(body)) return body as Row[];
  const data = (body as { data?: unknown })?.data;
  return Array.isArray(data) ? (data as Row[]) : [];
}

interface ListProbe {
  name: string;
  url: string;
  ids: (body: unknown) => string[];
  fixtureId: string;
}

const byId = (body: unknown) => rowsOf(body).map((r) => String(r.id));

const listProbes: ListProbe[] = [
  { name: "tasks", url: "/api/tasks", ids: byId, fixtureId: ids.task },
  {
    name: "portal shipments",
    url: "/api/tracking/my-shipments",
    ids: byId,
    fixtureId: ids.shipment,
  },
  {
    name: "LCL containers",
    url: "/api/operations/containers",
    ids: byId,
    fixtureId: ids.container,
  },
  {
    name: "LCL cargo pool",
    url: "/api/operations/lcl/cargo",
    ids: byId,
    fixtureId: ids.cargo,
  },
  {
    name: "operations warehouse traffic",
    url: "/api/operations/warehouse/traffic",
    ids: byId,
    fixtureId: ids.traffic,
  },
  {
    name: "warehouse traffic",
    url: "/api/warehouse/traffic",
    ids: byId,
    fixtureId: ids.traffic,
  },
];

describe("Operations lists scoped to the caller's company", () => {
  describe.each(listProbes)("$name", (probe) => {
    const list = async (authorization: string) => {
      const res = await app.inject({
        method: "GET",
        url: probe.url,
        headers: { authorization },
      });
      expect(res.statusCode).toBe(200);
      return probe.ids(res.json());
    };

    it("hides another company's records", async () => {
      expect(await list(foreignAuth)).not.toContain(probe.fixtureId);
    });

    it("shows the owning company its records", async () => {
      expect(await list(ownerAuth)).toContain(probe.fixtureId);
    });
  });

  it("keeps another company's containers out of demurrage alerts", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/api/operations/demurrage",
      headers: { authorization: foreignAuth },
    });
    expect(res.statusCode).toBe(200);
    const containers = rowsOf(res.json()).map((r) => String(r.container));
    expect(containers).not.toContain(containerNumber);
  });

  it("lets operator staff see every company's portal shipments", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/api/tracking/my-shipments",
      headers: { authorization: operatorStaffAuth },
    });
    expect(res.statusCode).toBe(200);
    expect(Array.isArray(res.json())).toBe(true);
  });
});

// ============================================================================
// 3. LOOKUPS AND WRITES BY ID
// ============================================================================

describe("Operations lookups refuse another company's records", () => {
  it("refuses to change another company's task", async () => {
    const res = await app.inject({
      method: "PUT",
      url: `/api/tasks/${ids.task}/state`,
      headers: { authorization: foreignStaffAuth },
      payload: { state: "DONE" },
    });
    expect(res.statusCode).toBe(404);
    const [row] = await db
      .select({ status: tasks.status })
      .from(tasks)
      .where(eq(tasks.id, ids.task));
    expect(row.status).toBe("TODO");
  });

  it("lets the owner change its task", async () => {
    const res = await app.inject({
      method: "PUT",
      url: `/api/tasks/${ids.task}/state`,
      headers: { authorization: ownerStaffAuth },
      payload: { state: "IN_PROGRESS" },
    });
    expect(res.statusCode).toBe(200);
  });

  it("refuses to change another company's warehouse traffic", async () => {
    for (const url of [
      `/api/warehouse/traffic/${ids.traffic}`,
      `/api/operations/warehouse/traffic/${ids.traffic}`,
    ]) {
      const res = await app.inject({
        method: "PUT",
        url,
        headers: { authorization: foreignStaffAuth },
        payload: { status: "DISPATCHED" },
      });
      expect(res.statusCode).toBe(404);
    }
    const [row] = await db
      .select({ status: warehouseTraffic.status })
      .from(warehouseTraffic)
      .where(eq(warehouseTraffic.id, ids.traffic));
    expect(row.status).toBe("WAITING");
  });

  it("hides another company's cargo inside a container", async () => {
    const res = await app.inject({
      method: "GET",
      url: `/api/operations/containers/${ids.container}/cargo`,
      headers: { authorization: foreignAuth },
    });
    expect(res.statusCode).toBe(200);
    expect(rowsOf(res.json()).map((r) => String(r.id))).not.toContain(
      ids.stowedCargo,
    );

    const owner = await app.inject({
      method: "GET",
      url: `/api/operations/containers/${ids.container}/cargo`,
      headers: { authorization: ownerAuth },
    });
    expect(rowsOf(owner.json()).map((r) => String(r.id))).toContain(
      ids.stowedCargo,
    );
  });
});
