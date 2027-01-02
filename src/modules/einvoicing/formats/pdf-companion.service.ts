/**
 * @file pdf-companion.service.ts
 * @description Generates the readable companion PDF (via pdfkit) required during the 2027-10-06 to 2028-10-05 transition for the >EUR 8M group (RD 238/2026). Never replaces the structured UBL 2.1 original.
 * @module @atlas/modules/einvoicing/formats/pdf-companion
 * @see docs/superpowers/specs/2026-12-26-b2b-einvoicing-phase-1-scope-design.md
 */
import PDFDocument from "pdfkit";
import type { CanonicalEinvoice } from "./types.js";
import {
  formatBpsPercent,
  formatCents,
  formatInvoiceId,
} from "./unique-code.js";

/**
 * Renders a human-readable companion PDF buffer for an EN 16931 UBL 2.1 invoice/credit note.
 */
export async function renderCompanionPdfBuffer(
  doc: CanonicalEinvoice,
  uniqueInvoiceCode: string,
): Promise<Buffer> {
  return new Promise<Buffer>((resolve, reject) => {
    const pdf = new PDFDocument({ size: "A4", margin: 48 });
    const chunks: Buffer[] = [];
    pdf.on("data", (chunk: Buffer) => chunks.push(chunk));
    pdf.on("end", () => resolve(Buffer.concat(chunks)));
    pdf.on("error", reject);

    const invoiceId = formatInvoiceId(doc.series, doc.number);
    const kindLabel =
      doc.documentType === "CREDIT_NOTE"
        ? "Factura rectificativa (UBL 2.1 CreditNote)"
        : "Factura electrónica (UBL 2.1 Invoice)";

    pdf.fontSize(16).text(kindLabel, { align: "left" });
    pdf.moveDown(0.3);
    pdf
      .fontSize(9)
      .fillColor("#475569")
      .text(
        "Copia legible acompañante transitoria (RD 238/2026). Este PDF no sustituye al documento estructurado XML original.",
      );
    pdf.fillColor("#0f172a").moveDown(0.8);

    pdf.fontSize(10).text(`Número: ${invoiceId}`);
    pdf.text(`Código único SPFE: ${uniqueInvoiceCode}`);
    pdf.text(`Fecha de expedición: ${doc.issueDate}`);
    if (doc.dueDate) pdf.text(`Vencimiento: ${doc.dueDate}`);
    if (doc.billingReferenceInvoiceNumber) {
      pdf.text(`Factura rectificada: ${doc.billingReferenceInvoiceNumber}`);
    }
    pdf.moveDown(0.8);

    pdf.fontSize(11).text("Emisor", { underline: true });
    pdf
      .fontSize(10)
      .text(`${doc.supplier.name} — NIF/VAT: ${doc.supplier.taxId}`)
      .text(
        `${doc.supplier.address.city} (${doc.supplier.address.countryCode})`,
      );
    pdf.moveDown(0.5);

    pdf.fontSize(11).text("Destinatario", { underline: true });
    pdf
      .fontSize(10)
      .text(`${doc.customer.name} — NIF/VAT: ${doc.customer.taxId}`)
      .text(
        `${doc.customer.address.city} (${doc.customer.address.countryCode})`,
      );
    pdf.moveDown(0.8);

    pdf.fontSize(11).text("Líneas", { underline: true });
    pdf.moveDown(0.2);
    for (const line of doc.lines) {
      pdf
        .fontSize(9)
        .text(
          `${line.id} | ${line.description} | Cant: ${line.quantity} ${line.unitCode} | P.U.: ${formatCents(line.unitPriceCents)} ${doc.currencyCode} | IVA ${formatBpsPercent(line.taxRateBps)}% | Importe: ${formatCents(line.lineExtensionAmountCents)} ${doc.currencyCode}`,
        );
    }

    pdf.moveDown(0.8);
    pdf.fontSize(11).text("Totales", { underline: true });
    pdf
      .fontSize(10)
      .text(
        `Base imponible: ${formatCents(doc.totals.taxExclusiveAmountCents)} ${doc.currencyCode}`,
      )
      .text(
        `IVA total: ${formatCents(doc.totals.taxTotalCents)} ${doc.currencyCode}`,
      )
      .text(
        `Total factura: ${formatCents(doc.totals.taxInclusiveAmountCents)} ${doc.currencyCode}`,
      )
      .text(
        `Importe a pagar: ${formatCents(doc.totals.payableAmountCents)} ${doc.currencyCode}`,
      );

    pdf.end();
  });
}
