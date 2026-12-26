/**
 * @file consolidations.ts
 * @description Pure helpers for the consolidation pages: which consolidation types take a leg mode, error copy keys and the one-line shared-leg label.
 * @module @atlas/frontend/components/Consolidation/lib/consolidations
 * @see docs/adr/0092-file-legs-documents-consolidations.md
 */

import type { LegMode } from "../../ShipmentFile/types/index";
import type {
  ConsolidationListItem,
  ConsolidationStatus,
  ConsolidationType,
} from "../types/index";

// ==== 1. TYPE AND MODE ====

/** Leg modes each consolidation type takes (copy of the server engine map). */
export const CONSOLIDATION_TYPE_MODES: Record<
  ConsolidationType,
  readonly LegMode[] | "ANY"
> = {
  LCL_CONSOLE: ["SEA", "BARGE"],
  AIR_CONSOLE: ["AIR"],
  ROAD_GROUPAGE: ["ROAD"],
  BUYERS_CONSOLIDATION: "ANY",
};

/** Whether a consolidation of this type may run in this mode. */
export function typeTakesMode(type: ConsolidationType, mode: LegMode): boolean {
  const modes = CONSOLIDATION_TYPE_MODES[type];
  return modes === "ANY" || modes.includes(mode);
}

/** The open consolidations a leg of this mode could join, in list order. */
export function compatibleConsolidations(
  legMode: LegMode,
  list: readonly ConsolidationListItem[],
): ConsolidationListItem[] {
  return list.filter(
    (c) => c.status === "OPEN" && typeTakesMode(c.type, legMode),
  );
}

// ==== 2. ERROR COPY ====

/** Server error codes the consolidation endpoints answer with their own copy. */
export const CONSOLIDATION_ERROR_CODES = [
  "CONSOLIDATION_NOT_OPEN",
  "CONSOLIDATION_READ_ONLY",
  "CONSOLIDATION_HAS_MEMBERS",
  "CONSOLIDATION_STATUS_INVALID",
  "CONSOLIDATION_MODE_MISMATCH",
  "CONSOLIDATION_PARENT_INVALID",
  "CONSOLIDATION_TOO_LARGE",
  "CONSOLIDATION_MASTER_EXISTS",
  "FILE_ALREADY_IN_CONSOLIDATION",
  "LEG_ALREADY_CONSOLIDATED",
  "LEG_LOCKED_BY_CONSOLIDATION",
  "FILE_HAS_ISSUED_DOCUMENTS",
  "MEMBER_CARGO_REQUIRED",
] as const;

const KNOWN = new Set<string>(CONSOLIDATION_ERROR_CODES);

/** i18n key for a server error code; unknown codes get the generic message. */
export function consolidationErrorKey(code: string | undefined): string {
  return code && KNOWN.has(code)
    ? `consolidations.errors.${code}`
    : "consolidations.errors.GENERIC";
}

// ==== 3. LABELS ====

/** `"<from> → <to> · <transportRef>"`, leaving out the parts that are missing. */
export function formatSharedLeg(
  item: Pick<ConsolidationListItem, "fromLabel" | "toLabel" | "transportRef">,
): string {
  const ends = [item.fromLabel, item.toLabel]
    .map((v) => v?.trim() ?? "")
    .filter(Boolean)
    .join(" → ");
  const ref = item.transportRef?.trim() ?? "";
  return [ends, ref].filter(Boolean).join(" · ");
}

// ==== 4. STATUS ====

/**
 * Statuses a consolidation may move to (copy of the engine `canTransition`):
 * OPEN→CLOSED with members, OPEN→CANCELLED without, CLOSED→OPEN / COMPLETED.
 */
export function nextStatuses(
  status: ConsolidationStatus,
  memberCount: number,
): ConsolidationStatus[] {
  if (status === "OPEN") return memberCount > 0 ? ["CLOSED"] : ["CANCELLED"];
  if (status === "CLOSED") return ["OPEN", "COMPLETED"];
  return [];
}
