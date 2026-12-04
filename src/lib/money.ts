/**
 * @file money.ts
 * @description Money helpers. Invoices, invoice items, quotes and agent
 * settlements store integer cents (toCents / fromCents at the API boundary).
 * Other money columns are still REAL, so every write to them goes through
 * roundMoney so float drift (0.1 + 0.2) never reaches a stored total.
 */

/** Rounds to 2 decimals, half away from zero. Non-finite input becomes 0. */
export function roundMoney(amount: number | null | undefined): number {
  if (typeof amount !== "number" || !Number.isFinite(amount)) return 0;
  const sign = amount < 0 ? -1 : 1;
  const cents = Math.round(Math.abs(amount) * 100 + 1e-9);
  return (sign * cents) / 100 || 0;
}

/**
 * Converts a major-unit amount (12.34) to integer cents (1234), half away
 * from zero. Invoices, invoice items, quotes and agent settlements store
 * cents; the API keeps exchanging major units, so convert at the boundary.
 */
export function toCents(amount: number | null | undefined): number {
  return Math.round(roundMoney(amount) * 100);
}

/** Converts integer cents (1234) back to major units (12.34). */
export function fromCents(cents: number | null | undefined): number {
  if (typeof cents !== "number" || !Number.isFinite(cents)) return 0;
  return cents / 100;
}
