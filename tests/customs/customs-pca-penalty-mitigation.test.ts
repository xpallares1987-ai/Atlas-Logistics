/**
 * @file customs-pca-penalty-mitigation.test.ts
 * @description Comprehensive unit tests for Autonomous Customs Post-Clearance Audit (PCA) & Statutory Penalty Mitigation Engine.
 * @module @atlas/tests/customs/customs-pca-penalty-mitigation
 * @see {@link docs/adr/0059-autonomous-customs-post-clearance-audit-and-penalty-mitigation-engine.md}
 */

import { describe, it, expect } from "vitest";
import {
  auditCustomsEntry,
  calculateStatutoryPenalties,
  evaluateReasonableCare,
  runPostClearanceAudit,
  generatePriorDisclosurePackage,
  type CustomsDeclarationEntry,
} from "../../src/scm/engines/customs-pca-penalty-mitigation.engine.js";

describe("Customs Post-Clearance Audit (PCA) & Penalty Mitigation Engine", () => {
  const sampleEntries: CustomsDeclarationEntry[] = [
    {
      entryId: "CBP-7501-001",
      entryDate: "2025-06-15",
      importerOfRecord: "Atlas Global Logistics LLC",
      declarant: "Atlas Brokerage Dept",
      declaredHtsCode: "8504.40.95", // Inverter rate 0%
      auditHtsCode: "8504.40.85", // Rectifier rate 3.5%
      enteredCustomsValue: 100000,
      declaredDutyRate: 0.0,
      auditDutyRate: 0.035,
      declaredOriginCountry: "VN",
      preferentialOriginClaimed: false,
    },
    {
      entryId: "CBP-7501-002",
      entryDate: "2025-08-20",
      importerOfRecord: "Atlas Global Logistics LLC",
      declarant: "Atlas Brokerage Dept",
      declaredHtsCode: "8708.29.50",
      enteredCustomsValue: 50000,
      declaredDutyRate: 0.025,
      auditDutyRate: 0.025,
      assistsOrRoyaltiesOmitted: 15000, // WTO Art. 8 statutory assist omission
      declaredOriginCountry: "MX",
      preferentialOriginClaimed: true,
      preferentialOriginValid: true,
    },
    {
      entryId: "CBP-7501-003",
      entryDate: "2025-09-10",
      importerOfRecord: "Atlas Global Logistics LLC",
      declarant: "Atlas Brokerage Dept",
      declaredHtsCode: "7306.30.50", // Steel tubing with AD/CVD order
      enteredCustomsValue: 80000,
      declaredDutyRate: 0.0,
      auditDutyRate: 0.0,
      declaredOriginCountry: "CN",
      preferentialOriginClaimed: false,
      adCvdApplicable: true,
      adCvdRate: 0.25, // 25% AD/CVD
    },
    {
      entryId: "CBP-7501-004",
      entryDate: "2025-10-01",
      importerOfRecord: "Atlas Global Logistics LLC",
      declarant: "Atlas Brokerage Dept",
      declaredHtsCode: "8471.30.01",
      enteredCustomsValue: 120000,
      declaredDutyRate: 0.0,
      auditDutyRate: 0.0,
      declaredOriginCountry: "TW",
      preferentialOriginClaimed: false,
    },
  ];

  describe("auditCustomsEntry()", () => {
    it("detects HTS tariff misclassification shortfall", () => {
      const findings = auditCustomsEntry(sampleEntries[0]);
      expect(findings).toHaveLength(1);
      expect(findings[0].type).toBe("TARIFF_MISCLASSIFICATION");
      expect(findings[0].dutyShortfall).toBe(3500); // 100,000 * 0.035
      expect(findings[0].statutoryRuleRef).toContain("19 U.S.C. § 1592");
    });

    it("detects WTO Valuation Article 8 assist omission shortfall", () => {
      const findings = auditCustomsEntry(sampleEntries[1]);
      expect(findings).toHaveLength(1);
      expect(findings[0].type).toBe("VALUATION_ASSIST_OMISSION");
      expect(findings[0].dutyShortfall).toBe(375); // 15,000 * 0.025
      expect(findings[0].adjustedValue).toBe(65000);
    });

    it("detects Anti-Dumping & Countervailing Duty (AD/CVD) omissions", () => {
      const findings = auditCustomsEntry(sampleEntries[2]);
      expect(findings).toHaveLength(1);
      expect(findings[0].type).toBe("ADCVD_CIRCUMVENTION");
      expect(findings[0].adCvdShortfall).toBe(20000); // 80,000 * 0.25
      expect(findings[0].recommendedCulpability).toBe("GROSS_NEGLIGENCE");
    });

    it("returns empty findings for fully compliant entry", () => {
      const findings = auditCustomsEntry(sampleEntries[3]);
      expect(findings).toHaveLength(0);
    });
  });

  describe("calculateStatutoryPenalties()", () => {
    it("computes 19 U.S.C. § 1592 baseline vs prior disclosure mitigation accurately", () => {
      const shortfall = 23875; // 3500 + 375 + 20000
      const enteredValue = 350000;
      const penalty = calculateStatutoryPenalties(
        shortfall,
        enteredValue,
        1.5,
        0.08,
      );

      // Baseline Negligence: 2x duty loss = 47,750
      expect(penalty.baselineNonDisclosed.negligencePenalty).toBe(47750);
      expect(penalty.baselineNonDisclosed.totalExposureNegligence).toBe(
        shortfall + 47750,
      );

      // Baseline Gross Negligence: 4x duty loss = 95,500
      expect(penalty.baselineNonDisclosed.grossNegligencePenalty).toBe(95500);

      // Prior Disclosure: Interest only (~12.2% compound over 1.5 yrs at 8%)
      expect(
        penalty.priorDisclosureMitigated.statutoryInterestOnly,
      ).toBeGreaterThan(0);
      expect(
        penalty.priorDisclosureMitigated.netMitigationSavingsNegligence,
      ).toBeGreaterThan(40000);
      expect(
        penalty.priorDisclosureMitigated.netMitigationSavingsGrossNegligence,
      ).toBeGreaterThan(90000);
    });
  });

  describe("evaluateReasonableCare()", () => {
    it("computes compliance score and identifies vulnerabilities", () => {
      const findings = sampleEntries.flatMap((e) => auditCustomsEntry(e));
      const care = evaluateReasonableCare(sampleEntries.length, 3, findings);

      expect(care.score).toBeLessThan(70);
      expect(["SUBSTANDARD", "NON_COMPLIANT"]).toContain(care.rating);
      expect(care.vulnerabilities).toContain(
        "Exposure to unmonitored AD/CVD scope orders",
      );
      expect(care.correctiveActions.length).toBeGreaterThan(0);
    });
  });

  describe("runPostClearanceAudit() & generatePriorDisclosurePackage()", () => {
    it("executes full audit and generates prior disclosure package with zero errors", () => {
      const report = runPostClearanceAudit(sampleEntries, "US_CBP");

      expect(report.totalEntriesAudited).toBe(4);
      expect(report.entriesWithDiscrepancies).toBe(3);
      expect(report.totalDutyShortfall).toBe(3875);
      expect(report.totalAdCvdShortfall).toBe(20000);
      expect(report.totalStatutoryShortfall).toBe(23875);
      expect(report.priorDisclosureEligible).toBe(true);

      const pdPackage = generatePriorDisclosurePackage(
        report,
        "Atlas Global Logistics LLC",
      );
      expect(pdPackage.affectedEntries).toHaveLength(3);
      expect(pdPackage.totalTenderedDuties).toBe(23875);
      expect(pdPackage.totalPaymentEnclosed).toBeGreaterThan(23875);
      expect(pdPackage.formalDisclosureLetter).toContain(
        "19 U.S.C. § 1592(c)(4)",
      );
      expect(pdPackage.correctiveJournals).toHaveLength(3);
    });
  });
});
