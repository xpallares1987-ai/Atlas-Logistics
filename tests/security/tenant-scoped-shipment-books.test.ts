/**
 * @file tenant-scoped-shipment-books.test.ts
 * @description Proves carrier demurrage invoices, stowage plans, ocean booking
 * details and intermodal dispatch orders only reach a tenant-bound caller when
 * they belong to its company's shipments, that the operator's customs
 * principal books (NCTS transit, transit guarantees) refuse tenant-bound
 * callers, and that engine evaluations never link another company's shipment.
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
  bookings,
  companies,
  containerStowagePlans,
  demurrageInvoices,
  demurrageSuspensions,
  intermodalDispatchOrders,
  oceanBookingDetails,
  shipmentContainers,
  shipments,
} from "../../src/db/schema/index.js";
import { getJWTConfig } from "../../src/config/jwt.js";
import { runWithTenant } from "../../src/lib/tenancy/tenancy-context.js";
import { resolveValidShipmentId } from "../../src/services/engine-evaluation.service.js";

// ============================================================================
// 1. FIXTURES
// ============================================================================

const suffix = randomBytes(4).toString("hex");
const OWNER_CO = `test_tenant_books_owner_${suffix}`;
const FOREIGN_CO = `test_tenant_books_foreign_${suffix}`;
const ids = {
  shipment: `test_tenant_books_shp_${suffix}`,
  container: `test_tenant_books_cnt_${suffix}`,
  booking: `test_tenant_books_bkg_${suffix}`,
  demurrage: `test_tenant_books_dem_${suffix}`,
  stowage: `test_tenant_books_stw_${suffix}`,
  oceanBooking: `test_tenant_books_obd_${suffix}`,
  dispatch: `test_tenant_books_dsp_${suffix}`,
};

function token(payload: { id: string; role: string; companyId?: string }) {
  return `Bearer ${jwt.sign(payload, getJWTConfig().secret, { expiresIn: "1h" })}`;
}

// Staff roles so write probes pass route-rbac; all but c-1 stay tenant-bound.
const ownerAuth = token({
  id: "test_tenant_books_owner",
  role: "OPERATIONS",
  companyId: OWNER_CO,
});
const foreignAuth = token({
  id: "test_tenant_books_foreign",
  role: "OPERATIONS",
  companyId: FOREIGN_CO,
});
const operatorStaffAuth = token({
  id: "test_tenant_books_staff",
  role: "OPERATIONS",
  companyId: "c-1",
});

beforeAll(async () => {
  await app.ready();
  const now = new Date();
  await db
    .insert(companies)
    .values([
      { id: OWNER_CO, name: "Tenant Books Owner Co" },
      { id: FOREIGN_CO, name: "Tenant Books Foreign Co" },
    ])
    .onConflictDoNothing();
  await db.insert(shipments).values({
    id: ids.shipment,
    companyId: OWNER_CO,
    status: "IN_TRANSIT",
    origin: "ESBCN",
    destination: "USNYC",
  });
  await db.insert(shipmentContainers).values({
    id: ids.container,
    shipmentId: ids.shipment,
    containerNumber: `TGBK${suffix.slice(0, 7).toUpperCase()}`,
    containerType: "40HC",
  });
  await db.insert(bookings).values({
    id: ids.booking,
    referenceNumber: `BK-TGB-${suffix}`,
    customerId: OWNER_CO,
    status: "Pending",
    origin: "ESBCN",
    destination: "USNYC",
    serviceType: "FCL",
    createdAt: now,
  });
  await db.insert(demurrageInvoices).values({
    id: ids.demurrage,
    shipmentId: ids.shipment,
    invoiceNumber: `DEM-TG-${suffix}`,
    containerNumber: `TGBK${suffix.slice(0, 7).toUpperCase()}`,
    carrierScac: "MSCU",
    carrierName: "Tenant Carrier",
    billOfLading: `BL-TG-${suffix}`,
    pod: "USNYC",
    terminalName: "Tenant Terminal",
    totalInvoicedUsd: 450,
  });
  await db.insert(containerStowagePlans).values({
    id: ids.stowage,
    containerId: ids.container,
    shipmentId: ids.shipment,
    totalCargoWeightKg: 1000,
    maxPayloadKg: 28_000,
    tareWeightKg: 3_800,
    volumeUtilizationPercent: 10,
    weightUtilizationPercent: 4,
  });
  await db.insert(oceanBookingDetails).values({
    id: ids.oceanBooking,
    bookingId: ids.booking,
    shipmentId: ids.shipment,
    carrierScac: "MSCU",
  });
  await db.insert(intermodalDispatchOrders).values({
    id: ids.dispatch,
    dispatchOrderNumber: `DISP-TG-${suffix}`,
    tenantId: OWNER_CO,
    shipmentId: ids.shipment,
    shipmentReference: `BK-TGB-${suffix}`,
    selectedCorridorType: "RAIL_INTERMODAL",
    originLocation: "ESBCN",
    destinationLocation: "ESMAD",
    containerNumber: `TGBK${suffix.slice(0, 7).toUpperCase()}`,
    cargoGrossWeightKg: 1000,
    mainHaulDistanceKm: 600,
    totalTransitTimeHours: 20,
    totalFreightCostEur: 900,
    totalCo2eEmissionsKg: 100,
    createdAt: now.toISOString(),
  });
}, 60_000);

afterAll(async () => {
  await db
    .delete(intermodalDispatchOrders)
    .where(eq(intermodalDispatchOrders.id, ids.dispatch));
  await db
    .delete(oceanBookingDetails)
    .where(eq(oceanBookingDetails.id, ids.oceanBooking));
  await db
    .delete(containerStowagePlans)
    .where(eq(containerStowagePlans.id, ids.stowage));
  await db
    .delete(demurrageSuspensions)
    .where(eq(demurrageSuspensions.invoiceId, ids.demurrage));
  await db
    .delete(demurrageInvoices)
    .where(eq(demurrageInvoices.id, ids.demurrage));
  await db.delete(bookings).where(eq(bookings.id, ids.booking));
  await db
    .delete(shipmentContainers)
    .where(eq(shipmentContainers.id, ids.container));
  await db.delete(shipments).where(eq(shipments.id, ids.shipment));
  await db
    .delete(companies)
    .where(inArray(companies.id, [OWNER_CO, FOREIGN_CO]));
});

type Row = Record<string, unknown>;

function rowsOf(body: unknown): Row[] {
  if (Array.isArray(body)) return body as Row[];
  const data = (body as { data?: unknown })?.data;
  return Array.isArray(data) ? (data as Row[]) : [];
}

// ============================================================================
// 2. LISTS
// ============================================================================

const listProbes = [
  {
    name: "carrier demurrage invoices",
    url: "/api/demurrage-dispute/invoices",
    fixtureId: () => ids.demurrage,
  },
  {
    name: "stowage plans",
    url: "/api/stowage/plans",
    fixtureId: () => ids.stowage,
  },
  {
    name: "intermodal dispatch orders",
    url: "/api/operations/intermodal/dispatch-orders",
    fixtureId: () => ids.dispatch,
  },
];

describe.each(listProbes)("$name scoped to the caller's company", (probe) => {
  const list = async (authorization: string) => {
    const res = await app.inject({
      method: "GET",
      url: probe.url,
      headers: { authorization },
    });
    expect(res.statusCode).toBe(200);
    return rowsOf(res.json()).map((r) => String(r.id));
  };

  it("hides another company's records", async () => {
    expect(await list(foreignAuth)).not.toContain(probe.fixtureId());
  });

  it("lists the owning company's records", async () => {
    expect(await list(ownerAuth)).toContain(probe.fixtureId());
  });

  it("lists every company's records for operator staff", async () => {
    expect(await list(operatorStaffAuth)).toContain(probe.fixtureId());
  });
});

// ============================================================================
// 3. LOOKUPS AND WRITES
// ============================================================================

describe("Shipment books refuse another company's records", () => {
  it("refuses a demurrage suspension on another company's invoice", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/demurrage-dispute/suspension",
      headers: { authorization: foreignAuth },
      payload: {
        invoiceId: ids.demurrage,
        startDate: "2026-12-01",
        endDate: "2026-12-02",
        daysSuspended: 1,
        reason: "TERMINAL_CLOSURE",
      },
    });
    expect(res.statusCode).toBe(404);
    const rows = await db
      .select({ id: demurrageSuspensions.id })
      .from(demurrageSuspensions)
      .where(eq(demurrageSuspensions.invoiceId, ids.demurrage));
    expect(rows).toHaveLength(0);
  });

  it("hides another company's stowage plan by container", async () => {
    const res = await app.inject({
      method: "GET",
      url: `/api/stowage/plan?containerId=${ids.container}`,
      headers: { authorization: foreignAuth },
    });
    expect(res.statusCode).toBe(404);

    const owner = await app.inject({
      method: "GET",
      url: `/api/stowage/plan?containerId=${ids.container}`,
      headers: { authorization: ownerAuth },
    });
    expect(owner.statusCode).toBe(200);
  });

  it("refuses to issue a draft B/L on another company's ocean booking", async () => {
    const res = await app.inject({
      method: "POST",
      url: `/api/ocean-booking/${ids.oceanBooking}/generate-draft-bl`,
      headers: { authorization: foreignAuth },
    });
    expect(res.statusCode).toBe(404);
    const [row] = await db
      .select({ status: oceanBookingDetails.draftBlStatus })
      .from(oceanBookingDetails)
      .where(eq(oceanBookingDetails.id, ids.oceanBooking));
    expect(row.status).not.toBe("ISSUED");
  });

  it("never links an engine evaluation to another company's shipment", async () => {
    const foreign = await runWithTenant(
      {
        organizationId: FOREIGN_CO,
        userId: "test_tenant_books_foreign",
        role: "OPERATIONS",
        isSuperAdmin: false,
      },
      () => resolveValidShipmentId(ids.shipment),
    );
    expect(foreign).toBeNull();

    const owner = await runWithTenant(
      {
        organizationId: OWNER_CO,
        userId: "test_tenant_books_owner",
        role: "OPERATIONS",
        isSuperAdmin: false,
      },
      () => resolveValidShipmentId(ids.shipment),
    );
    expect(owner).toBe(ids.shipment);
  });
});

// ============================================================================
// 4. OPERATOR CUSTOMS PRINCIPAL BOOKS
// ============================================================================

describe("Customs principal books refuse tenant-bound callers", () => {
  for (const url of [
    "/api/customs/ncts/operations",
    "/api/customs/transit-guarantee/accounts",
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

    it(`serves ${url} to operator staff`, async () => {
      const res = await app.inject({
        method: "GET",
        url,
        headers: { authorization: operatorStaffAuth },
      });
      expect(res.statusCode).toBe(200);
    });
  }
});
