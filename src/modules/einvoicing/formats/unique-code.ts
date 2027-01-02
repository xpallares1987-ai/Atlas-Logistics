/**
 * @file unique-code.ts
 * @description Deterministic unique invoice code builder and parser per Orden HAC/1028/2026 art. 6 (issuer tax ID + series + number + issue date).
 * @module @atlas/modules/einvoicing/formats/unique-code
 * @see docs/superpowers/specs/2026-12-26-b2b-einvoicing-phase-3-issuance-design.md
 */

export interface UniqueInvoiceCodeInput {
  issuerTaxId: string;
  series: string;
  number: string;
  issueDate: string;
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

function assertSegment(
  value: string,
  field: string,
  allowEmpty = false,
): string {
  const cleaned = value.trim().toUpperCase();
  if (!allowEmpty && cleaned.length === 0) {
    throw new RangeError(`${field} must not be empty`);
  }
  if (cleaned.includes("|")) {
    throw new RangeError(`${field} must not contain the '|' delimiter`);
  }
  return cleaned;
}

/**
 * Builds the canonical unique invoice code: `NIF_EMISOR|SERIE|NUMERO|YYYY-MM-DD`.
 * Spaces are trimmed and letters uppercased so equivalent inputs always yield the same key.
 */
export function buildUniqueInvoiceCode(input: UniqueInvoiceCodeInput): string {
  const taxId = assertSegment(input.issuerTaxId, "issuerTaxId").replace(
    /\s+/g,
    "",
  );
  const series = assertSegment(input.series, "series", true);
  const number = assertSegment(input.number, "number");
  const issueDate = input.issueDate.trim();
  if (
    !ISO_DATE.test(issueDate) ||
    Number.isNaN(Date.parse(`${issueDate}T00:00:00Z`))
  ) {
    throw new RangeError("issueDate must be an ISO date (YYYY-MM-DD)");
  }
  return `${taxId}|${series}|${number}|${issueDate}`;
}

/** Formats BT-1 invoice ID from series and number. */
export function formatInvoiceId(series: string, number: string): string {
  const s = series.trim();
  const n = number.trim();
  return s.length > 0 ? `${s}-${n}` : n;
}

/** Formats integer minor units (cents) as an exact 2-decimal string without float math. */
export function formatCents(cents: number): string {
  if (!Number.isSafeInteger(cents)) {
    throw new RangeError(
      "Monetary value must be a safe integer in minor units",
    );
  }
  const neg = cents < 0;
  const abs = Math.abs(cents);
  const units = Math.floor(abs / 100);
  const frac = String(abs % 100).padStart(2, "0");
  return `${neg ? "-" : ""}${units}.${frac}`;
}

/** Formats basis points (e.g. 2100) as an exact percentage string ("21.00"). */
export function formatBpsPercent(bps: number): string {
  if (!Number.isSafeInteger(bps)) {
    throw new RangeError("Tax rate must be a safe integer in basis points");
  }
  return formatCents(bps);
}
