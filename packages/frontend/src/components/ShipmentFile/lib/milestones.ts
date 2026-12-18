/**
 * @file milestones.ts
 * @description Pure helpers for milestone tables: grouping by segment and `datetime-local` <-> ISO conversion.
 * @module @atlas/frontend/components/ShipmentFile/lib/milestones
 * @see docs/adr/0091-role-aware-door-to-door-shipment-file.md
 */

import type { FileMilestone } from "../types/index";

// ==== 1. GROUPING ====

/** Groups milestones by `segmentId`, preserving order; milestones without a segment are skipped. */
export function groupMilestonesBySegment(
  milestones: readonly FileMilestone[],
): Map<string, FileMilestone[]> {
  const map = new Map<string, FileMilestone[]>();
  for (const milestone of milestones) {
    if (milestone.segmentId === null) continue;
    const bucket = map.get(milestone.segmentId);
    if (bucket) bucket.push(milestone);
    else map.set(milestone.segmentId, [milestone]);
  }
  return map;
}

// ==== 2. DATETIME-LOCAL CONVERSION ====

const pad = (n: number): string => String(n).padStart(2, "0");

/** ISO string -> `YYYY-MM-DDTHH:mm` in local time for `<input type="datetime-local">`; "" when empty or invalid. */
export function toDatetimeLocal(iso: string | null): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** `datetime-local` value -> ISO string; `undefined` when empty or invalid. */
export function fromDatetimeLocal(value: string): string | undefined {
  if (!value) return undefined;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
}
