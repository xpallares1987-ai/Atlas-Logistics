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
} from "./shipment-file.vocabulary.js";

// ==== 1. LIMITS ====

/** Most members one consolidation may hold (spec 6.6). */
export const CONSOLIDATION_MAX_MEMBERS = 200;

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
