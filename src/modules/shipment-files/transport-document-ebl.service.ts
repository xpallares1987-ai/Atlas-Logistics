/**
 * @file transport-document-ebl.service.ts
 * @description The MLETR record behind an eBL transport document of a shipment
 * file (ADR 0092, delivery 3). Issuing an Atlas EBL house bill creates the
 * record in the issue transaction; an amendment moves it to the new PDF; a void
 * voids it. Every ledger write passes the caller's transaction and
 * `allowFileManaged`, since the ledger fences file-managed records (D3).
 * @module @atlas/modules/shipment-files/transport-document-ebl
 * @see docs/adr/0092-file-legs-documents-consolidations.md
 * @see docs/superpowers/plans/2026-12-25-shipment-file-ebl-delivery-3.md
 */
import { eq, inArray } from "drizzle-orm";
import {
  addresses,
  companies,
  mletrTransferableRecords,
  transportDocuments,
  type TransportDocumentRow,
} from "../../db/schema/index.js";
import type { DcsaHolderRole } from "../../scm/engines/dcsa-ebl-lifecycle.engine.js";
import {
  MletrLedgerService,
  type MletrRecordStatus,
} from "../../services/mletr/mletr-ledger.service.js";
import type { DbTx } from "./file-backfill.service.js";
import { publishFileEvent, type FileRow } from "./file-milestones.service.js";
import {
  FileDomainError,
  type AmendDocumentBody,
  type FileCaller,
} from "./shipment-files.schemas.js";

// ==== 1. TYPES ====

/** Status of a file eBL record: the ledger's, plus ACCOMPLISHED. */
export type EblRecordStatus = MletrRecordStatus | "ACCOMPLISHED";

/** The record behind an eBL document, as the read model shows it. */
export type EblSummary = {
  recordId: string;
  status: EblRecordStatus;
  currentHolder: string;
  currentHolderRole: DcsaHolderRole;
  totalEndorsements: number;
};

/** Record states after which the document can no longer be voided (D5). */
const CLOSED_STATUSES: readonly EblRecordStatus[] = [
  "SURRENDERED",
  "ACCOMPLISHED",
];

/** Fields an amendment may not change on an eBL document (D4). */
const LOCKED_FIELDS = [
  "releaseType",
  "issuerAddressId",
  "shipperAddressId",
  "consigneeAddressId",
] as const;

/** Who signs a ledger block for the caller (D6; users carry no username). */
export const eblSigner = (caller: FileCaller): string => caller.userId;

/** Ledger options of every file write: inside the caller's transaction. */
const fileWrite = (tx: DbTx) => ({ tx, allowFileManaged: true });

// ==== 2. READ MODEL ====

/** The eBL summaries of these documents, by document id. */
export async function loadEblSummaries(
  tx: DbTx,
  docIds: string[],
): Promise<Map<string, EblSummary>> {
  const summaries = new Map<string, EblSummary>();
  if (docIds.length === 0) return summaries;
  const rows = await tx
    .select({
      docId: transportDocuments.id,
      recordId: mletrTransferableRecords.id,
      status: mletrTransferableRecords.status,
      currentHolder: mletrTransferableRecords.currentHolder,
      currentHolderRole: mletrTransferableRecords.currentHolderRole,
      totalEndorsements: mletrTransferableRecords.totalEndorsements,
    })
    .from(transportDocuments)
    .innerJoin(
      mletrTransferableRecords,
      eq(mletrTransferableRecords.id, transportDocuments.mletrRecordId),
    )
    .where(inArray(transportDocuments.id, docIds));
  for (const { docId, ...summary } of rows) {
    summaries.set(docId, summary);
  }
  return summaries;
}

/** The eBL summary of one document; null when it has no record. */
export async function loadEblSummary(
  tx: DbTx,
  doc: Pick<TransportDocumentRow, "id" | "mletrRecordId">,
): Promise<EblSummary | null> {
  if (!doc.mletrRecordId) return null;
  return (await loadEblSummaries(tx, [doc.id])).get(doc.id) ?? null;
}

/** True when the record no longer allows a void (D5). */
export const isEblClosed = (ebl: EblSummary | null): boolean =>
  ebl !== null && CLOSED_STATUSES.includes(ebl.status);

// ==== 3. ISSUE ====

/** Name of an address of the shared registry; null when unset or gone. */
async function addressName(
  tx: DbTx,
  id: string | null,
): Promise<string | null> {
  if (!id) return null;
  const [row] = await tx
    .select({ name: addresses.companyName })
    .from(addresses)
    .where(eq(addresses.id, id));
  return row?.name ?? null;
}

/**
 * Creates the MLETR record of an issued eBL document and links it.
 * Issuer: the issuer address name, else the file company's name. Consignee:
 * the consignee address name, else "TO ORDER" (D6).
 * @param doc - The document as issued, with its number.
 * @param pdfDocumentId - The sealed PDF the record points to.
 * @param primaryShipmentId - The file's primary shipment (the record needs one).
 * @returns The new record id.
 */
export async function createEblForIssue(
  tx: DbTx,
  caller: FileCaller,
  file: FileRow,
  doc: TransportDocumentRow,
  pdfDocumentId: string,
  primaryShipmentId: string,
): Promise<string> {
  if (!doc.number) throw new FileDomainError("DOCUMENT_STATUS_INVALID", 409);
  const [company] = await tx
    .select({ name: companies.name })
    .from(companies)
    .where(eq(companies.id, file.companyId));
  const issuerName =
    (await addressName(tx, doc.issuerAddressId)) ??
    company?.name ??
    file.companyId;
  const consigneeName =
    (await addressName(tx, doc.consigneeAddressId)) ?? "TO ORDER";
  const record = await MletrLedgerService.createTransferableRecord(
    {
      documentId: pdfDocumentId,
      shipmentId: primaryShipmentId,
      registryType: "ELECTRONIC_BILL_OF_LADING",
      documentReference: doc.number,
      issuerName,
      consigneeName,
      signerName: eblSigner(caller),
    },
    fileWrite(tx),
  );
  await tx
    .update(transportDocuments)
    .set({ mletrRecordId: record.recordId })
    .where(eq(transportDocuments.id, doc.id));
  await publishFileEvent(tx, caller, "file.ebl_issued", file, {
    documentId: doc.id,
    number: doc.number,
    recordId: record.recordId,
  });
  return record.recordId;
}

// ==== 4. AMEND AND VOID ====

/**
 * Refuses an amendment that changes who the eBL is between, or how it is
 * released (D4), and one that would turn an issued paper document into an eBL
 * without a record. The record's own state is checked by the document actions.
 */
export function assertEblAmendable(
  doc: TransportDocumentRow,
  changes: AmendDocumentBody,
): void {
  const changed = (key: (typeof LOCKED_FIELDS)[number]) =>
    changes[key] !== undefined && changes[key] !== doc[key];
  if (doc.mletrRecordId && LOCKED_FIELDS.some(changed)) {
    throw new FileDomainError("EBL_AMEND_LOCKED", 409);
  }
  if (
    !doc.mletrRecordId &&
    changes.releaseType === "EBL" &&
    changed("releaseType")
  ) {
    throw new FileDomainError("EBL_AMEND_LOCKED", 409);
  }
}

/** Points the record of an amended eBL document at its new PDF. */
export async function moveEblToRevision(
  tx: DbTx,
  doc: TransportDocumentRow,
  newPdfDocumentId: string,
): Promise<void> {
  if (!doc.mletrRecordId) return;
  await tx
    .update(mletrTransferableRecords)
    .set({ documentId: newPdfDocumentId, updatedAt: new Date() })
    .where(eq(mletrTransferableRecords.id, doc.mletrRecordId));
}

/**
 * Voids the record of a document being voided; the holder is kept.
 * EBL_RECORD_SURRENDERED once the record is surrendered or accomplished (D5).
 */
export async function voidEblForDocument(
  tx: DbTx,
  caller: FileCaller,
  file: FileRow,
  doc: TransportDocumentRow,
  reason: string,
): Promise<void> {
  const ebl = await loadEblSummary(tx, doc);
  if (!ebl) return;
  if (isEblClosed(ebl)) {
    throw new FileDomainError("EBL_RECORD_SURRENDERED", 409);
  }
  await MletrLedgerService.voidRecord(
    ebl.recordId,
    eblSigner(caller),
    reason,
    fileWrite(tx),
  );
  await publishFileEvent(tx, caller, "file.ebl_voided", file, {
    documentId: doc.id,
    number: doc.number,
    recordId: ebl.recordId,
    reason,
  });
}
