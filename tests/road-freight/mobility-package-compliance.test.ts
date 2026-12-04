/**
 * @file mobility-package-compliance.test.ts
 * @description Unit test suite for EU Mobility Package I Compliance Engine (ADR 0078):
 * EC 561/2006 continuous/split-break/daily/weekly/fortnightly rules, Art. 8(8) in-cab rest ban,
 * Reg 1072/2009 cabotage 3-in-7 & 4-day cooling-off lockouts, 8-week return, G2V2 & IMI checks.
 * @module @atlas/tests/road-freight/mobility-package-compliance.test
 * @see {@link docs/adr/0078-autonomous-road-mobility-package-tachograph-cabotage-engine.md}
 */

import { describe, it, expect } from "vitest";
import {
  MobilityPackageComplianceEngine,
  MOBILITY_PRESET_SCENARIOS,
  type MobilityAuditInput,
} from "../../src/scm/engines/mobility-package-compliance.engine.js";

describe("MobilityPackageComplianceEngine (ADR 0078)", () => {
  const engine = new MobilityPackageComplianceEngine();

  it("validates compliant international corridor with 15m+30m split break and 2 legal cabotage operations", () => {
    const preset = MOBILITY_PRESET_SCENARIOS[0].payload;
    const result = engine.evaluateCompliance(preset);

    expect(result.verdict).toBe("COMPLIANT");
    expect(result.erruRiskScore).toBe(0);
    expect(result.highestSeverity).toBe("NONE");
    expect(result.findings).toHaveLength(0);
    expect(result.tachographSummary.currentWeekDrivingHours).toBe(8.25);
    expect(result.tachographSummary.fortnightlyDrivingHours).toBe(46.25);
    expect(result.tachographSummary.maxContinuousDrivingHoursObserved).toBe(
      4.25,
    );
    expect(result.cabotageSummary.cabotageAllowed).toBe(true);
    expect(result.cabotageSummary.operationsCount).toBe(2);
    expect(result.homeReturnOverdue).toBe(false);
  });

  it("rejects reversed split break (30m first then 15m) and flags EC 561/2006 continuous driving breach", () => {
    const input: MobilityAuditInput = {
      driverId: "DRV-SPLIT-FAIL",
      driverName: "Jean Dupont",
      vehicle: {
        vehiclePlate: "FR-209-KL",
        establishmentMemberState: "FR",
        lastReturnToHomeBaseIso: "2026-05-25T08:00:00Z",
        evaluationTimestampIso: "2026-06-01T18:00:00Z",
        tachographGeneration: "G2V2",
      },
      weeklyContext: { priorWeekDrivingHours: 20 },
      tachographBlocks: [
        {
          blockId: "D1",
          activity: "DRIVING",
          startTimeIso: "2026-06-01T06:00:00Z",
          endTimeIso: "2026-06-01T08:30:00Z",
          countryCode: "FR",
        },
        {
          blockId: "B1_WRONG_FIRST",
          activity: "BREAK",
          startTimeIso: "2026-06-01T08:30:00Z",
          endTimeIso: "2026-06-01T09:00:00Z", // 30m first is treated as >=15m partial break only
          countryCode: "FR",
        },
        {
          blockId: "D2",
          activity: "DRIVING",
          startTimeIso: "2026-06-01T09:00:00Z",
          endTimeIso: "2026-06-01T10:30:00Z",
          countryCode: "FR",
        },
        {
          blockId: "B2_TOO_SHORT_SECOND",
          activity: "BREAK",
          startTimeIso: "2026-06-01T10:30:00Z",
          endTimeIso: "2026-06-01T10:45:00Z", // 15m cannot finish split break!
          countryCode: "FR",
        },
        {
          blockId: "D3_BREACH",
          activity: "DRIVING",
          startTimeIso: "2026-06-01T10:45:00Z",
          endTimeIso: "2026-06-01T12:15:00Z", // cumulative continuous = 5.5h -> SI
          countryCode: "FR",
        },
      ],
      plannedCabotageOperations: [],
    };

    const result = engine.evaluateCompliance(input);
    expect(
      result.findings.some((f) => f.code === "EC561_CONTINUOUS_DRIVING_BREACH"),
    ).toBe(true);
    expect(result.tachographSummary.maxContinuousDrivingHoursObserved).toBe(
      5.5,
    );
  });

  it("enforces mandatory 4-day (96h) cooling-off lockout, missing IMI posting, and 8-week return limit", () => {
    const preset = MOBILITY_PRESET_SCENARIOS[1].payload;
    const result = engine.evaluateCompliance(preset);

    expect(result.verdict).toBe("CABOTAGE_PROHIBITED");
    expect(result.cabotageSummary.coolingOffActive).toBe(true);
    expect(result.cabotageSummary.cabotageAllowed).toBe(false);
    expect(result.homeReturnOverdue).toBe(true);
    expect(result.daysSinceHomeBaseReturn).toBeGreaterThan(56);
    expect(result.findings.map((f) => f.code)).toEqual(
      expect.arrayContaining([
        "REG1072_CABOTAGE_4DAY_COOLING_OFF_BREACH",
        "DIR2020_1057_IMI_POSTING_MISSING",
        "REG1071_VEHICLE_8WK_RETURN_OVERDUE",
        "G2V2_BORDER_CROSSING_UNRECORDED",
      ]),
    );
    expect(result.highestSeverity).toBe("MSI");
  });

  it("flags Art. 8(8) illegal 45h in-cab weekly rest and 90h fortnightly exceedance with immobilization", () => {
    const preset = MOBILITY_PRESET_SCENARIOS[2].payload;
    const result = engine.evaluateCompliance(preset);

    expect(result.tachographSummary.inCab45hRestViolation).toBe(true);
    expect(result.tachographSummary.fortnightlyDrivingHours).toBe(95.75);
    expect(
      result.findings.some(
        (f) => f.code === "EC561_IN_CAB_45H_WEEKLY_REST_BAN",
      ),
    ).toBe(true);
    expect(
      result.findings.some(
        (f) => f.code === "EC561_FORTNIGHTLY_DRIVING_EXCEEDED",
      ),
    ).toBe(true);
    expect(
      result.findings.some(
        (f) => f.code === "TACHOGRAPH_G2V2_RETROFIT_REQUIRED",
      ),
    ).toBe(false); // all blocks were DE
    expect(result.erruRiskScore).toBeGreaterThanOrEqual(18);
  });

  it("blocks >3 cabotage operations or operations missing international e-CMR entry proof", () => {
    const check = engine.evaluateCabotageEligibility({
      vehiclePlate: "ES-9910-B",
      hostMemberState: "DE",
      imiPostingDeclarationId: "IMI-ES-2026-771",
      plannedCabotageOperations: [
        {
          operationId: "C1",
          hostMemberState: "DE",
          loadingTimeIso: "2026-06-02T08:00:00Z",
          unloadingTimeIso: "2026-06-02T11:00:00Z",
          consignmentRef: "DE-1",
        },
        {
          operationId: "C2",
          hostMemberState: "DE",
          loadingTimeIso: "2026-06-03T08:00:00Z",
          unloadingTimeIso: "2026-06-03T11:00:00Z",
          consignmentRef: "DE-2",
        },
        {
          operationId: "C3",
          hostMemberState: "DE",
          loadingTimeIso: "2026-06-04T08:00:00Z",
          unloadingTimeIso: "2026-06-04T11:00:00Z",
          consignmentRef: "DE-3",
        },
        {
          operationId: "C4",
          hostMemberState: "DE",
          loadingTimeIso: "2026-06-05T08:00:00Z",
          unloadingTimeIso: "2026-06-05T11:00:00Z",
          consignmentRef: "DE-4",
        },
      ],
      incomingInternational: {
        incomingCmrRef: "ECMR-ES-DE-001",
        originMemberState: "ES",
        hostMemberState: "DE",
        unloadedAtIso: "2026-06-01T18:00:00Z",
        hasEcmrProof: true,
      },
    });

    expect(check.cabotageSummary.cabotageAllowed).toBe(false);
    expect(
      check.findings.some(
        (f) => f.code === "REG1072_CABOTAGE_MAX_3_OPS_EXCEEDED",
      ),
    ).toBe(true);
    expect(check.erruRiskScore).toBe(27);
  });

  it("caps 10h daily driving extensions at 2 per week and triggers VEHICLE_IMMOBILIZED on >=12h shift", () => {
    const input: MobilityAuditInput = {
      driverId: "DRV-EXT-TEST",
      driverName: "Lukas Weber",
      vehicle: {
        vehiclePlate: "DE-M-882",
        establishmentMemberState: "DE",
        lastReturnToHomeBaseIso: "2026-05-28T08:00:00Z",
        evaluationTimestampIso: "2026-06-04T20:00:00Z",
        tachographGeneration: "G2V2",
      },
      weeklyContext: { priorWeekDrivingHours: 10 },
      tachographBlocks: [
        {
          blockId: "D1",
          activity: "DRIVING",
          startTimeIso: "2026-06-01T06:00:00Z",
          endTimeIso: "2026-06-01T16:00:00Z",
          countryCode: "DE",
        },
        {
          blockId: "R1",
          activity: "REST",
          startTimeIso: "2026-06-01T16:00:00Z",
          endTimeIso: "2026-06-02T03:00:00Z",
          countryCode: "DE",
        },
        {
          blockId: "D2",
          activity: "DRIVING",
          startTimeIso: "2026-06-02T03:00:00Z",
          endTimeIso: "2026-06-02T13:00:00Z",
          countryCode: "DE",
        },
        {
          blockId: "R2",
          activity: "REST",
          startTimeIso: "2026-06-02T13:00:00Z",
          endTimeIso: "2026-06-03T00:00:00Z",
          countryCode: "DE",
        },
        {
          blockId: "D3",
          activity: "DRIVING",
          startTimeIso: "2026-06-03T00:00:00Z",
          endTimeIso: "2026-06-03T10:00:00Z",
          countryCode: "DE",
        }, // 3rd 10h extension!
        {
          blockId: "R3",
          activity: "REST",
          startTimeIso: "2026-06-03T10:00:00Z",
          endTimeIso: "2026-06-03T21:00:00Z",
          countryCode: "DE",
        },
        {
          blockId: "D4",
          activity: "DRIVING",
          startTimeIso: "2026-06-03T21:00:00Z",
          endTimeIso: "2026-06-04T09:30:00Z",
          countryCode: "DE",
        }, // 12.5h -> MSI immobilize!
      ],
      plannedCabotageOperations: [],
    };

    const result = engine.evaluateCompliance(input);
    expect(result.verdict).toBe("VEHICLE_IMMOBILIZED");
    expect(result.tachographSummary.dailyExtensionsUsed).toBe(3);
    expect(
      result.findings.some(
        (f) => f.code === "EC561_DAILY_EXTENSION_QUOTA_EXCEEDED",
      ),
    ).toBe(true);
    expect(
      result.findings.some(
        (f) => f.code === "EC561_DAILY_DRIVING_EXCEEDED" && f.immobilizeVehicle,
      ),
    ).toBe(true);
  });
});
