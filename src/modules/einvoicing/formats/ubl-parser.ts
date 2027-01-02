/**
 * @file ubl-parser.ts
 * @description Safe, business-logic-free UBL 2.1 XML parser using fast-xml-parser with XXE/DTD blocking and size limits.
 * @module @atlas/modules/einvoicing/formats/ubl-parser
 * @see docs/superpowers/specs/2026-12-26-b2b-einvoicing-phase-2-formats-design.md
 */
import { XMLParser, XMLValidator } from "fast-xml-parser";
import {
  MAX_UBL_XML_BYTES,
  type CanonicalEinvoice,
  type EinvoiceLine,
  type EinvoiceParty,
  type EinvoiceTaxSubtotal,
  type TaxCategoryCode,
  type ValidationIssue,
} from "./types.js";

// ==== 1. TYPES & CONFIG ====

export type ParseUblResult =
  | { ok: true; doc: CanonicalEinvoice }
  | { ok: false; errors: ValidationIssue[] };

const xmlParser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "@_",
  processEntities: false,
  parseTagValue: false,
  parseAttributeValue: false,
  trimValues: true,
  removeNSPrefix: true,
});

const UNSAFE_DECLARATION_RE = /<!\s*(DOCTYPE|ENTITY)\b/i;
const DECIMAL_RE = /^(-?)(\d+)(?:\.(\d+))?$/;

// ==== 2. HELPERS ====

type Rec = Record<string, unknown>;

function asRec(value: unknown): Rec | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Rec)
    : null;
}

function asArray(value: unknown): unknown[] {
  if (value === undefined || value === null) return [];
  return Array.isArray(value) ? value : [value];
}

function unescapePredefinedXmlEntities(raw: string): string {
  return raw
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&quot;", '"')
    .replaceAll("&apos;", "'")
    .replaceAll("&amp;", "&");
}

function textOf(value: unknown): string {
  if (typeof value === "string") {
    return unescapePredefinedXmlEntities(value.trim());
  }
  if (typeof value === "number") return String(value);
  const rec = asRec(value);
  if (rec && typeof rec["#text"] === "string") {
    return unescapePredefinedXmlEntities(rec["#text"].trim());
  }
  return "";
}

function attrOf(value: unknown, name: string): string {
  const rec = asRec(value);
  if (!rec) return "";
  const attr = rec[`@_${name}`];
  return typeof attr === "string"
    ? unescapePredefinedXmlEntities(attr.trim())
    : "";
}

function parseScaledToInt(raw: string, decimals: number): number | null {
  const match = DECIMAL_RE.exec(raw.trim());
  if (!match) return null;
  const [, sign, intPart, fracPart = ""] = match;
  if (fracPart.length > decimals) {
    const trailing = fracPart.slice(decimals);
    if (!/^0+$/.test(trailing)) return null;
  }
  const padded = fracPart.slice(0, decimals).padEnd(decimals, "0");
  const abs = Number(intPart) * 10 ** decimals + Number(padded);
  if (!Number.isSafeInteger(abs)) return null;
  return sign === "-" ? -abs : abs;
}

function splitInvoiceId(fullId: string): { series: string; number: string } {
  const idx = fullId.indexOf("-");
  if (idx > 0 && idx < fullId.length - 1) {
    return { series: fullId.slice(0, idx), number: fullId.slice(idx + 1) };
  }
  return { series: "", number: fullId };
}

function extractParty(node: unknown): EinvoiceParty {
  const party = asRec(asRec(node)?.Party);
  const addr = asRec(party?.PostalAddress);
  const country = asRec(addr?.Country);
  const taxScheme = asRec(asArray(party?.PartyTaxScheme)[0]);
  const legalEntity = asRec(party?.PartyLegalEntity);
  return {
    name: textOf(legalEntity?.RegistrationName),
    taxId: textOf(taxScheme?.CompanyID),
    address: {
      street: textOf(addr?.StreetName) || undefined,
      city: textOf(addr?.CityName),
      postalCode: textOf(addr?.PostalZone) || undefined,
      countryCode: textOf(country?.IdentificationCode),
    },
  };
}

function fail(ruleId: string, field: string, message: string): ParseUblResult {
  return {
    ok: false,
    errors: [{ ruleId, severity: "ERROR", field, message }],
  };
}

// ==== 3. PUBLIC API ====

/**
 * Parses a UBL 2.1 Invoice or CreditNote XML buffer/string into CanonicalEinvoice.
 * Rejects oversized payloads, DTD/ENTITY declarations, malformed XML and unsupported syntaxes.
 */
export function parseUblXml(input: string | Buffer): ParseUblResult {
  const buf = typeof input === "string" ? Buffer.from(input, "utf8") : input;
  if (buf.byteLength === 0) {
    return fail("UBL-PARSE-EMPTY", "xml", "XML payload is empty.");
  }
  if (buf.byteLength > MAX_UBL_XML_BYTES) {
    return fail(
      "UBL-PARSE-SIZE",
      "xml",
      `XML payload exceeds maximum allowed size (${MAX_UBL_XML_BYTES} bytes).`,
    );
  }

  const xml = buf.toString("utf8");
  if (UNSAFE_DECLARATION_RE.test(xml)) {
    return fail(
      "UBL-SEC-DTD-FORBIDDEN",
      "xml",
      "DTD and ENTITY declarations are forbidden for security (XXE prevention).",
    );
  }

  const syntaxCheck = XMLValidator.validate(xml);
  if (syntaxCheck !== true) {
    const msg =
      syntaxCheck && typeof syntaxCheck === "object" && "err" in syntaxCheck
        ? String((syntaxCheck.err as { msg?: string }).msg ?? "Malformed XML")
        : "Malformed XML";
    return fail("UBL-PARSE-SYNTAX", "xml", msg);
  }

  const parsed = asRec(xmlParser.parse(xml));
  if (!parsed) {
    return fail("UBL-PARSE-ROOT", "xml", "Could not parse XML root element.");
  }

  const isInvoice = "Invoice" in parsed;
  const isCreditNote = "CreditNote" in parsed;
  if (!isInvoice && !isCreditNote) {
    return fail(
      "UBL-SYNTAX-UNSUPPORTED",
      "root",
      "Unsupported XML root element. Only UBL 2.1 Invoice and CreditNote are supported in this release.",
    );
  }

  const root = asRec(isInvoice ? parsed.Invoice : parsed.CreditNote);
  if (!root) {
    return fail("UBL-PARSE-ROOT", "root", "Invalid UBL root structure.");
  }

  const errors: ValidationIssue[] = [];
  const lineTag = isCreditNote ? "CreditNoteLine" : "InvoiceLine";
  const qtyTag = isCreditNote ? "CreditedQuantity" : "InvoicedQuantity";

  const { series, number } = splitInvoiceId(textOf(root.ID));
  const taxTotal = asRec(asArray(root.TaxTotal)[0]);
  const monetary = asRec(root.LegalMonetaryTotal);

  const money = (raw: string, field: string): number => {
    const cents = parseScaledToInt(raw, 2);
    if (cents === null) {
      errors.push({
        ruleId: "UBL-PARSE-AMOUNT",
        severity: "ERROR",
        field,
        message: `Invalid decimal monetary amount '${raw}'.`,
      });
      return 0;
    }
    return cents;
  };

  const taxSubtotals: EinvoiceTaxSubtotal[] = asArray(
    taxTotal?.TaxSubtotal,
  ).map((rawSub, idx) => {
    const sub = asRec(rawSub);
    const cat = asRec(sub?.TaxCategory);
    const pctRaw = textOf(cat?.Percent) || "0";
    const rateBps = parseScaledToInt(pctRaw, 2);
    if (rateBps === null) {
      errors.push({
        ruleId: "UBL-PARSE-RATE",
        severity: "ERROR",
        field: `taxSubtotals[${idx}].taxRateBps`,
        message: `Invalid tax percentage '${pctRaw}'.`,
      });
    }
    return {
      taxableAmountCents: money(
        textOf(sub?.TaxableAmount),
        `taxSubtotals[${idx}].taxableAmountCents`,
      ),
      taxAmountCents: money(
        textOf(sub?.TaxAmount),
        `taxSubtotals[${idx}].taxAmountCents`,
      ),
      taxCategoryCode: (textOf(cat?.ID) || "S") as TaxCategoryCode,
      taxRateBps: rateBps ?? 0,
    };
  });

  const lines: EinvoiceLine[] = asArray(root[lineTag]).map((rawLine, idx) => {
    const line = asRec(rawLine);
    const item = asRec(line?.Item);
    const cat = asRec(item?.ClassifiedTaxCategory);
    const price = asRec(line?.Price);
    const qtyRaw = textOf(line?.[qtyTag]);
    const qtyNum = Number(qtyRaw);
    if (!qtyRaw || !Number.isFinite(qtyNum)) {
      errors.push({
        ruleId: "UBL-PARSE-QTY",
        severity: "ERROR",
        field: `lines[${idx}].quantity`,
        message: `Invalid line quantity '${qtyRaw}'.`,
      });
    }
    const pctRaw = textOf(cat?.Percent) || "0";
    const rateBps = parseScaledToInt(pctRaw, 2);
    if (rateBps === null) {
      errors.push({
        ruleId: "UBL-PARSE-RATE",
        severity: "ERROR",
        field: `lines[${idx}].taxRateBps`,
        message: `Invalid line tax percentage '${pctRaw}'.`,
      });
    }
    return {
      id: textOf(line?.ID),
      description: textOf(item?.Name),
      quantity: Number.isFinite(qtyNum) ? qtyNum : 0,
      unitCode: attrOf(line?.[qtyTag], "unitCode") || "C62",
      unitPriceCents: money(
        textOf(price?.PriceAmount),
        `lines[${idx}].unitPriceCents`,
      ),
      lineExtensionAmountCents: money(
        textOf(line?.LineExtensionAmount),
        `lines[${idx}].lineExtensionAmountCents`,
      ),
      taxCategoryCode: (textOf(cat?.ID) || "S") as TaxCategoryCode,
      taxRateBps: rateBps ?? 0,
    };
  });

  if (errors.length > 0) {
    return { ok: false, errors };
  }

  const billingRef = asRec(asArray(root.BillingReference)[0]);
  const invDocRef = asRec(billingRef?.InvoiceDocumentReference);
  const paymentMeans = asRec(asArray(root.PaymentMeans)[0]);

  return {
    ok: true,
    doc: {
      customizationId: textOf(root.CustomizationID) || undefined,
      profileId: textOf(root.ProfileID) || undefined,
      documentType: isCreditNote ? "CREDIT_NOTE" : "INVOICE",
      series,
      number,
      issueDate: textOf(root.IssueDate),
      dueDate: textOf(root.DueDate) || undefined,
      currencyCode: textOf(root.DocumentCurrencyCode),
      billingReferenceInvoiceNumber: textOf(invDocRef?.ID) || undefined,
      paymentMeansCode: textOf(paymentMeans?.PaymentMeansCode) || undefined,
      supplier: extractParty(root.AccountingSupplierParty),
      customer: extractParty(root.AccountingCustomerParty),
      lines,
      taxSubtotals,
      totals: {
        lineExtensionAmountCents: money(
          textOf(monetary?.LineExtensionAmount),
          "totals.lineExtensionAmountCents",
        ),
        taxExclusiveAmountCents: money(
          textOf(monetary?.TaxExclusiveAmount),
          "totals.taxExclusiveAmountCents",
        ),
        taxTotalCents: money(
          textOf(taxTotal?.TaxAmount),
          "totals.taxTotalCents",
        ),
        taxInclusiveAmountCents: money(
          textOf(monetary?.TaxInclusiveAmount),
          "totals.taxInclusiveAmountCents",
        ),
        payableAmountCents: money(
          textOf(monetary?.PayableAmount),
          "totals.payableAmountCents",
        ),
      },
      note: textOf(root.Note) || undefined,
    },
  };
}
