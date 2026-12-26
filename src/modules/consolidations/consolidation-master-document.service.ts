/**
 * @file consolidation-master-document.service.ts
 * @description The master document of a consolidation (ADR 0092, delivery 4):
 * the MBL, SWB or MAWB a carrier issued, which Atlas only registers. At most
 * one non-void MASTER or SUBMASTER per consolidation; voiding it frees the
 * slot for a replacement.
 * @module @atlas/modules/consolidations/master-document
 * @see docs/adr/0092-file-legs-documents-consolidations.md
 */
import { randomUUID } from "node:crypto";
import { and, eq, ne } from "drizzle-orm";
import { db } from "../../db/index.js";
import {
  transportDocuments,
  type TransportDocumentRow,
} from "../../db/schema/shipment-file-transport.js";
import {
  documentModeMatches,
  releaseTypeError,
} from "../../scm/engines/transport-documents.engine.js";
import type { ConsolidationRow } from "../../db/schema/consolidations.js";
import type { DbTx } from "../shipment-files/file-backfill.service.js";
import { assertLegAddresses } from "../shipment-files/file-legs.service.js";
import {
  FileDomainError,
  type FileCaller,
} from "../shipment-files/shipment-files.schemas.js";
import {
  loadWritableConsolidation,
  publishConsolidationEvent,
} from "./consolidation-access.js";
import type {
  MasterDocumentBody,
  PatchMasterDocumentBody,
} from "./consolidations.schemas.js";

// ==== 1. VALIDATION ====

/** The issuer, when sent, must be a known address (422 ADDRESS_NOT_FOUND). */
async function assertIssuer(
  tx: DbTx,
  cons: ConsolidationRow,
  issuerAddressId: string | null,
): Promise<void> {
  if (!issuerAddressId) return;
  await assertLegAddresses(tx, {
    mode: cons.mode,
    fromAddressId: issuerAddressId,
    toAddressId: null,
    contractingCarrierAddressId: null,
    performingCarrierAddressId: null,
    transportMeansName: null,
    transportRef: null,
    imoNumber: null,
  });
}

/** 422 when the release type does not fit the document and target status. */
function assertReleaseType(
  doc: Pick<TransportDocumentRow, "documentType" | "releaseType" | "status">,
): void {
  const error = releaseTypeError({
    type: doc.documentType,
    releaseType: doc.releaseType,
    issuedByAtlas: false,
    targetStatus: doc.status,
  });
  if (error) throw new FileDomainError(error, 422);
}

/** 409 CONSOLIDATION_MASTER_EXISTS when a non-void master is already there. */
async function assertNoLiveMaster(
  tx: DbTx,
  consolidationId: string,
  exceptId: string | null,
): Promise<void> {
  const live = await tx
    .select({ id: transportDocuments.id })
    .from(transportDocuments)
    .where(
      and(
        eq(transportDocuments.consolidationId, consolidationId),
        ne(transportDocuments.status, "VOID"),
      ),
    );
  if (live.some((d) => d.id !== exceptId)) {
    throw new FileDomainError("CONSOLIDATION_MASTER_EXISTS", 409);
  }
}

async function loadMasterDocument(
  tx: DbTx,
  consolidationId: string,
  docId: string,
): Promise<TransportDocumentRow> {
  const [doc] = await tx
    .select()
    .from(transportDocuments)
    .where(
      and(
        eq(transportDocuments.id, docId),
        eq(transportDocuments.consolidationId, consolidationId),
      ),
    );
  if (!doc) throw new FileDomainError("NOT_FOUND", 404);
  return doc;
}

// ==== 2. WRITE ====

/** Registers the carrier's master document on a writable consolidation. */
export async function registerMasterDocument(
  caller: FileCaller,
  id: string,
  body: MasterDocumentBody,
): Promise<TransportDocumentRow> {
  return db.transaction(async (tx) => {
    const cons = await loadWritableConsolidation(tx, caller, id);
    if (!documentModeMatches(body.documentType, [cons.mode])) {
      throw new FileDomainError("DOCUMENT_MODE_MISMATCH", 422);
    }
    const releaseType = body.releaseType ?? null;
    assertReleaseType({
      documentType: body.documentType,
      releaseType,
      status: body.status,
    });
    await assertIssuer(tx, cons, body.issuerAddressId ?? null);
    await assertNoLiveMaster(tx, cons.id, null);

    const now = new Date();
    const [doc] = await tx
      .insert(transportDocuments)
      .values({
        id: `tdoc_${randomUUID()}`,
        companyId: cons.companyId,
        fileId: null,
        consolidationId: cons.id,
        level: body.level,
        documentType: body.documentType,
        number: body.number,
        status: body.status,
        releaseType,
        issuedByAtlas: false,
        issuerAddressId: body.issuerAddressId ?? null,
        issuedAt: body.issuedAt ?? now,
        releasedAt: body.status === "RELEASED" ? now : null,
      })
      .returning();
    if (!doc) throw new FileDomainError("NOT_FOUND", 404);
    await publishConsolidationEvent(
      tx,
      caller,
      "consolidation.document_registered",
      cons,
      {
        documentId: doc.id,
        level: doc.level,
        documentType: doc.documentType,
        number: doc.number,
      },
    );
    return doc;
  });
}

/**
 * Corrects, releases or voids the master document. A void document is final;
 * reviving one (VOID → ISSUED/RELEASED) is DOCUMENT_STATUS_INVALID.
 */
export async function patchMasterDocument(
  caller: FileCaller,
  id: string,
  docId: string,
  body: PatchMasterDocumentBody,
): Promise<TransportDocumentRow> {
  return db.transaction(async (tx) => {
    const cons = await loadWritableConsolidation(tx, caller, id);
    const doc = await loadMasterDocument(tx, cons.id, docId);
    if (doc.status === "VOID") {
      throw new FileDomainError("DOCUMENT_STATUS_INVALID", 409);
    }
    const status = body.status ?? doc.status;
    const releaseType =
      body.releaseType !== undefined ? body.releaseType : doc.releaseType;
    if (status !== "VOID") {
      assertReleaseType({
        documentType: doc.documentType,
        releaseType,
        status,
      });
    }
    if (body.issuerAddressId !== undefined) {
      await assertIssuer(tx, cons, body.issuerAddressId);
    }

    const now = new Date();
    const [updated] = await tx
      .update(transportDocuments)
      .set({
        ...(body.number !== undefined ? { number: body.number } : {}),
        ...(body.issuerAddressId !== undefined
          ? { issuerAddressId: body.issuerAddressId }
          : {}),
        ...(body.issuedAt !== undefined ? { issuedAt: body.issuedAt } : {}),
        status,
        releaseType,
        ...(status === "RELEASED" && doc.status !== "RELEASED"
          ? { releasedAt: now }
          : {}),
        ...(status === "VOID" ? { voidedAt: now } : {}),
        updatedAt: now,
      })
      .where(eq(transportDocuments.id, doc.id))
      .returning();
    if (!updated) throw new FileDomainError("NOT_FOUND", 404);
    await publishConsolidationEvent(tx, caller, "consolidation.changed", cons, {
      documentId: doc.id,
      documentStatus: status,
      previousDocumentStatus: doc.status,
    });
    return updated;
  });
}
