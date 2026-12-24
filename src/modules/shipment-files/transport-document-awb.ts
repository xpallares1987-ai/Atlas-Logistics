/**
 * @file transport-document-awb.ts
 * @description Air waybill ownership of the HAWB and MAWB documents of a
 * shipment file (ADR 0092): issuing or registering one creates its
 * `airway_bills` row, which the document's company then owns. AWB numbers are
 * global, so a number held elsewhere is refused without naming the holder.
 * @module @atlas/modules/shipment-files/transport-document-awb
 * @see docs/adr/0092-file-legs-documents-consolidations.md
 */
import { randomUUID } from "node:crypto";
import { and, asc, eq, ne } from "drizzle-orm";
import {
  addresses,
  airwayBills,
  fileLegs,
  transportDocuments,
  type TransportDocumentRow,
} from "../../db/schema/index.js";
import { legRange } from "../../scm/engines/transport-documents.engine.js";
import { isUniqueViolation, type DbTx } from "./file-backfill.service.js";
import type { FileRow } from "./file-milestones.service.js";
import { FileDomainError, type FileCaller } from "./shipment-files.schemas.js";

const numberTaken = () => new FileDomainError("AWB_NUMBER_TAKEN", 409);

/** The last 3 letters of an address UN/LOCODE (`ESMAD` -> `MAD`). */
async function airportOf(tx: DbTx, addressId: string | null): Promise<string> {
  if (!addressId) return "---";
  const [address] = await tx
    .select({ unLocode: addresses.unLocode })
    .from(addresses)
    .where(eq(addresses.id, addressId));
  return address?.unLocode?.slice(-3) || "---";
}

/** The first AIR leg in the document's range; none without a range. */
async function airLeg(tx: DbTx, fileId: string, doc: TransportDocumentRow) {
  if (!doc.fromLegId || !doc.toLegId) return undefined;
  const legs = await tx
    .select()
    .from(fileLegs)
    .where(eq(fileLegs.fileId, fileId))
    .orderBy(asc(fileLegs.sequence));
  return legRange(legs, doc.fromLegId, doc.toLegId)?.find(
    (l) => l.mode === "AIR",
  );
}

/** 409 AWB_NUMBER_TAKEN when an air waybill other than `exceptId` holds it. */
async function assertNumberFree(
  tx: DbTx,
  awbNumber: string,
  exceptId?: string,
): Promise<void> {
  const [held] = await tx
    .select({ id: airwayBills.id })
    .from(airwayBills)
    .where(
      and(
        eq(airwayBills.awbNumber, awbNumber),
        exceptId ? ne(airwayBills.id, exceptId) : undefined,
      ),
    );
  if (held) throw numberTaken();
}

/**
 * Gives the air waybill of an issued or registered HAWB or MAWB its owner,
 * inside the caller's transaction: creates the row from the document and the
 * AIR leg in range, and links it. An already linked one is kept as it is.
 * @returns The linked air waybill id; null for the other document types.
 * @throws FileDomainError AWB_NUMBER_TAKEN (409).
 */
export async function ensureAirwayBill(
  tx: DbTx,
  _caller: FileCaller,
  file: FileRow,
  doc: TransportDocumentRow,
): Promise<string | null> {
  const { documentType: type, number } = doc;
  if ((type !== "HAWB" && type !== "MAWB") || !number) return null;
  if (doc.airwayBillId) return doc.airwayBillId;
  await assertNumberFree(tx, number);

  const leg = await airLeg(tx, file.id, doc);
  const id = `awb_${randomUUID()}`;
  try {
    await tx.insert(airwayBills).values({
      id,
      type,
      awbNumber: number,
      originAirport: await airportOf(tx, leg?.fromAddressId ?? null),
      destinationAirport: await airportOf(tx, leg?.toAddressId ?? null),
      flightNumber: leg?.transportRef ?? null,
      pieces: doc.packages ?? 1,
      grossWeightKg: doc.grossWeightKg ?? 0,
      volumeCbm: doc.volumeCbm ?? 0,
    });
  } catch (err: unknown) {
    throw isUniqueViolation(err) ? numberTaken() : err;
  }
  await tx
    .update(transportDocuments)
    .set({ airwayBillId: id })
    .where(eq(transportDocuments.id, doc.id));
  return id;
}

/**
 * Keeps the number of a linked air waybill in step with its document.
 * @throws FileDomainError AWB_NUMBER_TAKEN (409).
 */
export async function renameAirwayBill(
  tx: DbTx,
  airwayBillId: string,
  awbNumber: string,
): Promise<void> {
  await assertNumberFree(tx, awbNumber, airwayBillId);
  await tx
    .update(airwayBills)
    .set({ awbNumber, updatedAt: new Date() })
    .where(eq(airwayBills.id, airwayBillId));
}
