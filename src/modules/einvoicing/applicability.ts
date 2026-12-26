/**
 * @file applicability.ts
 * @description Pure rules that decide, per tenant, when mandatory B2B electronic invoicing applies and which obligations are due on a given date. Dates and the EUR 8,000,000 threshold follow Real Decreto 238/2026 and Orden HAC/1028/2026 as summarised in issues #288 and #293; no tenant data is assumed.
 * @module @atlas/modules/einvoicing/applicability
 * @see docs/superpowers/specs/2026-12-26-b2b-einvoicing-phase-1-scope-design.md
 */

// ==== 1. TYPES ====

export type EntityKind = "LEGAL_ENTITY" | "INDIVIDUAL" | "INCOME_ATTRIBUTION";

export interface ApplicabilityInput {
  /** Prior-year VAT turnover in EUR. Null when the tenant has not entered it. */
  priorYearVatTurnoverEur: number | null;
  /** Tenant entity kind. Required only for the rest group. */
  entityKind: EntityKind | null;
}

export interface ApplicabilityResult {
  status: "DETERMINED" | "INCOMPLETE";
  group: "OVER_THRESHOLD" | "AT_OR_BELOW_THRESHOLD" | null;
  /** Rule identifier that produced the dates; null when incomplete. */
  ruleId: string | null;
  /** ISO date (YYYY-MM-DD) from which issuing and receiving are mandatory. */
  issueReceiveFrom: string | null;
  /** ISO date from which status and payment reporting is mandatory. */
  statusReportingFrom: string | null;
  /** Last day (inclusive) of the companion PDF window; null when not applicable. */
  pdfCompanionUntil: string | null;
}

export interface ObligationsOnDate {
  issueReceive: boolean;
  statusReporting: boolean;
  pdfCompanion: boolean;
}

// ==== 2. CONSTANTS ====

/** Turnover above this amount puts the tenant in the first group. Exactly this amount is the rest group. */
export const VOLUME_THRESHOLD_EUR = 8_000_000;

const OVER_ISSUE_FROM = "2027-10-06";
const OVER_PDF_UNTIL = "2028-10-05";
const REST_ISSUE_FROM = "2028-10-06";
const REST_REPORTING_LEGAL_FROM = "2028-10-06";
const REST_REPORTING_OTHER_FROM = "2029-10-06";

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

// ==== 3. HELPERS ====

function assertIsoDate(value: string, label: string): void {
  if (!ISO_DATE.test(value) || Number.isNaN(Date.parse(`${value}T00:00:00Z`))) {
    throw new RangeError(`${label} must be an ISO date (YYYY-MM-DD)`);
  }
}

function incomplete(): ApplicabilityResult {
  return {
    status: "INCOMPLETE",
    group: null,
    ruleId: null,
    issueReceiveFrom: null,
    statusReportingFrom: null,
    pdfCompanionUntil: null,
  };
}

// ==== 4. EVALUATION ====

/**
 * Decides the applicability of the obligation for one tenant.
 *
 * - Turnover above EUR 8,000,000: dates 2027-10-06, PDF companion until 2028-10-05. Entity kind is not needed.
 * - Turnover at or below EUR 8,000,000: issuing from 2028-10-06; status reporting from 2028-10-06 for legal entities and from 2029-10-06 for individuals and income-attribution entities. Entity kind is required.
 * - Unknown turnover, or rest group without entity kind: INCOMPLETE with no dates. Nothing is assumed.
 *
 * @param input Tenant inputs.
 * @param referenceDate Date the evaluation is made for (YYYY-MM-DD). Validated but does not change the schedule; see obligationsOn.
 * @returns The applicable schedule and rule.
 * @throws RangeError for negative or non-finite turnover, or a malformed reference date.
 */
export function evaluateEinvoicingApplicability(
  input: ApplicabilityInput,
  referenceDate: string,
): ApplicabilityResult {
  assertIsoDate(referenceDate, "referenceDate");
  const turnover = input.priorYearVatTurnoverEur;
  if (turnover !== null && (!Number.isFinite(turnover) || turnover < 0)) {
    throw new RangeError(
      "priorYearVatTurnoverEur must be a finite number >= 0",
    );
  }
  if (turnover === null) return incomplete();

  if (turnover > VOLUME_THRESHOLD_EUR) {
    return {
      status: "DETERMINED",
      group: "OVER_THRESHOLD",
      ruleId: "EINV-SCOPE-OVER-8M",
      issueReceiveFrom: OVER_ISSUE_FROM,
      statusReportingFrom: OVER_ISSUE_FROM,
      pdfCompanionUntil: OVER_PDF_UNTIL,
    };
  }

  if (input.entityKind === null) return incomplete();

  if (input.entityKind === "LEGAL_ENTITY") {
    return {
      status: "DETERMINED",
      group: "AT_OR_BELOW_THRESHOLD",
      ruleId: "EINV-SCOPE-REST-LEGAL-ENTITY",
      issueReceiveFrom: REST_ISSUE_FROM,
      statusReportingFrom: REST_REPORTING_LEGAL_FROM,
      pdfCompanionUntil: null,
    };
  }

  return {
    status: "DETERMINED",
    group: "AT_OR_BELOW_THRESHOLD",
    ruleId:
      input.entityKind === "INDIVIDUAL"
        ? "EINV-SCOPE-REST-INDIVIDUAL"
        : "EINV-SCOPE-REST-INCOME-ATTRIBUTION",
    issueReceiveFrom: REST_ISSUE_FROM,
    statusReportingFrom: REST_REPORTING_OTHER_FROM,
    pdfCompanionUntil: null,
  };
}

/**
 * Lists which obligations are in force on a given date for an evaluated schedule.
 *
 * @param result Output of evaluateEinvoicingApplicability.
 * @param date ISO date (YYYY-MM-DD).
 * @returns Obligation flags for that date; all false when the result is INCOMPLETE.
 * @throws RangeError when date is not an ISO date.
 */
export function obligationsOn(
  result: ApplicabilityResult,
  date: string,
): ObligationsOnDate {
  assertIsoDate(date, "date");
  if (result.status !== "DETERMINED") {
    return { issueReceive: false, statusReporting: false, pdfCompanion: false };
  }
  const issueReceive =
    result.issueReceiveFrom !== null && date >= result.issueReceiveFrom;
  const statusReporting =
    result.statusReportingFrom !== null && date >= result.statusReportingFrom;
  const pdfCompanion =
    result.issueReceiveFrom !== null &&
    result.pdfCompanionUntil !== null &&
    date >= result.issueReceiveFrom &&
    date <= result.pdfCompanionUntil;
  return { issueReceive, statusReporting, pdfCompanion };
}
