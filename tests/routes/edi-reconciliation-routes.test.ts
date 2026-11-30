import { describe, it, expect, beforeAll, afterAll } from "vitest";
import Fastify, { FastifyInstance } from "fastify";
import ediReconciliationRoutes from "../../src/routes/edi-reconciliation.routes.js";
import { db } from "../../src/db/index.js";
import {
  ediStatusMilestones,
  ediCarrierInvoices,
  ediCarrierInvoiceLines,
  ediChargeDiscrepancies,
} from "../../src/db/schema/edi_reconciliation.js";
import { eq } from "drizzle-orm";

describe("B2B EDI 310/315/214 Reconciliation REST API (T-86 / ADR 0058)", () => {
  let app: FastifyInstance;
  const testBooking = "BKG-TEST-EDI-2026-99";
  const testInvoiceNumber = "INV-TEST-EDI-9901";

  beforeAll(async () => {
    app = Fastify();
    await app.register(ediReconciliationRoutes, {
      prefix: "/api/edi/reconciliation",
    });
    await app.ready();
  });

  afterAll(async () => {
    // Cleanup
    await db
      .delete(ediStatusMilestones)
      .where(eq(ediStatusMilestones.bookingReference, testBooking));
    await db
      .delete(ediCarrierInvoices)
      .where(eq(ediCarrierInvoices.invoiceNumber, testInvoiceNumber));
    await app.close();
  });

  it("POST /api/edi/reconciliation/milestone should ingest milestone and validate sequence", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/edi/reconciliation/milestone",
      payload: {
        bookingReference: testBooking,
        containerNumber: "MSKU1234567",
        carrierScac: "MAEU",
        transactionSet: "315_OCEAN",
        statusCode: "VD",
        milestoneName: "VESSEL_DEPARTURE",
        eventTimestamp: "2026-11-20T12:00:00Z",
        locationUnlocode: "ESVLC",
        vesselName: "Maersk Mc-Kinney Moller",
        voyageNumber: "2601W",
      },
    });

    expect(res.statusCode).toBe(201);
    const body = res.json();
    expect(body.milestone).toBeDefined();
    expect(body.milestone.bookingReference).toBe(testBooking);
    expect(body.validation.isValid).toBe(true);
  });

  it("GET /api/edi/reconciliation/milestones/:bookingReference should return chronological history", async () => {
    const res = await app.inject({
      method: "GET",
      url: `/api/edi/reconciliation/milestones/${testBooking}`,
    });

    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(Array.isArray(body)).toBe(true);
    expect(body.length).toBeGreaterThanOrEqual(1);
    expect(body[0].carrierScac).toBe("MAEU");
  });

  it("POST /api/edi/reconciliation/invoice-310 should reconcile invoice lines with dual tolerance", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/edi/reconciliation/invoice-310",
      payload: {
        carrierScac: "MAEU",
        invoiceNumber: testInvoiceNumber,
        invoiceDate: "2026-11-25",
        bookingReference: testBooking,
        currency: "USD",
        lines: [
          {
            lineNumber: 1,
            chargeCode: "400",
            description: "Base Ocean Freight",
            containerNumber: "MSKU1234567",
            billedAmount: 2515.0, // Variance $15.00 <= $25.00 -> Approved
            expectedAmount: 2500.0,
          },
          {
            lineNumber: 2,
            chargeCode: "DEM",
            description: "Carrier Demurrage Surcharge",
            containerNumber: "MSKU1234567",
            billedAmount: 350.0, // Unexpected demurrage -> Flagged
            expectedAmount: 0.0,
          },
        ],
      },
    });

    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.overallStatus).toBe("DISCREPANCY_FLAGGED");
    expect(body.discrepanciesCount).toBe(1);
    expect(body.discrepancies[0].chargeCode).toBe("DEM");
    expect(body.discrepancies[0].varianceAmount).toBe(350.0);
  });

  it("GET /api/edi/reconciliation/discrepancies should list active discrepancies", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/api/edi/reconciliation/discrepancies",
      query: { carrierScac: "MAEU" },
    });

    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(Array.isArray(body)).toBe(true);
    expect(body.some((d: any) => d.bookingReference === testBooking)).toBe(
      true,
    );
  });
});
