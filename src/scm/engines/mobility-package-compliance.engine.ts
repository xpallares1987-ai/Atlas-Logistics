/**
 * @file mobility-package-compliance.engine.ts
 * @description Autonomous EU Mobility Package I compliance engine covering Regulation (EC) 561/2006
 * tachograph driving/rest hours (including 15m+30m split breaks, 10h twice-weekly extensions,
 * 56h/90h caps, and Art. 8(8) in-cab 45h rest ban), Regulation (EC) 1072/2009 cabotage 3-in-7 quota
 * with mandatory 4-day (96h) cooling-off lockout, 8-week return-to-establishment enforcement,
 * Regulation (EU) 2016/403 ERRU severity scoring, Directive 2020/1057 IMI posting, and G2V2
 * smart tachograph border-crossing verification.
 * @module @atlas/scm/engines/mobility-package-compliance
 * @see {@link docs/adr/0078-autonomous-road-mobility-package-tachograph-cabotage-engine.md}
 */

// ============================================================================
// 1. REGULATORY CONSTANTS & ERRU SEVERITY WEIGHTS
// ============================================================================

export type ErruSeverity = "MI" | "SI" | "VSI" | "MSI";

export const ERRU_SEVERITY_POINTS: Record<ErruSeverity, number> = {
  MI: 1,
  SI: 3,
  VSI: 9,
  MSI: 27,
};

export const MOBILITY_PACKAGE_LIMITS = {
  MAX_CONTINUOUS_DRIVE_MIN: 270, // 4.5 hours
  FULL_BREAK_MIN: 45,
  SPLIT_BREAK_FIRST_MIN: 15,
  SPLIT_BREAK_SECOND_MIN: 30,
  REGULAR_DAILY_DRIVE_MIN: 540, // 9 hours
  EXTENDED_DAILY_DRIVE_MIN: 600, // 10 hours
  MAX_DAILY_EXTENSIONS_PER_WEEK: 2,
  MAX_WEEKLY_DRIVE_MIN: 3360, // 56 hours
  MAX_FORTNIGHTLY_DRIVE_MIN: 5400, // 90 hours
  REGULAR_DAILY_REST_MIN: 660, // 11 hours
  REDUCED_DAILY_REST_MIN: 540, // 9 hours
  SPLIT_DAILY_REST_FIRST_MIN: 180, // 3 hours
  SPLIT_DAILY_REST_SECOND_MIN: 540, // 9 hours
  MAX_REDUCED_DAILY_RESTS_PER_CYCLE: 3,
  REGULAR_WEEKLY_REST_MIN: 2700, // 45 hours
  REDUCED_WEEKLY_REST_MIN: 1440, // 24 hours
  MAX_CABOTAGE_OPERATIONS: 3,
  CABOTAGE_WINDOW_HOURS: 168, // 7 * 24h
  CABOTAGE_COOLING_OFF_HOURS: 96, // 4 * 24h
  MAX_VEHICLE_AWAY_DAYS: 56, // 8 weeks
} as const;

// ============================================================================
// 2. DOMAIN INTERFACES
// ============================================================================

export type TachographActivityType =
  "DRIVING" | "BREAK" | "REST" | "AVAILABILITY" | "OTHER_WORK";

export type TachographHardwareGeneration = "G1" | "G2V1" | "G2V2";

export interface TachographEventBlock {
  blockId: string;
  activity: TachographActivityType;
  startTimeIso: string;
  endTimeIso: string;
  countryCode: string;
  inVehicleCabRest?: boolean;
  multiManning?: boolean;
  borderCrossingRecordedG2V2?: boolean;
}

export interface InternationalCarriageEntry {
  incomingCmrRef: string;
  originMemberState: string;
  hostMemberState: string;
  unloadedAtIso: string;
  hasEcmrProof: boolean;
}

export interface CabotageOperationInput {
  operationId: string;
  hostMemberState: string;
  loadingTimeIso: string;
  unloadingTimeIso: string;
  consignmentRef: string;
}

export interface PriorCabotageHistory {
  lastCabotageUnloadingIso?: string;
  lastHostMemberState?: string;
}

export interface VehicleEstablishmentStatus {
  vehiclePlate: string;
  establishmentMemberState: string;
  lastReturnToHomeBaseIso: string;
  evaluationTimestampIso: string;
  tachographGeneration: TachographHardwareGeneration;
  imiPostingDeclarationId?: string;
}

export interface WeeklyContext {
  priorWeekDrivingHours: number;
  previousWeekReducedWeeklyRestTaken?: boolean;
  uncompensatedReductionHours?: number;
}

export interface MobilityAuditInput {
  driverId: string;
  driverName: string;
  vehicle: VehicleEstablishmentStatus;
  weeklyContext: WeeklyContext;
  tachographBlocks: TachographEventBlock[];
  incomingInternational?: InternationalCarriageEntry;
  plannedCabotageOperations: CabotageOperationInput[];
  priorCabotage?: PriorCabotageHistory;
}

export type FindingCategory =
  | "TACHOGRAPH_DRIVING"
  | "TACHOGRAPH_REST"
  | "CABOTAGE"
  | "VEHICLE_RETURN"
  | "IMI_POSTING"
  | "SMART_TACHOGRAPH_G2V2";

export interface ComplianceFinding {
  code: string;
  regulationRef: string;
  severity: ErruSeverity;
  erruPoints: number;
  category: FindingCategory;
  description: string;
  remediationAction: string;
  immobilizeVehicle: boolean;
  prohibitCabotage: boolean;
}

export type OverallComplianceVerdict =
  "COMPLIANT" | "WARNING" | "CABOTAGE_PROHIBITED" | "VEHICLE_IMMOBILIZED";

export interface CabotageAuditSummary {
  operationsCount: number;
  maxAllowedOperations: number;
  coolingOffActive: boolean;
  coolingOffUnlockIso: string | null;
  hoursUntilCoolingOffEnds: number;
  cabotageAllowed: boolean;
  windowDeadlineIso: string | null;
}

export interface TachographSummary {
  currentWeekDrivingHours: number;
  fortnightlyDrivingHours: number;
  remainingWeeklyHours: number;
  remainingFortnightlyHours: number;
  dailyExtensionsUsed: number;
  reducedDailyRestsUsed: number;
  maxContinuousDrivingHoursObserved: number;
  weeklyRestTakenHours: number;
  inCab45hRestViolation: boolean;
  borderCrossingsDetected: number;
  unrecordedBorderCrossings: number;
}

export interface MobilityAuditResult {
  driverId: string;
  driverName: string;
  vehiclePlate: string;
  evaluatedAtIso: string;
  verdict: OverallComplianceVerdict;
  erruRiskScore: number;
  highestSeverity: ErruSeverity | "NONE";
  daysSinceHomeBaseReturn: number;
  homeReturnOverdue: boolean;
  tachographSummary: TachographSummary;
  cabotageSummary: CabotageAuditSummary;
  findings: ComplianceFinding[];
}

export interface CabotageCheckInput {
  vehiclePlate: string;
  hostMemberState: string;
  incomingInternational?: InternationalCarriageEntry;
  plannedCabotageOperations: CabotageOperationInput[];
  priorCabotage?: PriorCabotageHistory;
  imiPostingDeclarationId?: string;
}

export interface CabotageCheckResult {
  vehiclePlate: string;
  hostMemberState: string;
  cabotageSummary: CabotageAuditSummary;
  erruRiskScore: number;
  findings: ComplianceFinding[];
}

// ============================================================================
// 3. PRESET SCENARIOS FOR INTERACTIVE CONSOLE & SMOKE VERIFICATION
// ============================================================================

export interface MobilityPresetScenario {
  id: string;
  name: string;
  description: string;
  payload: MobilityAuditInput;
}

export const MOBILITY_PRESET_SCENARIOS: readonly MobilityPresetScenario[] = [
  {
    id: "compliant-madrid-lyon-cabotage",
    name: "Compliant Corridor (ES -> FR + 2 Legal Cabotage Drops)",
    description:
      "Driver performs valid 15m+30m split break, stays within 9h/56h/90h limits, returns home within 14d, holds IMI & G2V2.",
    payload: {
      driverId: "DRV-ES-1042",
      driverName: "Carlos Mendoza",
      vehicle: {
        vehiclePlate: "4821-MLG",
        establishmentMemberState: "ES",
        lastReturnToHomeBaseIso: "2026-05-18T08:00:00Z",
        evaluationTimestampIso: "2026-06-01T18:00:00Z",
        tachographGeneration: "G2V2",
        imiPostingDeclarationId: "IMI-ES-2026-88412",
      },
      weeklyContext: {
        priorWeekDrivingHours: 38,
        previousWeekReducedWeeklyRestTaken: false,
      },
      tachographBlocks: [
        {
          blockId: "B1",
          activity: "DRIVING",
          startTimeIso: "2026-06-01T06:00:00Z",
          endTimeIso: "2026-06-01T08:30:00Z",
          countryCode: "ES",
        },
        {
          blockId: "B2",
          activity: "BREAK",
          startTimeIso: "2026-06-01T08:30:00Z",
          endTimeIso: "2026-06-01T08:45:00Z",
          countryCode: "ES",
        },
        {
          blockId: "B3",
          activity: "DRIVING",
          startTimeIso: "2026-06-01T08:45:00Z",
          endTimeIso: "2026-06-01T10:30:00Z",
          countryCode: "FR",
          borderCrossingRecordedG2V2: true,
        },
        {
          blockId: "B4",
          activity: "BREAK",
          startTimeIso: "2026-06-01T10:30:00Z",
          endTimeIso: "2026-06-01T11:00:00Z",
          countryCode: "FR",
        },
        {
          blockId: "B5",
          activity: "DRIVING",
          startTimeIso: "2026-06-01T11:00:00Z",
          endTimeIso: "2026-06-01T15:00:00Z",
          countryCode: "FR",
        },
        {
          blockId: "B6",
          activity: "REST",
          startTimeIso: "2026-06-01T15:00:00Z",
          endTimeIso: "2026-06-02T02:00:00Z",
          countryCode: "FR",
        },
      ],
      incomingInternational: {
        incomingCmrRef: "ECMR-2026-5011",
        originMemberState: "ES",
        hostMemberState: "FR",
        unloadedAtIso: "2026-06-01T14:30:00Z",
        hasEcmrProof: true,
      },
      plannedCabotageOperations: [
        {
          operationId: "CAB-1",
          hostMemberState: "FR",
          loadingTimeIso: "2026-06-02T07:00:00Z",
          unloadingTimeIso: "2026-06-02T11:00:00Z",
          consignmentRef: "FR-LYO-MAR-01",
        },
        {
          operationId: "CAB-2",
          hostMemberState: "FR",
          loadingTimeIso: "2026-06-02T13:00:00Z",
          unloadingTimeIso: "2026-06-02T17:00:00Z",
          consignmentRef: "FR-MAR-TLS-02",
        },
      ],
    },
  },
  {
    id: "cabotage-cooling-off-msi-breach",
    name: "4-Day Cooling-Off Violation (MSI) + Missing IMI Posting",
    description:
      "Vehicle enters France cabotage only 48 hours after completing prior French cabotage cycle without completing the mandatory 96h cooling-off window.",
    payload: {
      driverId: "DRV-PL-9031",
      driverName: "Marek Kowalski",
      vehicle: {
        vehiclePlate: "PO-7721X",
        establishmentMemberState: "PL",
        lastReturnToHomeBaseIso: "2026-04-01T08:00:00Z",
        evaluationTimestampIso: "2026-06-01T12:00:00Z",
        tachographGeneration: "G2V2",
      },
      weeklyContext: {
        priorWeekDrivingHours: 42,
      },
      tachographBlocks: [
        {
          blockId: "B1",
          activity: "DRIVING",
          startTimeIso: "2026-06-01T06:00:00Z",
          endTimeIso: "2026-06-01T10:00:00Z",
          countryCode: "DE",
        },
        {
          blockId: "B2",
          activity: "BREAK",
          startTimeIso: "2026-06-01T10:00:00Z",
          endTimeIso: "2026-06-01T10:45:00Z",
          countryCode: "DE",
        },
        {
          blockId: "B3",
          activity: "DRIVING",
          startTimeIso: "2026-06-01T10:45:00Z",
          endTimeIso: "2026-06-01T14:45:00Z",
          countryCode: "FR",
          borderCrossingRecordedG2V2: false,
        },
      ],
      incomingInternational: {
        incomingCmrRef: "ECMR-DE-FR-992",
        originMemberState: "DE",
        hostMemberState: "FR",
        unloadedAtIso: "2026-06-01T14:30:00Z",
        hasEcmrProof: true,
      },
      priorCabotage: {
        lastHostMemberState: "FR",
        lastCabotageUnloadingIso: "2026-05-30T15:00:00Z",
      },
      plannedCabotageOperations: [
        {
          operationId: "CAB-BREACH-1",
          hostMemberState: "FR",
          loadingTimeIso: "2026-06-01T15:30:00Z",
          unloadingTimeIso: "2026-06-01T19:00:00Z",
          consignmentRef: "FR-PAR-LIL-99",
        },
      ],
    },
  },
  {
    id: "in-cab-rest-and-fortnight-breach",
    name: "In-Cab 45h Rest Ban + 90h Fortnightly Exceedance",
    description:
      "Driver performs 45h weekly rest inside vehicle cab (Art. 8(8)) and exceeds both continuous 4.5h driving and 90h fortnightly limit.",
    payload: {
      driverId: "DRV-RO-5519",
      driverName: "Andrei Popescu",
      vehicle: {
        vehiclePlate: "B-401-ATLAS",
        establishmentMemberState: "RO",
        lastReturnToHomeBaseIso: "2026-05-10T06:00:00Z",
        evaluationTimestampIso: "2026-06-01T20:00:00Z",
        tachographGeneration: "G1",
        imiPostingDeclarationId: "IMI-RO-2026-11402",
      },
      weeklyContext: {
        priorWeekDrivingHours: 56,
        previousWeekReducedWeeklyRestTaken: true,
        uncompensatedReductionHours: 21,
      },
      tachographBlocks: [
        {
          blockId: "W1",
          activity: "REST",
          startTimeIso: "2026-05-29T18:00:00Z",
          endTimeIso: "2026-05-31T16:00:00Z",
          countryCode: "DE",
          inVehicleCabRest: true,
        },
        {
          blockId: "D1",
          activity: "DRIVING",
          startTimeIso: "2026-06-01T04:00:00Z",
          endTimeIso: "2026-06-01T10:15:00Z",
          countryCode: "DE",
        },
        {
          blockId: "B1",
          activity: "BREAK",
          startTimeIso: "2026-06-01T10:15:00Z",
          endTimeIso: "2026-06-01T11:00:00Z",
          countryCode: "DE",
        },
        {
          blockId: "D2",
          activity: "DRIVING",
          startTimeIso: "2026-06-01T11:00:00Z",
          endTimeIso: "2026-06-01T17:30:00Z",
          countryCode: "DE",
        },
        {
          blockId: "W2",
          activity: "DRIVING",
          startTimeIso: "2026-06-02T05:00:00Z",
          endTimeIso: "2026-06-02T14:00:00Z",
          countryCode: "DE",
        },
        {
          blockId: "W3",
          activity: "DRIVING",
          startTimeIso: "2026-06-03T05:00:00Z",
          endTimeIso: "2026-06-03T14:00:00Z",
          countryCode: "DE",
        },
        {
          blockId: "W4",
          activity: "DRIVING",
          startTimeIso: "2026-06-04T05:00:00Z",
          endTimeIso: "2026-06-04T14:00:00Z",
          countryCode: "DE",
        },
      ],
      plannedCabotageOperations: [],
    },
  },
];

// ============================================================================
// 4. TIME & VALIDATION HELPERS
// ============================================================================

function parseIsoMs(iso: string, fieldLabel: string): number {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) {
    throw new Error(`Invalid ISO-8601 timestamp for ${fieldLabel}: "${iso}"`);
  }
  return ms;
}

function durationMinutes(
  startMs: number,
  endMs: number,
  label: string,
): number {
  const diffMin = (endMs - startMs) / 60_000;
  if (diffMin < 0) {
    throw new Error(
      `Negative block duration in ${label}: endTime precedes startTime`,
    );
  }
  return diffMin;
}

function roundTwo(value: number): number {
  return Number(value.toFixed(2));
}

function addFinding(
  findings: ComplianceFinding[],
  partial: Omit<ComplianceFinding, "erruPoints">,
): void {
  findings.push({
    ...partial,
    erruPoints: ERRU_SEVERITY_POINTS[partial.severity],
  });
}

function getHighestSeverity(
  findings: readonly ComplianceFinding[],
): ErruSeverity | "NONE" {
  const rank: Record<ErruSeverity, number> = { MI: 1, SI: 2, VSI: 3, MSI: 4 };
  let top: ErruSeverity | "NONE" = "NONE";
  let topRank = 0;
  for (const finding of findings) {
    if (rank[finding.severity] > topRank) {
      top = finding.severity;
      topRank = rank[finding.severity];
    }
  }
  return top;
}

// ============================================================================
// 5. MOBILITY PACKAGE I DETERMINISTIC ENGINE
// ============================================================================

export class MobilityPackageComplianceEngine {
  /**
   * Evaluates full EU Mobility Package I compliance across EC 561/2006 tachograph hours,
   * Reg 1072/2009 cabotage & 4-day cooling-off lockouts, 8-week home return,
   * Directive 2020/1057 IMI posting, G2V2 border crossings, and Reg 2016/403 ERRU severity.
   */
  public evaluateCompliance(input: MobilityAuditInput): MobilityAuditResult {
    const findings: ComplianceFinding[] = [];

    const tachographSummary = this.auditTachographTimeline(
      input.tachographBlocks,
      input.weeklyContext,
      input.vehicle.tachographGeneration,
      findings,
    );

    const { daysSinceHomeBaseReturn, homeReturnOverdue } =
      this.auditVehicleReturnAndPosting(
        input.vehicle,
        input.plannedCabotageOperations,
        findings,
      );

    const cabotageSummary = this.evaluateCabotageWindow(
      {
        vehiclePlate: input.vehicle.vehiclePlate,
        hostMemberState:
          input.plannedCabotageOperations[0]?.hostMemberState ??
          input.incomingInternational?.hostMemberState ??
          input.vehicle.establishmentMemberState,
        incomingInternational: input.incomingInternational,
        plannedCabotageOperations: input.plannedCabotageOperations,
        priorCabotage: input.priorCabotage,
        imiPostingDeclarationId: input.vehicle.imiPostingDeclarationId,
      },
      findings,
      false,
    );

    const erruRiskScore = findings.reduce((sum, f) => sum + f.erruPoints, 0);
    const highestSeverity = getHighestSeverity(findings);

    let verdict: OverallComplianceVerdict = "COMPLIANT";
    if (findings.some((f) => f.immobilizeVehicle)) {
      verdict = "VEHICLE_IMMOBILIZED";
    } else if (
      findings.some((f) => f.prohibitCabotage) ||
      !cabotageSummary.cabotageAllowed
    ) {
      verdict = "CABOTAGE_PROHIBITED";
    } else if (findings.length > 0) {
      verdict = "WARNING";
    }

    return {
      driverId: input.driverId,
      driverName: input.driverName,
      vehiclePlate: input.vehicle.vehiclePlate,
      evaluatedAtIso: input.vehicle.evaluationTimestampIso,
      verdict,
      erruRiskScore,
      highestSeverity,
      daysSinceHomeBaseReturn,
      homeReturnOverdue,
      tachographSummary,
      cabotageSummary,
      findings,
    };
  }

  /**
   * Focused Regulation (EC) 1072/2009 + (EU) 2020/1055 cabotage & 4-day cooling-off audit.
   */
  public evaluateCabotageEligibility(
    input: CabotageCheckInput,
  ): CabotageCheckResult {
    const findings: ComplianceFinding[] = [];
    const cabotageSummary = this.evaluateCabotageWindow(input, findings, true);
    const erruRiskScore = findings.reduce((sum, f) => sum + f.erruPoints, 0);

    return {
      vehiclePlate: input.vehiclePlate,
      hostMemberState: input.hostMemberState,
      cabotageSummary,
      erruRiskScore,
      findings,
    };
  }

  private auditTachographTimeline(
    blocks: readonly TachographEventBlock[],
    weeklyContext: WeeklyContext,
    hardwareGen: TachographHardwareGeneration,
    findings: ComplianceFinding[],
  ): TachographSummary {
    const sorted = [...blocks]
      .map((block) => {
        const startMs = parseIsoMs(
          block.startTimeIso,
          `${block.blockId}.startTimeIso`,
        );
        const endMs = parseIsoMs(
          block.endTimeIso,
          `${block.blockId}.endTimeIso`,
        );
        const mins = durationMinutes(startMs, endMs, block.blockId);
        return { block, startMs, endMs, mins };
      })
      .sort((a, b) => a.startMs - b.startMs);

    let continuousDriveMin = 0;
    let firstSplitBreakTaken = false;
    let maxContinuousDriveMin = 0;

    let currentShiftDriveMin = 0;
    let currentShiftRestMin = 0;
    let splitDailyRestFirstPartTaken = false;
    let dailyExtensionsUsed = 0;
    let reducedDailyRestsUsed = 0;

    let currentWeekDriveMin = 0;
    let weeklyRestTakenMin = 0;
    let inCab45hRestViolation = false;

    let borderCrossingsDetected = 0;
    let unrecordedBorderCrossings = 0;
    let prevCountry: string | null = null;

    let continuousBreachAlreadyFlagged = false;

    const finalizeDailyShift = (shiftEndIso: string) => {
      if (currentShiftDriveMin <= 0) return;

      if (
        currentShiftDriveMin > MOBILITY_PACKAGE_LIMITS.EXTENDED_DAILY_DRIVE_MIN
      ) {
        const overMin =
          currentShiftDriveMin -
          MOBILITY_PACKAGE_LIMITS.EXTENDED_DAILY_DRIVE_MIN;
        const severity: ErruSeverity =
          currentShiftDriveMin >= 720
            ? "MSI"
            : currentShiftDriveMin >= 660
              ? "VSI"
              : "SI";
        addFinding(findings, {
          code: "EC561_DAILY_DRIVING_EXCEEDED",
          regulationRef: "Reg (EC) 561/2006 Art. 6(1) / Reg (EU) 2016/403",
          severity,
          category: "TACHOGRAPH_DRIVING",
          description: `Daily driving reached ${roundTwo(currentShiftDriveMin / 60)}h ending ${shiftEndIso} (${roundTwo(overMin / 60)}h above 10h extended limit).`,
          remediationAction:
            "Mandatory immediate rest period and shift re-dispatch.",
          immobilizeVehicle: severity === "MSI",
          prohibitCabotage: false,
        });
      } else if (
        currentShiftDriveMin > MOBILITY_PACKAGE_LIMITS.REGULAR_DAILY_DRIVE_MIN
      ) {
        dailyExtensionsUsed += 1;
        if (
          dailyExtensionsUsed >
          MOBILITY_PACKAGE_LIMITS.MAX_DAILY_EXTENSIONS_PER_WEEK
        ) {
          addFinding(findings, {
            code: "EC561_DAILY_EXTENSION_QUOTA_EXCEEDED",
            regulationRef: "Reg (EC) 561/2006 Art. 6(1)",
            severity: "SI",
            category: "TACHOGRAPH_DRIVING",
            description: `Used 10h extended driving shift #${dailyExtensionsUsed} (maximum 2 permitted per fixed calendar week).`,
            remediationAction:
              "Restrict remaining shifts this week to <= 9.0h driving.",
            immobilizeVehicle: false,
            prohibitCabotage: false,
          });
        }
      }

      currentShiftDriveMin = 0;
    };

    for (const item of sorted) {
      const { block, mins } = item;

      // G2V2 Border Crossing Check
      const normalizedCountry = block.countryCode.trim().toUpperCase();
      if (prevCountry !== null && normalizedCountry !== prevCountry) {
        borderCrossingsDetected += 1;
        if (block.borderCrossingRecordedG2V2 !== true) {
          unrecordedBorderCrossings += 1;
          addFinding(findings, {
            code: "G2V2_BORDER_CROSSING_UNRECORDED",
            regulationRef: "Reg (EU) 165/2014 Art. 34(7) / Reg (EU) 2020/1054",
            severity: "SI",
            category: "SMART_TACHOGRAPH_G2V2",
            description: `Border crossing ${prevCountry} -> ${normalizedCountry} in block ${block.blockId} lacks smart tachograph country-symbol record.`,
            remediationAction:
              "Record border country code at nearest safe stopping place or retrofit G2V2.",
            immobilizeVehicle: false,
            prohibitCabotage: false,
          });
        }
      }
      prevCountry = normalizedCountry;

      if (block.activity === "DRIVING") {
        continuousDriveMin += mins;
        currentShiftDriveMin += mins;
        currentWeekDriveMin += mins;
        maxContinuousDriveMin = Math.max(
          maxContinuousDriveMin,
          continuousDriveMin,
        );

        if (
          continuousDriveMin >
            MOBILITY_PACKAGE_LIMITS.MAX_CONTINUOUS_DRIVE_MIN &&
          !continuousBreachAlreadyFlagged
        ) {
          const excessMin =
            continuousDriveMin -
            MOBILITY_PACKAGE_LIMITS.MAX_CONTINUOUS_DRIVE_MIN;
          const severity: ErruSeverity =
            excessMin >= 90 ? "VSI" : excessMin >= 30 ? "SI" : "MI";
          addFinding(findings, {
            code: "EC561_CONTINUOUS_DRIVING_BREACH",
            regulationRef: "Reg (EC) 561/2006 Art. 7",
            severity,
            category: "TACHOGRAPH_DRIVING",
            description: `Continuous driving reached ${roundTwo(continuousDriveMin / 60)}h without valid 45m (or 15m+30m) break.`,
            remediationAction:
              "Enforce immediate 45-minute uninterrupted break or 15m+30m sequence.",
            immobilizeVehicle: false,
            prohibitCabotage: false,
          });
          continuousBreachAlreadyFlagged = true;
        }
      } else if (block.activity === "BREAK" || block.activity === "REST") {
        // Check continuous driving break reset rules (45m single OR 15m followed by 30m)
        if (mins >= MOBILITY_PACKAGE_LIMITS.FULL_BREAK_MIN) {
          continuousDriveMin = 0;
          firstSplitBreakTaken = false;
          continuousBreachAlreadyFlagged = false;
        } else if (
          !firstSplitBreakTaken &&
          mins >= MOBILITY_PACKAGE_LIMITS.SPLIT_BREAK_FIRST_MIN
        ) {
          firstSplitBreakTaken = true;
        } else if (
          firstSplitBreakTaken &&
          mins >= MOBILITY_PACKAGE_LIMITS.SPLIT_BREAK_SECOND_MIN
        ) {
          continuousDriveMin = 0;
          firstSplitBreakTaken = false;
          continuousBreachAlreadyFlagged = false;
        }

        if (block.activity === "REST") {
          currentShiftRestMin += mins;

          // Weekly rest checks
          if (mins >= MOBILITY_PACKAGE_LIMITS.REDUCED_WEEKLY_REST_MIN) {
            weeklyRestTakenMin = Math.max(weeklyRestTakenMin, mins);
            if (
              mins >= MOBILITY_PACKAGE_LIMITS.REGULAR_WEEKLY_REST_MIN &&
              block.inVehicleCabRest === true
            ) {
              inCab45hRestViolation = true;
              addFinding(findings, {
                code: "EC561_IN_CAB_45H_WEEKLY_REST_BAN",
                regulationRef:
                  "Reg (EC) 561/2006 Art. 8(8) (Mobility Package I)",
                severity: "VSI",
                category: "TACHOGRAPH_REST",
                description: `Regular ${roundTwo(mins / 60)}h weekly rest in block ${block.blockId} logged inside vehicle cabin (prohibited across EU).`,
                remediationAction:
                  "Provide employer-paid suitable accommodation with sleeping/sanitary facilities outside cab.",
                immobilizeVehicle: false,
                prohibitCabotage: false,
              });
            } else if (
              mins < MOBILITY_PACKAGE_LIMITS.REGULAR_WEEKLY_REST_MIN &&
              weeklyContext.previousWeekReducedWeeklyRestTaken === true &&
              (weeklyContext.uncompensatedReductionHours ?? 0) > 0
            ) {
              addFinding(findings, {
                code: "EC561_WEEKLY_REST_COMPENSATION_DUE",
                regulationRef: "Reg (EC) 561/2006 Art. 8(6)-(6b)",
                severity: "SI",
                category: "TACHOGRAPH_REST",
                description: `Reduced weekly rest (${roundTwo(mins / 60)}h) taken while ${weeklyContext.uncompensatedReductionHours}h prior compensation remains unpaid.`,
                remediationAction:
                  "Attach unpaid rest compensation en bloc before end of the third week.",
                immobilizeVehicle: false,
                prohibitCabotage: false,
              });
            }
          }

          // Daily rest shift finalization
          const qualifiesSplitDaily =
            !splitDailyRestFirstPartTaken &&
            mins >= MOBILITY_PACKAGE_LIMITS.SPLIT_DAILY_REST_FIRST_MIN &&
            mins < MOBILITY_PACKAGE_LIMITS.REDUCED_DAILY_REST_MIN;

          if (qualifiesSplitDaily) {
            splitDailyRestFirstPartTaken = true;
          } else if (
            mins >= MOBILITY_PACKAGE_LIMITS.REGULAR_DAILY_REST_MIN ||
            (splitDailyRestFirstPartTaken &&
              mins >= MOBILITY_PACKAGE_LIMITS.SPLIT_DAILY_REST_SECOND_MIN)
          ) {
            finalizeDailyShift(block.startTimeIso);
            currentShiftRestMin = 0;
            splitDailyRestFirstPartTaken = false;
          } else if (mins >= MOBILITY_PACKAGE_LIMITS.REDUCED_DAILY_REST_MIN) {
            finalizeDailyShift(block.startTimeIso);
            reducedDailyRestsUsed += 1;
            if (
              !block.multiManning &&
              reducedDailyRestsUsed >
                MOBILITY_PACKAGE_LIMITS.MAX_REDUCED_DAILY_RESTS_PER_CYCLE
            ) {
              addFinding(findings, {
                code: "EC561_REDUCED_DAILY_REST_QUOTA_EXCEEDED",
                regulationRef: "Reg (EC) 561/2006 Art. 8(4)",
                severity: "SI",
                category: "TACHOGRAPH_REST",
                description: `Recorded ${reducedDailyRestsUsed} reduced (9h–11h) daily rests (max 3 allowed between weekly rests).`,
                remediationAction:
                  "Schedule full 11h regular daily rest or weekly rest.",
                immobilizeVehicle: false,
                prohibitCabotage: false,
              });
            }
            currentShiftRestMin = 0;
            splitDailyRestFirstPartTaken = false;
          } else if (
            currentShiftRestMin >=
            MOBILITY_PACKAGE_LIMITS.REDUCED_DAILY_REST_MIN
          ) {
            finalizeDailyShift(block.startTimeIso);
            currentShiftRestMin = 0;
          }
        }
      }
    }

    // Flush trailing active driving shift
    if (sorted.length > 0) {
      finalizeDailyShift(sorted[sorted.length - 1].block.endTimeIso);
    }

    if (hardwareGen === "G1" && borderCrossingsDetected > 0) {
      addFinding(findings, {
        code: "TACHOGRAPH_G2V2_RETROFIT_REQUIRED",
        regulationRef: "Reg (EU) 2020/1054 Art. 2 (2024/2025 Retrofit Mandate)",
        severity: "VSI",
        category: "SMART_TACHOGRAPH_G2V2",
        description:
          "Legacy G1 analog/Gen1 tachograph detected on cross-border international haulage where G2V2 smart tachograph is mandatory.",
        remediationAction:
          "Restrict vehicle to domestic operations until G2V2 workshop retrofit is certified.",
        immobilizeVehicle: false,
        prohibitCabotage: true,
      });
    }

    // Weekly and Fortnightly driving caps
    const currentWeekDrivingHours = roundTwo(currentWeekDriveMin / 60);
    const fortnightlyDrivingHours = roundTwo(
      weeklyContext.priorWeekDrivingHours + currentWeekDrivingHours,
    );

    if (currentWeekDriveMin > MOBILITY_PACKAGE_LIMITS.MAX_WEEKLY_DRIVE_MIN) {
      const overHours = roundTwo(currentWeekDrivingHours - 56);
      const severity: ErruSeverity =
        currentWeekDrivingHours >= 70
          ? "MSI"
          : currentWeekDrivingHours >= 60
            ? "VSI"
            : "SI";
      addFinding(findings, {
        code: "EC561_WEEKLY_DRIVING_EXCEEDED",
        regulationRef: "Reg (EC) 561/2006 Art. 6(2)",
        severity,
        category: "TACHOGRAPH_DRIVING",
        description: `Weekly driving is ${currentWeekDrivingHours}h (+${overHours}h over 56h cap).`,
        remediationAction:
          "Stand driver down immediately into regular weekly rest.",
        immobilizeVehicle: severity === "MSI",
        prohibitCabotage: false,
      });
    }

    if (fortnightlyDrivingHours > 90) {
      const overHours = roundTwo(fortnightlyDrivingHours - 90);
      const severity: ErruSeverity =
        fortnightlyDrivingHours >= 112.5
          ? "MSI"
          : fortnightlyDrivingHours >= 100
            ? "VSI"
            : "SI";
      addFinding(findings, {
        code: "EC561_FORTNIGHTLY_DRIVING_EXCEEDED",
        regulationRef: "Reg (EC) 561/2006 Art. 6(3)",
        severity,
        category: "TACHOGRAPH_DRIVING",
        description: `Two-week cumulative driving is ${fortnightlyDrivingHours}h (+${overHours}h over 90h cap).`,
        remediationAction:
          "Driver exhausted fortnightly driving allowance; swap driver before next leg.",
        immobilizeVehicle: severity === "MSI",
        prohibitCabotage: false,
      });
    }

    return {
      currentWeekDrivingHours,
      fortnightlyDrivingHours,
      remainingWeeklyHours: roundTwo(Math.max(0, 56 - currentWeekDrivingHours)),
      remainingFortnightlyHours: roundTwo(
        Math.max(0, 90 - fortnightlyDrivingHours),
      ),
      dailyExtensionsUsed,
      reducedDailyRestsUsed,
      maxContinuousDrivingHoursObserved: roundTwo(maxContinuousDriveMin / 60),
      weeklyRestTakenHours: roundTwo(weeklyRestTakenMin / 60),
      inCab45hRestViolation,
      borderCrossingsDetected,
      unrecordedBorderCrossings,
    };
  }

  private auditVehicleReturnAndPosting(
    vehicle: VehicleEstablishmentStatus,
    plannedCabotage: readonly CabotageOperationInput[],
    findings: ComplianceFinding[],
  ): { daysSinceHomeBaseReturn: number; homeReturnOverdue: boolean } {
    const returnMs = parseIsoMs(
      vehicle.lastReturnToHomeBaseIso,
      "vehicle.lastReturnToHomeBaseIso",
    );
    const evalMs = parseIsoMs(
      vehicle.evaluationTimestampIso,
      "vehicle.evaluationTimestampIso",
    );
    const daysSinceHomeBaseReturn = roundTwo(
      Math.max(0, (evalMs - returnMs) / (24 * 3_600_000)),
    );
    const homeReturnOverdue =
      daysSinceHomeBaseReturn > MOBILITY_PACKAGE_LIMITS.MAX_VEHICLE_AWAY_DAYS;

    if (homeReturnOverdue) {
      addFinding(findings, {
        code: "REG1071_VEHICLE_8WK_RETURN_OVERDUE",
        regulationRef: "Reg (EC) 1071/2009 Art. 5(1)(b) (Reg 2020/1055)",
        severity: "VSI",
        category: "VEHICLE_RETURN",
        description: `Vehicle ${vehicle.vehiclePlate} has been outside home Member State ${vehicle.establishmentMemberState} for ${daysSinceHomeBaseReturn} days (limit: 56 days / 8 weeks).`,
        remediationAction: `Dispatch return laden or empty run to ${vehicle.establishmentMemberState} operational center immediately.`,
        immobilizeVehicle: false,
        prohibitCabotage: true,
      });
    }

    if (
      plannedCabotage.length > 0 &&
      !vehicle.imiPostingDeclarationId?.trim()
    ) {
      addFinding(findings, {
        code: "DIR2020_1057_IMI_POSTING_MISSING",
        regulationRef: "Directive (EU) 2020/1057 Art. 1(11)",
        severity: "VSI",
        category: "IMI_POSTING",
        description:
          "Cabotage or cross-trade operation scheduled without an active EU IMI Road Transport Posting Declaration ID.",
        remediationAction:
          "Submit driver posting declaration on EU IMI Portal prior to loading.",
        immobilizeVehicle: false,
        prohibitCabotage: true,
      });
    }

    return { daysSinceHomeBaseReturn, homeReturnOverdue };
  }

  private evaluateCabotageWindow(
    input: CabotageCheckInput,
    findings: ComplianceFinding[],
    enforceImiInCheck: boolean,
  ): CabotageAuditSummary {
    const ops = [...input.plannedCabotageOperations].sort(
      (a, b) =>
        parseIsoMs(a.loadingTimeIso, `${a.operationId}.loadingTimeIso`) -
        parseIsoMs(b.loadingTimeIso, `${b.operationId}.loadingTimeIso`),
    );

    if (
      enforceImiInCheck &&
      ops.length > 0 &&
      !input.imiPostingDeclarationId?.trim()
    ) {
      addFinding(findings, {
        code: "DIR2020_1057_IMI_POSTING_MISSING",
        regulationRef: "Directive (EU) 2020/1057 Art. 1(11)",
        severity: "VSI",
        category: "IMI_POSTING",
        description:
          "Cabotage load lacks required EU IMI Posting Declaration ID.",
        remediationAction:
          "Issue IMI posting certificate before cabotage dispatch.",
        immobilizeVehicle: false,
        prohibitCabotage: true,
      });
    }

    let coolingOffActive = false;
    let coolingOffUnlockIso: string | null = null;
    let hoursUntilCoolingOffEnds = 0;

    const targetHostState = (
      ops[0]?.hostMemberState ?? input.hostMemberState
    ).toUpperCase();

    if (
      input.priorCabotage?.lastCabotageUnloadingIso &&
      input.priorCabotage.lastHostMemberState?.toUpperCase() === targetHostState
    ) {
      const priorEndMs = parseIsoMs(
        input.priorCabotage.lastCabotageUnloadingIso,
        "priorCabotage.lastCabotageUnloadingIso",
      );
      const unlockMs =
        priorEndMs +
        MOBILITY_PACKAGE_LIMITS.CABOTAGE_COOLING_OFF_HOURS * 3_600_000;
      coolingOffUnlockIso = new Date(unlockMs).toISOString();

      if (ops.length > 0) {
        const firstLoadMs = parseIsoMs(
          ops[0].loadingTimeIso,
          `${ops[0].operationId}.loadingTimeIso`,
        );
        if (firstLoadMs < unlockMs) {
          coolingOffActive = true;
          hoursUntilCoolingOffEnds = roundTwo(
            (unlockMs - firstLoadMs) / 3_600_000,
          );
          addFinding(findings, {
            code: "REG1072_CABOTAGE_4DAY_COOLING_OFF_BREACH",
            regulationRef: "Reg (EC) 1072/2009 Art. 8(2a) (Reg 2020/1055)",
            severity: "MSI",
            category: "CABOTAGE",
            description: `Cabotage in ${targetHostState} attempted ${hoursUntilCoolingOffEnds}h before mandatory 4-day (96h) cooling-off ends (${coolingOffUnlockIso}).`,
            remediationAction: `Wait until ${coolingOffUnlockIso} or dispatch international cross-border load outside ${targetHostState}.`,
            immobilizeVehicle: false,
            prohibitCabotage: true,
          });
        }
      }
    }

    if (ops.length === 0) {
      return {
        operationsCount: 0,
        maxAllowedOperations: MOBILITY_PACKAGE_LIMITS.MAX_CABOTAGE_OPERATIONS,
        coolingOffActive,
        coolingOffUnlockIso,
        hoursUntilCoolingOffEnds,
        cabotageAllowed: !coolingOffActive,
        windowDeadlineIso: null,
      };
    }

    if (
      !input.incomingInternational ||
      !input.incomingInternational.hasEcmrProof
    ) {
      addFinding(findings, {
        code: "REG1072_CABOTAGE_NO_INCOMING_CARRIAGE",
        regulationRef: "Reg (EC) 1072/2009 Art. 8(2)-(3)",
        severity: "MSI",
        category: "CABOTAGE",
        description:
          "Cabotage operations require prior incoming international laden carriage with verified e-CMR/CMR proof.",
        remediationAction:
          "Attach incoming international CMR waybill and unloading timestamp before loading cabotage freight.",
        immobilizeVehicle: false,
        prohibitCabotage: true,
      });

      return {
        operationsCount: ops.length,
        maxAllowedOperations: MOBILITY_PACKAGE_LIMITS.MAX_CABOTAGE_OPERATIONS,
        coolingOffActive,
        coolingOffUnlockIso,
        hoursUntilCoolingOffEnds,
        cabotageAllowed: false,
        windowDeadlineIso: null,
      };
    }

    const intlUnloadedMs = parseIsoMs(
      input.incomingInternational.unloadedAtIso,
      "incomingInternational.unloadedAtIso",
    );
    const deadlineMs =
      intlUnloadedMs +
      MOBILITY_PACKAGE_LIMITS.CABOTAGE_WINDOW_HOURS * 3_600_000;
    const windowDeadlineIso = new Date(deadlineMs).toISOString();

    if (
      input.incomingInternational.hostMemberState.toUpperCase() !==
      targetHostState
    ) {
      addFinding(findings, {
        code: "REG1072_CABOTAGE_HOST_MISMATCH",
        regulationRef: "Reg (EC) 1072/2009 Art. 8(2)",
        severity: "VSI",
        category: "CABOTAGE",
        description: `Cabotage in ${targetHostState} does not match incoming international destination state ${input.incomingInternational.hostMemberState}.`,
        remediationAction:
          "Ensure cabotage occurs in the destination Member State of the incoming international delivery (or restrict to 1 transit cabotage within 3 days).",
        immobilizeVehicle: false,
        prohibitCabotage: true,
      });
    }

    if (ops.length > MOBILITY_PACKAGE_LIMITS.MAX_CABOTAGE_OPERATIONS) {
      addFinding(findings, {
        code: "REG1072_CABOTAGE_MAX_3_OPS_EXCEEDED",
        regulationRef: "Reg (EC) 1072/2009 Art. 8(2)",
        severity: "MSI",
        category: "CABOTAGE",
        description: `Planned ${ops.length} cabotage operations, exceeding legal limit of 3 operations per international entry.`,
        remediationAction:
          "Truncate cabotage schedule to max 3 drops and trigger 4-day cooling-off.",
        immobilizeVehicle: false,
        prohibitCabotage: true,
      });
    }

    for (const op of ops) {
      const loadMs = parseIsoMs(
        op.loadingTimeIso,
        `${op.operationId}.loadingTimeIso`,
      );
      const unloadMs = parseIsoMs(
        op.unloadingTimeIso,
        `${op.operationId}.unloadingTimeIso`,
      );
      if (unloadMs < loadMs) {
        throw new Error(
          `Cabotage operation ${op.operationId} unloadingTimeIso precedes loadingTimeIso`,
        );
      }
      if (loadMs < intlUnloadedMs) {
        addFinding(findings, {
          code: "REG1072_CABOTAGE_BEFORE_INTL_UNLOAD",
          regulationRef: "Reg (EC) 1072/2009 Art. 8(2)",
          severity: "VSI",
          category: "CABOTAGE",
          description: `Cabotage operation ${op.operationId} loading starts before incoming international shipment was fully unloaded.`,
          remediationAction:
            "Delay cabotage loading until full discharge of incoming international CMR cargo.",
          immobilizeVehicle: false,
          prohibitCabotage: true,
        });
      }
      if (unloadMs > deadlineMs) {
        addFinding(findings, {
          code: "REG1072_CABOTAGE_7DAY_WINDOW_EXPIRED",
          regulationRef: "Reg (EC) 1072/2009 Art. 8(2)",
          severity: "MSI",
          category: "CABOTAGE",
          description: `Cabotage operation ${op.operationId} finishes after 7-day statutory deadline (${windowDeadlineIso}).`,
          remediationAction:
            "Reschedule unloading inside 7-day window or convert to empty repositioning.",
          immobilizeVehicle: false,
          prohibitCabotage: true,
        });
      }
    }

    const cabotageAllowed = !findings.some((f) => f.prohibitCabotage);
    return {
      operationsCount: ops.length,
      maxAllowedOperations: MOBILITY_PACKAGE_LIMITS.MAX_CABOTAGE_OPERATIONS,
      coolingOffActive,
      coolingOffUnlockIso,
      hoursUntilCoolingOffEnds,
      cabotageAllowed,
      windowDeadlineIso,
    };
  }
}
