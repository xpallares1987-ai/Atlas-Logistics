/**
 * @file ftz-inventory-tariff-optimizer.engine.test.ts
 * @description Unit tests for Autonomous Multimodal FTZ Inventory & Inverted Tariff Optimizer Engine (ADR 0054 / T-82).
 * @module @atlas/tests/customs
 * @see {@link docs/adr/0054-autonomous-multimodal-ftz-inventory-and-inverted-tariff-optimizer.md}
 */

import { describe, it, expect } from "vitest";
import {
  evaluateInvertedTariffArbitrage,
  calculateWeeklyEntryMpfSavings,
  synthesizeFtzOptimizationDossier,
  type FinishedGoodBom,
  type WeeklyEntryMpfInput,
} from "../../src/scm/engines/ftz-inventory-tariff-optimizer.engine.js";

describe("Autonomous Multimodal FTZ Inventory & Inverted Tariff Optimizer Engine (ADR 0054 / T-82)", () => {
  const sampleBom: FinishedGoodBom = {
    productId: "FG-TELECOM-5G-ROUTER",
    productName: "Carrier-Grade 5G Cellular Gateway",
    hsCode: "8517.62.00.50",
    finishedProductDutyRatePercentage: 0.0, // Finished good has 0% duty rate (ITA-1 duty-free)
    productionBatchUnits: 10000,
    directExportPercentage: 20, // 20% exported directly (duty-free under FTZ)
    domesticConsumptionPercentage: 80, // 80% domestic consumption
    averageInventoryDwellDays: 45,
    annualWaccPercentage: 8.0,
    components: [
      {
        componentId: "COMP-CHIPSET-MODEM",
        description: "Qualcomm Baseband Modem IC",
        hsCode: "8542.31.00.00",
        originCountry: "TW",
        customsStatus: "NON_PRIVILEGED_FOREIGN",
        unitCost: 45.0,
        currency: "USD",
        componentDutyRatePercentage: 2.5, // 2.5% component duty
        quantityRequired: 1,
        scrapRatePercentage: 2.0, // 2% scrap
      },
      {
        componentId: "COMP-RF-FRONTEND",
        description: "RF Power Amplifier Module",
        hsCode: "8543.70.99.60",
        originCountry: "KR",
        customsStatus: "NON_PRIVILEGED_FOREIGN",
        unitCost: 30.0,
        currency: "USD",
        componentDutyRatePercentage: 4.5, // 4.5% component duty
        quantityRequired: 2,
        scrapRatePercentage: 1.5, // 1.5% scrap
      },
      {
        componentId: "COMP-CNC-ALUM-CHASSIS",
        description: "Extruded Aluminum Enclosure",
        hsCode: "7616.99.51.90",
        originCountry: "CN",
        customsStatus: "NON_PRIVILEGED_FOREIGN",
        unitCost: 25.0,
        currency: "USD",
        componentDutyRatePercentage: 6.5, // 6.5% inverted tariff
        quantityRequired: 1,
        scrapRatePercentage: 5.0, // 5% machining scrap
      },
      {
        componentId: "COMP-POWER-SUPPLY-DOM",
        description: "Domestic UL Power Transformer",
        hsCode: "8504.40.95.80",
        originCountry: "US",
        customsStatus: "DOMESTIC", // Domestic origin: 0% customs duty
        unitCost: 15.0,
        currency: "USD",
        componentDutyRatePercentage: 0.0,
        quantityRequired: 1,
        scrapRatePercentage: 1.0,
      },
    ],
  };

  it("should calculate inverted tariff arbitrage and recommend NPF election correctly", () => {
    const analysis = evaluateInvertedTariffArbitrage(sampleBom);

    expect(analysis.productionBatchUnits).toBe(10000);
    expect(analysis.currency).toBe("USD");
    expect(analysis.totalBatchComponentsValue).toBe(
      45.0 * 10000 + 30.0 * 2 * 10000 + 25.0 * 10000 + 15.0 * 10000,
    ); // 450,000 + 600,000 + 250,000 + 150,000 = 1,450,000

    // Component duties without FTZ (100% of imported parts taxed):
    // CHIPSET: 450,000 * 2.5% = $11,250
    // RF FRONTEND: 600,000 * 4.5% = $27,000
    // CHASSIS: 250,000 * 6.5% = $16,250
    // DOMESTIC: $0
    // Total duty without FTZ = 11,250 + 27,000 + 16,250 = $54,500
    expect(analysis.totalDutyWithoutFtz).toBe(54500);

    // Because finished good rate is 0%, optimal recommended status for all foreign components is NON_PRIVILEGED_FOREIGN
    const chassis = analysis.componentDetails.find(
      (c) => c.componentId === "COMP-CNC-ALUM-CHASSIS",
    );
    expect(chassis?.optimalRecommendedStatus).toBe("NON_PRIVILEGED_FOREIGN");
    expect(chassis?.netDutySavings).toBeGreaterThan(0);

    // Re-export relief (20% of foreign usable components exported directly duty-free):
    // 20% of usable component values.
    expect(analysis.reExportDutyEliminated).toBeGreaterThan(10000);

    // Inverted tariff savings on the domestic 80%:
    expect(analysis.invertedTariffSavings).toBeGreaterThan(40000);

    // Scrap duty eliminated (defective/scrap parts destroyed in zone incur 0 duty):
    expect(analysis.scrapDutyEliminated).toBeGreaterThan(1000);

    // Total net FTZ benefit must include duty deferral NPV + savings
    expect(analysis.totalNetFtzBenefit).toBeGreaterThan(50000);
  });

  it("should recommend PRIVILEGED_FOREIGN status if finished good rate is higher than component rate", () => {
    const highDutyFinishedGoodBom: FinishedGoodBom = {
      productId: "FG-LUXURY-FOOTWEAR",
      productName: "Specialty Sports Footwear",
      hsCode: "6403.99.90.65",
      finishedProductDutyRatePercentage: 20.0, // 20% on finished good
      productionBatchUnits: 1000,
      directExportPercentage: 0,
      domesticConsumptionPercentage: 100,
      averageInventoryDwellDays: 30,
      annualWaccPercentage: 6.0,
      components: [
        {
          componentId: "COMP-RUBBER-OUTSOLE",
          description: "Vulcanized Rubber Outsole",
          hsCode: "4016.99.15.00",
          originCountry: "VN",
          customsStatus: "NON_PRIVILEGED_FOREIGN",
          unitCost: 10.0,
          currency: "USD",
          componentDutyRatePercentage: 4.0, // 4% component rate
          quantityRequired: 1,
          scrapRatePercentage: 1.0,
        },
      ],
    };

    const analysis = evaluateInvertedTariffArbitrage(highDutyFinishedGoodBom);

    const outsole = analysis.componentDetails[0];
    expect(outsole?.optimalRecommendedStatus).toBe("PRIVILEGED_FOREIGN");
    expect(outsole?.statusRationale).toContain(
      "Privileged Foreign (PF) Benefit",
    );
  });

  it("should calculate weekly entry MPF consolidation savings accurately", () => {
    const volumeProfile: WeeklyEntryMpfInput = {
      annualShipmentCount: 520, // 2 shipments per day for 260 working days
      averageShipmentValue: 125000,
      mpfAdValoremRatePercentage: 0.3464, // 0.3464%
      mpfMinPerEntry: 31.67,
      mpfMaxPerEntry: 614.35,
      customsBrokerFilingFeePerEntry: 125.0,
    };

    const result = calculateWeeklyEntryMpfSavings(volumeProfile);

    expect(result.annualShipmentCount).toBe(520);
    expect(result.dailyEntriesAnnualCount).toBe(520);
    expect(result.weeklyEntriesAnnualCount).toBe(52);

    // Standard daily entry MPF: 125,000 * 0.003464 = 433.00 (within $31.67 and $614.35)
    // 520 * 433 = 225,160
    expect(result.dailyFilingMpfCost).toBe(225160);

    // Weekly entry value = (125,000 * 520) / 52 = 1,250,000
    // 0.3464% of 1.25M is 4,330, which hits statutory max $614.35!
    // 52 * 614.35 = $31,946.20
    expect(result.weeklyConsolidatedMpfCost).toBe(31946.2);

    // MPF savings = 225,160 - 31,946.20 = 193,213.80
    expect(result.annualMpfSavings).toBe(193213.8);

    // Brokerage fee savings:
    // Without FTZ: 520 * 125 = $65,000
    // With FTZ: 52 * 125 = $6,500
    // Savings: $58,500
    expect(result.annualBrokerageSavings).toBe(58500);

    expect(result.totalAnnualAdministrativeSavings).toBe(193213.8 + 58500);
    expect(result.statutoryLegalBasis).toContain("19 U.S.C. § 1484");
  });

  it("should synthesize a fully compliant FTZ regulatory XML dossier", () => {
    const analysis = evaluateInvertedTariffArbitrage(sampleBom);
    const mpf = calculateWeeklyEntryMpfSavings({
      annualShipmentCount: 520,
      averageShipmentValue: 125000,
      mpfAdValoremRatePercentage: 0.3464,
      mpfMinPerEntry: 31.67,
      mpfMaxPerEntry: 614.35,
      customsBrokerFilingFeePerEntry: 125.0,
    });

    const dossier = synthesizeFtzOptimizationDossier({
      companyName: "Atlas Global Logistics Hub LLC",
      ftzZoneNumber: "FTZ-049",
      customsAuthorityCode: "US_CBP",
      authorizedOfficer: "Atlas Customs Director",
      dossierReference: "DOS-2026-FTZ-0089",
      bomEvaluation: analysis,
      mpfResult: mpf,
    });

    expect(dossier.dossierReference).toBe("DOS-2026-FTZ-0089");
    expect(dossier.ftzZoneNumber).toBe("FTZ-049");
    expect(dossier.customsAuthorityCode).toBe("US_CBP");
    expect(dossier.auditTrailHash).toMatch(/^FTZ-[0-9A-F]{8}$/);
    expect(dossier.xmlDeclarationEnvelope).toContain("<FtzOptimizationDossier");
    expect(dossier.xmlDeclarationEnvelope).toContain(
      "<FtzZoneNumber>FTZ-049</FtzZoneNumber>",
    );
    expect(dossier.xmlDeclarationEnvelope).toContain(
      "<ProductId>FG-TELECOM-5G-ROUTER</ProductId>",
    );
    expect(dossier.xmlDeclarationEnvelope).toContain(
      "<AnnualShipments>520</AnnualShipments>",
    );
    expect(dossier.statutoryCitations.length).toBeGreaterThan(3);
    expect(dossier.totalFinancialImpact.totalNetBenefit).toBeGreaterThan(
      200000,
    );
  });
});
