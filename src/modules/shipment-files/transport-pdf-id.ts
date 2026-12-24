/**
 * @file transport-pdf-id.ts
 * @description Id namespace of the sealed transport document PDF rows in
 * `documents` (ADR 0092). A leaf module, so both the shipment file services and
 * the document vault can import it without a cycle.
 * @module @atlas/modules/shipment-files/transport-pdf-id
 * @see docs/adr/0092-file-legs-documents-consolidations.md
 */

export const TRANSPORT_PDF_ID_PREFIX = "doc_tdoc_";

/**
 * True for a transport document PDF id, in any letter case: the storage file
 * system may ignore case, so `DOC_TDOC_…` can name the same sealed file.
 */
export function isTransportPdfId(id: string): boolean {
  return id.toLowerCase().startsWith(TRANSPORT_PDF_ID_PREFIX);
}
