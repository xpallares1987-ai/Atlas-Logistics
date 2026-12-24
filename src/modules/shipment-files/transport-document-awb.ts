/**
 * @file transport-document-awb.ts
 * @description Air waybill ownership of the HAWB and MAWB documents of a
 * shipment file (ADR 0092). Placeholder until delivery 2 Task 6.
 * @module @atlas/modules/shipment-files/transport-document-awb
 * @see docs/adr/0092-file-legs-documents-consolidations.md
 */
import type { TransportDocumentRow } from "../../db/schema/index.js";
import type { DbTx } from "./file-backfill.service.js";
import type { FileRow } from "./file-milestones.service.js";
import type { FileCaller } from "./shipment-files.schemas.js";

/**
 * Gives the air waybill of an issued or registered HAWB or MAWB its owner,
 * inside the caller's transaction. No-op until Task 6 implements it.
 */
export async function ensureAirwayBill(
  _tx: DbTx,
  _caller: FileCaller,
  _file: FileRow,
  _doc: TransportDocumentRow,
): Promise<void> {}
