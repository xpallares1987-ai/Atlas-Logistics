/**
 * @file customs-cbam-release-engine.test.ts
 * @description Pure unit tests for ADR 0086 Customs & EU CBAM Automated Duty
 * Accrual, Annex I CN Verification, Zero-Markup Disbursement Audit, and
 * 4-Gate Cargo Release Readiness Engine.
 * @module @atlas/tests/customs-cbam-release-engine
 * @see {@link docs/adr/0086-customs-cbam-duty-accrual-and-cargo-release-cohesion.md}
 */

import { describe, expect, it } from "vitest";
import {
  calculateCbamCertificatesAndLiability,
  evaluateCargoReleaseReadiness,
  isTaricCoveredByCbam,
  resolveCbamAnnexISector,
  type EvaluateCargoReleaseInput,
} from "../src/scm/engines/customs-cbam-release.engine.js";

function makeBaseInput(
  overrides: Partial<EvaluateCargoReleaseInput> = {},
): EvaluateCargoReleaseInput {
  return {
    shipmentId: "sh_unit_01",
    companyId: "comp_unit_01",
    clearances: [
      {
        id: "clr_1",
        clearanceNumber: "DUA-2026-ES0801-000901",
        mrn: "26ES00080100901001",
        taricCode: "7208380000",
        status: "LEVANTE_RELEASED",
        routingChannel: "GREEN",
        assessedDutyEur: 1250.5,
        assessedVatEur: 262.61,
        totalDisbursementEur: 1513.11,
        isCbamApplicable: true,
        cbamDeclarationLineId: "cbam_line_1",
      },
    ],
    disbursements: [
      {
        id: "disb_1",
        clearanceId: "clr_1",
        disbursementType: "IMPORT_DUTY",
        incurredCostEur: 1250.5,
        billedRevenueEur: 1250.5,
        markupEur: 0,
        isZeroMarkupValidated: true,
      },
    ],
    cbamCatalogCnCodes: ["7208 38 00", "7601 10 00", "2523 29 00"],
    cbamLines: [
      {
        id: "cbam_line_1",
        duaBox33HsCode: "7208380000",
        totalLineEmissionsTco2e: 42.5,
        lineNetLiabilityEur: 3633.75,
      },
    ],
    eexCarbonPriceEur: 85.5,
    creditHoldStatus: "CLEAR",
    creditHoldReason: null,
    ...overrides,
  };
}

describe("ADR 0086 Customs & EU CBAM Release Engine", () => {
  describe("isTaricCoveredByCbam", () => {
    it("matches normalized Annex I CN prefixes regardless of whitespace or dots", () => {
      const catalog = ["7208 38 00", "7601.10.00"];
      expect(isTaricCoveredByCbam("7208380000", catalog)).toBe(true);
      expect(isTaricCoveredByCbam("7601 10 00 90", catalog)).toBe(true);
      expect(isTaricCoveredByCbam("8504409090", catalog)).toBe(false);
    });

    it("returns false for short or empty TARIC strings", () => {
      expect(isTaricCoveredByCbam("72", ["7208 38 00"])).toBe(false);
      expect(isTaricCoveredByCbam("", ["7208 38 00"])).toBe(false);
    });
  });

  describe("evaluateCargoReleaseReadiness", () => {
    it("returns READY and computes integer-cent CUSTOMS_DUTY + CBAM_LIABILITY accruals when all 4 gates pass", () => {
      const result = evaluateCargoReleaseReadiness(makeBaseInput());

      expect(result.overallStatus).toBe("READY");
      expect(result.canAuthorizeRelease).toBe(true);
      expect(result.blockingCodes).toEqual([]);
      expect(result.cbamRequired).toBe(true);
      expect(result.matchedCbamCnCodes).toEqual(["7208380000"]);

      // Sum of recorded disbursement(s) = 1250.50 -> 125050 cents
      expect(result.totals.dutyAndVatCents).toBe(125050);
      // CBAM liability = 3633.75 -> 363375 cents
      expect(result.totals.cbamLiabilityCents).toBe(363375);
      expect(result.totals.totalLandedComplianceCents).toBe(488425);

      expect(result.plannedAccruals).toHaveLength(2);
      expect(result.plannedAccruals[0]).toMatchObject({
        costCategory: "CUSTOMS_DUTY",
        sourceType: "CUSTOMS_CLEARANCE",
        sourceEntityId: "clr_1",
        amountCents: 125050,
        currency: "EUR",
      });
      expect(result.plannedAccruals[1]).toMatchObject({
        costCategory: "CBAM_LIABILITY",
        sourceType: "CUSTOMS_CLEARANCE",
        sourceEntityId: "cbam_line_1",
        amountCents: 363375,
        currency: "EUR",
      });
    });

    it("blocks Gate 1 when no active customs clearance exists or Levante is pending", () => {
      const missing = evaluateCargoReleaseReadiness(
        makeBaseInput({ clearances: [] }),
      );
      expect(missing.canAuthorizeRelease).toBe(false);
      expect(missing.blockingCodes).toContain("CUSTOMS_CLEARANCE_MISSING");

      const pending = evaluateCargoReleaseReadiness(
        makeBaseInput({
          clearances: [
            {
              ...makeBaseInput().clearances[0],
              status: "ROUTED",
            },
          ],
        }),
      );
      expect(pending.canAuthorizeRelease).toBe(false);
      expect(pending.blockingCodes).toContain("CUSTOMS_LEVANTE_PENDING");
    });

    it("blocks Gate 2 when TARIC matches CBAM Annex I CN catalog but verified CBAM declaration lines are missing", () => {
      const result = evaluateCargoReleaseReadiness(
        makeBaseInput({
          clearances: [
            {
              ...makeBaseInput().clearances[0],
              isCbamApplicable: false, // Even if flag was left false, Annex I CN match catches it!
              taricCode: "7208380000",
            },
          ],
          cbamLines: [],
        }),
      );

      expect(result.cbamRequired).toBe(true);
      expect(result.canAuthorizeRelease).toBe(false);
      expect(result.blockingCodes).toContain("CBAM_DECLARATION_MISSING");
    });

    it("marks Gate 2 NOT_APPLICABLE for non-CBAM TARIC codes", () => {
      const result = evaluateCargoReleaseReadiness(
        makeBaseInput({
          clearances: [
            {
              ...makeBaseInput().clearances[0],
              isCbamApplicable: false,
              taricCode: "8504409090",
            },
          ],
          cbamLines: [],
        }),
      );

      expect(result.cbamRequired).toBe(false);
      expect(result.canAuthorizeRelease).toBe(true);
      const cbamGate = result.gates.find(
        (g) => g.gate === "CBAM_CN_VERIFICATION",
      );
      expect(cbamGate?.status).toBe("NOT_APPLICABLE");
      expect(result.totals.cbamLiabilityCents).toBe(0);
    });

    it("blocks Gate 3 when a customs disbursement violates strict zero-markup (suplidos)", () => {
      const result = evaluateCargoReleaseReadiness(
        makeBaseInput({
          disbursements: [
            {
              id: "disb_bad",
              clearanceId: "clr_1",
              disbursementType: "IMPORT_DUTY",
              incurredCostEur: 1250.5,
              billedRevenueEur: 1300.5,
              markupEur: 50.0,
              isZeroMarkupValidated: false,
            },
          ],
        }),
      );

      expect(result.canAuthorizeRelease).toBe(false);
      expect(result.blockingCodes).toContain("DISBURSEMENT_MARKUP_VIOLATION");
    });

    it("blocks Gate 4 on ADR 0085 ON_HOLD and passes on OVERRIDE", () => {
      const onHold = evaluateCargoReleaseReadiness(
        makeBaseInput({
          creditHoldStatus: "ON_HOLD",
          creditHoldReason: "Credit limit exceeded",
        }),
      );
      expect(onHold.canAuthorizeRelease).toBe(false);
      expect(onHold.blockingCodes).toContain("CREDIT_HOLD_ACTIVE");

      const overridden = evaluateCargoReleaseReadiness(
        makeBaseInput({
          creditHoldStatus: "OVERRIDE",
          creditHoldReason: "CFO 24h waiver",
        }),
      );
      expect(overridden.canAuthorizeRelease).toBe(true);
      const creditGate = overridden.gates.find((g) => g.gate === "CREDIT_HOLD");
      expect(creditGate?.status).toBe("PASS");
      expect(creditGate?.code).toBe("CREDIT_HOLD_OVERRIDDEN");
    });
  });

  describe("EU Reg. 2023/956 Annex I & II Sector Rules and Certificate Formula", () => {
    it("classifies all 6 Annex I sectors accurately and excludes 3105 60 00", () => {
      expect(resolveCbamAnnexISector("2523 29 00")?.sector).toBe("CEMENT");
      expect(
        resolveCbamAnnexISector("2523 29 00")?.includesIndirectEmissions,
      ).toBe(true);

      expect(resolveCbamAnnexISector("2716 00 00")).toMatchObject({
        sector: "ELECTRICITY",
        unit: "MWH",
        deMinimis50tExemptEligible: false,
      });

      expect(resolveCbamAnnexISector("3105 20 10")).toMatchObject({
        sector: "FERTILIZERS",
        includesIndirectEmissions: true,
        defaultValueMarkupRate: 0.01,
      });
      // Explicit statutory exclusion for 3105 60 00
      expect(resolveCbamAnnexISector("3105 60 00")).toBeNull();
      expect(isTaricCoveredByCbam("3105 60 00", ["3105"])).toBe(false);

      expect(resolveCbamAnnexISector("7318 15 95")).toMatchObject({
        sector: "IRON_STEEL",
        includesIndirectEmissions: false,
      });
      expect(resolveCbamAnnexISector("7604 29 10")).toMatchObject({
        sector: "ALUMINIUM",
        includesIndirectEmissions: false,
      });
      expect(resolveCbamAnnexISector("2804 10 00")).toMatchObject({
        sector: "HYDROGEN",
        includesIndirectEmissions: false,
        deMinimis50tExemptEligible: false,
      });
    });

    it("computes Cement (Direct + Indirect) with 2026 FAA (97.5%) and CP_origin deduction", () => {
      const calc = calculateCbamCertificatesAndLiability({
        taricCode: "2523 29 00",
        quantity: 100, // 100 tonnes
        directEmissionFactor: 0.72,
        indirectEmissionFactor: 0.08, // included for CEMENT -> total 0.80 tCO2e/t
        euEtsBenchmark: 0.5, // FAA = 0.5 * 0.975 = 0.4875
        reportingYear: 2026,
        foreignCarbonPricePaidEurPerUnit: 8.5, // CP_origin = 8.5 / 85 = 0.10 tCO2e/t
        cbamCertPriceEur: 85,
      });

      expect(calc).not.toBeNull();
      expect(calc!.specificEmissions).toBeCloseTo(0.8, 6);
      expect(calc!.faaAdjustment).toBeCloseTo(0.4875, 6);
      expect(calc!.cpOriginTco2e).toBeCloseTo(0.1, 6);
      // Net specific = 0.80 - 0.4875 - 0.10 = 0.2125 -> * 100t = 21.25 certs
      expect(calc!.certificatesRequired).toBeCloseTo(21.25, 6);
      // 21.25 * 85 EUR = 1806.25 EUR -> 180625 cents
      expect(calc!.netLiabilityCents).toBe(180625);
    });

    it("applies 1% default-value mark-up for Fertilizers and ignores indirect emissions for Iron & Steel", () => {
      const fert = calculateCbamCertificatesAndLiability({
        taricCode: "3102 10 10",
        quantity: 50,
        directEmissionFactor: 1.5,
        indirectEmissionFactor: 0.5, // sum = 2.0, * 1.01 = 2.02
        useDefaultFactors: true,
        cbamCertPriceEur: 80,
      });
      expect(fert!.specificEmissions).toBeCloseTo(2.02, 6);
      expect(fert!.certificatesRequired).toBeCloseTo(101, 6);

      const steel = calculateCbamCertificatesAndLiability({
        taricCode: "7208 38 00",
        quantity: 10,
        directEmissionFactor: 1.85,
        indirectEmissionFactor: 0.4, // MUST be excluded for IRON_STEEL per Annex II
        cbamCertPriceEur: 80,
      });
      expect(steel!.includesIndirectEmissions).toBe(false);
      expect(steel!.specificEmissions).toBeCloseTo(1.85, 6);
      expect(steel!.certificatesRequired).toBeCloseTo(18.5, 6);
    });
  });
});
