/**
 * @file legs.ts
 * @description Pure helpers for the transport-leg panel: vehicle labels, carrier types, segment grouping, gap lookup and error copy keys.
 * @module @atlas/frontend/components/ShipmentFile/lib/legs
 * @see docs/adr/0092-file-legs-documents-consolidations.md
 */

import {
  TRANSPORT_SEGMENT_CODES,
  type FileLeg,
  type LegCarrierType,
  type LegGap,
  type LegMode,
  type TransportSegmentCode,
} from "../types/index";

// ==== 1. VEHICLE AND CARRIER ====

const CARRIER_TYPE: Record<LegMode, LegCarrierType> = {
  SEA: "OCA",
  BARGE: "OCA",
  AIR: "ACA",
  ROAD: "RCA",
  RAIL: "RCA",
};

/** Carrier address type a leg of this mode needs (mirrors the server engine). */
export function carrierTypeForLegMode(mode: LegMode): LegCarrierType {
  return CARRIER_TYPE[mode];
}

function clean(value: string | null): string {
  return value?.trim() ?? "";
}

/**
 * Short vehicle label of a leg: `"<vessel> / <voyage>"` for SEA and BARGE,
 * the flight, plate or train number otherwise, and `"—"` when nothing is known.
 */
export function legVehicleLabel(
  leg: Pick<FileLeg, "mode" | "transportMeansName" | "transportRef">,
): string {
  const ref = clean(leg.transportRef);
  if (leg.mode === "SEA" || leg.mode === "BARGE") {
    const label = [clean(leg.transportMeansName), ref]
      .filter(Boolean)
      .join(" / ");
    return label || "—";
  }
  return ref || "—";
}

// ==== 2. GROUPING AND GAPS ====

/** Legs per transport segment, in sequence order; every segment is present. */
export function groupLegsBySegment(
  legs: readonly FileLeg[],
): Record<TransportSegmentCode, FileLeg[]> {
  const groups = Object.fromEntries(
    TRANSPORT_SEGMENT_CODES.map((code) => [code, [] as FileLeg[]]),
  ) as Record<TransportSegmentCode, FileLeg[]>;
  for (const leg of [...legs].sort((a, b) => a.sequence - b.sequence)) {
    groups[leg.segmentCode].push(leg);
  }
  return groups;
}

/** True when the chain breaks right after this leg. */
export function isGapAfter(legId: string, gaps: readonly LegGap[]): boolean {
  return gaps.some((gap) => gap.afterLegId === legId);
}

/**
 * The file's full leg order after moving one leg a place up (-1) or down (1)
 * inside its segment, as `PUT /legs/order` wants it; null when the move would
 * leave the segment or the leg is unknown.
 */
export function moveLegOrder(
  legs: readonly FileLeg[],
  legId: string,
  direction: -1 | 1,
): string[] | null {
  const ordered = [...legs].sort((a, b) => a.sequence - b.sequence);
  const index = ordered.findIndex((l) => l.id === legId);
  const other = ordered[index + direction];
  if (index < 0 || !other) return null;
  if (other.segmentCode !== ordered[index].segmentCode) return null;
  const ids = ordered.map((l) => l.id);
  ids[index] = other.id;
  ids[index + direction] = legId;
  return ids;
}

// ==== 3. ERROR COPY ====

/** Server error codes the leg endpoints answer with their own copy. */
export const LEG_ERROR_CODES = [
  "LEGS_ALREADY_EXIST",
  "LEG_SEGMENT_INVALID",
  "LEG_CARRIER_TYPE_MISMATCH",
  "LEG_ORDER_INVALID",
  "PRIMARY_MODE_DERIVED",
  "LEG_FIELD_NOT_FOR_MODE",
  "LEG_LOCKED_BY_CONSOLIDATION",
  "FILE_SEGMENT_NOT_OWNED",
  "NOT_FOUND",
] as const;

const KNOWN_LEG_ERRORS = new Set<string>(LEG_ERROR_CODES);

/** i18n key for a server error code; unknown codes get the generic message. */
export function legErrorKey(code: string | undefined): string {
  // Deleting a leg can be refused because of a transport document.
  if (code === "LEG_IN_USE_BY_DOCUMENT") {
    return `shipmentFile.documents.errors.${code}`;
  }
  return code && KNOWN_LEG_ERRORS.has(code)
    ? `shipmentFile.legs.errors.${code}`
    : "shipmentFile.legs.errors.generic";
}
