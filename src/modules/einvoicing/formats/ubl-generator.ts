/**
 * @file ubl-generator.ts
 * @description Deterministic, escaping-safe UBL 2.1 XML generator for EN 16931 Invoice and CreditNote documents.
 * @module @atlas/modules/einvoicing/formats/ubl-generator
 * @see docs/superpowers/specs/2026-12-26-b2b-einvoicing-phase-2-formats-design.md
 */
import {
  UBL_CUSTOMIZATION_ID,
  UBL_PROFILE_ID,
  type CanonicalEinvoice,
  type EinvoiceParty,
} from "./types.js";
import {
  formatBpsPercent,
  formatCents,
  formatInvoiceId,
} from "./unique-code.js";

function escapeXml(raw: string): string {
  return raw
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

function renderParty(tag: string, party: EinvoiceParty): string {
  const street = party.address.street
    ? `\n        <cbc:StreetName>${escapeXml(party.address.street)}</cbc:StreetName>`
    : "";
  const postal = party.address.postalCode
    ? `\n        <cbc:PostalZone>${escapeXml(party.address.postalCode)}</cbc:PostalZone>`
    : "";
  return `  <cac:${tag}>
    <cac:Party>
      <cac:PostalAddress>${street}
        <cbc:CityName>${escapeXml(party.address.city)}</cbc:CityName>${postal}
        <cac:Country>
          <cbc:IdentificationCode>${escapeXml(party.address.countryCode.toUpperCase())}</cbc:IdentificationCode>
        </cac:Country>
      </cac:PostalAddress>
      <cac:PartyTaxScheme>
        <cbc:CompanyID>${escapeXml(party.taxId.toUpperCase())}</cbc:CompanyID>
        <cac:TaxScheme>
          <cbc:ID>VAT</cbc:ID>
        </cac:TaxScheme>
      </cac:PartyTaxScheme>
      <cac:PartyLegalEntity>
        <cbc:RegistrationName>${escapeXml(party.name)}</cbc:RegistrationName>
      </cac:PartyLegalEntity>
    </cac:Party>
  </cac:${tag}>`;
}

/**
 * Generates deterministic UTF-8 UBL 2.1 XML for an EN 16931 Invoice or CreditNote.
 * Monetary values are rendered directly from integer minor units to prevent floating-point drift.
 */
export function generateUblXml(doc: CanonicalEinvoice): string {
  const isCreditNote = doc.documentType === "CREDIT_NOTE";
  const rootTag = isCreditNote ? "CreditNote" : "Invoice";
  const rootNs = isCreditNote
    ? "urn:oasis:names:specification:ubl:schema:xsd:CreditNote-2"
    : "urn:oasis:names:specification:ubl:schema:xsd:Invoice-2";
  const typeTag = isCreditNote ? "CreditNoteTypeCode" : "InvoiceTypeCode";
  const typeCode = isCreditNote ? "381" : "380";
  const lineTag = isCreditNote ? "CreditNoteLine" : "InvoiceLine";
  const qtyTag = isCreditNote ? "CreditedQuantity" : "InvoicedQuantity";

  const id = formatInvoiceId(doc.series, doc.number);
  const currency = escapeXml(doc.currencyCode.toUpperCase());
  const customizationId = escapeXml(
    doc.customizationId ?? UBL_CUSTOMIZATION_ID,
  );
  const profileId = escapeXml(doc.profileId ?? UBL_PROFILE_ID);

  const dueDateXml =
    doc.dueDate && !isCreditNote
      ? `\n  <cbc:DueDate>${escapeXml(doc.dueDate)}</cbc:DueDate>`
      : "";
  const noteXml = doc.note
    ? `\n  <cbc:Note>${escapeXml(doc.note)}</cbc:Note>`
    : "";
  const billingRefXml = doc.billingReferenceInvoiceNumber
    ? `\n  <cac:BillingReference>\n    <cac:InvoiceDocumentReference>\n      <cbc:ID>${escapeXml(doc.billingReferenceInvoiceNumber)}</cbc:ID>\n    </cac:InvoiceDocumentReference>\n  </cac:BillingReference>`
    : "";
  const paymentMeansXml = doc.paymentMeansCode
    ? `\n  <cac:PaymentMeans>\n    <cbc:PaymentMeansCode>${escapeXml(doc.paymentMeansCode)}</cbc:PaymentMeansCode>\n  </cac:PaymentMeans>`
    : "";

  const taxSubtotalsXml = doc.taxSubtotals
    .map(
      (s) => `    <cac:TaxSubtotal>
      <cbc:TaxableAmount currencyID="${currency}">${formatCents(s.taxableAmountCents)}</cbc:TaxableAmount>
      <cbc:TaxAmount currencyID="${currency}">${formatCents(s.taxAmountCents)}</cbc:TaxAmount>
      <cac:TaxCategory>
        <cbc:ID>${escapeXml(s.taxCategoryCode)}</cbc:ID>
        <cbc:Percent>${formatBpsPercent(s.taxRateBps)}</cbc:Percent>
        <cac:TaxScheme>
          <cbc:ID>VAT</cbc:ID>
        </cac:TaxScheme>
      </cac:TaxCategory>
    </cac:TaxSubtotal>`,
    )
    .join("\n");

  const linesXml = doc.lines
    .map(
      (l) => `  <cac:${lineTag}>
    <cbc:ID>${escapeXml(l.id)}</cbc:ID>
    <cbc:${qtyTag} unitCode="${escapeXml(l.unitCode)}">${escapeXml(String(l.quantity))}</cbc:${qtyTag}>
    <cbc:LineExtensionAmount currencyID="${currency}">${formatCents(l.lineExtensionAmountCents)}</cbc:LineExtensionAmount>
    <cac:Item>
      <cbc:Name>${escapeXml(l.description)}</cbc:Name>
      <cac:ClassifiedTaxCategory>
        <cbc:ID>${escapeXml(l.taxCategoryCode)}</cbc:ID>
        <cbc:Percent>${formatBpsPercent(l.taxRateBps)}</cbc:Percent>
        <cac:TaxScheme>
          <cbc:ID>VAT</cbc:ID>
        </cac:TaxScheme>
      </cac:ClassifiedTaxCategory>
    </cac:Item>
    <cac:Price>
      <cbc:PriceAmount currencyID="${currency}">${formatCents(l.unitPriceCents)}</cbc:PriceAmount>
    </cac:Price>
  </cac:${lineTag}>`,
    )
    .join("\n");

  return `<?xml version="1.0" encoding="UTF-8"?>
<${rootTag} xmlns="${rootNs}"
  xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2"
  xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2">
  <cbc:CustomizationID>${customizationId}</cbc:CustomizationID>
  <cbc:ProfileID>${profileId}</cbc:ProfileID>
  <cbc:ID>${escapeXml(id)}</cbc:ID>
  <cbc:IssueDate>${escapeXml(doc.issueDate)}</cbc:IssueDate>${dueDateXml}
  <cbc:${typeTag}>${typeCode}</cbc:${typeTag}>${noteXml}
  <cbc:DocumentCurrencyCode>${currency}</cbc:DocumentCurrencyCode>${billingRefXml}
${renderParty("AccountingSupplierParty", doc.supplier)}
${renderParty("AccountingCustomerParty", doc.customer)}${paymentMeansXml}
  <cac:TaxTotal>
    <cbc:TaxAmount currencyID="${currency}">${formatCents(doc.totals.taxTotalCents)}</cbc:TaxAmount>
${taxSubtotalsXml}
  </cac:TaxTotal>
  <cac:LegalMonetaryTotal>
    <cbc:LineExtensionAmount currencyID="${currency}">${formatCents(doc.totals.lineExtensionAmountCents)}</cbc:LineExtensionAmount>
    <cbc:TaxExclusiveAmount currencyID="${currency}">${formatCents(doc.totals.taxExclusiveAmountCents)}</cbc:TaxExclusiveAmount>
    <cbc:TaxInclusiveAmount currencyID="${currency}">${formatCents(doc.totals.taxInclusiveAmountCents)}</cbc:TaxInclusiveAmount>
    <cbc:PayableAmount currencyID="${currency}">${formatCents(doc.totals.payableAmountCents)}</cbc:PayableAmount>
  </cac:LegalMonetaryTotal>
${linesXml}
</${rootTag}>
`;
}
