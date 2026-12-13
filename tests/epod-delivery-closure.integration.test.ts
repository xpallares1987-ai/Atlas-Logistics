/**
 * @file epod-delivery-closure.integration.test.ts
 * @description Scoped SQLite WAL + Fastify integration tests for ADR 0087
 * TMS Road Dispatch & e-POD Delivery Proof, Safe-Draft AR Billing, and Box 24
 * OS&D Billing Hold. Strictly creates and cleans up `test_adr87_*` rows.
 * @module @atlas/tests/epod-delivery-closure-integration
 * @see {@link docs/adr/0087-tms-road-dispatch-epod-billing-and-delivery-closure.md}
 */

import { eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("../src/middleware/auth.js", () => ({
  authMiddleware: vi.fn(
    async (req: { headers?: Record<string, unknown>; user?: unknown }) => {
      const orgHeader = req.headers?.["x-organization-id"];
      if (typeof orgHeader === "string" && orgHeader.trim()) {
        req.user = {
          id: "test_adr87_user",
          role: "OPERATIONS_MANAGER",
          companyId: orgHeader.trim(),
        };
      } else {
        req.user = {
          id: "test_adr87_admin",
          role: "ADMIN",
          companyId: "test_adr87_comp",
        };
      }
    },
  ),
  requireRole: vi.fn(() => async () => {}),
}));

import app from "../src/app.js";
import { db } from "../src/db/index.js";
import { shipmentEventLogs } from "../src/db/schema/audit.js";
import { companies } from "../src/db/schema/core.js";
import { costs, invoiceItems, invoices } from "../src/db/schema/finance.js";
import { shipments } from "../src/db/schema/operations.js";
import { roadConsignments } from "../src/db/schema/road_freight.js";
import { scmOperationalExceptions } from "../src/db/schema/scm_foundation.js";

const SUFFIX = `${Date.now().toString(36)}`;
const COMP_ID = `test_adr87_comp_${SUFFIX}`;
const SH_CLEAN_ID = `test_adr87_sh_clean_${SUFFIX}`;
const SH_OSD_ID = `test_adr87_sh_osd_${SUFFIX}`;
const CMR_CLEAN_ID = `test_adr87_cmr_clean_${SUFFIX}`;
const CMR_OSD_ID = `test_adr87_cmr_osd_${SUFFIX}`;
const COST_CLEAN_ID = `test_adr87_cost_clean_${SUFFIX}`;
const COST_OSD_ID = `test_adr87_cost_osd_${SUFFIX}`;

describe("ADR 0087 TMS e-POD Delivery & Billing Closure Integration", () => {
  beforeAll(async () => {
    await app.ready();
    const now = new Date();

    await db.insert(companies).values({
      id: COMP_ID,
      name: "Atlas Test Road Customer SL",
      creditHoldStatus: "CLEAR",
      createdAt: now,
      updatedAt: now,
    });

    await db.insert(shipments).values([
      {
        id: SH_CLEAN_ID,
        companyId: COMP_ID,
        status: "IN_TRANSIT",
        trackingNumber: `TRK-ADR87-CLEAN-${SUFFIX}`,
        origin: "Barcelona, ES",
        destination: "Lyon, FR",
        createdAt: now,
        updatedAt: now,
      },
      {
        id: SH_OSD_ID,
        companyId: COMP_ID,
        status: "IN_TRANSIT",
        trackingNumber: `TRK-ADR87-OSD-${SUFFIX}`,
        origin: "Madrid, ES",
        destination: "Paris, FR",
        createdAt: now,
        updatedAt: now,
      },
    ]);

    await db.insert(costs).values([
      {
        id: COST_CLEAN_ID,
        shipmentId: SH_CLEAN_ID,
        amount: 1000,
        currency: "EUR",
        description: "FTL Linehaul Cost",
        costCategory: "FREIGHT_BUY",
        sourceType: "MANUAL",
        createdAt: now,
        updatedAt: now,
      },
      {
        id: COST_OSD_ID,
        shipmentId: SH_OSD_ID,
        amount: 1500,
        currency: "EUR",
        description: "FTL Linehaul Cost",
        costCategory: "FREIGHT_BUY",
        sourceType: "MANUAL",
        createdAt: now,
        updatedAt: now,
      },
    ]);

    await db.insert(roadConsignments).values([
      {
        id: CMR_CLEAN_ID,
        consignmentNumber: `CMR-ADR87-C-${SUFFIX}`,
        shipmentId: SH_CLEAN_ID,
        consignmentType: "INTERNATIONAL_CMR",
        status: "IN_TRANSIT",
        senderName: "Atlas Test Shipper",
        senderAddress: "Zona Franca 10",
        senderCountry: "ES",
        consigneeName: "Atlas Test Consignee Lyon",
        consigneeAddress: "Rue Logistics 42",
        consigneeCountry: "FR",
        carrierName: "Atlas Fleet Operator",
        carrierVat: "ESB11111111",
        tractorPlate: "1234-ABC",
        trailerPlate: "R-9988-XYZ",
        driverName: "Atlas Test Driver",
        driverLicense: "DL-998877",
        originCity: "Barcelona",
        destinationCity: "Lyon",
        totalDistanceKm: 640,
        estimatedDrivingHours: 7.5,
        requiredRestBreaksCount: 1,
        pickupDate: now,
        totalPallets: 20,
        totalGrossWeightKg: 14500,
        trailerFloorUtilizationPct: 60.6,
        goodsDescription: "Machinery Parts",
        createdAt: now,
        updatedAt: now,
      },
      {
        id: CMR_OSD_ID,
        consignmentNumber: `CMR-ADR87-O-${SUFFIX}`,
        shipmentId: SH_OSD_ID,
        consignmentType: "INTERNATIONAL_CMR",
        status: "IN_TRANSIT",
        senderName: "Atlas Test Shipper",
        senderAddress: "Coslada Logistics 5",
        senderCountry: "ES",
        consigneeName: "Atlas Test Consignee Paris",
        consigneeAddress: "Avenue Fret 99",
        consigneeCountry: "FR",
        carrierName: "Atlas Fleet Operator",
        carrierVat: "ESB11111111",
        tractorPlate: "5678-DEF",
        trailerPlate: "R-7766-UVW",
        driverName: "Atlas Test Driver",
        driverLicense: "DL-998878",
        originCity: "Madrid",
        destinationCity: "Paris",
        totalDistanceKm: 1270,
        estimatedDrivingHours: 14.2,
        requiredRestBreaksCount: 2,
        pickupDate: now,
        totalPallets: 24,
        totalGrossWeightKg: 18000,
        trailerFloorUtilizationPct: 72.7,
        goodsDescription: "Electronic Cabinets",
        createdAt: now,
        updatedAt: now,
      },
    ]);
  });

  afterAll(async () => {
    const invRows = await db
      .select({ id: invoices.id })
      .from(invoices)
      .where(inArray(invoices.shipmentId, [SH_CLEAN_ID, SH_OSD_ID]));
    const invIds = invRows.map((r) => r.id);
    if (invIds.length > 0) {
      await db
        .delete(invoiceItems)
        .where(inArray(invoiceItems.invoiceId, invIds));
      await db.delete(invoices).where(inArray(invoices.id, invIds));
    }
    await db
      .delete(scmOperationalExceptions)
      .where(
        inArray(scmOperationalExceptions.shipmentId, [SH_CLEAN_ID, SH_OSD_ID]),
      );
    await db
      .delete(shipmentEventLogs)
      .where(inArray(shipmentEventLogs.shipmentId, [SH_CLEAN_ID, SH_OSD_ID]));
    await db
      .delete(roadConsignments)
      .where(inArray(roadConsignments.id, [CMR_CLEAN_ID, CMR_OSD_ID]));
    await db
      .delete(costs)
      .where(inArray(costs.id, [COST_CLEAN_ID, COST_OSD_ID]));
    await db
      .delete(shipments)
      .where(inArray(shipments.id, [SH_CLEAN_ID, SH_OSD_ID]));
    await db.delete(companies).where(eq(companies.id, COMP_ID));
    await app.close();
  });

  it("confirms clean e-POD, marks shipment DELIVERED, and idempotently creates a DRAFT AR invoice", async () => {
    const getRes = await app.inject({
      method: "GET",
      url: `/api/road-freight/epod-closure/${CMR_CLEAN_ID}/summary`,
    });
    expect(getRes.statusCode).toBe(200);
    expect(getRes.json().assessment.verdict).toBe("READY_TO_DRAFT_AR");

    const firstPost = await app.inject({
      method: "POST",
      url: `/api/road-freight/epod-closure/${CMR_CLEAN_ID}/confirm-epod`,
      payload: {
        signatoryName: "Atlas Test Receiver",
        consigneeRemarks: "Received intact on Dock 2",
        hasDamageReservation: false,
      },
    });
    expect(firstPost.statusCode).toBe(200);
    const firstBody = firstPost.json();
    expect(firstBody.deliveryProofSha256).toHaveLength(64);
    expect(firstBody.draftArInvoice).not.toBeNull();
    expect(firstBody.draftArInvoice.status).toBe("DRAFT");
    expect(firstBody.draftArInvoice.created).toBe(true);
    // 1000 EUR cost * 1.15 = 1150 EUR = 115000 cents
    expect(firstBody.draftArInvoice.amountCents).toBe(115000);
    expect(firstBody.osdException).toBeNull();

    // Verify shipment transitioned to DELIVERED
    const [updatedShip] = await db
      .select()
      .from(shipments)
      .where(eq(shipments.id, SH_CLEAN_ID));
    expect(updatedShip.status).toBe("DELIVERED");

    // Re-calling confirm-epod must be strictly idempotent (zero duplicate AR invoices)
    const secondPost = await app.inject({
      method: "POST",
      url: `/api/road-freight/epod-closure/${CMR_CLEAN_ID}/confirm-epod`,
      payload: {
        signatoryName: "Atlas Test Receiver",
        consigneeRemarks: "Received intact on Dock 2",
      },
    });
    expect(secondPost.statusCode).toBe(200);
    expect(secondPost.json().draftArInvoice.created).toBe(false);

    const persistedInvoices = await db
      .select()
      .from(invoices)
      .where(eq(invoices.shipmentId, SH_CLEAN_ID));
    expect(persistedInvoices).toHaveLength(1);
  });

  it("holds AR auto-drafting and opens an OS&D exception when Box 24 damage remarks are recorded", async () => {
    const res = await app.inject({
      method: "POST",
      url: `/api/road-freight/epod-closure/${CMR_OSD_ID}/confirm-epod`,
      payload: {
        signatoryName: "Atlas Test Receiver Paris",
        consigneeRemarks: "2 pallets damaged and wet on arrival",
        hasDamageReservation: true,
      },
    });

    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.assessment.verdict).toBe("BILLING_HOLD_OSD");
    expect(body.draftArInvoice).toBeNull();
    expect(body.osdException).not.toBeNull();
    expect(body.osdException.category).toBe("OSD_DAMAGE_CLAIM");
    expect(body.osdException.created).toBe(true);

    // Zero AR invoices created for the damaged shipment
    const persistedInvoices = await db
      .select()
      .from(invoices)
      .where(eq(invoices.shipmentId, SH_OSD_ID));
    expect(persistedInvoices).toHaveLength(0);

    // Shipment is still marked DELIVERED with DELIVERED_WITH_OSD_REMARKS log
    const [updatedShip] = await db
      .select()
      .from(shipments)
      .where(eq(shipments.id, SH_OSD_ID));
    expect(updatedShip.status).toBe("DELIVERED");
  });
});
