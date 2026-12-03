/**
 * @file money.ts
 * @description Rounds money to the cent before it is stored. Money columns are
 * still REAL; until they move to integer cents, every write goes through
 * roundMoney so float drift (0.1 + 0.2) never reaches a stored total.
 */

/** Rounds to 2 decimals, half away from zero. Non-finite input becomes 0. */
export function roundMoney(amount: number | null | undefined): number {
  if (typeof amount !== "number" || !Number.isFinite(amount)) return 0;
  const sign = amount < 0 ? -1 : 1;
  const cents = Math.round(Math.abs(amount) * 100 + 1e-9);
  return (sign * cents) / 100 || 0;
}
