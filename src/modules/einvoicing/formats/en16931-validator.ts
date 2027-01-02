/**
 * @file en16931-validator.ts
 * @description Offline EN 16931 semantic + Spanish profile validator (zero external JVM/network dependencies). Blocks issuance on any ERROR issue.
 * @module @atlas/modules/einvoicing/formats/en16931-validator
 * @see docs/superpowers/specs/2026-12-26-b2b-einvoicing-phase-2-formats-design.md
 */
import {
  EN16931_RULESET_VERSION,
  type CanonicalEinvoice,
  type ValidationIssue,
  type ValidationResult,
} from "./types.js";

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const ISO_CURRENCY = /^[A-Z]{3}$/;
const ISO_COUNTRY = /^[A-Z]{2}$/;
// Spanish NIF/CIF/NIE (with optional "ES" VAT prefix)
const ES_TAX_ID = /^(ES)?([A-Z]\d{7}[A-Z0-9]|\d{8}[A-Z]|[XYZ]\d{7}[A-Z])$/i;

function isValidIsoDate(val: string): boolean {
  return ISO_DATE.test(val) && !Number.isNaN(Date.parse(`${val}T00:00:00Z`));
}

/**
 * Validates a CanonicalEinvoice against core EN 16931 arithmetic/semantic rules
 * and the Spanish billing profile. All calculations use integer minor units.
 */
export function validateEn16931(doc: CanonicalEinvoice): ValidationResult {
  const issues: ValidationIssue[] = [];
  const err = (ruleId: string, field: string, message: string) => {
    issues.push({ ruleId, severity: "ERROR", field, message });
  };

  if (
    doc.customizationId !== undefined &&
    !doc.customizationId.startsWith("urn:cen.eu:en16931:2017")
  ) {
    err(
      "BR-01",
      "customizationId",
      "CustomizationID must reference EN 16931 (urn:cen.eu:en16931:2017...).",
    );
  }
  if (!doc.number.trim()) {
    err("BR-03", "number", "Invoice number (BT-1) is required.");
  }
  if (!isValidIsoDate(doc.issueDate)) {
    err(
      "BR-04",
      "issueDate",
      "IssueDate (BT-2) must be a valid YYYY-MM-DD date.",
    );
  }
  if (doc.dueDate !== undefined && !isValidIsoDate(doc.dueDate)) {
    err(
      "BR-04-DUE",
      "dueDate",
      "DueDate (BT-9) must be a valid YYYY-MM-DD date.",
    );
  }
  if (!ISO_CURRENCY.test(doc.currencyCode.toUpperCase())) {
    err(
      "BR-05",
      "currencyCode",
      "Currency code (BT-5) must be a 3-letter ISO 4217 code.",
    );
  }

  // Supplier & Customer checks
  for (const [role, party, baseRule] of [
    ["supplier", doc.supplier, "BR-06"],
    ["customer", doc.customer, "BR-07"],
  ] as const) {
    if (!party.name.trim()) {
      err(baseRule, `${role}.name`, `${role} legal name is required.`);
    }
    if (!party.taxId.trim()) {
      err(baseRule, `${role}.taxId`, `${role} tax/VAT identifier is required.`);
    }
    if (!party.address.city.trim()) {
      err(baseRule, `${role}.address.city`, `${role} city is required.`);
    }
    const cc = party.address.countryCode.toUpperCase();
    if (!ISO_COUNTRY.test(cc)) {
      err(
        baseRule,
        `${role}.address.countryCode`,
        `${role} country code must be ISO 3166-1 alpha-2.`,
      );
    } else if (
      cc === "ES" &&
      party.taxId.trim() &&
      !ES_TAX_ID.test(party.taxId.trim())
    ) {
      err(
        "BR-ES-01",
        `${role}.taxId`,
        `${role} Spanish tax ID '${party.taxId}' does not match NIF/CIF/NIE format.`,
      );
    }
  }

  if (
    doc.documentType === "CREDIT_NOTE" &&
    !doc.billingReferenceInvoiceNumber?.trim()
  ) {
    err(
      "BR-ES-02",
      "billingReferenceInvoiceNumber",
      "CreditNote (rectificativa) must reference the original invoice number (BT-25).",
    );
  }

  if (doc.lines.length === 0) {
    err("BR-08", "lines", "Invoice must contain at least one line item.");
  }

  let lineSum = 0;
  doc.lines.forEach((l, idx) => {
    if (!l.id.trim()) {
      err("BR-08", `lines[${idx}].id`, "Line ID is required.");
    }
    if (!l.description.trim()) {
      err(
        "BR-08",
        `lines[${idx}].description`,
        "Line description is required.",
      );
    }
    if (!Number.isFinite(l.quantity) || l.quantity === 0) {
      err("BR-08", `lines[${idx}].quantity`, "Line quantity must be non-zero.");
    }
    lineSum += l.lineExtensionAmountCents;
  });

  if (lineSum !== doc.totals.lineExtensionAmountCents) {
    err(
      "BR-09",
      "totals.lineExtensionAmountCents",
      `Sum of line amounts (${lineSum}) does not equal LineExtensionAmount (${doc.totals.lineExtensionAmountCents}).`,
    );
  }

  if (doc.taxSubtotals.length === 0) {
    err(
      "BR-10",
      "taxSubtotals",
      "At least one tax subtotal breakdown is required.",
    );
  }
  let taxSum = 0;
  doc.taxSubtotals.forEach((s, idx) => {
    const expectedTax = Math.round(
      (s.taxableAmountCents * s.taxRateBps) / 10_000,
    );
    if (s.taxAmountCents !== expectedTax) {
      err(
        "BR-10",
        `taxSubtotals[${idx}].taxAmountCents`,
        `Tax subtotal (${s.taxAmountCents}) does not match expected ${expectedTax} for taxable ${s.taxableAmountCents} at ${s.taxRateBps} bps.`,
      );
    }
    taxSum += s.taxAmountCents;
  });

  if (taxSum !== doc.totals.taxTotalCents) {
    err(
      "BR-10",
      "totals.taxTotalCents",
      `Sum of tax subtotals (${taxSum}) does not equal TaxTotal (${doc.totals.taxTotalCents}).`,
    );
  }

  const expectedInclusive =
    doc.totals.taxExclusiveAmountCents + doc.totals.taxTotalCents;
  if (doc.totals.taxInclusiveAmountCents !== expectedInclusive) {
    err(
      "BR-11",
      "totals.taxInclusiveAmountCents",
      `TaxInclusiveAmount (${doc.totals.taxInclusiveAmountCents}) must equal TaxExclusiveAmount + TaxTotal (${expectedInclusive}).`,
    );
  }

  return {
    valid: issues.every((i) => i.severity !== "ERROR"),
    rulesetVersion: EN16931_RULESET_VERSION,
    issues,
  };
}
