/**
 * @file customs-transit-guarantee-monitor.test.ts
 * @description Unit test suite for CustomsTransitGuaranteeMonitorEngine (ADR 0068).
 * Tests UCC Art. 89-98 potential customs debt calculation, NCTS Phase 5 reservation/release,
 * and quota exhaustion alerts (80% warning, 100% lockout).
 * @module @atlas/scm/engines/customs-transit-guarantee-monitor.test
 * @see {@link docs/adr/0068-autonomous-customs-transit-guarantee-balance-monitor.md}
 */

import { describe, it, expect, beforeEach } from "vitest";
import {
  CustomsTransitGuaranteeMonitorEngine,
  type GuaranteeAccount,
  type TransitConsignmentItem,
} from "../../src/scm/engines/customs-transit-guarantee-monitor.engine.js";

describe("CustomsTransitGuaranteeMonitorEngine", () => {
  let engine: CustomsTransitGuaranteeMonitorEngine;

  const testAccount: GuaranteeAccount = {
    grn: "26ES0000012345678",
    guaranteeType: "COMPREHENSIVE",
    holderEori: "ESA12345678",
    suretyProviderName: "Banco Santander S.A.",
    currency: "EUR",
    referenceAmount: 100000, // €100,000
    currentReservedAmount: 0,
    guaranteeOfficeLocode: "ES002801",
    validUntil: "2027-12-31",
    isActive: true,
  };

  beforeEach(() => {
    engine = new CustomsTransitGuaranteeMonitorEngine([testAccount]);
  });

  describe("Potential Customs Debt Calculation", () => {
    it("should accurately calculate Duty + VAT + Excise for classified items", () => {
      const items: TransitConsignmentItem[] = [
        {
          hsCode: "220830",
          description: "Scotch Whisky",
          cifValueEur: 20000,
          customsDutyRatePercent: 0, // Duty-free under tariff
          importVatRatePercent: 21,
          exciseDutyEur: 3500,
          isSensitiveGood: true,
        },
        {
          hsCode: "852852",
          description: "Computer Monitors",
          cifValueEur: 10000,
          customsDutyRatePercent: 4.5,
          importVatRatePercent: 21,
        },
      ];

      const debt = engine.calculatePotentialDebt(items);

      // Whisky: Duty=0, VAT=20000*0.21 = 4200, Excise=3500 => 7700
      // Monitors: Duty=10000*0.045 = 450, VAT=(10000+450)*0.21 = 2194.50 => 2644.50
      // Total = 7700 + 2644.50 = 10344.50
      expect(debt.customsDutyEur).toBe(450);
      expect(debt.importVatEur).toBe(6394.5);
      expect(debt.exciseDutyEur).toBe(3500);
      expect(debt.totalPotentialDebtEur).toBe(10344.5);
      expect(debt.statutoryDefaultApplied).toBe(false);
    });

    it("should apply 30% statutory default rate when item duty/VAT are unspecified", () => {
      const items: TransitConsignmentItem[] = [
        {
          hsCode: "847130",
          description: "General Electronics Consignment",
          cifValueEur: 50000,
        },
      ];

      const debt = engine.calculatePotentialDebt(items);

      expect(debt.statutoryDefaultApplied).toBe(true);
      expect(debt.totalPotentialDebtEur).toBe(15000); // 30% of 50000
    });
  });

  describe("NCTS Quota Reservation, Balance & Release", () => {
    it("should successfully reserve quota for MRN and update available balance", () => {
      const res = engine.reserveQuota(
        testAccount.grn,
        "26ES000001234567T1",
        25000,
      );

      expect(res.success).toBe(true);
      expect(res.ledger.totalReservedInTransitEur).toBe(25000);
      expect(res.ledger.availableBalanceEur).toBe(75000);
      expect(res.ledger.utilizationRatePercent).toBe(25);
      expect(res.ledger.quotaStatus).toBe("NORMAL");
    });

    it("should trigger WARNING_THRESHOLD when utilization exceeds 80%", () => {
      engine.reserveQuota(testAccount.grn, "26ES000001234567T1", 82000);
      const ledger = engine.evaluateLedger(testAccount.grn);

      expect(ledger.quotaStatus).toBe("WARNING_THRESHOLD");
      expect(ledger.utilizationRatePercent).toBe(82);
      expect(
        ledger.alertDirectives.some((d) => d.includes("exceeded 80%")),
      ).toBe(true);
    });

    it("should reject reservation when requested amount exceeds available balance", () => {
      const res = engine.reserveQuota(
        testAccount.grn,
        "26ES000001234567T1",
        105000,
      );

      expect(res.success).toBe(false);
      expect(res.rejectionReason).toContain("Insufficient guarantee balance");
      expect(res.ledger.availableBalanceEur).toBe(100000);
    });

    it("should release quota upon destination arrival discharge (IE045)", () => {
      engine.reserveQuota(testAccount.grn, "26ES000001234567T1", 30000);
      expect(engine.evaluateLedger(testAccount.grn).availableBalanceEur).toBe(
        70000,
      );

      const release = engine.releaseQuota("26ES000001234567T1");

      expect(release.success).toBe(true);
      expect(release.releasedDebtEur).toBe(30000);
      expect(release.ledger?.availableBalanceEur).toBe(100000);
      expect(release.ledger?.totalReservedInTransitEur).toBe(0);
    });
  });
});
