/**
 * @file historyLabels.ts
 * @description Pure helpers for the milestone history drawer: who made a change and how an old or new value is shown.
 * @module @atlas/frontend/components/ShipmentFile/lib/historyLabels
 * @see docs/adr/0091-role-aware-door-to-door-shipment-file.md
 */

import type { MilestoneCorrection } from "../types/index";

export type HistoryActor =
  { kind: "user"; email: string } | { kind: "system" } | { kind: "unknown" };

/** A null `userId` is a system write; a user id without an email is a user that no longer exists. */
export function historyActor(
  row: Pick<MilestoneCorrection, "userId" | "userEmail">,
): HistoryActor {
  if (row.userId === null) return { kind: "system" };
  if (row.userEmail) return { kind: "user", email: row.userEmail };
  return { kind: "unknown" };
}

/** Formats a history value, showing an em dash for an empty one. */
export function historyValue(
  value: string | null,
  format: (iso: string) => string,
): string {
  return value ? format(value) : "—";
}
