/**
 * @file file-milestone-templates.ts
 * @description Pure builder of the planned milestones seeded into a new shipment
 * file, per segment, transport mode and Incoterm rule (spec Appendix B). The
 * DELIVERED_PER_INCOTERM gate is placed in the segment returned by the Incoterm
 * engine's `riskTransferPoint`. Manual-only and optional codes are not seeded,
 * but the module also exports the per-segment allow-list, the repeatable codes
 * and the default owner side that `addMilestone` enforces server-side.
 * @module @atlas/scm/engines/file-milestone-templates
 * @see docs/adr/0091-role-aware-door-to-door-shipment-file.md
 * @see docs/superpowers/specs/2026-12-17-shipment-file-design.md Appendix B
 */
import {
  riskTransferPoint,
  type SegmentSplit,
} from "./incoterm-segments.engine.js";
import {
  SEGMENT_CODES,
  type FilePrimaryMode,
  type IncotermRule,
  type MilestoneCode,
  type MilestoneOwnerSide,
  type SegmentCode,
} from "./shipment-file.vocabulary.js";

// ==== 1. TYPES ====

/** One planned milestone to insert when a file is created. */
export interface TemplateMilestone {
  segmentCode: SegmentCode;
  code: MilestoneCode;
  ownerSide: MilestoneOwnerSide;
  isDeadline: boolean;
  occurrence: 0;
  plannedAt: Date | null;
}

export interface TemplateInput {
  rule: IncotermRule | null;
  mode: FilePrimaryMode;
  split: SegmentSplit[];
  /** FCA only: the buyer asked the seller for an on-board bill of lading. */
  fcaOnboardBlRequested: boolean;
  /** FCA only: forwarded to `riskTransferPoint`; null/undefined means seller premises. */
  namedPlaceIsSellerPremises?: boolean | null;
  cargoReadyAt?: Date;
  plannedArrivalAt?: Date;
}

interface Entry {
  code: MilestoneCode;
  owner: "ARRANGES" | MilestoneOwnerSide;
  equipmentOnly?: boolean;
  deadline?: boolean;
  /** Placed only when this segment is the rule's risk transfer point. */
  riskPoint?: boolean;
}

// ==== 2. STATIC TABLE ====

const TABLE: Record<SegmentCode, Entry[]> = {
  COMMERCIAL_ORDER: [
    { code: "ORDER_PLACED", owner: "BUYER" },
    { code: "ORDER_CONFIRMED", owner: "SELLER" },
  ],
  PRODUCTION: [
    { code: "PRODUCTION_PLANNED", owner: "SELLER" },
    { code: "PRODUCTION_STARTED", owner: "SELLER" },
    { code: "CARGO_READY", owner: "SELLER" },
  ],
  ORIGIN_LOADING: [
    { code: "EMPTY_RELEASED", owner: "ARRANGES", equipmentOnly: true },
    { code: "EMPTY_PICKED_UP", owner: "ARRANGES", equipmentOnly: true },
    { code: "STUFFED", owner: "ARRANGES", equipmentOnly: true },
    { code: "VGM_SUBMITTED", owner: "ARRANGES", equipmentOnly: true },
    { code: "LOADED_AT_ORIGIN", owner: "ARRANGES" },
    { code: "DELIVERED_PER_INCOTERM", owner: "ARRANGES", riskPoint: true },
  ],
  EXPORT_CLEARANCE: [
    { code: "EXPORT_LODGED", owner: "ARRANGES" },
    { code: "EXPORT_RELEASED", owner: "ARRANGES" },
    { code: "EXITED", owner: "ARRANGES" },
  ],
  PRE_CARRIAGE: [
    { code: "PICKED_UP", owner: "ARRANGES" },
    { code: "GATE_IN_FULL", owner: "ARRANGES", equipmentOnly: true },
    { code: "DELIVERED_PER_INCOTERM", owner: "ARRANGES", riskPoint: true },
  ],
  MAIN_CARRIAGE: [
    { code: "BOOKING_CONFIRMED", owner: "ARRANGES" },
    { code: "SI_SUBMITTED", owner: "ARRANGES" },
    { code: "CY_CUTOFF", owner: "ARRANGES", deadline: true },
    { code: "SI_CUTOFF", owner: "ARRANGES", deadline: true },
    {
      code: "VGM_CUTOFF",
      owner: "ARRANGES",
      deadline: true,
      equipmentOnly: true,
    },
    { code: "ENS_CUTOFF", owner: "ARRANGES", deadline: true },
    { code: "DOC_CUTOFF", owner: "ARRANGES", deadline: true },
    { code: "DELIVERED_PER_INCOTERM", owner: "ARRANGES", riskPoint: true },
    { code: "SHIPPED_ON_BOARD", owner: "CARRIER" },
    { code: "DEPARTED", owner: "CARRIER" },
    { code: "ARRIVED", owner: "CARRIER" },
    { code: "DISCHARGED", owner: "CARRIER" },
  ],
  CARGO_INSURANCE: [
    { code: "INSURANCE_DECLARED", owner: "ARRANGES" },
    { code: "CERTIFICATE_ISSUED", owner: "ARRANGES" },
  ],
  DEST_UNLOADING: [{ code: "UNLOADED_AT_ARRIVAL", owner: "ARRANGES" }],
  IMPORT_CLEARANCE: [
    { code: "ENS_ACCEPTED", owner: "ARRANGES" },
    { code: "GOODS_PRESENTED", owner: "ARRANGES" },
    { code: "IMPORT_LODGED", owner: "ARRANGES" },
    { code: "RELEASED_CUSTOMS", owner: "AUTHORITY" },
    { code: "RELEASED_CARRIER", owner: "CARRIER" },
  ],
  ON_CARRIAGE: [
    { code: "GATE_OUT_FULL", owner: "ARRANGES", equipmentOnly: true },
    { code: "OUT_FOR_DELIVERY", owner: "ARRANGES" },
    { code: "DELIVERED_PER_INCOTERM", owner: "ARRANGES", riskPoint: true },
  ],
  FINAL_UNLOADING: [
    { code: "DELIVERED", owner: "ARRANGES" },
    { code: "UNLOADED", owner: "ARRANGES" },
    { code: "EMPTY_RETURNED", owner: "ARRANGES", equipmentOnly: true },
    { code: "DELIVERED_PER_INCOTERM", owner: "ARRANGES", riskPoint: true },
  ],
};

/**
 * Manual-only codes: never seeded by the template, but a user may add them in
 * this segment. Owners follow spec Appendix B: ORDER_CHANGED is the buyer's;
 * INSPECTION_DONE is "whoever commissions it", defaulted to the seller who
 * produces the goods; TRANSHIPPED is the carrier's; the import circuit and
 * health checks are the authority's.
 */
const MANUAL_ONLY: Partial<Record<SegmentCode, Entry[]>> = {
  COMMERCIAL_ORDER: [{ code: "ORDER_CHANGED", owner: "BUYER" }],
  PRODUCTION: [{ code: "INSPECTION_DONE", owner: "SELLER" }],
  MAIN_CARRIAGE: [{ code: "TRANSHIPPED", owner: "CARRIER" }],
  IMPORT_CLEARANCE: [
    { code: "CIRCUIT_ASSIGNED", owner: "AUTHORITY" },
    { code: "HEALTH_CLEARED", owner: "AUTHORITY" },
  ],
};

const EQUIPMENT_MODES: readonly FilePrimaryMode[] = ["SEA_FCL", "RAIL"];

/**
 * Codes that may occur more than once on a file (`occurrence > 0`). Chosen
 * conservatively for phase 1: only transhipments repeat. Partial deliveries
 * wait for the phase 2 quantity model.
 */
export const REPEATABLE_MILESTONE_CODES: readonly MilestoneCode[] = [
  "TRANSHIPPED",
];

/** Highest occurrence index accepted for a repeatable code. */
export const MAX_MILESTONE_OCCURRENCE = 20;

/** Milestone codes a transport leg may carry (scope LEG). */
export const LEG_ALLOWED_CODES: readonly MilestoneCode[] = [
  "DEPARTED",
  "ARRIVED",
];

/**
 * Codes a leg may carry once consolidation milestones are propagated to it,
 * in display order. TRANSHIPPED reaches a leg only by propagation.
 */
export const PROPAGATED_LEG_CODES: readonly MilestoneCode[] = [
  "DEPARTED",
  "ARRIVED",
  "TRANSHIPPED",
];

/** Milestone codes a transport document may carry (scope DOCUMENT). */
export const DOCUMENT_ALLOWED_CODES: readonly MilestoneCode[] = [
  "DOCUMENT_ISSUED",
  "DOCUMENT_RELEASED",
];

/**
 * Codes a segment may hold, template and manual-only, regardless of mode.
 * DELIVERED_PER_INCOTERM is listed in every segment that can be a risk
 * transfer point; {@link isMilestoneCodeAllowed} narrows it to the rule's one.
 */
export const SEGMENT_ALLOWED_CODES: Readonly<
  Record<SegmentCode, readonly MilestoneCode[]>
> = Object.fromEntries(
  SEGMENT_CODES.map((code) => [
    code,
    [...TABLE[code], ...(MANUAL_ONLY[code] ?? [])].map((e) => e.code),
  ]),
) as unknown as Record<SegmentCode, readonly MilestoneCode[]>;

// ==== 3. PUBLIC API ====

/** Default arranging side of a segment whose Incoterm split is unknown. */
function fallbackArranges(segmentCode: SegmentCode): "SELLER" | "BUYER" {
  return SEGMENT_CODES.indexOf(segmentCode) < 5 ? "SELLER" : "BUYER";
}

/** Resolves the owner side of one table entry (shared by templates and manual adds). */
function resolveOwner(
  entry: Entry,
  arranges: MilestoneOwnerSide,
  rule: IncotermRule | null,
  fcaOnboardBlRequested: boolean,
): MilestoneOwnerSide {
  if (
    entry.code === "SHIPPED_ON_BOARD" &&
    rule === "FCA" &&
    fcaOnboardBlRequested
  ) {
    return "BUYER";
  }
  return entry.owner === "ARRANGES" ? arranges : entry.owner;
}

function findEntry(
  segmentCode: SegmentCode,
  code: MilestoneCode,
): Entry | undefined {
  return [...TABLE[segmentCode], ...(MANUAL_ONLY[segmentCode] ?? [])].find(
    (e) => e.code === code,
  );
}

/**
 * Whether a milestone code may be added to a segment of a file with this rule.
 * DELIVERED_PER_INCOTERM is only allowed in the rule's risk transfer point.
 */
export function isMilestoneCodeAllowed(input: {
  segmentCode: SegmentCode;
  code: MilestoneCode;
  rule: IncotermRule | null;
  namedPlaceIsSellerPremises?: boolean | null;
}): boolean {
  const entry = findEntry(input.segmentCode, input.code);
  if (!entry) return false;
  if (!entry.riskPoint) return true;
  return (
    riskTransferPoint(input.rule, {
      namedPlaceIsSellerPremises: input.namedPlaceIsSellerPremises ?? null,
    }) === input.segmentCode
  );
}

/**
 * Whether an occurrence index is accepted for a code: 0 always; 1..MAX only
 * for {@link REPEATABLE_MILESTONE_CODES}.
 */
export function isOccurrenceAllowed(
  code: MilestoneCode,
  occurrence: number,
): boolean {
  if (occurrence === 0) return true;
  return (
    REPEATABLE_MILESTONE_CODES.includes(code) &&
    occurrence > 0 &&
    occurrence <= MAX_MILESTONE_OCCURRENCE
  );
}

/**
 * Server-side owner side and deadline flag of a milestone code in a segment,
 * as the template would set them. Returns null for a code the segment does not
 * allow.
 * @param input.arranges - Rule-derived arranging side of the segment; null
 *   falls back to the seller for the first five segments, else the buyer.
 */
export function defaultMilestoneShape(input: {
  segmentCode: SegmentCode;
  code: MilestoneCode;
  arranges: MilestoneOwnerSide | null;
  rule: IncotermRule | null;
  fcaOnboardBlRequested: boolean;
}): { ownerSide: MilestoneOwnerSide; isDeadline: boolean } | null {
  const entry = findEntry(input.segmentCode, input.code);
  if (!entry) return null;
  return {
    ownerSide: resolveOwner(
      entry,
      input.arranges ?? fallbackArranges(input.segmentCode),
      input.rule,
      input.fcaOnboardBlRequested,
    ),
    isDeadline: entry.deadline === true,
  };
}

/**
 * Builds the template milestones of a file.
 * @param input - Rule, mode, Incoterm split and optional planned dates.
 * @returns Milestones in segment order, then table order within a segment.
 */
export function buildTemplateMilestones(
  input: TemplateInput,
): TemplateMilestone[] {
  const hasEquipment = EQUIPMENT_MODES.includes(input.mode);
  const riskSegment = riskTransferPoint(input.rule, {
    namedPlaceIsSellerPremises: input.namedPlaceIsSellerPremises ?? null,
  });
  const out: TemplateMilestone[] = [];
  SEGMENT_CODES.forEach((segmentCode) => {
    const arranges =
      input.split.find((s) => s.code === segmentCode)?.arranges ??
      fallbackArranges(segmentCode);
    for (const entry of TABLE[segmentCode]) {
      if (entry.equipmentOnly && !hasEquipment) continue;
      if (entry.riskPoint && segmentCode !== riskSegment) continue;
      const ownerSide = resolveOwner(
        entry,
        arranges,
        input.rule,
        input.fcaOnboardBlRequested,
      );
      let plannedAt: Date | null = null;
      if (entry.code === "CARGO_READY") plannedAt = input.cargoReadyAt ?? null;
      if (entry.code === "ARRIVED") plannedAt = input.plannedArrivalAt ?? null;
      out.push({
        segmentCode,
        code: entry.code,
        ownerSide,
        isDeadline: entry.deadline === true,
        occurrence: 0,
        plannedAt,
      });
    }
  });
  return out;
}
