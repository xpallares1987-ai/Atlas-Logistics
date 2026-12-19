/**
 * @file history.ts
 * @description Merges a milestone's corrections and estimates into one newest-first timeline.
 * @module @atlas/frontend/components/ShipmentFile/lib/history
 * @see docs/adr/0091-role-aware-door-to-door-shipment-file.md
 */

import type {
  MilestoneCorrection,
  MilestoneEstimate,
  MilestoneHistory,
} from "../types/index";

export type HistoryEntry =
  | { kind: "correction"; at: string; row: MilestoneCorrection }
  | { kind: "estimate"; at: string; row: MilestoneEstimate };

/** Interleaves both lists by their own timestamp (correction `createdAt`, estimate `recordedAt`), newest first, ties by id descending. */
export function mergeHistory(history: MilestoneHistory): HistoryEntry[] {
  const entries: HistoryEntry[] = [
    ...history.corrections.map((row): HistoryEntry => ({
      kind: "correction",
      at: row.createdAt,
      row,
    })),
    ...history.estimates.map((row): HistoryEntry => ({
      kind: "estimate",
      at: row.recordedAt,
      row,
    })),
  ];
  return entries.sort((a, b) => {
    const diff = Date.parse(b.at) - Date.parse(a.at);
    if (diff !== 0) return diff;
    return a.row.id < b.row.id ? 1 : a.row.id > b.row.id ? -1 : 0;
  });
}
