/**
 * @file wms-bonded-release-engine.test.ts
 * @description Pure unit tests for ADR 0088 WMS/CFS Bonded Warehouse Release
 * -> ADR 0086 Customs Release Gate, Guarantee Credit Restoration, and 3PL
 * Storage / CFS Handling Billing Engine.
 * @module @atlas/tests/wms-bonded-release-engine
 * @see {@link docs/adr/0088-wms-bonded-release-customs-gate-and-3pl-storage-billing.md}
 */

import { describe, expect, it } from "vitest";
import {
  evaluateBondedLotRelease,
  type EvaluateBondedReleaseInput,
} from "../src/scm/engines/wms-bonded-release.engine.js";

const BASE_NOW_MS = Date.parse("2026-12-13T12:00:00Z");

function makeBaseInput(
  overrides: Partial<EvaluateBondedReleaseInput> = {},
): EvaluateBondedReleaseInput {
  return {
    lotId: "lot_unit_01",
    lotNumber: "LOT-2026-DA-8801",
    lotStatus: "ACTIVE",
    customsRegimeCode: "7100",
    currentPackageCount: 100,
    currentGrossMassKg: 20000,
    customsValueEur: 50000,
    suspendedDutyEur: 2000,
    suspendedVatEur: 10920,
    totalSuspendedDebtEur: 12920,
    inclusionDateIso: "2026-12-01T12:00:00Z", // 12 stay days -> 7 billable days (free = 5)
    maxStayDeadlineIso: null,
    requestedPackages: 50,
    dischargeRegime: "4071",
    dischargeDuaMrn: "26ES0008010088001",
    shipmentId: "sh_unit_88",
    customsReleaseReadiness: {
      canAuthorizeRelease: true,
      blockingCodes: [],
    },
    freeStorageDays: 5,
    dailyRatePerPackageEur: 1.5,
    handlingRatePerPackageEur: 4.0,
    asOfMs: BASE_NOW_MS,
    ...overrides,
  };
}

describe("ADR 0088 WMS Bonded Release & 3PL Storage Billing Engine", () => {
  it("authorizes partial 4071 free-circulation discharge when ADR 0086 gate is READY and computes prorated taxes + 3PL storage", () => {
    const result = evaluateBondedLotRelease(makeBaseInput());

    expect(result.overallStatus).toBe("READY");
    expect(result.canAuthorizeDischarge).toBe(true);
    expect(result.blockingCodes).toEqual([]);
    expect(result.requiresFreeCirculationGate).toBe(true);

    // 50 of 100 packages = 50% proration
    expect(result.proration.remainingPackages).toBe(50);
    expect(result.proration.nextLotStatus).toBe("PARTIALLY_DISCHARGED");
    expect(result.proration.movementType).toBe("PARTIAL_DISCHARGE");
    expect(result.proration.settledDutyCents).toBe(100000); // 1000 EUR
    expect(result.proration.settledVatCents).toBe(546000); // 5460 EUR
    expect(result.proration.releasedGuaranteeCreditCents).toBe(646000); // 6460 EUR

    // 12 stay days - 5 free = 7 billable days * 50 pkgs * 1.50 = 525.00 EUR (52500 cents)
    // Handling: 50 pkgs * 4.00 = 200.00 EUR (20000 cents)
    expect(result.storageBilling.stayDays).toBe(12);
    expect(result.storageBilling.billableDays).toBe(7);
    expect(result.storageBilling.storageFeeCents).toBe(52500);
    expect(result.storageBilling.handlingFeeCents).toBe(20000);
    expect(result.storageBilling.total3plBillingCents).toBe(72500);
    expect(result.plannedAccruals).toHaveLength(2);
  });

  it("blocks 4071 free-circulation release when ADR 0086 Customs/CBAM gate is blocked", () => {
    const result = evaluateBondedLotRelease(
      makeBaseInput({
        customsReleaseReadiness: {
          canAuthorizeRelease: false,
          blockingCodes: ["CBAM_DECLARATION_MISSING"],
        },
      }),
    );

    expect(result.canAuthorizeDischarge).toBe(false);
    expect(result.blockingCodes).toContain("CUSTOMS_CBAM_BLOCKED");
  });

  it("allows 3171 re-export without domestic free-circulation gate when MRN is provided, settling 0 domestic taxes while releasing guarantee credit", () => {
    const result = evaluateBondedLotRelease(
      makeBaseInput({
        dischargeRegime: "3171",
        requestedPackages: 100,
        customsReleaseReadiness: null,
        dischargeDuaMrn: "26ES000801REEXP01",
      }),
    );

    expect(result.canAuthorizeDischarge).toBe(true);
    expect(result.requiresFreeCirculationGate).toBe(false);
    expect(result.proration.nextLotStatus).toBe("CLOSED_DISCHARGED");
    expect(result.proration.settledDutyCents).toBe(0);
    expect(result.proration.settledVatCents).toBe(0);
    expect(result.proration.releasedGuaranteeCreditCents).toBe(1292000);
  });

  it("blocks 3171 re-export when dischargeDuaMrn is missing", () => {
    const result = evaluateBondedLotRelease(
      makeBaseInput({
        dischargeRegime: "3171",
        customsReleaseReadiness: null,
        dischargeDuaMrn: "",
      }),
    );

    expect(result.canAuthorizeDischarge).toBe(false);
    expect(result.blockingCodes).toContain("DISCHARGE_MRN_REQUIRED");
  });

  it("blocks expired ADT 90-day stay unless allowExpiredStayOverride is enabled", () => {
    const blocked = evaluateBondedLotRelease(
      makeBaseInput({
        customsRegimeCode: "ADT_STAY",
        maxStayDeadlineIso: "2026-12-10T00:00:00Z",
      }),
    );
    expect(blocked.canAuthorizeDischarge).toBe(false);
    expect(blocked.blockingCodes).toContain("ADT_STAY_EXPIRED");

    const overridden = evaluateBondedLotRelease(
      makeBaseInput({
        customsRegimeCode: "ADT_STAY",
        maxStayDeadlineIso: "2026-12-10T00:00:00Z",
        allowExpiredStayOverride: true,
      }),
    );
    expect(overridden.canAuthorizeDischarge).toBe(true);
  });

  it("blocks over-discharge and CLOSED_DISCHARGED lots", () => {
    const over = evaluateBondedLotRelease(
      makeBaseInput({ requestedPackages: 150 }),
    );
    expect(over.canAuthorizeDischarge).toBe(false);
    expect(over.blockingCodes).toContain("INSUFFICIENT_LOT_BALANCE");

    const closed = evaluateBondedLotRelease(
      makeBaseInput({ lotStatus: "CLOSED_DISCHARGED" }),
    );
    expect(closed.canAuthorizeDischarge).toBe(false);
    expect(closed.blockingCodes).toContain("LOT_STATUS_NOT_RELEASABLE");
  });
});
