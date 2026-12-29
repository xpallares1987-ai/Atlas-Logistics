/**
 * @file capacity.ts
 * @description Pure helpers of the capacity and cost cards: the bar tone, the figures of a refused change and the rows of the allocation table.
 * @module @atlas/frontend/components/Consolidation/lib/capacity
 * @see docs/adr/0092-file-legs-documents-consolidations.md
 */

import type {
  Allocation,
  CapacityFigures,
  ConsolidationMember,
  MasterCost,
} from "../types/index";

// ==== 1. CAPACITY ====

export type CapacityTone = "ok" | "warning" | "blocked";

/** Amber above 90%, red above 100% (the server's thresholds). */
export function capacityTone(percent: number): CapacityTone {
  if (percent > 100) return "blocked";
  return percent > 90 ? "warning" : "ok";
}

/**
 * The tone of a load over its limit, from the unrounded ratio: 100.01% shows
 * as "100%" but is already over. Trimmed to 6 decimals against float noise.
 */
export function loadTone(used: number, max: number): CapacityTone {
  return capacityTone(Number(((used * 100) / max).toFixed(6)));
}

/** The figures of a `409 CAPACITY_EXCEEDED` error; null for any other. */
export function capacityFigures(error: Error): CapacityFigures | null {
  if (error.message !== "CAPACITY_EXCEEDED") return null;
  const { details } = error as Error & { details?: CapacityFigures };
  return details ?? null;
}

/** The 3D planner opened on a linked container, with its equipment type. */
export function stowagePath(
  containerId: string,
  isoCode: string | null,
): string {
  const params = new URLSearchParams({ container: containerId });
  if (isoCode) params.set("iso", isoCode);
  return `/stowage-3d?${params.toString()}`;
}

// ==== 2. ALLOCATION TABLE ====

export interface AllocationRow {
  id: string;
  fileId: string;
  fileNumber: string;
  basisValue: number;
  shareRatio: number;
  amount: number;
  pending: boolean;
  cargoIncomplete: boolean;
}

export interface AllocationGroup {
  line: MasterCost;
  rows: AllocationRow[];
  /** Sum of the shares, added in cents. */
  total: number;
}

/** One group per master line, its shares in the members' order. */
export function allocationRows(
  lines: readonly MasterCost[],
  members: readonly ConsolidationMember[],
  allocations: readonly Allocation[],
): AllocationGroup[] {
  const order = new Map(members.map((m, index) => [m.id, index]));
  const incomplete = new Set(
    members.filter((m) => m.cargoIncomplete).map((m) => m.id),
  );
  const at = (a: Allocation) => order.get(a.memberId ?? "") ?? members.length;
  return lines.map((line) => {
    const rows = allocations
      .filter((a) => a.masterCostId === line.id)
      .sort((a, b) => at(a) - at(b))
      .map((a) => ({
        id: a.id,
        fileId: a.fileId,
        fileNumber: a.fileNumber,
        basisValue: a.basisValue,
        shareRatio: a.shareRatio,
        amount: a.amount,
        pending: a.status === "PENDING_NO_SHIPMENT",
        cargoIncomplete: incomplete.has(a.memberId ?? ""),
      }));
    const cents = rows.reduce((sum, r) => sum + Math.round(r.amount * 100), 0);
    return { line, rows, total: cents / 100 };
  });
}
