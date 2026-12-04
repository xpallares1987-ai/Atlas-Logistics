/**
 * @file tenant-scoped-modules.test.ts
 * @description Proves road freight consignments and Carta Porte declarations
 * only reach a tenant-bound caller when they belong to its company's
 * shipments, and that operator-only books (rail, customs warehouse) refuse
 * tenant-bound callers while operator staff keep access.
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
  cartaPorteDeclarations,
  companies,
  roadConsignments,
  shipments,
} from "../../src/db/schema/index.js";
import { getJWTConfig } from "../../src/config/jwt.js";

// ============================================================================
// 1. FIXTURES
// ============================================================================

const suffix = randomBytes(4).toString("hex");
const OWNER_CO = `test_tenant_mod_owner_${suffix}`;
const FOREIGN_CO = `test_tenant_mod_foreign_${suffix}`;
const ids = {
  shipment: `test_tenant_mod_shp_${suffix}`,
  consignment: `test_tenant_mod_cmr_${suffix}`,
  cartaPorte: `test_tenant_mod_cp_${suffix}`,
};

function token(payload: { id: string; role: string; companyId?: string }) {
  return `Bearer ${jwt.sign(payload, getJWTConfig().secret, { expiresIn: "1h" })}`;
}

// Staff of a customer or carrier company stay bound to it (route-rbac needs a
// staff role for writes, so every probe uses one).
const ownerAuth = token({
  id: "test_tenant_mod_owner",
  role: "OPERATIONS",
  companyId: OWNER_CO,
});
const foreignAuth = token({
  id: "test_tenant_mod_foreign",
  role: "OPERATIONS",
  companyId: FOREIGN_CO,
});
const operatorStaffAuth = token({
  id: "test_tenant_mod_staff",
  role: "OPERATIONS",
  companyId: "c-1",
});

beforeAll(async () => {
  await app.ready();
  const now = new Date();
  await db
    .insert(companies)
    .values([
      { id: OWNER_CO, name: "Tenant Modules Owner Co" },
      { id: FOREIGN_CO, name: "Tenant Modules Foreign Co" },
    ])
    .onConflictDoNothing();
  await db.insert(shipments).values({
    id: ids.shipment,
    companyId: OWNER_CO,
    status: "IN_TRANSIT",
    origin: "ESBCN",
    destination: "FRPAR",
  });
  await db.insert(roadConsignments).values({
    id: ids.consignment,
    consignmentNumber: `CMR-TG-${suffix}`,
    shipmentId: ids.shipment,
    consignmentType: "INTERNATIONAL_CMR",
    senderName: "Tenant Sender",
    senderAddress: "Carrer 1",
    senderCountry: "ES",
    consigneeName: "Tenant Consignee",
    consigneeAddress: "Rue 1",
    consigneeCountry: "FR",
    carrierName: "Tenant Haulier",
    carrierVat: "ESB00000000",
    tractorPlate: "0000TGT",
    trailerPlate: "R0000TG",
    driverName: "Tenant Driver",
    driverLicense: "DL-TG",
    originCity: "Barcelona",
    destinationCity: "Paris",
    totalDistanceKm: 1030,
    estimatedDrivingHours: 12,
    requiredRestBreaksCount: 1,
    pickupDate: now,
    totalGrossWeightKg: 1000,
    trailerFloorUtilizationPct: 10,
    goodsDescription: "Tenant pallets",
  });
  await db.insert(cartaPorteDeclarations).values({
    id: ids.cartaPorte,
    shipmentId: ids.shipment,
    idCcp: `CCC-TG-${suffix}`,
    rfcEmisor: "TGT000000AAA",
    rfcReceptor: "TGT000000BBB",
    origenJson: "{}",
    destinoJson: "{}",
    vehiculoJson: "{}",
    operadorJson: "{}",
    mercanciasJson: "{}",
    createdAt: now.getTime(),
    updatedAt: now.getTime(),
  });
}, 60_000);

afterAll(async () => {
  await db
    .delete(cartaPorteDeclarations)
    .where(eq(cartaPorteDeclarations.id, ids.cartaPorte));
  await db
    .delete(roadConsignments)
    .where(eq(roadConsignments.id, ids.consignment));
  await db.delete(shipments).where(eq(shipments.id, ids.shipment));
  await db
    .delete(companies)
    .where(inArray(companies.id, [OWNER_CO, FOREIGN_CO]));
});

type Row = Record<string, unknown>;

async function get(url: string, authorization: string) {
  return app.inject({ method: "GET", url, headers: { authorization } });
}

// ============================================================================
// 2. ROAD FREIGHT CONSIGNMENTS
// ============================================================================

describe("Road freight consignments scoped to the caller's company", () => {
  const listIds = async (authorization: string) => {
    const res = await get("/api/road-freight/consignments", authorization);
    expect(res.statusCode).toBe(200);
    return (res.json() as Row[]).map((r) => String(r.id));
  };

  it("hides another company's consignments from the list", async () => {
    expect(await listIds(foreignAuth)).not.toContain(ids.consignment);
  });

  it("lists the owning company's consignments", async () => {
    expect(await listIds(ownerAuth)).toContain(ids.consignment);
  });

  it("lists every company's consignments for operator staff", async () => {
    expect(await listIds(operatorStaffAuth)).toContain(ids.consignment);
  });

  it("answers 404 to another company's consignment and its documents", async () => {
    for (const suffixPath of ["", "/ecmr-signatures"]) {
      const res = await get(
        `/api/road-freight/consignments/${ids.consignment}${suffixPath}`,
        foreignAuth,
      );
      expect(res.statusCode).toBe(404);
    }
  });

  it("refuses to sign another company's e-CMR", async () => {
    const res = await app.inject({
      method: "POST",
      url: `/api/road-freight/consignments/${ids.consignment}/sign`,
      headers: { authorization: foreignAuth },
      payload: { role: "CONSIGNOR", signatoryName: "Intruder" },
    });
    expect(res.statusCode).toBe(404);
    const [row] = await db
      .select({ signatures: roadConsignments.ecmrSignaturesData })
      .from(roadConsignments)
      .where(eq(roadConsignments.id, ids.consignment));
    expect(row.signatures ?? null).toBeNull();
  });

  it("returns the consignment to its owner", async () => {
    const res = await get(
      `/api/road-freight/consignments/${ids.consignment}`,
      ownerAuth,
    );
    expect(res.statusCode).toBe(200);
  });
});

// ============================================================================
// 3. CARTA PORTE DECLARATIONS
// ============================================================================

describe("Carta Porte declarations scoped to the caller's company", () => {
  const declarationIds = async (authorization: string) => {
    const res = await get("/api/cross-border/declarations", authorization);
    expect(res.statusCode).toBe(200);
    return ((res.json() as { declarations: Row[] }).declarations ?? []).map(
      (r) => String(r.id),
    );
  };

  it("hides another company's declarations from the list", async () => {
    expect(await declarationIds(foreignAuth)).not.toContain(ids.cartaPorte);
  });

  it("lists the owning company's declarations", async () => {
    expect(await declarationIds(ownerAuth)).toContain(ids.cartaPorte);
  });
});

// ============================================================================
// 4. OPERATOR-ONLY BOOKS
// ============================================================================

describe("Operator-only module books refuse tenant-bound callers", () => {
  for (const url of [
    "/api/rail/terminals",
    "/api/customs-warehouse/facilities",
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
});
