/**
 * @file customs-valuation-transfer-pricing.engine.test.ts
 * @description Comprehensive test suite for WTO Customs Valuation Agreement (Articles 1–7),
 * Article 8 additions/deductions, and OECD Transfer Pricing true-up reconciler engine.
 * @module @atlas/tests/customs/valuation-transfer-pricing
 * @see {@link docs/adr/0052-autonomous-customs-valuation-and-transfer-pricing-reconciler.md}
 */

import { describe, it, expect } from "vitest";
import {
  evaluateCustomsValuation,
  calculateAssistAllocation,
  reconcileTransferPricingTrueUp,
  generateValuationDossier,
  type CustomsValuationInput,
  type TransferPricingTrueUpInput,
  type AssistItem,
} from "../../src/scm/engines/customs-valuation-transfer-pricing.engine.js";

describe("Customs Valuation & Transfer Pricing Reconciler Engine", () => {
  describe("WTO Article 1: Transaction Value & Article 8 Adjustments", () => {
    it("should accurately determine customs value and duty payable for arm's length transaction under Article 1 on CIF basis", () => {
      const input: CustomsValuationInput = {
        declarationReference: "DEC-2026-US-001",
        importingCountry: "ES",
        valuationBasis: "CIF",
        invoicePrice: 50000,
        currency: "EUR",
        exchangeRateToLocal: 1.0,
        goodsDescription: "Industrial Robotic Actuators",
        hsCode: "8479.89.97",
        statutoryDutyRatePercentage: 2.5,
        relationshipTest: {
          arePartiesRelated: false,
          priceInfluencedByRelationship: false,
        },
        article8Additions: {
          sellingCommissionsAndBrokerage: 1500,
          containersAndPackingCosts: 800,
          royaltiesAndLicenseFees: 2000,
          internationalFreightToPortOfImport: 3200,
          internationalInsurance: 450,
        },
        article8Deductions: {
          domesticTransportAfterImportation: 600,
          dutiesAndTaxesPaidInImportCountry: 0,
        },
      };

      const result = evaluateCustomsValuation(input);

      expect(result.selectedMethod).toBe("ARTICLE_1_TRANSACTION_VALUE");
      expect(result.hierarchyStep).toBe(1);
      // Base: 50000 + Additions (1500+800+2000+3200+450 = 7950) - Deductions (600) = 57350
      expect(result.basePriceDeclared).toBe(50000);
      expect(result.totalAdditions).toBe(7950);
      expect(result.totalDeductions).toBe(600);
      expect(result.dutiableCustomsValue).toBe(57350);
      // Duty at 2.5%: 57350 * 0.025 = 1433.75
      expect(result.dutyPayable).toBe(1433.75);
      expect(result.complianceWarnings.length).toBe(0);
      expect(result.itemizedAdjustments.length).toBe(6);
    });

    it("should exclude international freight and insurance when valuing in FOB jurisdiction (e.g. United States)", () => {
      const input: CustomsValuationInput = {
        declarationReference: "CBP-ENTRY-9921",
        importingCountry: "US",
        valuationBasis: "FOB",
        invoicePrice: 100000,
        currency: "USD",
        exchangeRateToLocal: 1.0,
        goodsDescription: "High Precision CNC Lathe",
        hsCode: "8458.11.00",
        statutoryDutyRatePercentage: 4.4,
        relationshipTest: {
          arePartiesRelated: false,
          priceInfluencedByRelationship: false,
        },
        article8Additions: {
          internationalFreightToPortOfImport: 8500, // Should be excluded in FOB jurisdiction
          containersAndPackingCosts: 1200,
        },
        article8Deductions: {
          buyingCommissions: 1500, // Non-dutiable buying commissions deduction
        },
      };

      const result = evaluateCustomsValuation(input);

      expect(result.selectedMethod).toBe("ARTICLE_1_TRANSACTION_VALUE");
      expect(result.valuationBasis).toBe("FOB");
      // Dutiable = 100000 + 1200 (packing) - 1500 (buying comms) = 99700
      expect(result.dutiableCustomsValue).toBe(99700);
      // Duty at 4.4%: 99700 * 0.044 = 4386.80
      expect(result.dutyPayable).toBe(4386.8);
      // Warning about FOB freight exclusion
      expect(
        result.complianceWarnings.some((w) =>
          w.includes("FOB Jurisdiction Rule"),
        ),
      ).toBe(true);
    });

    it("should accurately prorate assist values across shipments", () => {
      const directAssist: AssistItem = {
        assistType: "TOOLS_DIES_MOLDS",
        description: "Custom injection mold",
        totalCostOrValue: 25000,
        allocationMethod: "DIRECT_SHIPMENT",
      };
      expect(calculateAssistAllocation(directAssist)).toBe(25000);

      const unitProratedAssist: AssistItem = {
        assistType: "ENGINEERING_RND_OUTSIDE_IMPORT_COUNTRY",
        description: "Specialized CAD design done in Switzerland",
        totalCostOrValue: 100000,
        allocationMethod: "TOTAL_UNITS_PRODUCED",
        totalProducedUnits: 10000,
        shipmentUnits: 2500,
      };
      // 100000 / 10000 * 2500 = 25000
      expect(calculateAssistAllocation(unitProratedAssist)).toBe(25000);
    });
  });

  describe("Related Party Examination & Secondary Valuation Hierarchy (Articles 2–7)", () => {
    it("should accept Article 1 transaction value between related parties if test values are met", () => {
      const input: CustomsValuationInput = {
        declarationReference: "DEC-AFFILIATE-001",
        importingCountry: "ES",
        valuationBasis: "CIF",
        invoicePrice: 40000,
        currency: "EUR",
        exchangeRateToLocal: 1.0,
        goodsDescription: "Polymer Pellets",
        hsCode: "3901.10.00",
        statutoryDutyRatePercentage: 6.5,
        relationshipTest: {
          arePartiesRelated: true,
          relationshipType: "AFFILIATED_CORPORATION",
          priceInfluencedByRelationship: true,
          testValueComparison: {
            passesTestValue: true,
            testValueReference:
              "Identical goods benchmark to unrelated EU buyer (DEC-2026-EU-089)",
            benchmarkCustomsValue: 40500,
            variancePercentage: 1.2,
          },
        },
      };

      const result = evaluateCustomsValuation(input);
      expect(result.selectedMethod).toBe("ARTICLE_1_TRANSACTION_VALUE");
      expect(
        result.complianceWarnings.some((w) =>
          w.includes("Related parties transaction accepted"),
        ),
      ).toBe(true);
    });

    it("should reject Article 1 when relationship influenced price and fall back to Article 2 (Identical Goods)", () => {
      const input: CustomsValuationInput = {
        declarationReference: "DEC-AFFILIATE-REJECT",
        importingCountry: "ES",
        valuationBasis: "CIF",
        invoicePrice: 20000, // Artificially low price
        currency: "EUR",
        exchangeRateToLocal: 1.0,
        goodsDescription: "Electronic Sensor Arrays",
        hsCode: "9031.80.00",
        statutoryDutyRatePercentage: 3.0,
        relationshipTest: {
          arePartiesRelated: true,
          relationshipType: "COMMON_PARENT",
          priceInfluencedByRelationship: true,
          testValueComparison: {
            passesTestValue: false,
          },
        },
        secondaryValuationData: {
          identicalGoodsUnitValue: 350,
          identicalGoodsUnits: 100, // 35,000 total identical goods value
        },
      };

      const result = evaluateCustomsValuation(input);
      expect(result.selectedMethod).toBe("ARTICLE_2_IDENTICAL_GOODS");
      expect(result.hierarchyStep).toBe(2);
      expect(result.dutiableCustomsValue).toBe(35000);
      expect(result.dutyPayable).toBe(1050); // 35000 * 0.03
      expect(
        result.complianceWarnings.some((w) =>
          w.includes("WTO Article 1 rejected"),
        ),
      ).toBe(true);
    });

    it("should support Article 4 reversal requesting Article 6 Computed Value before Article 5", () => {
      const input: CustomsValuationInput = {
        declarationReference: "DEC-COMPUTED-REV",
        importingCountry: "ES",
        valuationBasis: "CIF",
        invoicePrice: 0,
        currency: "EUR",
        exchangeRateToLocal: 1.0,
        goodsDescription: "Custom Fabricated Titanium Assemblies",
        hsCode: "8108.90.00",
        statutoryDutyRatePercentage: 4.0,
        relationshipTest: {
          arePartiesRelated: true,
          priceInfluencedByRelationship: true,
        },
        secondaryValuationData: {
          reverseArticles5And6Requested: true,
          computedMaterialsAndFabricationCosts: 45000,
          computedProfitAndGeneralExpenses: 9000,
          computedFreightInsuranceAssists: 3000,
          deductiveUnitResalePrice: 70000,
        },
      };

      const result = evaluateCustomsValuation(input);
      expect(result.selectedMethod).toBe("ARTICLE_6_COMPUTED_VALUE");
      expect(result.hierarchyStep).toBe(6);
      expect(result.dutiableCustomsValue).toBe(57000); // 45000 + 9000 + 3000
    });
  });

  describe("OECD Transfer Pricing Year-End True-Up Reconciler", () => {
    const historicalDeclarations = [
      {
        entryNumber: "ENTRY-Q1-001",
        entryDate: "2026-03-15",
        originalDeclaredCustomsValue: 200000,
        originalDutyPaid: 8000,
        effectiveDutyRatePercentage: 4.0,
        hsCode: "8471.50.00",
        currency: "EUR",
        quantityUnits: 500,
      },
      {
        entryNumber: "ENTRY-Q2-002",
        entryDate: "2026-06-20",
        originalDeclaredCustomsValue: 300000,
        originalDutyPaid: 12000,
        effectiveDutyRatePercentage: 4.0,
        hsCode: "8471.50.00",
        currency: "EUR",
        quantityUnits: 750,
      },
      {
        entryNumber: "ENTRY-Q3-003",
        entryDate: "2026-09-10",
        originalDeclaredCustomsValue: 500000,
        originalDutyPaid: 20000,
        effectiveDutyRatePercentage: 4.0,
        hsCode: "8471.50.00",
        currency: "EUR",
        quantityUnits: 1250,
      },
    ];

    it("should correctly compute duty refunds for downward compensating adjustments (credit note)", () => {
      const tpInput: TransferPricingTrueUpInput = {
        fiscalYear: 2026,
        entityTaxId: "ES-B99281726",
        entityName: "Atlas Electronics Iberia S.L.",
        counterpartyName: "Atlas Global Manufacturing Corp (Singapore)",
        transferPricingMethod: "TNMM",
        targetOperatingMarginPercentage: 4.5,
        actualOperatingMarginPercentage: 2.1, // Margin too low -> parent issues credit note
        intercompanyAdjustmentAmount: 100000, // 100k price reduction
        adjustmentType: "DOWNWARD_COMPENSATING_CREDIT",
        allocationStrategy: "PRO_RATA_VALUE",
        historicalDeclarations,
      };

      const result = reconcileTransferPricingTrueUp(tpInput);

      expect(result.statutoryFilingType).toBe("DUTY_REFUND_APPLICATION");
      expect(result.totalAdjustmentAmount).toBe(100000);
      expect(result.totalOriginalDeclaredValue).toBe(1000000); // 200k + 300k + 500k
      expect(result.totalAdjustedCustomsValue).toBe(900000); // 1,000,000 - 100,000
      expect(result.totalOriginalDutyPaid).toBe(40000);
      expect(result.totalRecalculatedDutyPayable).toBe(36000); // 900k * 4%
      expect(result.totalRefundEligible).toBe(4000); // 40k - 36k = 4k refund
      expect(result.totalSupplementaryDutyPayable).toBe(0);
      expect(result.netDutyVariance).toBe(-4000);

      // Verify pro-rata allocation across the 3 entries
      expect(result.reconciledEntries[0].allocatedAdjustmentAmount).toBe(20000); // 20%
      expect(result.reconciledEntries[0].dutyVariance).toBe(-800);
      expect(result.reconciledEntries[1].allocatedAdjustmentAmount).toBe(30000); // 30%
      expect(result.reconciledEntries[1].dutyVariance).toBe(-1200);
      expect(result.reconciledEntries[2].allocatedAdjustmentAmount).toBe(50000); // 50%
      expect(result.reconciledEntries[2].dutyVariance).toBe(-2000);
    });

    it("should correctly compute supplementary duty liabilities for upward compensating adjustments (debit note)", () => {
      const tpInput: TransferPricingTrueUpInput = {
        fiscalYear: 2026,
        entityTaxId: "ES-B99281726",
        entityName: "Atlas Electronics Iberia S.L.",
        counterpartyName: "Atlas Global Manufacturing Corp",
        transferPricingMethod: "TNMM",
        targetOperatingMarginPercentage: 4.5,
        actualOperatingMarginPercentage: 7.8, // Margin too high -> retroactive price increase
        intercompanyAdjustmentAmount: 80000, // 80k price increase
        adjustmentType: "UPWARD_COMPENSATING_DEBIT",
        allocationStrategy: "PRO_RATA_VALUE",
        historicalDeclarations,
      };

      const result = reconcileTransferPricingTrueUp(tpInput);

      expect(result.statutoryFilingType).toBe("SUPPLEMENTARY_DUTY_DISCLOSURE");
      expect(result.totalAdjustedCustomsValue).toBe(1080000); // 1,000,000 + 80,000
      expect(result.totalRecalculatedDutyPayable).toBe(43200); // 1,080,000 * 4%
      expect(result.totalSupplementaryDutyPayable).toBe(3200); // 80k * 4% = 3,200
      expect(result.totalRefundEligible).toBe(0);
      expect(result.netDutyVariance).toBe(3200);
      expect(
        result.recommendations.some((r) =>
          r.includes("URGENT: Submit prior disclosure"),
        ),
      ).toBe(true);
    });
  });

  describe("Regulatory Dossier & XML Envelope Synthesis", () => {
    it("should generate a complete audit dossier and XML envelope", () => {
      const tpInput: TransferPricingTrueUpInput = {
        fiscalYear: 2026,
        entityTaxId: "ES-B99281726",
        entityName: "Atlas Logistics Iberia",
        counterpartyName: "Atlas Global Logistics Ltd",
        transferPricingMethod: "TNMM",
        targetOperatingMarginPercentage: 5.0,
        actualOperatingMarginPercentage: 2.0,
        intercompanyAdjustmentAmount: 50000,
        adjustmentType: "DOWNWARD_COMPENSATING_CREDIT",
        allocationStrategy: "PRO_RATA_VALUE",
        historicalDeclarations: [
          {
            entryNumber: "ENTRY-01",
            entryDate: "2026-05-01",
            originalDeclaredCustomsValue: 500000,
            originalDutyPaid: 25000,
            effectiveDutyRatePercentage: 5.0,
            hsCode: "8471.50.00",
            currency: "EUR",
          },
        ],
      };

      const tpResult = reconcileTransferPricingTrueUp(tpInput);
      const dossier = generateValuationDossier({
        tpReconciliation: tpResult,
        applicantCompany: "Atlas Logistics Iberia S.L.",
        authorizedOfficer: "Elena Navarro, Head of Customs Compliance",
        dossierReference: "DOSSIER-VAL-2026-004",
        customsAuthorityCode: "ES_AEAT",
      });

      expect(dossier.dossierReference).toBe("DOSSIER-VAL-2026-004");
      expect(dossier.customsAuthorityCode).toBe("ES_AEAT");
      expect(dossier.declarationsAuditedCount).toBe(1);
      expect(dossier.netFinancialExposure.dutyRefundClaimable).toBe(2500); // 50k * 5% = 2500
      expect(dossier.xmlDeclarationEnvelope).toContain(
        "<CustomsValuationDossier",
      );
      expect(dossier.xmlDeclarationEnvelope).toContain(
        "<EntryNumber>ENTRY-01</EntryNumber>",
      );
      expect(dossier.statutoryCitations.length).toBeGreaterThanOrEqual(4);
      expect(dossier.auditTrailHash).toMatch(/^VAL-[0-9A-F]{8}$/);
    });
  });
});
