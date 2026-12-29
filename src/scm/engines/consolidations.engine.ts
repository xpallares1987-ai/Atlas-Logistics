/**
 * @file consolidations.engine.ts
 * @description Pure rules of consolidations: which leg modes each type accepts,
 * what each status allows (members, milestones), the allowed status
 * transitions and the milestone occurrence rule. No DB, no Fastify, no I/O.
 * @module @atlas/scm/engines/consolidations
 * @see docs/adr/0092-file-legs-documents-consolidations.md
 */
import { isOccurrenceAllowed } from "./file-milestone-templates.js";
import type {
  ConsolidationMilestoneCode,
  ConsolidationStatus,
  ConsolidationType,
  LegMode,
  TransportDocumentStatus,
} from "./shipment-file.vocabulary.js";

// ==== 1. LIMITS ====

/** Most members one consolidation may hold (spec 6.6). */
export const CONSOLIDATION_MAX_MEMBERS = 200;
/** Most capacity units, and most master cost lines, per consolidation (D11). */
export const CONSOLIDATION_MAX_UNITS = 50;
export const CONSOLIDATION_MAX_COST_LINES = 50;

// ==== 2. TYPE AND MODE ====

const TYPE_MODES: Record<ConsolidationType, readonly LegMode[] | "ANY"> = {
  LCL_CONSOLE: ["SEA", "BARGE"],
  AIR_CONSOLE: ["AIR"],
  ROAD_GROUPAGE: ["ROAD"],
  BUYERS_CONSOLIDATION: "ANY",
};

/** Leg modes a consolidation type accepts, or "ANY". */
export function allowedModesFor(
  type: ConsolidationType,
): readonly LegMode[] | "ANY" {
  return TYPE_MODES[type];
}

/** Whether a consolidation of this type may run in this mode. */
export function isModeAllowed(type: ConsolidationType, mode: LegMode): boolean {
  const modes = TYPE_MODES[type];
  return modes === "ANY" || modes.includes(mode);
}

// ==== 3. STATUS ====

/** Members may join and leave only while OPEN. */
export function canChangeMembers(status: ConsolidationStatus): boolean {
  return status === "OPEN";
}

/** Milestones may be recorded while OPEN or CLOSED. */
export function canRecordMilestones(status: ConsolidationStatus): boolean {
  return status === "OPEN" || status === "CLOSED";
}

/**
 * Allowed status changes: OPEN→CLOSED with at least one member,
 * OPEN→CANCELLED with none, CLOSED→OPEN and CLOSED→COMPLETED.
 */
export function canTransition(
  from: ConsolidationStatus,
  to: ConsolidationStatus,
  memberCount: number,
): boolean {
  if (from === "OPEN" && to === "CLOSED") return memberCount > 0;
  if (from === "OPEN" && to === "CANCELLED") return memberCount === 0;
  if (from === "CLOSED") return to === "OPEN" || to === "COMPLETED";
  return false;
}

// ==== 4. MILESTONES ====

/** Occurrence rule of consolidation milestones: only TRANSHIPPED repeats. */
export function isValidOccurrence(
  code: ConsolidationMilestoneCode,
  occurrence: number,
): boolean {
  return isOccurrenceAllowed(code, occurrence);
}

// ==== 5. CARGO ====

/** The cargo figures a member or a house document may carry. */
export interface CargoFigures {
  packages: number | null;
  grossWeightKg: number | null;
  volumeCbm: number | null;
}

export type CargoSource = "HOUSE_DOCUMENT" | "MEMBER";

export interface EffectiveCargo extends CargoFigures {
  cargoSource: CargoSource;
  /** No weight or no volume: that figure counts as 0. */
  cargoIncomplete: boolean;
}

/**
 * The one reader of a member's cargo (D1): a house document that is not VOID
 * supplies each figure, the member row supplies those it leaves null. A VOID
 * or missing document leaves the member row alone.
 */
export function effectiveCargo(
  member: CargoFigures,
  house: (CargoFigures & { status: TransportDocumentStatus }) | null,
): EffectiveCargo {
  const live = house && house.status !== "VOID" ? house : null;
  const grossWeightKg = live?.grossWeightKg ?? member.grossWeightKg;
  const volumeCbm = live?.volumeCbm ?? member.volumeCbm;
  return {
    packages: live?.packages ?? member.packages,
    grossWeightKg,
    volumeCbm,
    cargoSource: live ? "HOUSE_DOCUMENT" : "MEMBER",
    cargoIncomplete: grossWeightKg === null || volumeCbm === null,
  };
}

// ==== 6. CAPACITY ====

/** Above this percentage the consolidation warns. */
export const CAPACITY_WARNING_PERCENT = 90;
/** Above this percentage a change is refused unless forced. */
export const CAPACITY_BLOCK_PERCENT = 100;

/** Guards the float sums: 9000 of 10000 is 90%, not 90.000000000001%. */
const EPSILON = 1e-9;

export type CapacityLevel = "ok" | "warning" | "blocked";

export interface Utilisation {
  weightKg: number;
  volumeCbm: number;
  maxPayloadKg: number;
  maxVolumeCbm: number;
  weightPercent: number;
  volumePercent: number;
  /** The higher of the two. */
  percent: number;
  level: CapacityLevel;
}

const round1 = (value: number) => Math.round(value * 10) / 10;

/** Total cargo over the total of all units; null without units. */
export function consolidationUtilisation(
  units: readonly { maxPayloadKg: number; maxVolumeCbm: number }[],
  cargo: readonly Pick<CargoFigures, "grossWeightKg" | "volumeCbm">[],
): Utilisation | null {
  if (units.length === 0) return null;
  const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);
  const weightKg = sum(cargo.map((c) => c.grossWeightKg ?? 0));
  const volumeCbm = sum(cargo.map((c) => c.volumeCbm ?? 0));
  const maxPayloadKg = sum(units.map((u) => u.maxPayloadKg));
  const maxVolumeCbm = sum(units.map((u) => u.maxVolumeCbm));
  const weight = (weightKg * 100) / maxPayloadKg;
  const volume = (volumeCbm * 100) / maxVolumeCbm;
  const percent = Math.max(weight, volume);
  return {
    weightKg,
    volumeCbm,
    maxPayloadKg,
    maxVolumeCbm,
    weightPercent: round1(weight),
    volumePercent: round1(volume),
    percent: round1(percent),
    level:
      percent > CAPACITY_BLOCK_PERCENT + EPSILON
        ? "blocked"
        : percent > CAPACITY_WARNING_PERCENT + EPSILON
          ? "warning"
          : "ok",
  };
}

/** The unrounded percentage of a utilisation; 0 without units. */
function exactPercent(u: Utilisation | null): number {
  if (!u) return 0;
  return Math.max(
    (u.weightKg * 100) / u.maxPayloadKg,
    (u.volumeCbm * 100) / u.maxVolumeCbm,
  );
}

/** Refused (D3): above 100% afterwards and higher than before. */
export function exceedsCapacity(
  before: Utilisation | null,
  after: Utilisation | null,
): boolean {
  return (
    after !== null &&
    after.level === "blocked" &&
    exactPercent(after) > exactPercent(before) + EPSILON
  );
}

// ==== 7. COST ALLOCATION ====

/** The volumetric mode a consolidation's chargeable weight is computed in (D9). */
export function basisModeFor(
  type: ConsolidationType,
  mode: LegMode,
): "AIR" | "OCEAN_LCL" | "ROAD" {
  if (type === "LCL_CONSOLE") return "OCEAN_LCL";
  if (type === "AIR_CONSOLE") return "AIR";
  if (type === "ROAD_GROUPAGE") return "ROAD";
  if (mode === "AIR") return "AIR";
  return mode === "ROAD" ? "ROAD" : "OCEAN_LCL";
}
