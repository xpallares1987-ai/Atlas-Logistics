/**
 * @file milestones.ts
 * @description Pure helpers for milestone tables: grouping by segment and `datetime-local` <-> ISO conversion.
 * @module @atlas/frontend/components/ShipmentFile/lib/milestones
 * @see docs/adr/0091-role-aware-door-to-door-shipment-file.md
 */

import type { FileMilestone, PatchMilestoneInput } from "../types/index";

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

// ==== 3. EDIT PLANNING ====

/** Draft `datetime-local` values of an editable milestone row. */
export interface MilestoneDraft {
  planned: string;
  estimated: string;
  actual: string;
}

/** Result of {@link planMilestoneEdit}. */
export interface MilestoneEditPlan {
  /** True when at least one field is sendable. */
  dirty: boolean;
  /** True when an existing actual is overwritten or cleared (a correction). */
  needsReason: boolean;
  /** PATCH body without `milestoneId`; only changed, sendable fields. */
  body: Omit<PatchMilestoneInput, "milestoneId">;
}

/**
 * Decides which fields of an edited row go into the PATCH.
 * A cleared field is sent as null when it had a value: `plannedAt` and
 * `estimatedAt` clear freely; clearing or overwriting an existing `actualAt`
 * is a correction, so it needs a reason (`needsReason`), sent as
 * `correctionReason`.
 */
export function planMilestoneEdit(
  existing: Pick<FileMilestone, "plannedAt" | "estimatedAt" | "actualAt">,
  draft: MilestoneDraft,
  reason: string,
): MilestoneEditPlan {
  const body: MilestoneEditPlan["body"] = {};
  if (draft.planned !== toDatetimeLocal(existing.plannedAt)) {
    body.plannedAt = fromDatetimeLocal(draft.planned) ?? null;
  }
  const estimated = fromDatetimeLocal(draft.estimated);
  if (draft.estimated !== toDatetimeLocal(existing.estimatedAt)) {
    if (estimated) body.estimatedAt = estimated;
    else if (draft.estimated === "" && existing.estimatedAt !== null) {
      body.estimatedAt = null;
    }
  }
  const actual = fromDatetimeLocal(draft.actual);
  let actualChanged = false;
  if (draft.actual !== toDatetimeLocal(existing.actualAt)) {
    if (actual !== undefined) {
      body.actualAt = actual;
      actualChanged = true;
    } else if (draft.actual === "" && existing.actualAt !== null) {
      body.actualAt = null;
      actualChanged = true;
    }
  }
  const dirty = Object.keys(body).length > 0;
  const needsReason = actualChanged && existing.actualAt !== null;
  if (needsReason && reason.trim() !== "") {
    body.correctionReason = reason.trim();
  }
  return { dirty, needsReason, body };
}
