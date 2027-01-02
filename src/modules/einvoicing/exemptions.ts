/**
 * @file exemptions.ts
 * @description Versioned exemption catalog (RD 238/2026 arts. 3-4) and per-invoice scope evaluation combining the issuer profile with the recipient establishment. Pure domain module with zero I/O.
 * @module @atlas/modules/einvoicing/exemptions
 * @see docs/superpowers/specs/2026-12-26-b2b-einvoicing-phase-1-scope-design.md
 */
import {
  evaluateEinvoicingApplicability,
  obligationsOn,
  type ApplicabilityInput,
} from "./applicability.js";

// ==== 1. CONSTANTS & CATALOG ====

export const RULESET_VERSION = "RD238-2026-v1";

export const CHANNEL_MODES = ["SPFE", "PRIVATE_PLATFORM", "BOTH"] as const;
export type EinvoicingChannelMode = (typeof CHANNEL_MODES)[number];

export const EXEMPTION_CODES = [
  "NON_B2B_OPERATION",
  "RECIPIENT_NOT_ESTABLISHED_ES",
  "SIMPLIFIED_INVOICE",
  "VOLUNTARY_EXEMPT_ART_4",
] as const;
export type EinvoicingExemptionCode = (typeof EXEMPTION_CODES)[number];

export interface ExemptionDefinition {
  code: EinvoicingExemptionCode;
  articleRef: string;
  description: string;
}

/**
 * Traceable exclusion/exemption catalog under Real Decreto 238/2026 arts. 3-4.
 * Legal review is required before relying on VOLUNTARY_EXEMPT_ART_4 in production.
 */
export const EINVOICING_EXEMPTIONS: Readonly<
  Record<EinvoicingExemptionCode, ExemptionDefinition>
> = {
  NON_B2B_OPERATION: {
    code: "NON_B2B_OPERATION",
    articleRef: "RD 238/2026 art. 3.1",
    description: "Recipient is not acting as a business or professional (B2C).",
  },
  RECIPIENT_NOT_ESTABLISHED_ES: {
    code: "RECIPIENT_NOT_ESTABLISHED_ES",
    articleRef: "RD 238/2026 art. 3.1",
    description:
      "Recipient has no establishment and no permanent establishment in Spain.",
  },
  SIMPLIFIED_INVOICE: {
    code: "SIMPLIFIED_INVOICE",
    articleRef: "RD 238/2026 art. 3.2",
    description:
      "Simplified invoice lawfully issued under the Spanish invoicing regulation.",
  },
  VOLUNTARY_EXEMPT_ART_4: {
    code: "VOLUNTARY_EXEMPT_ART_4",
    articleRef: "RD 238/2026 art. 4",
    description:
      "Operation expressly excluded under RD 238/2026 article 4 (pending legal verification).",
  },
};

// ==== 2. TYPES ====

export interface RecipientEstablishmentInput {
  /** True when the recipient acts as a business or professional (B2B). */
  isBusiness: boolean;
  /** ISO 3166-1 alpha-2 country code of the recipient's establishment. */
  establishmentCountry: string;
  /** True when a non-ES recipient receives the supply via a permanent establishment in Spain. */
  hasPermanentEstablishmentInSpain?: boolean;
}

export interface InvoiceScopeContext {
  /** True when the invoice is legally issued as a simplified invoice. */
  isSimplifiedInvoice?: boolean;
  /** Explicit art. 3-4 exemption code supplied by the caller. */
  explicitExemptionCode?: EinvoicingExemptionCode | null;
}

export interface InvoiceEinvoicingScope {
  rulesetVersion: string;
  status: "REQUIRED" | "NOT_YET_DUE" | "EXEMPT" | "INCOMPLETE";
  ruleId: string | null;
  articleRef: string | null;
  exemptionCode: EinvoicingExemptionCode | null;
  reason: string;
  issueReceiveFrom: string | null;
  statusReportingFrom: string | null;
  pdfCompanionUntil: string | null;
  pdfCompanionRequired: boolean;
  statusReportingRequired: boolean;
}

// ==== 3. HELPERS ====

const ISO_COUNTRY = /^[A-Za-z]{2}$/;

function normalizeCountry(country: string): string {
  const trimmed = country.trim().toUpperCase();
  if (!ISO_COUNTRY.test(trimmed)) {
    throw new RangeError(
      "establishmentCountry must be a 2-letter ISO 3166-1 alpha-2 code",
    );
  }
  return trimmed;
}

function exemptResult(code: EinvoicingExemptionCode): InvoiceEinvoicingScope {
  const def = EINVOICING_EXEMPTIONS[code];
  return {
    rulesetVersion: RULESET_VERSION,
    status: "EXEMPT",
    ruleId: `EINV-EXEMPT-${code}`,
    articleRef: def.articleRef,
    exemptionCode: code,
    reason: def.description,
    issueReceiveFrom: null,
    statusReportingFrom: null,
    pdfCompanionUntil: null,
    pdfCompanionRequired: false,
    statusReportingRequired: false,
  };
}

// ==== 4. PUBLIC API ====

/**
 * Evaluates whether a specific invoice falls under mandatory B2B electronic invoicing
 * on the given invoice date, accounting for recipient establishment and RD 238/2026 arts. 3-4 exemptions.
 *
 * @param issuerProfile Company turnover and entity kind (never assumed).
 * @param recipient Recipient business status and establishment details.
 * @param context Optional invoice-level context (simplified invoice / explicit exemption).
 * @param invoiceDate ISO date (YYYY-MM-DD) used for schedule evaluation.
 */
export function evaluateInvoiceEinvoicingScope(
  issuerProfile: ApplicabilityInput,
  recipient: RecipientEstablishmentInput,
  context: InvoiceScopeContext | undefined,
  invoiceDate: string,
): InvoiceEinvoicingScope {
  const applicability = evaluateEinvoicingApplicability(
    issuerProfile,
    invoiceDate,
  );
  const country = normalizeCountry(recipient.establishmentCountry);

  if (context?.explicitExemptionCode) {
    return exemptResult(context.explicitExemptionCode);
  }
  if (!recipient.isBusiness) {
    return exemptResult("NON_B2B_OPERATION");
  }
  if (country !== "ES" && !recipient.hasPermanentEstablishmentInSpain) {
    return exemptResult("RECIPIENT_NOT_ESTABLISHED_ES");
  }
  if (context?.isSimplifiedInvoice === true) {
    return exemptResult("SIMPLIFIED_INVOICE");
  }

  if (applicability.status !== "DETERMINED") {
    return {
      rulesetVersion: RULESET_VERSION,
      status: "INCOMPLETE",
      ruleId: null,
      articleRef: null,
      exemptionCode: null,
      reason:
        "Issuer e-invoicing profile is incomplete (prior-year VAT turnover and entity kind for <= EUR 8M are required).",
      issueReceiveFrom: null,
      statusReportingFrom: null,
      pdfCompanionUntil: null,
      pdfCompanionRequired: false,
      statusReportingRequired: false,
    };
  }

  const obs = obligationsOn(applicability, invoiceDate);
  return {
    rulesetVersion: RULESET_VERSION,
    status: obs.issueReceive ? "REQUIRED" : "NOT_YET_DUE",
    ruleId: applicability.ruleId,
    articleRef: "RD 238/2026; Orden HAC/1028/2026",
    exemptionCode: null,
    reason: obs.issueReceive
      ? "Mandatory B2B electronic invoicing applies on this invoice date."
      : `Mandatory B2B electronic invoicing starts on ${applicability.issueReceiveFrom}.`,
    issueReceiveFrom: applicability.issueReceiveFrom,
    statusReportingFrom: applicability.statusReportingFrom,
    pdfCompanionUntil: applicability.pdfCompanionUntil,
    pdfCompanionRequired: obs.pdfCompanion,
    statusReportingRequired: obs.statusReporting,
  };
}
