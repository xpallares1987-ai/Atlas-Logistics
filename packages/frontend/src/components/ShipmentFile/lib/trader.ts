/**
 * @file trader.ts
 * @description Pure formatter of a trader file's two Incoterm contracts for the header line.
 * @module @atlas/frontend/components/ShipmentFile/lib/trader
 * @see docs/adr/0091-role-aware-door-to-door-shipment-file.md
 */

import type { ShipmentFileRow } from "../types/index";

// ==== 1. CONTRACT LINE ====

/** Translated prefixes of the two contracts. */
export interface TraderContractLabels {
  buy: string;
  sell: string;
}

function part(label: string, rule: string | null, place: string | null) {
  if (!rule) return null;
  const named = place?.trim();
  return named ? `${label} ${rule} ${named}` : `${label} ${rule}`;
}

/**
 * Formats "Buy {rule} {place} · Sell {rule} {place}". A side without a rule is
 * omitted, a missing named place leaves no dangling space, and the separator
 * only appears when both sides remain. Returns "" when neither side has a rule.
 */
export function formatTraderContracts(
  file: Pick<
    ShipmentFileRow,
    | "incotermRule"
    | "incotermNamedPlace"
    | "purchaseIncotermRule"
    | "purchaseIncotermNamedPlace"
  >,
  labels: TraderContractLabels,
): string {
  return [
    part(
      labels.buy,
      file.purchaseIncotermRule,
      file.purchaseIncotermNamedPlace,
    ),
    part(labels.sell, file.incotermRule, file.incotermNamedPlace),
  ]
    .filter((p): p is string => p !== null)
    .join(" · ");
}
