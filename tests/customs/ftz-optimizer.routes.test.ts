/**
 * @file ftz-optimizer.routes.test.ts
 * @description Fastify integration tests for FTZ Inventory & Inverted Tariff Optimizer REST API routes.
 * @module @atlas/tests/customs
 * @see {@link docs/adr/0054-autonomous-multimodal-ftz-inventory-and-inverted-tariff-optimizer.md}
 */

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import Fastify, { FastifyInstance } from "fastify";
import { ftzOptimizerRoutes } from "../../src/modules/customs/ftz-optimizer.routes.js";

describe("FTZ Optimizer Fastify Routes (/api/customs/ftz)", () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    app = Fastify({ logger: false });
    await app.register(ftzOptimizerRoutes, { prefix: "/api/customs/ftz" });
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
  });

  it("GET /api/customs/ftz/health should return engine readiness", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/api/customs/ftz/health",
    });

    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.status).toBe("OPERATIONAL");
    expect(body.engine).toContain(
      "Atlas Sovereign FTZ Inventory & Inverted Tariff Optimizer",
    );
    expect(body.statutoryFrameworks.length).toBeGreaterThan(1);
  });

  it("POST /api/customs/ftz/evaluate-bom should compute inverted tariff and optimal status election", async () => {
    const payload = {
      productId: "FG-TELECOM-GATEWAY",
      productName: "High-Speed Cellular Router",
      hsCode: "8517.62.00",
      finishedProductDutyRatePercentage: 0.0,
      productionBatchUnits: 5000,
      directExportPercentage: 10,
      domesticConsumptionPercentage: 90,
      averageInventoryDwellDays: 30,
      annualWaccPercentage: 7.0,
      components: [
        {
          componentId: "COMP-CHIP",
          description: "Processor SoC",
          hsCode: "8542.31.00",
          quantityRequired: 1,
          unitCost: 50.0,
          currency: "USD",
          componentDutyRatePercentage: 3.5,
          customsStatus: "NON_PRIVILEGED_FOREIGN",
          scrapRatePercentage: 2.0,
          originCountry: "KR",
        },
        {
          componentId: "COMP-CASE",
          description: "Molded Enclosure",
          hsCode: "3926.90.99",
          quantityRequired: 1,
          unitCost: 10.0,
          currency: "USD",
          componentDutyRatePercentage: 5.3,
          customsStatus: "NON_PRIVILEGED_FOREIGN",
          scrapRatePercentage: 4.0,
          originCountry: "CN",
        },
      ],
    };

    const res = await app.inject({
      method: "POST",
      url: "/api/customs/ftz/evaluate-bom",
      payload,
    });

    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.productId).toBe("FG-TELECOM-GATEWAY");
    expect(body.totalDutyWithoutFtz).toBeGreaterThan(0);
    expect(body.invertedTariffSavings).toBeGreaterThan(0);
    expect(body.scrapDutyEliminated).toBeGreaterThan(0);
    expect(body.totalNetFtzBenefit).toBeGreaterThan(0);
    expect(body.componentDetails.length).toBe(2);
    expect(body.componentDetails[0].optimalRecommendedStatus).toBe(
      "NON_PRIVILEGED_FOREIGN",
    );
  });

  it("POST /api/customs/ftz/weekly-entry-savings should compute statutory MPF and brokerage savings", async () => {
    const payload = {
      annualShipmentCount: 600,
      averageShipmentValue: 150000,
      mpfAdValoremRatePercentage: 0.3464,
      mpfMinPerEntry: 31.67,
      mpfMaxPerEntry: 614.35,
      customsBrokerFilingFeePerEntry: 150.0,
    };

    const res = await app.inject({
      method: "POST",
      url: "/api/customs/ftz/weekly-entry-savings",
      payload,
    });

    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.annualShipmentCount).toBe(600);
    expect(body.weeklyEntriesAnnualCount).toBe(52);
    expect(body.annualMpfSavings).toBeGreaterThan(200000);
    expect(body.annualBrokerageSavings).toBeGreaterThan(70000);
    expect(body.totalAnnualAdministrativeSavings).toBeGreaterThan(250000);
  });

  it("POST /api/customs/ftz/dossier should synthesize compliance audit dossier and XML envelope", async () => {
    const payload = {
      companyName: "Atlas Advanced Logistics Inc.",
      ftzZoneNumber: "FTZ-124",
      customsAuthorityCode: "US_CBP",
      authorizedOfficer: "Director of Trade Compliance",
      dossierReference: "DOS-2026-FTZ-901",
      mpfInput: {
        annualShipmentCount: 300,
        averageShipmentValue: 100000,
      },
    };

    const res = await app.inject({
      method: "POST",
      url: "/api/customs/ftz/dossier",
      payload,
    });

    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.dossierReference).toBe("DOS-2026-FTZ-901");
    expect(body.ftzZoneNumber).toBe("FTZ-124");
    expect(body.auditTrailHash).toMatch(/^FTZ-[0-9A-F]{8}$/);
    expect(body.xmlDeclarationEnvelope).toContain("<FtzOptimizationDossier");
    expect(body.xmlDeclarationEnvelope).toContain(
      "<FtzZoneNumber>FTZ-124</FtzZoneNumber>",
    );
  });

  it("POST /api/customs/ftz/evaluate-bom should return 400 for invalid payload", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/customs/ftz/evaluate-bom",
      payload: { invalid: true },
    });

    expect(res.statusCode).toBe(400);
    const body = res.json();
    expect(body.error).toBe("INVALID_BOM_PAYLOAD");
  });
});
