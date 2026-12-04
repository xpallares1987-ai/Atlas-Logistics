/**
 * @file tenant-isolation-guard.test.ts
 * @description Proves the central tenant guard refuses cross-tenant access to
 * shipments, bookings, quotes, invoices, documents and claims on the real app,
 * whether the entity is named by `:id`, a `:shipmentId` param, the querystring
 * or the request body, while the owner and ADMIN keep access.
 * @module @atlas/tests/security/tenant-isolation-guard
 * @see {@link docs/adr/0076-central-tenant-isolation-guard.md}
 */

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import jwt from "jsonwebtoken";
import { randomBytes, randomUUID } from "node:crypto";
import { eq, inArray } from "drizzle-orm";

if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32) {
  process.env.JWT_SECRET = "atlas-tenant-guard-test-jwt-secret-32chars-min";
}

import app from "../../src/app.js";
import { db } from "../../src/db/index.js";
import {
  companies,
  shipments,
  bookings,
  quotes,
  invoices,
  documents,
  cargoClaims,
  shipmentContainers,
  customsDeclarations,
  shipmentEventLogs,
  drayageTransportOrders,
} from "../../src/db/schema/index.js";
import { scmLogicalShipments } from "../../src/db/schema/scm_entities_sqlite.js";
import { getJWTConfig } from "../../src/config/jwt.js";
import {
  collectTenantReferences,
  scopeToTenantShipments,
} from "../../src/lib/tenancy/tenant-guard.js";
import { runWithTenant } from "../../src/lib/tenancy/tenancy-context.js";
import { countLiveInTransitShipments } from "../../src/routes/dashboard.routes.js";

// ============================================================================
// 1. FIXTURES
// ============================================================================

const suffix = randomBytes(4).toString("hex");
const OWNER_CO = `test_tenant_owner_${suffix}`;
const FOREIGN_CO = `test_tenant_foreign_${suffix}`;
const ids = {
  shipment: `test_tenant_shp_${suffix}`,
  booking: `test_tenant_bkg_${suffix}`,
  quote: `test_tenant_qte_${suffix}`,
  invoice: `test_tenant_inv_${suffix}`,
  document: `test_tenant_doc_${suffix}`,
  claim: `test_tenant_clm_${suffix}`,
  ownerlessClaim: `test_tenant_clm_none_${suffix}`,
  logicalShipment: `test_tenant_lshp_${suffix}`,
  logicalClaim: `test_tenant_clm_lshp_${suffix}`,
};

function token(payload: { id: string; role: string; companyId?: string }) {
  return `Bearer ${jwt.sign(payload, getJWTConfig().secret, { expiresIn: "1h" })}`;
}

const ownerAuth = token({
  id: "test_tenant_owner_user",
  role: "CUSTOMER",
  companyId: OWNER_CO,
});
const foreignAuth = token({
  id: "test_tenant_foreign_user",
  role: "CUSTOMER",
  companyId: FOREIGN_CO,
});
const foreignOperatorAuth = token({
  id: "test_tenant_foreign_ops",
  role: "OPERATIONS",
  companyId: FOREIGN_CO,
});
const adminAuth = token({
  id: "test_tenant_admin_user",
  role: "ADMIN",
  companyId: FOREIGN_CO,
});
const operatorStaffAuth = token({
  id: "test_tenant_operator_staff",
  role: "OPERATIONS",
  companyId: "c-1",
});
const companylessAuth = token({
  id: "test_tenant_nocompany",
  role: "CUSTOMER",
});

beforeAll(async () => {
  await app.ready();
  const now = new Date();
  await db
    .insert(companies)
    .values([
      { id: OWNER_CO, name: "Tenant Guard Owner Co" },
      { id: FOREIGN_CO, name: "Tenant Guard Foreign Co" },
    ])
    .onConflictDoNothing();
  await db.insert(shipments).values({
    id: ids.shipment,
    companyId: OWNER_CO,
    status: "PENDING",
    trackingNumber: `TRK-TG-${suffix}`,
    origin: "ESBCN",
    destination: "USNYC",
    serviceType: "FCL",
  });
  await db.insert(bookings).values({
    id: ids.booking,
    referenceNumber: `BK-TG-${suffix}`,
    customerId: OWNER_CO,
    status: "Pending",
    origin: "ESBCN",
    destination: "USNYC",
    serviceType: "FCL",
    createdAt: now,
    updatedAt: now,
  });
  await db.insert(quotes).values({
    id: ids.quote,
    quoteNumber: `QT-TG-${suffix}`,
    customerId: OWNER_CO,
    equipment: "40HC",
    buyRateTotalCents: 100000,
    sellMarginCents: 20000,
    sellRateTotalCents: 120000,
    status: "DRAFT",
    validTo: new Date(Date.now() + 86_400_000),
  });
  await db.insert(invoices).values({
    id: ids.invoice,
    invoiceNumber: `INV-TG-${suffix}`,
    type: "AR",
    companyId: OWNER_CO,
    amountCents: 120000,
    currency: "EUR",
    status: "Draft",
    dueDate: now,
    createdAt: now,
  });
  await db.insert(scmLogicalShipments).values({
    shipmentId: ids.logicalShipment,
    shipmentReference: `TG-LSHP-${suffix}`,
    serviceType: "FCL_DOOR_TO_PORT",
    owningOrganizationId: OWNER_CO,
    createdAt: now,
    updatedAt: now,
  });
  await db.insert(documents).values({
    id: ids.document,
    shipmentId: ids.shipment,
    name: "Tenant guard HBL",
    type: "HBL",
    url: `/virtual/${ids.document}`,
  });
  await db.insert(cargoClaims).values({
    id: ids.claim,
    claimNumber: `CLM-TG-${suffix}`,
    shipmentId: ids.shipment,
    transportDocNumber: `BL-TG-${suffix}`,
    transportMode: "OCEAN",
    governingConvention: "HAGUE_VISBY",
    incidentType: "WATER_DAMAGE",
    incidentDate: now,
    noticeDate: now,
    incidentDescription: "Tenant guard fixture",
    claimantName: "Tenant Guard Claimant",
    carrierName: "Tenant Guard Carrier",
    damagedWeightKg: 10,
    claimedAmount: 500,
    statutorySdrRate: 2,
    statutoryLimitEur: 1000,
  });
  // A claim on an SCM logical shipment that has no legacy shipment row.
  await db.insert(cargoClaims).values({
    id: ids.logicalClaim,
    claimNumber: `CLM-TG-LSHP-${suffix}`,
    shipmentId: ids.logicalShipment,
    transportDocNumber: `BL-TG-${suffix}`,
    transportMode: "OCEAN",
    governingConvention: "HAGUE_VISBY",
    incidentType: "WATER_DAMAGE",
    incidentDate: now,
    noticeDate: now,
    incidentDescription: "Tenant guard fixture",
    claimantName: "Tenant Guard Claimant",
    carrierName: "Tenant Guard Carrier",
    damagedWeightKg: 10,
    claimedAmount: 500,
    statutorySdrRate: 2,
    statutoryLimitEur: 1000,
  });
  await db.insert(cargoClaims).values({
    id: ids.ownerlessClaim,
    claimNumber: `CLM-TG-NONE-${suffix}`,
    shipmentId: null,
    transportDocNumber: `BL-TG-${suffix}`,
    transportMode: "OCEAN",
    governingConvention: "HAGUE_VISBY",
    incidentType: "WATER_DAMAGE",
    incidentDate: now,
    noticeDate: now,
    incidentDescription: "Tenant guard fixture",
    claimantName: "Tenant Guard Claimant",
    carrierName: "Tenant Guard Carrier",
    damagedWeightKg: 10,
    claimedAmount: 500,
    statutorySdrRate: 2,
    statutoryLimitEur: 1000,
  });
}, 60_000);

afterAll(async () => {
  await db
    .delete(cargoClaims)
    .where(
      inArray(cargoClaims.id, [
        ids.claim,
        ids.ownerlessClaim,
        ids.logicalClaim,
      ]),
    );
  await db.delete(documents).where(eq(documents.id, ids.document));
  await db.delete(invoices).where(eq(invoices.id, ids.invoice));
  await db.delete(quotes).where(eq(quotes.id, ids.quote));
  await db.delete(bookings).where(eq(bookings.id, ids.booking));
  await db
    .delete(documents)
    .where(eq(documents.shipmentId, ids.logicalShipment));
  await db.delete(shipments).where(eq(shipments.id, ids.logicalShipment));
  await db
    .delete(scmLogicalShipments)
    .where(eq(scmLogicalShipments.shipmentId, ids.logicalShipment));
  await db.delete(shipments).where(eq(shipments.id, ids.shipment));
  await db
    .delete(companies)
    .where(inArray(companies.id, [OWNER_CO, FOREIGN_CO]));
});

// ============================================================================
// 2. ROUTE MATRIX: EVERY WAY A REQUEST CAN NAME A TENANT-OWNED ENTITY
// ============================================================================

interface Probe {
  name: string;
  method: "GET" | "POST" | "PUT" | "DELETE";
  url: () => string;
  payload?: () => Record<string, unknown>;
  /** Writes data when allowed through; only the refusal is exercised. */
  mutates?: boolean;
}

const probes: Probe[] = [
  {
    name: "shipment by :id",
    method: "GET",
    url: () => `/api/shipments/${ids.shipment}`,
  },
  {
    name: "shipment by :shipmentId (HBL)",
    method: "GET",
    url: () => `/api/documents/hbl/${ids.shipment}`,
  },
  {
    name: "shipment by :shipmentId (SCM 360 view)",
    method: "GET",
    url: () => `/api/scm/v1/operational/shipments/${ids.shipment}/360`,
  },
  {
    name: "shipment by :shipmentId (EDI dispatch)",
    mutates: true,
    method: "POST",
    url: () =>
      `/api/edi/shipments/${ids.shipment}/dispatch-shipping-instructions`,
    payload: () => ({}),
  },
  {
    name: "booking by :id",
    method: "GET",
    url: () => `/api/bookings/${ids.booking}`,
  },
  {
    name: "booking by :id (operations update)",
    mutates: true,
    method: "PUT",
    url: () => `/api/operations/bookings/${ids.booking}`,
    payload: () => ({ status: "Confirmed" }),
  },
  {
    name: "quote by :id (update)",
    mutates: true,
    method: "PUT",
    url: () => `/api/quotes/${ids.quote}`,
    payload: () => ({ status: "SENT" }),
  },
  {
    name: "quote by :id (pdf)",
    method: "GET",
    url: () => `/api/quotes/${ids.quote}/pdf`,
  },
  {
    name: "quote by :id (accept-and-book)",
    mutates: true,
    method: "POST",
    url: () => `/api/quotes/${ids.quote}/accept-and-book`,
    payload: () => ({}),
  },
  {
    name: "quote by :id through the /api/rates alias (pdf)",
    method: "GET",
    url: () => `/api/rates/${ids.quote}/pdf`,
  },
  {
    name: "SCM logical shipment named in the body (document generation)",
    mutates: true,
    method: "POST",
    url: () => "/api/documents/generate",
    payload: () => ({ type: "HBL", shipmentId: ids.logicalShipment }),
  },
  {
    name: "invoice by :id",
    method: "GET",
    url: () => `/api/invoices/${ids.invoice}`,
  },
  {
    name: "document by :id (pdf)",
    method: "GET",
    url: () => `/api/documents/${ids.document}/pdf`,
  },
  {
    name: "document by :id (sign)",
    mutates: true,
    method: "POST",
    url: () => `/api/documents/${ids.document}/sign`,
    payload: () => ({}),
  },
  {
    name: "claim by :id",
    method: "GET",
    url: () => `/api/claims/${ids.claim}`,
  },
  {
    name: "shipment named in the body (new claim)",
    mutates: true,
    method: "POST",
    url: () => "/api/claims",
    payload: () => ({ shipmentId: ids.shipment }),
  },
  {
    name: "shipment named in the querystring",
    method: "GET",
    url: () => `/api/documents?shipmentId=${ids.shipment}`,
  },
];

describe("Central tenant guard (ADR 0076)", () => {
  describe.each(probes)("$name", (probe) => {
    const inject = (authorization: string) =>
      app.inject({
        method: probe.method,
        url: probe.url(),
        headers: { authorization },
        ...(probe.payload ? { payload: probe.payload() } : {}),
      });

    it("refuses a customer of another company with 403", async () => {
      const res = await inject(foreignAuth);
      expect(res.statusCode).toBe(403);
      expect(res.json().code).toBe("TENANT_ACCESS_DENIED");
      // The owning company is never disclosed to the refused caller.
      expect(res.body).not.toContain(OWNER_CO);
    });

    it("refuses staff of another company with 403", async () => {
      const res = await inject(foreignOperatorAuth);
      expect(res.statusCode).toBe(403);
    });

    it("refuses a caller without a company with 403", async () => {
      const res = await inject(companylessAuth);
      expect(res.statusCode).toBe(403);
    });

    it.skipIf(probe.mutates)(
      "lets the owning company through the guard",
      async () => {
        const res = await inject(ownerAuth);
        expect(res.statusCode).not.toBe(401);
        if (res.statusCode === 403) {
          // A 403 here may only come from role checks, never the tenant guard.
          expect(res.json().code).not.toBe("TENANT_ACCESS_DENIED");
        }
      },
    );

    it.skipIf(probe.mutates)(
      "lets staff of the operator company cross tenants",
      async () => {
        const res = await inject(operatorStaffAuth);
        if (res.statusCode === 403) {
          expect(res.json().code).not.toBe("TENANT_ACCESS_DENIED");
        }
      },
    );

    it.skipIf(probe.mutates)("lets ADMIN cross tenants", async () => {
      const res = await inject(adminAuth);
      if (res.statusCode === 403) {
        expect(res.json().code).not.toBe("TENANT_ACCESS_DENIED");
      }
    });
  });

  it("does not turn unknown ids into 403, so routes keep answering 404", async () => {
    const res = await app.inject({
      method: "GET",
      url: `/api/shipments/test_tenant_missing_${suffix}`,
      headers: { authorization: foreignAuth },
    });
    expect(res.statusCode).not.toBe(403);
  });

  it("refuses a tenant-bound caller a claim linked to no shipment", async () => {
    const res = await app.inject({
      method: "GET",
      url: `/api/claims/${ids.ownerlessClaim}`,
      headers: { authorization: foreignAuth },
    });
    expect(res.statusCode).toBe(403);
    const admin = await app.inject({
      method: "GET",
      url: `/api/claims/${ids.ownerlessClaim}`,
      headers: { authorization: adminAuth },
    });
    expect(admin.statusCode).not.toBe(403);
  });

  it("leaves unauthenticated public routes untouched", async () => {
    const res = await app.inject({ method: "GET", url: "/health" });
    expect(res.statusCode).not.toBe(403);
  });
});

// ============================================================================
// 3. LIST ENDPOINTS & WRITES SCOPED TO THE CALLER'S COMPANY
// ============================================================================

interface ListProbe {
  name: string;
  url: string;
  /** Pulls the ids of the returned records out of the response body. */
  ids: (body: unknown) => string[];
  fixtureId: () => string;
}

const asArray = (body: unknown): Array<Record<string, unknown>> =>
  Array.isArray(body) ? (body as Array<Record<string, unknown>>) : [];

const listProbes: ListProbe[] = [
  {
    name: "quotes",
    url: "/api/quotes",
    ids: (b) => asArray(b).map((r) => String(r.id)),
    fixtureId: () => ids.quote,
  },
  {
    name: "documents",
    url: "/api/documents",
    ids: (b) => asArray(b).map((r) => String(r.id)),
    fixtureId: () => ids.document,
  },
  {
    name: "claims",
    url: "/api/claims",
    ids: (b) => asArray(b).map((r) => String(r.id)),
    fixtureId: () => ids.claim,
  },
  {
    name: "claims on SCM logical shipments",
    url: "/api/claims",
    ids: (b) => asArray(b).map((r) => String(r.id)),
    fixtureId: () => ids.logicalClaim,
  },
  {
    name: "operations bookings",
    url: "/api/operations/bookings",
    ids: (b) => asArray(b).map((r) => String(r.id)),
    fixtureId: () => ids.booking,
  },
  {
    name: "operations companies",
    url: "/api/operations/companies",
    ids: (b) => asArray(b).map((r) => String(r.id)),
    fixtureId: () => OWNER_CO,
  },
];

describe("List endpoints scoped to the caller's company", () => {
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
      expect(await list(foreignAuth)).not.toContain(probe.fixtureId());
    });

    it("shows the owning company its records", async () => {
      expect(await list(ownerAuth)).toContain(probe.fixtureId());
    });
  });

  it("dashboard aggregates exclude other companies' shipments", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/api/dashboard",
      headers: { authorization: foreignAuth },
    });
    expect(res.statusCode).toBe(200);
    expect(res.body).not.toContain(ids.shipment);
  });

  it("refuses to create a quote for another company", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/quotes",
      headers: { authorization: foreignAuth },
      payload: {
        // The quote schema requires a UUID owner; any company but the caller's.
        customerId: randomUUID(),
        quoteNumber: `QT-TG-X-${suffix.toUpperCase()}`,
        equipment: "40HC",
        buyRateTotal: 1,
        sellMargin: 1,
        sellRateTotal: 2,
        validTo: new Date(Date.now() + 86_400_000).toISOString(),
      },
    });
    expect(res.statusCode).toBe(403);
  });

  it("keeps a document generated on an SCM shipment visible to its owner", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/documents/generate",
      headers: { authorization: ownerAuth },
      payload: {
        type: "HBL",
        shipmentId: ids.logicalShipment,
        payloadData: {},
      },
    });
    expect(res.statusCode).toBeLessThan(300);
    const list = await app.inject({
      method: "GET",
      url: "/api/documents",
      headers: { authorization: ownerAuth },
    });
    const shipmentIds = asArray(list.json()).map((d) => d.shipmentId);
    expect(shipmentIds).toContain(ids.logicalShipment);
  });

  it("requires a shipment when a tenant-bound caller creates a document", async () => {
    for (const url of [
      "/api/documents/generate",
      "/api/documents/presigned-upload",
    ]) {
      const res = await app.inject({
        method: "POST",
        url,
        headers: { authorization: ownerAuth },
        payload: {
          type: "HBL",
          name: "orphan.pdf",
          mimeType: "application/pdf",
          fileSize: 10,
          payloadData: {},
        },
      });
      expect(res.statusCode).toBe(400);
      expect(res.json().error).toBe("shipmentId is required");
    }
  });

  it("requires a shipment when a tenant-bound caller creates a claim", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/claims",
      headers: { authorization: ownerAuth },
      payload: {
        transportDocNumber: `BL-TG-${suffix}`,
        transportMode: "OCEAN",
        governingConvention: "HAGUE_VISBY",
        incidentType: "WATER_DAMAGE",
        claimantName: "Tenant Guard Claimant",
        carrierName: "Tenant Guard Carrier",
        damagedWeightKg: 10,
        claimedAmount: 500,
      },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toBe("shipmentId is required");
  });

  it("refuses a dynamic accept-and-book for another company", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/quotes/dynamic/accept-and-book",
      headers: { authorization: foreignAuth },
      payload: {
        customerId: OWNER_CO,
        originLocode: "ESBCN",
        destinationLocode: "USNYC",
        etd: new Date(Date.now() + 86_400_000).toISOString(),
      },
    });
    expect(res.statusCode).toBe(403);
  });

  it("books a dynamic quote, its booking and its shipment for the caller", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/quotes/dynamic/accept-and-book",
      headers: { authorization: ownerAuth },
      payload: {
        quoteNumber: `TEST-TENANT-${suffix.toUpperCase()}`,
        paymentMode: "NET_30_CREDIT",
      },
    });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    const quoteId: string = body.quote.id;
    const bookingId: string = body.booking.id;
    const shipmentId: string | undefined = body.shipment?.id;
    try {
      const [quote] = await db
        .select({ owner: quotes.customerId })
        .from(quotes)
        .where(eq(quotes.id, quoteId));
      const [booking] = await db
        .select({ owner: bookings.customerId })
        .from(bookings)
        .where(eq(bookings.id, bookingId));
      expect(quote.owner).toBe(OWNER_CO);
      expect(booking.owner).toBe(OWNER_CO);
      expect(shipmentId).toBeTruthy();
      const [shipment] = await db
        .select({ owner: shipments.companyId })
        .from(shipments)
        .where(eq(shipments.id, shipmentId as string));
      expect(shipment.owner).toBe(OWNER_CO);
    } finally {
      if (shipmentId) {
        for (const [table, column] of [
          [shipmentContainers, shipmentContainers.shipmentId],
          [customsDeclarations, customsDeclarations.shipmentId],
          [shipmentEventLogs, shipmentEventLogs.shipmentId],
          [drayageTransportOrders, drayageTransportOrders.shipmentId],
          [documents, documents.shipmentId],
        ] as const) {
          await db.delete(table).where(eq(column, shipmentId));
        }
      }
      await db.delete(bookings).where(eq(bookings.id, bookingId));
      if (shipmentId) {
        await db.delete(shipments).where(eq(shipments.id, shipmentId));
      }
      await db.delete(quotes).where(eq(quotes.id, quoteId));
    }
  });

  it("refuses to create an operations booking for another company", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/operations/bookings",
      headers: { authorization: foreignAuth },
      payload: { customerId: OWNER_CO, origin: "ESBCN", destination: "USNYC" },
    });
    expect(res.statusCode).toBe(403);
  });
});

// ============================================================================
// 4. UNIT: REFERENCE EXTRACTION & LIST SCOPING
// ============================================================================

describe("collectTenantReferences", () => {
  it("collects named references from params, query and body", () => {
    const refs = collectTenantReferences({
      routeUrl: "/api/anything/:shipmentId",
      params: { shipmentId: "s1" },
      query: { bookingId: "b1" },
      body: { invoice_id: "i1", quoteId: "" },
    });
    expect(refs.map((r) => `${r.kind}:${r.id}:${r.source}`)).toEqual([
      "shipment:s1:params",
      "booking:b1:query",
      "invoice:i1:body",
    ]);
  });

  it("maps a generic :id only on registered resource routes", () => {
    expect(
      collectTenantReferences({
        routeUrl: "/api/quotes/:id/pdf",
        params: { id: "q1" },
      }),
    ).toEqual([{ kind: "quote", id: "q1", source: "params", field: "id" }]);
    expect(
      collectTenantReferences({
        routeUrl: "/api/quotes/rates/:id/invalidate-early",
        params: { id: "r1" },
      }),
    ).toEqual([]);
    expect(
      collectTenantReferences({
        routeUrl: "/api/shipments/exceptions/:id",
        params: { id: "e1" },
      }),
    ).toEqual([]);
  });

  it("ignores non-string values and arrays", () => {
    expect(
      collectTenantReferences({
        body: [{ shipmentId: "s1" }],
        query: { shipmentId: 42 },
      }),
    ).toEqual([]);
  });
});

describe("scopeToTenantShipments", () => {
  it("returns no filter for ADMIN and outside a request", () => {
    expect(scopeToTenantShipments(documents.shipmentId, null)).toBeUndefined();
    runWithTenant({ organizationId: "c-x", isSuperAdmin: true }, () => {
      expect(scopeToTenantShipments(documents.shipmentId)).toBeUndefined();
    });
  });

  it("restricts rows to the caller's shipments", async () => {
    const ownRows = await runWithTenant(
      { organizationId: OWNER_CO, isSuperAdmin: false },
      () =>
        db
          .select({ id: documents.id })
          .from(documents)
          .where(scopeToTenantShipments(documents.shipmentId)),
    );
    expect(ownRows.map((r) => r.id)).toContain(ids.document);

    const foreignRows = await runWithTenant(
      { organizationId: FOREIGN_CO, isSuperAdmin: false },
      () =>
        db
          .select({ id: documents.id })
          .from(documents)
          .where(scopeToTenantShipments(documents.shipmentId)),
    );
    expect(foreignRows.map((r) => r.id)).not.toContain(ids.document);
  });

  it("fails closed when a tenant-bound caller has no company", async () => {
    const rows = await runWithTenant(
      { organizationId: "", isSuperAdmin: false },
      () =>
        db
          .select({ id: documents.id })
          .from(documents)
          .where(scopeToTenantShipments(documents.shipmentId)),
    );
    expect(rows).toEqual([]);
  });
});

describe("countLiveInTransitShipments", () => {
  it("counts only the caller's company for tenant-bound callers", async () => {
    await db
      .update(shipments)
      .set({ status: "IN_TRANSIT" })
      .where(eq(shipments.id, ids.shipment));
    const owner = await countLiveInTransitShipments({
      organizationId: OWNER_CO,
      isSuperAdmin: false,
    });
    const foreign = await countLiveInTransitShipments({
      organizationId: FOREIGN_CO,
      isSuperAdmin: false,
    });
    const unbound = await countLiveInTransitShipments({
      organizationId: "",
      isSuperAdmin: false,
    });
    const crossTenant = await countLiveInTransitShipments({
      organizationId: "c-1",
      isSuperAdmin: true,
    });
    expect(owner).toBe(1);
    expect(foreign).toBe(0);
    expect(unbound).toBe(0);
    expect(crossTenant).toBeGreaterThanOrEqual(1);
  });
});
