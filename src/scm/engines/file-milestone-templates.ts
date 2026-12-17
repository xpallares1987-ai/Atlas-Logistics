/**
 * @file file-milestone-templates.ts
 * @description Pure builder of the planned milestones seeded into a new shipment
 * file, per segment, transport mode and Incoterm rule (spec Appendix B). The
 * DELIVERED_PER_INCOTERM gate is placed in the segment returned by the Incoterm
 * engine's `riskTransferPoint`. Manual-only and optional codes are excluded.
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

const EQUIPMENT_MODES: readonly FilePrimaryMode[] = ["SEA_FCL", "RAIL"];

// ==== 3. PUBLIC API ====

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
  SEGMENT_CODES.forEach((segmentCode, index) => {
    const arranges =
      input.split.find((s) => s.code === segmentCode)?.arranges ??
      (index < 5 ? "SELLER" : "BUYER");
    for (const entry of TABLE[segmentCode]) {
      if (entry.equipmentOnly && !hasEquipment) continue;
      if (entry.riskPoint && segmentCode !== riskSegment) continue;
      let ownerSide: MilestoneOwnerSide =
        entry.owner === "ARRANGES" ? arranges : entry.owner;
      if (
        entry.code === "SHIPPED_ON_BOARD" &&
        input.rule === "FCA" &&
        input.fcaOnboardBlRequested
      ) {
        ownerSide = "BUYER";
      }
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
