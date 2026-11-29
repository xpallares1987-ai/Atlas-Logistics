/**
 * @file customs-valuation.routes.test.ts
 * @description Route integration test suite for WTO Customs Valuation & Transfer Pricing Reconciler.
 * @module @atlas/tests/customs/customs-valuation.routes.test
 * @see {@link docs/adr/0052-autonomous-customs-valuation-and-transfer-pricing-reconciler.md}
 */

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import Fastify, { FastifyInstance } from "fastify";
import { customsValuationRoutes } from "../../src/modules/customs/customs-valuation.routes.js";

describe("Customs Valuation & Transfer Pricing Fastify Routes", () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    app = Fastify();
    await app.register(customsValuationRoutes, {
      prefix: "/api/customs/valuation",
    });
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
  });

  it("GET /api/customs/valuation/status should return operational status and frameworks", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/api/customs/valuation/status",
    });

    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body);
    expect(body.status).toBe("OPERATIONAL");
    expect(body.frameworks).toBeInstanceOf(Array);
    expect(body.supportedValuationMethods).toContain(
      "ARTICLE_1_TRANSACTION_VALUE",
    );
    expect(body.supportedValuationMethods).toContain(
      "ARTICLE_6_COMPUTED_VALUE",
    );
  });

  it("POST /api/customs/valuation/evaluate should calculate dutiable value and duty", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/customs/valuation/evaluate",
      payload: {
        declarationReference: "DUA-VAL-2026-001",
        importingCountry: "ES",
        valuationBasis: "CIF",
        invoicePrice: 80000,
        currency: "EUR",
        exchangeRateToLocal: 1.0,
        goodsDescription: "Industrial Heat Exchangers",
        hsCode: "8419.50.00",
        statutoryDutyRatePercentage: 3.5,
        relationshipTest: {
          arePartiesRelated: false,
          priceInfluencedByRelationship: false,
        },
        article8Additions: {
          sellingCommissionsAndBrokerage: 2000,
          containersAndPackingCosts: 1000,
          internationalFreightToPortOfImport: 4000,
          internationalInsurance: 500,
        },
        article8Deductions: {
          domesticTransportAfterImportation: 1500,
        },
      },
    });

    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body);
    expect(body.declarationReference).toBe("DUA-VAL-2026-001");
    expect(body.selectedMethod).toBe("ARTICLE_1_TRANSACTION_VALUE");
    // 80000 + 7500 (additions) - 1500 (deductions) = 86000
    expect(body.dutiableCustomsValue).toBe(86000);
    expect(body.dutyPayable).toBe(3010); // 86000 * 0.035
    expect(body.itemizedAdjustments.length).toBe(5);
  });

  it("POST /api/customs/valuation/transfer-pricing-reconcile should reconcile true-up and determine duty variance", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/customs/valuation/transfer-pricing-reconcile",
      payload: {
        fiscalYear: 2026,
        entityTaxId: "ES-B88271822",
        entityName: "Atlas Components S.L.",
        counterpartyName: "Atlas Global Corp",
        transferPricingMethod: "TNMM",
        targetOperatingMarginPercentage: 5.0,
        actualOperatingMarginPercentage: 2.5,
        intercompanyAdjustmentAmount: 50000,
        adjustmentType: "DOWNWARD_COMPENSATING_CREDIT",
        allocationStrategy: "PRO_RATA_VALUE",
        historicalDeclarations: [
          {
            entryNumber: "ENT-2026-001",
            entryDate: "2026-04-12",
            originalDeclaredCustomsValue: 250000,
            originalDutyPaid: 10000,
            effectiveDutyRatePercentage: 4.0,
            hsCode: "8471.50.00",
            currency: "EUR",
          },
          {
            entryNumber: "ENT-2026-002",
            entryDate: "2026-08-25",
            originalDeclaredCustomsValue: 250000,
            originalDutyPaid: 10000,
            effectiveDutyRatePercentage: 4.0,
            hsCode: "8471.50.00",
            currency: "EUR",
          },
        ],
      },
    });

    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body);
    expect(body.statutoryFilingType).toBe("DUTY_REFUND_APPLICATION");
    expect(body.totalAdjustmentAmount).toBe(50000);
    expect(body.totalRefundEligible).toBe(2000); // 50k * 4%
    expect(body.reconciledEntries).toHaveLength(2);
    expect(body.reconciledEntries[0].allocatedAdjustmentAmount).toBe(25000);
    expect(body.reconciledEntries[0].dutyVariance).toBe(-1000);
  });

  it("POST /api/customs/valuation/generate-dossier should synthesize structured audit dossier and XML", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/customs/valuation/generate-dossier",
      payload: {
        applicantCompany: "Atlas Logistics Iberia S.L.",
        authorizedOfficer: "Carlos Mendoza, Customs Counsel",
        dossierReference: "DOSSIER-VAL-2026-TEST",
        customsAuthorityCode: "ES_AEAT",
        valuationInput: {
          declarationReference: "DUA-DOSSIER-TEST",
          importingCountry: "ES",
          valuationBasis: "CIF",
          invoicePrice: 40000,
          currency: "EUR",
          exchangeRateToLocal: 1.0,
          goodsDescription: "Optic Fiber Transceivers",
          hsCode: "8517.62.00",
          statutoryDutyRatePercentage: 0.0,
          relationshipTest: {
            arePartiesRelated: false,
            priceInfluencedByRelationship: false,
          },
        },
      },
    });

    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body);
    expect(body.dossierReference).toBe("DOSSIER-VAL-2026-TEST");
    expect(body.customsAuthorityCode).toBe("ES_AEAT");
    expect(body.xmlDeclarationEnvelope).toContain("<CustomsValuationDossier");
    expect(body.auditTrailHash).toMatch(/^VAL-[0-9A-F]{8}$/);
  });

  it("POST /api/customs/valuation/evaluate should return 400 on invalid payload", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/customs/valuation/evaluate",
      payload: {
        // Missing required fields
        declarationReference: "",
      },
    });

    expect(res.statusCode).toBe(400);
    const body = JSON.parse(res.body);
    expect(body.error).toBe("INVALID_VALUATION_PAYLOAD");
  });
});
