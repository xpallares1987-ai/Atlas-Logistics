/**
 * @file file-legs.engine.ts
 * @description Pure rules of the transport legs of a shipment file: derived
 * primary mode, editing rule, segment order validation, gap detection, carrier
 * address type per mode and the leg-to-segment milestone roll-up target.
 * No DB, no Fastify, no I/O.
 * @module @atlas/scm/engines/file-legs
 * @see docs/adr/0092-file-legs-documents-consolidations.md
 */
import { isEditableOwnership } from "./file-ownership.engine.js";
import type {
  FilePrimaryMode,
  LegLoadType,
  LegMode,
  MilestoneCode,
  SegmentOwnership,
  TransportSegmentCode,
} from "./shipment-file.vocabulary.js";

// ==== 1. TYPES ====

/** Minimal leg view needed to derive the file's primary mode. */
export interface LegShape {
  segmentCode: TransportSegmentCode;
  mode: LegMode;
  loadType: LegLoadType | null;
}

/** Leg endpoints needed to detect gaps in the chain. */
export interface LegEnds {
  id: string;
  fromAddressId: string | null;
  toAddressId: string | null;
}

// ==== 2. CONSTANTS ====

const SEGMENT_RANK: Record<TransportSegmentCode, number> = {
  PRE_CARRIAGE: 0,
  MAIN_CARRIAGE: 1,
  ON_CARRIAGE: 2,
};

const CARRIER_TYPE: Record<LegMode, "OCA" | "ACA" | "RCA"> = {
  SEA: "OCA",
  BARGE: "OCA",
  AIR: "ACA",
  ROAD: "RCA",
  RAIL: "RCA",
};

// ==== 3. RULES ====

/**
 * Derives the file's primary mode from its legs.
 * @param legs - The file's legs.
 * @param currentMode - Mode kept when there are no legs.
 * @returns `currentMode` for no legs; SEA_LCL/SEA_FCL for all-SEA (LCL only when
 * a MAIN_CARRIAGE leg is LCL); AIR/ROAD/RAIL for a single such mode; otherwise
 * MULTIMODAL (all-BARGE or mixed).
 */
export function derivePrimaryMode(
  legs: readonly LegShape[],
  currentMode: FilePrimaryMode,
): FilePrimaryMode {
  const first = legs[0];
  if (!first) return currentMode;
  const mode = first.mode;
  if (!legs.every((l) => l.mode === mode)) return "MULTIMODAL";
  switch (mode) {
    case "SEA":
      return legs.some(
        (l) => l.segmentCode === "MAIN_CARRIAGE" && l.loadType === "LCL",
      )
        ? "SEA_LCL"
        : "SEA_FCL";
    case "AIR":
      return "AIR";
    case "ROAD":
      return "ROAD";
    case "RAIL":
      return "RAIL";
    case "BARGE":
      return "MULTIMODAL";
  }
}

/** True when the segment is editable for the caller and not locked by a consolidation. */
export function canEditTransportItem(i: {
  segmentOwnership: SegmentOwnership | null;
  lockedByConsolidation: boolean;
}): boolean {
  return isEditableOwnership(i.segmentOwnership) && !i.lockedByConsolidation;
}

/** True when the segment codes never decrease by chain rank. */
export function validateLegOrder(
  segmentCodes: readonly TransportSegmentCode[],
): boolean {
  for (let k = 1; k < segmentCodes.length; k++) {
    const prev = segmentCodes[k - 1] as TransportSegmentCode;
    const cur = segmentCodes[k] as TransportSegmentCode;
    if (SEGMENT_RANK[cur] < SEGMENT_RANK[prev]) return false;
  }
  return true;
}

/**
 * Finds consecutive legs whose end and next start are both known and differ.
 * Null ends never count as gaps.
 */
export function detectLegGaps(
  legs: readonly LegEnds[],
): { afterLegId: string; beforeLegId: string }[] {
  const gaps: { afterLegId: string; beforeLegId: string }[] = [];
  for (let k = 1; k < legs.length; k++) {
    const prev = legs[k - 1] as LegEnds;
    const cur = legs[k] as LegEnds;
    if (
      prev.toAddressId !== null &&
      cur.fromAddressId !== null &&
      prev.toAddressId !== cur.fromAddressId
    ) {
      gaps.push({ afterLegId: prev.id, beforeLegId: cur.id });
    }
  }
  return gaps;
}

/** Address type of the carrier that may operate a leg of the given mode. */
export function carrierTypeForMode(mode: LegMode): "OCA" | "ACA" | "RCA" {
  return CARRIER_TYPE[mode];
}

/** True when the mode carries vessel fields (IMO number, load type). */
export function modeAllowsVesselFields(mode: LegMode): boolean {
  return mode === "SEA" || mode === "BARGE";
}

/**
 * Segment milestone that a leg event fills when the segment actual is empty.
 * @returns The target code, or null when the event rolls up to nothing.
 */
export function rollUpTarget(i: {
  segmentCode: TransportSegmentCode;
  code: "DEPARTED" | "ARRIVED";
  isFirst: boolean;
  isLast: boolean;
}): MilestoneCode | null {
  if (i.code === "DEPARTED" && i.isFirst) {
    if (i.segmentCode === "PRE_CARRIAGE") return "PICKED_UP";
    if (i.segmentCode === "MAIN_CARRIAGE") return "DEPARTED";
    return "OUT_FOR_DELIVERY";
  }
  if (i.code === "ARRIVED" && i.isLast && i.segmentCode === "MAIN_CARRIAGE") {
    return "ARRIVED";
  }
  return null;
}
