/**
 * @file fmc-demurrage.routes.test.ts
 * @description Fastify route integration tests for FMC Demurrage & Detention Dispute Arbitrator.
 * @module @atlas/tests/demurrage/fmc-demurrage.routes.test
 * @see {@link docs/adr/0051-fmc-ocean-demurrage-and-detention-dispute-arbitrator.md}
 */

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import Fastify, { FastifyInstance } from "fastify";
import { fmcDemurrageRoutes } from "../../src/modules/demurrage-dispute/fmc-demurrage.routes.js";

describe("FMC Demurrage & Detention Dispute Fastify Routes", () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    app = Fastify();
    await app.register(fmcDemurrageRoutes, {
      prefix: "/api/demurrage/fmc",
    });
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
  });

  it("GET /api/demurrage/fmc/statutory-elements should return 13 mandatory elements", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/api/demurrage/fmc/statutory-elements",
    });

    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body);
    expect(Array.isArray(body)).toBe(true);
    expect(body).toHaveLength(13);
    expect(body[0]).toHaveProperty("id", "BILL_OF_LADING_NUMBER");
    expect(body[12]).toHaveProperty("id", "FMC_COMPLIANCE_CERTIFICATION");
  });

  it("POST /api/demurrage/fmc/audit-invoice should audit invoice against 46 CFR § 541", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/demurrage/fmc/audit-invoice",
      payload: {
        invoiceNumber: "INV-MSC-2026-9011",
        invoiceDate: "2026-11-20",
        carrierName: "Mediterranean Shipping Company",
        carrierScac: "MSCU",
        billOfLadingNumber: "MSCU9918273",
        containerNumber: "MSKU9284712",
        portOfDischarge: "USLAX",
        containerAvailabilityDate: "2026-11-01",
        earliestReturnDate: "2026-11-06",
        freeTimeStartDate: "2026-11-02",
        freeTimeEndDate: "2026-11-06",
        freeTimeDaysAllowed: 5,
        invoiceDueDate: "2026-12-20",
        lastIncurredDate: "2026-11-10",
        tariffTiers: [
          { fromDay: 1, toDay: 5, dailyRate: 150, currency: "USD" },
        ],
        carrierDisputeContact: "disputes@msc.com",
        hasFmcComplianceCertification: true,
        chargeType: "DEMURRAGE",
        totalAmountInvoiced: 750,
        currency: "USD",
      },
    });

    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body);
    expect(body.isFullyCompliant).toBe(true);
    expect(body.isStatutoryVoid).toBe(false);
    expect(body.complianceScorePercent).toBe(100);
  });

  it("POST /api/demurrage/fmc/evaluate-clock-stoppage should evaluate terminal stop events", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/demurrage/fmc/evaluate-clock-stoppage",
      payload: {
        invoice: {
          invoiceNumber: "INV-CMA-2026-5541",
          invoiceDate: "2026-11-15",
          carrierName: "CMA CGM",
          carrierScac: "CMDU",
          totalAmountInvoiced: 1500,
          chargeType: "DEMURRAGE",
          currency: "USD",
        },
        billedStartDate: "2026-11-01",
        billedEndDate: "2026-11-10",
        stopEvents: [
          {
            id: "stop-01",
            reasonCode: "TERMINAL_GATE_CLOSED",
            description: "Unscheduled gate closure due to severe wind",
            startDate: "2026-11-03",
            endDate: "2026-11-04",
          },
        ],
        tariffTiers: [{ fromDay: 1, dailyRate: 150, currency: "USD" }],
      },
    });

    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body);
    expect(body.totalBilledDays).toBe(10);
    expect(body.unlawfulClockStoppedDays).toBe(2);
    expect(body.lawfulDemurrageDays).toBe(8);
    expect(body.disputedRefundAmount).toBe(300);
  });

  it("POST /api/demurrage/fmc/generate-charge-complaint should synthesize FMC dossier", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/demurrage/fmc/generate-charge-complaint",
      payload: {
        complainantName: "Atlas Global Logistics LLC",
        invoice: {
          invoiceNumber: "INV-HLAG-2026-3391",
          invoiceDate: "2026-11-28",
          carrierName: "Hapag-Lloyd AG",
          carrierScac: "HLCU",
          billOfLadingNumber: "HLCU9918237",
          containerNumber: "HLXU8821920",
          totalAmountInvoiced: 1250,
          chargeType: "DEMURRAGE",
          currency: "USD",
          hasFmcComplianceCertification: false, // Triggers statutory void
        },
      },
    });

    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body);
    expect(body.dossierId).toContain("FMC-HLCU-");
    expect(body.statutoryVoidStatus).toBe(true);
    expect(body.totalDisputedAmount).toBe(1250);
    expect(body.formalDemandLetterText).toContain(
      "FEDERAL MARITIME COMMISSION DISPUTE NOTICE",
    );
    expect(body.xmlComplaintEnvelope).toContain("<FmcChargeComplaint");
  });
});
