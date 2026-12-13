/**
 * @file portal-customer-dossier.integration.test.ts
 * @description Scoped SQLite WAL + Fastify integration tests for ADR 0089
 * Zero-Trust Customer Portal Shipment Dossier, asserting financial masking
 * (zero DRAFT AR, zero AP, zero costs) and ADR 0076 cross-tenant 403 isolation.
 * @module @atlas/tests/portal-customer-dossier-integration
 * @see {@link docs/adr/0089-zero-trust-customer-portal-delivery-proof-and-ar-visibility.md}
 */

import { eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("../src/middleware/auth.js", () => ({
  authMiddleware: vi.fn(
    async (req: { headers?: Record<string, unknown>; user?: unknown }) => {
      const orgHeader = req.headers?.["x-organization-id"];
      if (typeof orgHeader === "string" && orgHeader.trim()) {
        req.user = {
          id: "test_adr89_customer",
          role: "CUSTOMER",
          companyId: orgHeader.trim(),
        };
      } else {
        req.user = {
          id: "test_adr89_admin",
          role: "ADMIN",
          companyId: "c-1",
        };
      }
    },
  ),
  requireRole: vi.fn(() => async () => {}),
}));

import app from "../src/app.js";
import { db } from "../src/db/index.js";
import { companies } from "../src/db/schema/core.js";
import { costs, invoices } from "../src/db/schema/finance.js";
import { shipments } from "../src/db/schema/operations.js";
import { roadConsignments } from "../src/db/schema/road_freight.js";

const SUFFIX = `${Date.now().toString(36)}`;
const COMP_ID = `test_adr89_comp_${SUFFIX}`;
const SH_ID = `test_adr89_sh_${SUFFIX}`;
const CMR_ID = `test_adr89_cmr_${SUFFIX}`;
const COST_ID = `test_adr89_cost_${SUFFIX}`;
const INV_ISSUED_ID = `test_adr89_inv_issued_${SUFFIX}`;
const INV_DRAFT_ID = `test_adr89_inv_draft_${SUFFIX}`;
const INV_AP_ID = `test_adr89_inv_ap_${SUFFIX}`;
const PROOF_HASH = "f".repeat(64);

describe("ADR 0089 Zero-Trust Customer Portal Dossier Integration", () => {
  beforeAll(async () => {
    await app.ready();
    const now = new Date();

    await db.insert(companies).values({
      id: COMP_ID,
      name: "Atlas Test Portal Customer SL",
      creditHoldStatus: "CLEAR",
      createdAt: now,
      updatedAt: now,
    });

    await db.insert(shipments).values({
      id: SH_ID,
      companyId: COMP_ID,
      status: "DELIVERED",
      trackingNumber: `TRK-ADR89-${SUFFIX}`,
      origin: "Valencia, ES",
      destination: "Milan, IT",
      createdAt: now,
      updatedAt: now,
    });

    await db.insert(costs).values({
      id: COST_ID,
      shipmentId: SH_ID,
      amount: 950,
      currency: "EUR",
      description: "CONFIDENTIAL_BUY_RATE_SECRET",
      costCategory: "FREIGHT_BUY",
      sourceType: "MANUAL",
      createdAt: now,
      updatedAt: now,
    });

    await db.insert(invoices).values([
      {
        id: INV_ISSUED_ID,
        invoiceNumber: `INV-89-ISSUED-${SUFFIX}`,
        type: "AR",
        shipmentId: SH_ID,
        companyId: COMP_ID,
        amountCents: 145000,
        currency: "EUR",
        status: "ISSUED",
        dueDate: now,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: INV_DRAFT_ID,
        invoiceNumber: `INV-89-DRAFT-SECRET-${SUFFIX}`,
        type: "AR",
        shipmentId: SH_ID,
        companyId: COMP_ID,
        amountCents: 99900,
        currency: "EUR",
        status: "DRAFT",
        dueDate: now,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: INV_AP_ID,
        invoiceNumber: `INV-89-AP-VENDOR-SECRET-${SUFFIX}`,
        type: "AP",
        shipmentId: SH_ID,
        companyId: COMP_ID,
        amountCents: 88800,
        currency: "EUR",
        status: "ISSUED",
        dueDate: now,
        createdAt: now,
        updatedAt: now,
      },
    ]);

    await db.insert(roadConsignments).values({
      id: CMR_ID,
      consignmentNumber: `CMR-ADR89-${SUFFIX}`,
      shipmentId: SH_ID,
      consignmentType: "INTERNATIONAL_CMR",
      status: "DELIVERED",
      senderName: "Atlas Test Shipper",
      senderAddress: "Port 1",
      senderCountry: "ES",
      consigneeName: "Atlas Test Consignee",
      consigneeAddress: "Via Milano 10",
      consigneeCountry: "IT",
      carrierName: "Atlas Fleet",
      carrierVat: "ESB22222222",
      tractorPlate: "9001-XYZ",
      trailerPlate: "R-9001-XYZ",
      driverName: "Atlas Test Driver",
      driverLicense: "DL-89001",
      originCity: "Valencia",
      destinationCity: "Milan",
      totalDistanceKm: 1100,
      estimatedDrivingHours: 12,
      pickupDate: now,
      deliveryDate: now,
      totalPallets: 15,
      totalGrossWeightKg: 11000,
      trailerFloorUtilizationPct: 45.5,
      goodsDescription: "Ceramic Tiles",
      ecmrSignaturesData: [
        { role: "CONSIGNEE", signatoryName: "Atlas Test Receiver IT" },
      ],
      signatureChainSha256: PROOF_HASH,
      createdAt: now,
      updatedAt: now,
    });
  });

  afterAll(async () => {
    await db
      .delete(invoices)
      .where(inArray(invoices.id, [INV_ISSUED_ID, INV_DRAFT_ID, INV_AP_ID]));
    await db.delete(roadConsignments).where(eq(roadConsignments.id, CMR_ID));
    await db.delete(costs).where(eq(costs.id, COST_ID));
    await db.delete(shipments).where(eq(shipments.id, SH_ID));
    await db.delete(companies).where(eq(companies.id, COMP_ID));
    await app.close();
  });

  it("returns verified e-POD proof and ISSUED AR invoice while strictly masking DRAFT AR, AP, and internal costs", async () => {
    const res = await app.inject({
      method: "GET",
      url: `/api/portal/customer/shipments/${SH_ID}/dossier`,
      headers: { "x-organization-id": COMP_ID },
    });

    expect(res.statusCode).toBe(200);
    const rawText = res.body;
    const body = res.json();

    expect(body.deliveryProof.status).toBe("VERIFIED_DELIVERED");
    expect(body.deliveryProof.deliveryProofSha256).toBe(PROOF_HASH);
    expect(body.deliveryProof.signatoryName).toBe("Atlas Test Receiver IT");
    expect(body.billing.invoices).toHaveLength(1);
    expect(body.billing.invoices[0].invoiceNumber).toBe(
      `INV-89-ISSUED-${SUFFIX}`,
    );

    // Zero-Trust Financial Masking assertions
    expect(rawText).not.toContain("DRAFT-SECRET");
    expect(rawText).not.toContain("AP-VENDOR-SECRET");
    expect(rawText).not.toContain("CONFIDENTIAL_BUY_RATE_SECRET");
  });

  it("refuses cross-tenant access with 403 Forbidden (ADR 0076)", async () => {
    const res = await app.inject({
      method: "GET",
      url: `/api/portal/customer/shipments/${SH_ID}/dossier`,
      headers: { "x-organization-id": "other_unrelated_tenant_org" },
    });

    expect(res.statusCode).toBe(403);
  });
});
