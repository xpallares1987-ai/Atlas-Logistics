/**
 * @file demurrage-ocr-auditor.routes.test.ts
 * @description Fastify route integration tests for Carrier Demurrage OCR & Discrepancy Auditor.
 * @module @atlas/tests/demurrage/demurrage-ocr-auditor.routes.test
 * @see {@link docs/adr/0053-carrier-demurrage-and-detention-invoice-ocr-and-discrepancy-auditor.md}
 */

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import Fastify, { FastifyInstance } from "fastify";
import { demurrageOcrAuditorRoutes } from "../../src/modules/demurrage-dispute/demurrage-ocr-auditor.routes.js";

describe("Demurrage OCR Auditor Fastify Routes", () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    app = Fastify();
    await app.register(demurrageOcrAuditorRoutes, {
      prefix: "/api/demurrage/ocr-auditor",
    });
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
  });

  it("GET /api/demurrage/ocr-auditor/status should return operational status and carrier capabilities", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/api/demurrage/ocr-auditor/status",
    });

    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body);
    expect(body.status).toBe("OPERATIONAL");
    expect(body.supportedCarriers).toBeInstanceOf(Array);
    expect(
      body.supportedCarriers.some((c: { scac: string }) => c.scac === "MAEU"),
    ).toBe(true);
    expect(body.auditRules).toBeInstanceOf(Array);
  });

  it("POST /api/demurrage/ocr-auditor/parse should parse unstructured OCR text into structured invoice", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/demurrage/ocr-auditor/parse",
      payload: {
        rawText: `
MAERSK LINE A/S
INVOICE NUMBER: MAEU-DND-2026-9921
INVOICE DATE: 2026-11-20
B/L: MAEU981042891
CONTAINER: MSKU9284712
Period: 2026-11-06 to 2026-11-15
Total Amount: 2,000.00 USD
`,
      },
    });

    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body);
    expect(body.carrierScac).toBe("MAEU");
    expect(body.invoiceNumber).toBe("MAEU-DND-2026-9921");
    expect(body.containers).toHaveLength(1);
    expect(body.containers[0].containerNumber).toBe("MSKU9284712");
  });

  it("POST /api/demurrage/ocr-auditor/audit should cross-reference against telemetry and return overcharges", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/demurrage/ocr-auditor/audit",
      payload: {
        invoice: {
          carrierName: "Mediterranean Shipping Company (MSC)",
          carrierScac: "MSCU",
          invoiceNumber: "MSC-INV-9901",
          invoiceDate: "2026-11-20",
          currency: "USD",
          containers: [
            {
              containerNumber: "MSCU7819201",
              containerType: "40HC",
              chargeType: "DEMURRAGE",
              billedStartDate: "2026-11-06",
              billedEndDate: "2026-11-14",
              totalBilledDays: 9,
              rateTiers: [
                { fromDay: 1, toDay: 5, dailyRate: 150, currency: "USD" },
                { fromDay: 6, dailyRate: 250, currency: "USD" },
              ],
              totalBilledAmount: 1750,
              currency: "USD",
            },
          ],
          totalInvoiceAmount: 1750,
        },
        telemetryMap: {
          MSCU7819201: {
            containerNumber: "MSCU7819201",
            physicalAvailabilityDate: "2026-11-09", // Pre-availability overcharge
            terminalOutages: [
              {
                startDate: "2026-11-11",
                endDate: "2026-11-11",
                reason: "Terminal Gate Closure",
              },
            ],
          },
        },
      },
    });

    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body);
    expect(body.overallVerdict).toBe("DISPUTE_RECOMMENDED");
    expect(body.totalDisputedAmount).toBeGreaterThan(0);
    expect(body.allDiscrepancies.length).toBeGreaterThanOrEqual(2);
  });

  it("POST /api/demurrage/ocr-auditor/generate-dispute should return formal dispute package with letter", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/demurrage/ocr-auditor/generate-dispute",
      payload: {
        auditResult: {
          invoiceNumber: "MSC-INV-9901",
          carrierName: "Mediterranean Shipping Company (MSC)",
          carrierScac: "MSCU",
          invoiceDate: "2026-11-20",
          totalContainersAudited: 1,
          totalBilledAmount: 1750,
          totalLegitimateAmount: 1150,
          totalDisputedAmount: 600,
          currency: "USD",
          containerBreakdowns: [],
          allDiscrepancies: [
            {
              containerNumber: "MSCU7819201",
              discrepancyCode: "FREE_TIME_TRUNCATION_PRE_AVAILABILITY",
              dateInterval: { from: "2026-11-06", to: "2026-11-08" },
              disputedDays: 3,
              dailyRate: 150,
              disputedAmount: 450,
              currency: "USD",
              legalBasis: "46 U.S.C. § 41104(a)(10)",
              evidenceDescription: "Billed before physical availability",
            },
          ],
          overallVerdict: "DISPUTE_RECOMMENDED",
          summaryRemarks: "Overcharges detected",
        },
        merchant: {
          companyName: "Atlas Logistics Iberia S.L.",
          officerName: "Elena Navarro",
          officerTitle: "Head of Maritime Operations",
          email: "elena.navarro@atlaslogistics.com",
        },
      },
    });

    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body);
    expect(body.disputeReference).toContain("DISP-MSC-INV-9901");
    expect(body.disputeLetterMarkdown).toContain(
      "# FORMAL DEMURRAGE & DETENTION INVOICE DISPUTE NOTICE",
    );
    expect(body.fmcStatutoryCitations).toBeInstanceOf(Array);
  });
});
