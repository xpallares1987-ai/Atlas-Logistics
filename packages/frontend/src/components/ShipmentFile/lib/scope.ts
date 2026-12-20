/**
 * @file scope.ts
 * @description Pure decision helpers for the service-scope toggle, the "for the seller/buyer" note and the manual override marker.
 * @module @atlas/frontend/components/ShipmentFile/lib/scope
 * @see docs/adr/0091-role-aware-door-to-door-shipment-file.md
 */

import type {
  FilePrincipal,
  FileSegment,
  SegmentCode,
  ShipmentFileRow,
} from "../types/index";
import { isProviderRole } from "./roles";

/** Phases that are never in a provider's service (mirrors the server `NON_SCOPE_SEGMENTS`). */
export const NON_SCOPE_SEGMENTS: readonly SegmentCode[] = [
  "COMMERCIAL_ORDER",
  "PRODUCTION",
];

/** True when the phase can carry scope controls. */
export function isScopable(code: SegmentCode): boolean {
  return !NON_SCOPE_SEGMENTS.includes(code);
}

/** The party that arranges the phase: the manual override, else the Incoterm value. */
export function effectiveArranges(segment: FileSegment): FilePrincipal | null {
  return segment.overrideArranges ?? segment.arranges;
}

/** True while a manual "who arranges" override is active. */
export function hasOverride(segment: FileSegment): boolean {
  return segment.overrideArranges !== null;
}

/** The "In my service" switch is offered on provider files only. */
export function showScopeToggle(file: ShipmentFileRow): boolean {
  return isProviderRole(file.userRole);
}

/**
 * The principal a provider works "for" on an in-scope phase that the other
 * party arranges; null when no note applies.
 */
export function scopeNotePrincipal(
  file: ShipmentFileRow,
  segment: FileSegment,
): FilePrincipal | null {
  if (!segment.inServiceScope) return null;
  const arranger = effectiveArranges(segment);
  if (arranger === null || arranger === file.actingFor) return null;
  return arranger;
}
