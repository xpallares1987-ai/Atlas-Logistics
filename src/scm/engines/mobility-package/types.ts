/**
 * @file types.ts
 * @description Regulatory constants, ERRU severity weights, and domain interfaces for
 * the EU Mobility Package I Compliance Engine.
 * @module @atlas/scm/engines/mobility-package/types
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
  | "DRIVING"
  | "BREAK"
  | "REST"
  | "AVAILABILITY"
  | "OTHER_WORK";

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
  | "COMPLIANT"
  | "WARNING"
  | "CABOTAGE_PROHIBITED"
  | "VEHICLE_IMMOBILIZED";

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
