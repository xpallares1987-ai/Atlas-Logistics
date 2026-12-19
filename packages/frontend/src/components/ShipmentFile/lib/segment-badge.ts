/**
 * @file segment-badge.ts
 * @description Pure helper mapping a segment's ownership onto a badge label and tone. Editability is not derived here: the server sends per-milestone `editable` / `reportable` flags.
 * @module @atlas/frontend/components/ShipmentFile/lib/segment-badge
 * @see docs/adr/0091-role-aware-door-to-door-shipment-file.md
 */

import type { SegmentOwnership, SegmentTone } from "../types/index";

// ==== 1. OWNERSHIP BADGES ====

const BADGES: Record<SegmentOwnership, { label: string; tone: SegmentTone }> = {
  OWN: { label: "Yours", tone: "own" },
  COUNTERPARTY: { label: "Counterparty", tone: "counterparty" },
  PROVIDER_SCOPE: { label: "Provider scope", tone: "provider" },
  OUT_OF_SCOPE: { label: "Out of scope", tone: "out" },
};

/** Badge label and tone for a segment; `null` (unowned, e.g. unknown Incoterm) is "unknown". */
export function segmentBadge(ownership: SegmentOwnership | null): {
  label: string;
  tone: SegmentTone;
} {
  return ownership === null
    ? { label: "Unassigned", tone: "unknown" }
    : BADGES[ownership];
}
