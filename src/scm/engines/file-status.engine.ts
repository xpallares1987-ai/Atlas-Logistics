/**
 * @file file-status.engine.ts
 * @description Pure engine for the shipment file: derives the operational
 * status from the file's milestones (spec 6.5) and ranks milestone sources by
 * trust so a lower-trust report never overwrites a higher-trust actual (spec
 * 6.7). No DB, no Fastify, no I/O.
 * @module @atlas/scm/engines/file-status
 * @see docs/adr/0091-role-aware-door-to-door-shipment-file.md
 */

import type {
  FileOpsStatus,
  MilestoneCode,
  MilestoneSource,
} from "./shipment-file.vocabulary.js";

// ==== 1. STATUS GATES ====

/** Minimal milestone projection the deriver needs. */
export interface StatusMilestone {
  code: MilestoneCode;
  plannedAt: Date | null;
  actualAt: Date | null;
}

/**
 * One gate of the status chain. Exactly one of `allOf` (every code needs an
 * actual) or `anyOf` (one code with an actual is enough) is set.
 */
export interface StatusGate {
  status: FileOpsStatus;
  allOf?: MilestoneCode[];
  anyOf?: MilestoneCode[];
}

/**
 * Gates in chain order (spec 6.5). RELEASED additionally requires
 * `HEALTH_CLEARED` when that milestone exists with a `plannedAt`; that
 * conditional is applied in {@link gateReached}.
 */
export const STATUS_GATES: ReadonlyArray<StatusGate> = [
  { status: "ORDERED", allOf: ["ORDER_CONFIRMED"] },
  { status: "PLANNED", anyOf: ["PRODUCTION_PLANNED", "BOOKING_CONFIRMED"] },
  { status: "CARGO_READY", allOf: ["CARGO_READY"] },
  {
    status: "HANDED_OVER",
    anyOf: ["LOADED_AT_ORIGIN", "PICKED_UP", "GATE_IN_FULL"],
  },
  { status: "EXPORT_CLEARED", allOf: ["EXPORT_RELEASED"] },
  { status: "IN_TRANSIT", allOf: ["DEPARTED"] },
  { status: "ARRIVED", allOf: ["ARRIVED"] },
  { status: "IMPORT_CLEARED", allOf: ["RELEASED_CUSTOMS"] },
  { status: "RELEASED", allOf: ["RELEASED_CUSTOMS", "RELEASED_CARRIER"] },
  { status: "DELIVERED", allOf: ["DELIVERED"] },
  { status: "EQUIPMENT_RETURNED", allOf: ["EMPTY_RETURNED"] },
];

// ==== 2. STATUS DERIVATION ====

function actualCodes(milestones: StatusMilestone[]): Set<MilestoneCode> {
  const set = new Set<MilestoneCode>();
  for (const m of milestones) if (m.actualAt) set.add(m.code);
  return set;
}

/** True when a planned HEALTH_CLEARED exists without an actual. */
function healthPending(milestones: StatusMilestone[]): boolean {
  return milestones.some(
    (m) => m.code === "HEALTH_CLEARED" && m.plannedAt && !m.actualAt,
  );
}

function gateReached(
  gate: StatusGate,
  actuals: Set<MilestoneCode>,
  milestones: StatusMilestone[],
): boolean {
  if (gate.anyOf) return gate.anyOf.some((c) => actuals.has(c));
  if (!gate.allOf?.every((c) => actuals.has(c))) return false;
  if (gate.status === "RELEASED" && healthPending(milestones)) return false;
  return true;
}

/** Single-code and allOf gate milestones (anyOf alternatives excluded), plus the conditional HEALTH_CLEARED. */
const STRICT_GATE_CODES: ReadonlySet<MilestoneCode> = new Set<MilestoneCode>([
  ...STATUS_GATES.flatMap((g) => g.allOf ?? []),
  "HEALTH_CLEARED",
]);

/**
 * OPS_COMPLETE requires all of:
 * - DELIVERED has an actual;
 * - EMPTY_RETURNED has an actual when the file has equipment;
 * - every single-code / allOf gate milestone present on the file has an
 *   actual (HEALTH_CLEARED only counts when it has a `plannedAt`);
 * - for each anyOf gate, if at least one member code is present, at least
 *   one member has an actual (unactualised sibling alternatives do not block).
 * DELIVERED_PER_INCOTERM is not a status gate and is ignored.
 */
function isOpsComplete(
  milestones: StatusMilestone[],
  actuals: Set<MilestoneCode>,
  hasEquipment: boolean,
): boolean {
  if (!actuals.has("DELIVERED")) return false;
  if (hasEquipment && !actuals.has("EMPTY_RETURNED")) return false;
  const strictOk = milestones.every((m) => {
    if (!STRICT_GATE_CODES.has(m.code) || m.actualAt) return true;
    return m.code === "HEALTH_CLEARED" ? !m.plannedAt : false;
  });
  if (!strictOk) return false;
  return STATUS_GATES.every((g) => {
    if (!g.anyOf) return true;
    const present = milestones.some((m) => g.anyOf?.includes(m.code));
    return !present || g.anyOf.some((c) => actuals.has(c));
  });
}

/**
 * Derives the operational status: the furthest gate whose milestones have
 * actuals (an earlier missing gate never blocks a later one).
 * @param milestones - The file's milestones.
 * @param opts - `cancelledAt` forces CANCELLED; `hasEquipment` makes
 * EMPTY_RETURNED mandatory for OPS_COMPLETE.
 * @returns The derived status.
 */
export function deriveOpsStatus(
  milestones: StatusMilestone[],
  opts: { cancelledAt: Date | null; hasEquipment: boolean },
): FileOpsStatus {
  if (opts.cancelledAt) return "CANCELLED";
  const actuals = actualCodes(milestones);
  if (isOpsComplete(milestones, actuals, opts.hasEquipment)) {
    return "OPS_COMPLETE";
  }
  let status: FileOpsStatus = "DRAFT";
  for (const gate of STATUS_GATES) {
    if (gateReached(gate, actuals, milestones)) status = gate.status;
  }
  return status;
}

// ==== 3. SOURCE TRUST ====

/**
 * Trust rank of a milestone report (spec 6.7): correction 100, AEAT 90,
 * DCSA/IATA 80, PCS 75, EDI 70, owner MANUAL 60, SYSTEM 50, IMPORT 40,
 * counterparty MANUAL 10. CONSOLIDATION is 50, a fallback only: propagated
 * rows copy the rank of the consolidation milestone.
 */
export function trustRankFor(input: {
  source: MilestoneSource;
  isCorrection: boolean;
  isOwner: boolean;
}): number {
  if (input.isCorrection) return 100;
  switch (input.source) {
    case "AEAT":
      return 90;
    case "DCSA":
    case "IATA":
      return 80;
    case "PCS":
      return 75;
    case "EDI":
      return 70;
    case "MANUAL":
      return input.isOwner ? 60 : 10;
    case "SYSTEM":
    case "CONSOLIDATION":
      return 50;
    case "IMPORT":
      return 40;
  }
}

/**
 * @param existingRank - Rank of the stored actual, or null when none.
 * @param incomingRank - Rank of the incoming report.
 * @returns True when the incoming report may set/replace the actual.
 */
export function canOverwriteActual(
  existingRank: number | null,
  incomingRank: number,
): boolean {
  return existingRank === null || incomingRank >= existingRank;
}
