/**
 * @file types.ts
 * @description Canonical EN 16931 semantic model and constants for UBL 2.1 electronic invoices and credit notes (phase 2, #289). Monetary fields strictly use integer minor units (cents).
 * @module @atlas/modules/einvoicing/formats/types
 * @see docs/superpowers/specs/2026-12-26-b2b-einvoicing-phase-2-formats-design.md
 */

export const UBL_SYNTAX = "UBL_2_1" as const;
export const UBL_SCHEMA_VERSION = "UBL-2.1-EN16931-ES";
export const EN16931_RULESET_VERSION = "EN16931-ES-v1";
export const UBL_CUSTOMIZATION_ID =
  "urn:cen.eu:en16931:2017#compliant#urn:fdc:peppol.eu:2017:poacc:billing:3.0";
export const UBL_PROFILE_ID = "urn:fdc:peppol.eu:2017:poacc:billing:01:1.0";
export const MAX_UBL_XML_BYTES = 2 * 1024 * 1024;

export type EinvoiceDocumentType = "INVOICE" | "CREDIT_NOTE";
export type TaxCategoryCode = "S" | "Z" | "E" | "AE" | "K" | "G" | "O";

export interface EinvoiceAddress {
  street?: string;
  city: string;
  postalCode?: string;
  countryCode: string;
}

export interface EinvoiceParty {
  name: string;
  /** Tax / VAT identifier (e.g. ESB12345678 or B12345678). */
  taxId: string;
  address: EinvoiceAddress;
}

export interface EinvoiceLine {
  id: string;
  description: string;
  /** Quantity scaled to exact decimal string or finite number (e.g. 1, 2.5). */
  quantity: number;
  /** UN/ECE Rec 20 unit code (e.g. "C62", "HUR", "KGM"). */
  unitCode: string;
  /** Unit price in integer minor units (cents). */
  unitPriceCents: number;
  /** Net line total in integer minor units (cents). */
  lineExtensionAmountCents: number;
  taxCategoryCode: TaxCategoryCode;
  /** VAT rate in basis points (e.g. 2100 = 21.00%, 1000 = 10.00%, 0 = 0%). */
  taxRateBps: number;
}

export interface EinvoiceTaxSubtotal {
  taxableAmountCents: number;
  taxAmountCents: number;
  taxCategoryCode: TaxCategoryCode;
  taxRateBps: number;
}

export interface EinvoiceTotals {
  lineExtensionAmountCents: number;
  taxExclusiveAmountCents: number;
  taxTotalCents: number;
  taxInclusiveAmountCents: number;
  payableAmountCents: number;
}

export interface CanonicalEinvoice {
  customizationId?: string;
  profileId?: string;
  documentType: EinvoiceDocumentType;
  /** Invoice series prefix (may be empty if not separated). */
  series: string;
  /** Sequential invoice number (combined with series forms BT-1). */
  number: string;
  /** ISO date YYYY-MM-DD (BT-2). */
  issueDate: string;
  /** ISO date YYYY-MM-DD (BT-9), optional. */
  dueDate?: string;
  /** ISO 4217 currency code (BT-5). */
  currencyCode: string;
  /** Required for CREDIT_NOTE (BT-25). */
  billingReferenceInvoiceNumber?: string;
  /** Optional IBAN/payment account or instruction note. */
  paymentMeansCode?: string;
  supplier: EinvoiceParty;
  customer: EinvoiceParty;
  lines: EinvoiceLine[];
  taxSubtotals: EinvoiceTaxSubtotal[];
  totals: EinvoiceTotals;
  note?: string;
}

export interface ValidationIssue {
  ruleId: string;
  severity: "ERROR" | "WARNING";
  field: string;
  message: string;
}

export interface ValidationResult {
  valid: boolean;
  rulesetVersion: string;
  issues: ValidationIssue[];
}
