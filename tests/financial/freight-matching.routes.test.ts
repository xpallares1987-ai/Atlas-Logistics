import { describe, it, expect, beforeAll, afterAll } from "vitest";
import Fastify, { FastifyInstance } from "fastify";
import { freightMatchingRoutes } from "../../src/routes/financial/freight-matching.routes.js";
import { db } from "../../src/db/index.js";
import {
  freightOcrExtractions,
  freightInvoiceLines,
  threeWayMatchAudits,
} from "../../src/db/schema/freight_matching.js";
import { shipments } from "../../src/db/schema/operations.js";
import { eq } from "drizzle-orm";

describe("Freight Invoice OCR & 3-Way Match Fastify REST API", () => {
  let app: FastifyInstance;
  const testShipmentId = `shp_ocr_test_${Date.now()}`;

  beforeAll(async () => {
    app = Fastify();
    app.addHook("onRequest", async (request) => {
      request.user = { id: "test_operator", role: "OPERATIONS" };
    });
    await app.register(freightMatchingRoutes, {
      prefix: "/api/financial/freight-matching",
    });
    await app.ready();

    // 1. Insert seed shipment
    await db.insert(shipments).values({
      id: testShipmentId,
      companyId: "c-1",
      trackingNumber: `TRK-OCR-${Date.now()}`,
      status: "IN_TRANSIT",
      origin: "ESBCN",
      destination: "USNYC",
    });
  });

  afterAll(async () => {
    await db
      .delete(threeWayMatchAudits)
      .where(eq(threeWayMatchAudits.tenantId, "tenant-default"));
    await db
      .delete(freightInvoiceLines)
      .where(eq(freightInvoiceLines.tenantId, "tenant-default"));
    await db
      .delete(freightOcrExtractions)
      .where(eq(freightOcrExtractions.tenantId, "tenant-default"));
    await db.delete(shipments).where(eq(shipments.id, testShipmentId));
    await app.close();
  });

  it("POST /api/financial/freight-matching/extractions/parse - ingests invoice text, extracts lines, and normalizes charges", async () => {
    const rawSample = `
MAERSK LINE A/S
Invoice Number: MSK-INV-2026-00918
Invoice Date: 2026-11-25
MBL: MSKU889102910
Container: MSKU9284712

Charges:
Ocean Freight 2,400.00 EUR
Bunker Adjustment Factor 360.00 EUR
Terminal Handling Destination 210.00 EUR
`;

    const res = await app.inject({
      method: "POST",
      url: "/api/financial/freight-matching/extractions/parse",
      payload: {
        rawText: rawSample,
        shipmentReference: testShipmentId,
      },
    });

    expect(res.statusCode).toBe(201);
    const body = res.json();
    expect(body.data).toBeDefined();
    expect(body.data.carrierName).toBe("Maersk Line A/S");
    expect(body.data.carrierInvoiceNumber).toBe("MSK-INV-2026-00918");
    expect(body.data.lines.length).toBeGreaterThanOrEqual(3);
    expect(body.data.lines[0].chargeCode).toBe("BAS_FREIGHT");
    expect(body.data.lines[0].billedAmountEur).toBe(2400.0);
  });

  it("POST /api/financial/freight-matching/extractions/:id/reconcile - executes 3-way match against quote", async () => {
    // 1. Fetch created extraction
    const listRes = await app.inject({
      method: "GET",
      url: "/api/financial/freight-matching/extractions",
    });
    expect(listRes.statusCode).toBe(200);
    const extraction = listRes.json().data[0];

    // 2. Reconcile
    const recRes = await app.inject({
      method: "POST",
      url: `/api/financial/freight-matching/extractions/${extraction.id}/reconcile`,
      payload: {
        toleranceThresholdEur: 50.0,
      },
    });

    if (recRes.statusCode !== 200) {
      console.error("Reconcile error body:", recRes.json());
    }

    expect(recRes.statusCode).toBe(200);
    const recData = recRes.json().data;
    expect(recData.matchResult).toBeDefined();
    expect(recData.matchResult.carrierInvoiceTotalEur).toBe(2970.0); // 2400 + 360 + 210
    expect(recData.matchResult.reconciledLines.length).toBeGreaterThanOrEqual(
      3,
    );

    // 3. Verify single extraction details include updated audit
    const detailRes = await app.inject({
      method: "GET",
      url: `/api/financial/freight-matching/extractions/${extraction.id}`,
    });
    expect(detailRes.statusCode).toBe(200);
    const detailData = detailRes.json().data;
    expect(detailData.audit).toBeDefined();
    expect(detailData.audit.carrierInvoiceTotalEur).toBe(2970.0);
  });
});
