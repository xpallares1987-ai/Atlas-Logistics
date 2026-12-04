/**
 * @file tenant-scoped-finance.test.ts
 * @description Proves agent settlements, carrier invoices, cold-chain
 * shipments and CBAM declarations only reach a tenant-bound caller when they
 * belong to its company, and that operator-only books (treasury FX, EDI
 * partner profiles) refuse tenant-bound callers.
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
  agentSettlements,
  carrierInvoices,
  cbamDeclarationLines,
  cbamDeclarations,
  coldChainProfiles,
  coldChainShipments,
  companies,
  shipments,
} from "../../src/db/schema/index.js";
import { getJWTConfig } from "../../src/config/jwt.js";

// ============================================================================
// 1. FIXTURES
// ============================================================================

const suffix = randomBytes(4).toString("hex");
const OWNER_CO = `test_tenant_fin_owner_${suffix}`;
const FOREIGN_CO = `test_tenant_fin_foreign_${suffix}`;
const ids = {
  shipment: `test_tenant_fin_shp_${suffix}`,
  settlement: `test_tenant_fin_stl_${suffix}`,
  carrierInvoice: `test_tenant_fin_cinv_${suffix}`,
  coldChain: `test_tenant_fin_cc_${suffix}`,
  cbam: `test_tenant_fin_cbam_${suffix}`,
  cbamLine: `test_tenant_fin_cbaml_${suffix}`,
};
let createdProfileId: string | null = null;

function token(payload: { id: string; role: string; companyId?: string }) {
  return `Bearer ${jwt.sign(payload, getJWTConfig().secret, { expiresIn: "1h" })}`;
}

// Finance staff of a customer, agent or carrier company stay bound to it.
const ownerAuth = token({
  id: "test_tenant_fin_owner",
  role: "ACCOUNTING",
  companyId: OWNER_CO,
});
const foreignAuth = token({
  id: "test_tenant_fin_foreign",
  role: "ACCOUNTING",
  companyId: FOREIGN_CO,
});
const operatorStaffAuth = token({
  id: "test_tenant_fin_staff",
  role: "ACCOUNTING",
  companyId: "c-1",
});

beforeAll(async () => {
  await app.ready();
  const now = new Date();
  await db
    .insert(companies)
    .values([
      { id: OWNER_CO, name: "Tenant Finance Owner Co" },
      { id: FOREIGN_CO, name: "Tenant Finance Foreign Co" },
    ])
    .onConflictDoNothing();
  await db.insert(shipments).values({
    id: ids.shipment,
    companyId: OWNER_CO,
    status: "IN_TRANSIT",
    origin: "ESBCN",
    destination: "USNYC",
  });
  await db.insert(agentSettlements).values({
    id: ids.settlement,
    statementNumber: `STMT-TG-${suffix}`,
    agentId: OWNER_CO,
    periodStart: now,
    periodEnd: now,
    netBalanceCents: 10_000,
    createdAt: now,
  });
  await db.insert(carrierInvoices).values({
    id: ids.carrierInvoice,
    invoiceNumber: `CINV-TG-${suffix}`,
    carrierId: OWNER_CO,
    carrierName: "Tenant Finance Carrier",
    mode: "OCEAN_FCL",
    invoiceDate: "2026-12-01",
    dueDate: "2026-12-31",
    totalAmount: 1000,
  });

  let [profile] = await db
    .select({ id: coldChainProfiles.id })
    .from(coldChainProfiles)
    .limit(1);
  if (!profile) {
    createdProfileId = `test_tenant_fin_prof_${suffix}`;
    await db.insert(coldChainProfiles).values({
      id: createdProfileId,
      code: "FRESH_PERISHABLE_0_4",
      name: "Tenant finance profile",
      minTempCelsius: 0,
      maxTempCelsius: 4,
      targetTempCelsius: 2,
    });
    profile = { id: createdProfileId };
  }
  await db.insert(coldChainShipments).values({
    id: ids.coldChain,
    trackingNumber: `CC-TG-${suffix}`,
    shipmentId: ids.shipment,
    batchNumber: `BATCH-TG-${suffix}`,
    productDescription: "Tenant finance vaccines",
    pharmaClassification: "BIOLOGICS_VACCINES",
    profileId: profile.id,
    packagingType: "ACTIVE_REEFER_CONTAINER",
    setpointTempCelsius: 5,
    loggerSerialNumber: `LOG-TG-${suffix}`,
    originLocation: "ESBCN",
    destinationLocation: "USNYC",
    departureTime: now.toISOString(),
    estimatedArrivalTime: now.toISOString(),
  });

  await db.insert(cbamDeclarations).values({
    id: ids.cbam,
    declarationNumber: `CBAM-TG-${suffix}`,
    reportingPeriod: "2026-Q4",
    declarantVat: "ESA00000000",
    declarantName: "Tenant Finance Declarant",
    importerVat: "ESA00000000",
    importerName: "Tenant Finance Importer",
    totalGrossMassTonnes: 1,
    totalNetMassTonnes: 1,
    totalDirectEmissionsTco2e: 1,
    totalIndirectEmissionsTco2e: 1,
    totalEmbeddedEmissionsTco2e: 2,
    grossCarbonLiabilityEur: 10,
    netCarbonLiabilityEur: 10,
  });
  await db.insert(cbamDeclarationLines).values({
    id: ids.cbamLine,
    declarationId: ids.cbam,
    shipmentId: ids.shipment,
    duaBox33HsCode: "72081000",
    goodDescription: "Hot-rolled steel",
    originCountry: "TR",
    netWeightTonnes: 1,
    directEmissionsTco2e: 1,
    indirectEmissionsTco2e: 1,
    totalLineEmissionsTco2e: 2,
    lineGrossLiabilityEur: 10,
    lineNetLiabilityEur: 10,
  });
}, 60_000);

afterAll(async () => {
  await db
    .delete(cbamDeclarationLines)
    .where(eq(cbamDeclarationLines.id, ids.cbamLine));
  await db.delete(cbamDeclarations).where(eq(cbamDeclarations.id, ids.cbam));
  await db
    .delete(coldChainShipments)
    .where(eq(coldChainShipments.id, ids.coldChain));
  if (createdProfileId) {
    await db
      .delete(coldChainProfiles)
      .where(eq(coldChainProfiles.id, createdProfileId));
  }
  await db
    .delete(carrierInvoices)
    .where(eq(carrierInvoices.id, ids.carrierInvoice));
  await db
    .delete(agentSettlements)
    .where(eq(agentSettlements.id, ids.settlement));
  await db.delete(shipments).where(eq(shipments.id, ids.shipment));
  await db
    .delete(companies)
    .where(inArray(companies.id, [OWNER_CO, FOREIGN_CO]));
});

// ============================================================================
// 2. LISTS AND LOOKUPS
// ============================================================================

type Row = Record<string, unknown>;

function rowsOf(body: unknown): Row[] {
  if (Array.isArray(body)) return body as Row[];
  const data = (body as { data?: unknown })?.data;
  return Array.isArray(data) ? (data as Row[]) : [];
}

interface ScopedProbe {
  name: string;
  listUrl: string;
  detailUrl: () => string;
  fixtureId: () => string;
}

const probes: ScopedProbe[] = [
  {
    name: "agent settlements",
    listUrl: "/api/agent-settlements",
    detailUrl: () => `/api/agent-settlements/${ids.settlement}/invoices`,
    fixtureId: () => ids.settlement,
  },
  {
    name: "carrier invoices",
    listUrl: "/api/treasury/invoices",
    detailUrl: () => `/api/treasury/invoices/${ids.carrierInvoice}`,
    fixtureId: () => ids.carrierInvoice,
  },
  {
    name: "cold-chain shipments",
    listUrl: "/api/cold-chain/shipments",
    detailUrl: () => `/api/cold-chain/shipments/${ids.coldChain}`,
    fixtureId: () => ids.coldChain,
  },
  {
    name: "CBAM declarations",
    listUrl: "/api/cbam/declarations",
    detailUrl: () => `/api/cbam/declarations/${ids.cbam}`,
    fixtureId: () => ids.cbam,
  },
];

describe.each(probes)("$name scoped to the caller's company", (probe) => {
  const list = async (authorization: string) => {
    const res = await app.inject({
      method: "GET",
      url: probe.listUrl,
      headers: { authorization },
    });
    expect(res.statusCode).toBe(200);
    return rowsOf(res.json()).map((r) => String(r.id));
  };

  it("hides another company's records from the list", async () => {
    expect(await list(foreignAuth)).not.toContain(probe.fixtureId());
  });

  it("lists the owning company's records", async () => {
    expect(await list(ownerAuth)).toContain(probe.fixtureId());
  });

  it("lists every company's records for operator staff", async () => {
    expect(await list(operatorStaffAuth)).toContain(probe.fixtureId());
  });

  it("answers 404 to another company's record", async () => {
    const res = await app.inject({
      method: "GET",
      url: probe.detailUrl(),
      headers: { authorization: foreignAuth },
    });
    expect(res.statusCode).toBe(404);
  });

  it("returns the record to its owner", async () => {
    const res = await app.inject({
      method: "GET",
      url: probe.detailUrl(),
      headers: { authorization: ownerAuth },
    });
    expect(res.statusCode).toBe(200);
  });
});

// ============================================================================
// 3. OPERATOR-ONLY BOOKS
// ============================================================================

describe("Operator-only books refuse tenant-bound callers", () => {
  for (const url of [
    "/api/treasury/fx-exposure",
    "/api/treasury/cash-flow-forecast",
    "/api/edi/interchanges",
    "/api/edi/partners",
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
