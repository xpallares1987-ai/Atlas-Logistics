/**
 * @file transport-document-lifecycle.service.ts
 * @description Lifecycle of the transport documents of a shipment file
 * (ADR 0092): issue with a series number and a sealed PDF, amend, release and
 * void. Issue and amend render before their transaction, so a render failure
 * writes nothing and consumes no number.
 * @module @atlas/modules/shipment-files/transport-document-lifecycle
 * @see docs/adr/0092-file-legs-documents-consolidations.md
 * @see docs/superpowers/specs/2026-12-21-shipment-file-legs-documents-consolidations-design.md
 */
import { randomUUID } from "node:crypto";
import { and, eq, TransactionRollbackError } from "drizzle-orm";
import { db } from "../../db/index.js";
import {
  companies,
  documents,
  fileLinks,
  transportDocuments,
  users,
  type TransportDocumentRow,
} from "../../db/schema/index.js";
import {
  canIssueOnRole,
  documentActions,
  type DocumentActions,
} from "../../scm/engines/transport-documents.engine.js";
import { withCargoChange } from "../consolidations/cargo-change.service.js";
import { DocumentSignerService } from "../../services/documents/document-signer.service.js";
import {
  peekNextNumber,
  takeNumber,
} from "./document-number-series.service.js";
import { isUniqueViolation, type DbTx } from "./file-backfill.service.js";
import {
  loadFileForCaller,
  loadWritableFile,
  publishFileEvent,
  type FileRow,
} from "./file-milestones.service.js";
import {
  FileDomainError,
  type AmendDocumentBody,
  type FileCaller,
  type ReleaseDocumentBody,
  type VoidDocumentBody,
} from "./shipment-files.schemas.js";
import { ensureAirwayBill } from "./transport-document-awb.js";
import {
  assertEblAmendable,
  createEblForIssue,
  isEblClosed,
  type EblSummary,
  loadEblSummary,
  moveEblToRevision,
  voidEblForDocument,
} from "./transport-document-ebl.service.js";
import {
  cacheDocumentPdf,
  loadRenderParts,
  renderDocumentPdf,
  renderTypeFor,
  TRANSPORT_PDF_ID_PREFIX,
} from "./transport-document-pdf.js";
import {
  assertDocumentEditable,
  documentSegment,
  getDocumentView,
  loadDocument,
  moveDocumentMilestones,
  recordDocumentMilestone,
  validateDocument,
  type TransportDocumentView,
} from "./transport-documents.service.js";

// ==== 1. SHARED STEPS ====

/** Tries of an issue or amend that another write keeps overtaking. */
const MAX_ATTEMPTS = 3;

export type DocumentAction = Exclude<keyof DocumentActions, "edit">;

/**
 * The file, document and eBL summary of a lifecycle action, when the caller
 * may run it: editable segment, issuing role (issue and amend), an eBL record
 * (endorse and surrender) and status.
 */
export async function loadForAction(
  tx: DbTx,
  caller: FileCaller,
  fileId: string,
  docId: string,
  action: DocumentAction,
): Promise<{
  file: FileRow;
  doc: TransportDocumentRow;
  ebl: EblSummary | null;
}> {
  const file = await loadWritableFile(tx, caller, fileId);
  const doc = await loadDocument(tx, file.id, docId);
  assertDocumentEditable(file, await documentSegment(tx, file, doc));
  // Only a party that issues on this file may issue, amend, transfer or
  // surrender its title; the view applies the same rule to its buttons.
  const needsIssuer =
    action === "issue" ||
    action === "amend" ||
    action === "endorse" ||
    action === "surrender";
  if (needsIssuer && !canIssueOnRole(file.userRole)) {
    throw new FileDomainError("DOCUMENT_ISSUE_NOT_ALLOWED", 403);
  }
  const ebl = await loadEblSummary(tx, doc);
  const needsEbl = action === "endorse" || action === "surrender";
  if (needsEbl && !ebl) throw new FileDomainError("EBL_NOT_ENABLED", 409);
  const allowed = documentActions({
    status: doc.status,
    issuedByAtlas: doc.issuedByAtlas,
    canEdit: true,
    canIssue: true,
    ebl: ebl && { status: ebl.status },
  });
  // A surrendered eBL is why the void is refused: say so (D5).
  if (!allowed[action] && action === "void" && isEblClosed(ebl)) {
    throw new FileDomainError("EBL_RECORD_SURRENDERED", 409);
  }
  if (!allowed[action]) {
    throw new FileDomainError("DOCUMENT_STATUS_INVALID", 409);
  }
  return { file, doc, ebl };
}

/** SQLite refused the write because another transaction holds the database. */
function isBusy(err: unknown): boolean {
  const e = err as { message?: string; cause?: { message?: string } };
  return /SQLITE_BUSY|database is locked/i.test(
    `${e?.message} ${e?.cause?.message ?? ""}`,
  );
}

let commitQueue: Promise<unknown> = Promise.resolve();

/**
 * Runs one task at a time. The libsql driver is synchronous, so a second write
 * transaction in this process would block the event loop for the whole busy
 * timeout while the first one waits for it to resume.
 */
export function oneAtATime<T>(task: () => Promise<T>): Promise<T> {
  const next = commitQueue.then(task, task);
  commitQueue = next.catch(() => undefined);
  return next;
}

/**
 * Runs the writing transaction of an issue or amend. Null when it lost a race
 * (the body says so, or the database was busy) and must start again.
 */
async function commit<T>(
  body: (tx: DbTx) => Promise<T | null>,
): Promise<T | null> {
  try {
    return await oneAtATime(() => db.transaction(body));
  } catch (err: unknown) {
    if (isBusy(err) || err instanceof TransactionRollbackError) return null;
    // A registered document already carries the number the series gave.
    if (isUniqueViolation(err)) {
      throw new FileDomainError("DOCUMENT_NUMBER_TAKEN", 409);
    }
    throw err;
  }
}

/** True when another document of the file holds the number of this type. */
function isFileNumberViolation(err: unknown): boolean {
  const e = err as { message?: string; cause?: { message?: string } };
  return (
    isUniqueViolation(err) &&
    `${e?.message} ${e?.cause?.message ?? ""}`.includes(
      "transport_documents.file_id",
    )
  );
}

/** True when the document is still the one that was rendered. */
const unchanged = (a: TransportDocumentRow, b: TransportDocumentRow) =>
  JSON.stringify(a) === JSON.stringify(b);

/** Renders and seals one revision of a document. Writes nothing. */
async function renderRevision(
  caller: FileCaller,
  file: FileRow,
  doc: TransportDocumentRow,
  version: { number: string; revision: number; issuedAt: Date },
) {
  const parts = await loadRenderParts(db, doc);
  const { bytes, payload } = await renderDocumentPdf({
    doc,
    ...parts,
    ...version,
  });
  const [company] = await db
    .select({ name: companies.name })
    .from(companies)
    .where(eq(companies.id, file.companyId));
  const [user] = await db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.id, caller.userId));
  return {
    pdfId: `${TRANSPORT_PDF_ID_PREFIX}${randomUUID()}`,
    bytes,
    payload,
    seal: DocumentSignerService.buildSeal(bytes, {
      signedBy: caller.userId,
      signerTitle: company?.name ?? file.companyId,
    }),
    uploadedBy: user?.id ?? null,
    number: version.number,
  };
}

/** Inserts the `documents` row of a rendered revision. */
async function insertPdfRow(
  tx: DbTx,
  file: FileRow,
  doc: TransportDocumentRow,
  pdf: Awaited<ReturnType<typeof renderRevision>>,
): Promise<string | null> {
  const primary = await primaryShipmentId(tx, file);
  await tx.insert(documents).values({
    id: pdf.pdfId,
    shipmentId: primary,
    name: pdf.number,
    type: doc.documentType,
    documentReference: pdf.number,
    payloadData: {
      ...pdf.payload,
      renderType: renderTypeFor(doc.documentType),
    },
    url: `/api/files/${file.id}/documents/${doc.id}/pdf`,
    fileSize: pdf.bytes.length,
    uploadedBy: pdf.uploadedBy,
    ...pdf.seal,
  });
  return primary;
}

/** The file's primary shipment; null without a primary link. */
async function primaryShipmentId(
  tx: DbTx,
  file: FileRow,
): Promise<string | null> {
  const [primary] = await tx
    .select({ shipmentId: fileLinks.shipmentId })
    .from(fileLinks)
    .where(
      and(
        eq(fileLinks.fileId, file.id),
        eq(fileLinks.linkRole, "PRIMARY_SHIPMENT"),
      ),
    );
  return primary?.shipmentId ?? null;
}

/** An Atlas eBL is issued with an MLETR record, which needs a shipment. */
const issuesEbl = (doc: TransportDocumentRow) =>
  doc.issuedByAtlas && doc.releaseType === "EBL";

/** Payload of the document events. */
const eventPayload = (doc: TransportDocumentRow, number = doc.number) => ({
  documentId: doc.id,
  documentType: doc.documentType,
  number,
});

/** A house document is issued, and stays, with its leg range. */
function assertHouseRange(doc: TransportDocumentRow): void {
  if (doc.level === "HOUSE" && !(doc.fromLegId && doc.toLegId)) {
    throw new FileDomainError("DOCUMENT_RANGE_REQUIRED", 422);
  }
}

/**
 * Checks the document an amendment would leave, as a patch does: the values of
 * an issued document, and the right to edit the segment its range moves to.
 */
async function validateAmendment(
  tx: DbTx,
  file: FileRow,
  doc: TransportDocumentRow,
) {
  assertHouseRange(doc);
  await validateDocument(tx, file, doc, "ISSUED");
  const segment = await documentSegment(tx, file, doc);
  assertDocumentEditable(file, segment);
  return segment;
}

// ==== 2. ISSUE AND AMEND ====

/**
 * The number an issue of this draft would take now. Writes nothing.
 * DOCUMENT_STATUS_INVALID unless the caller may issue the document.
 */
export async function previewIssueNumber(
  caller: FileCaller,
  fileId: string,
  docId: string,
): Promise<{ number: string }> {
  const file = await loadFileForCaller(db, caller, fileId);
  const doc = await getDocumentView(db, file, caller, docId);
  if (doc.status !== "DRAFT" || !doc.actions.issue) {
    throw new FileDomainError("DOCUMENT_STATUS_INVALID", 409);
  }
  const { number } = await peekNextNumber(
    db,
    file.companyId,
    doc.documentType,
    new Date().getUTCFullYear(),
  );
  return { number };
}

/**
 * Issues a draft: takes the next number of its series and seals its PDF.
 * A number another air waybill already holds (AWB numbers are global), or a
 * registered document of the same file and type, is taken on its own and
 * skipped, so the series moves past it and keeps a gap; each skip uses one of
 * the attempts.
 * @param opts.now - Issue time; its UTC year picks the series.
 */
export async function issueDocument(
  caller: FileCaller,
  fileId: string,
  docId: string,
  opts: { now?: Date } = {},
): Promise<TransportDocumentView> {
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
    const { file, doc } = await loadForAction(
      db,
      caller,
      fileId,
      docId,
      "issue",
    );
    assertHouseRange(doc);
    await validateDocument(db, file, doc, "ISSUED");
    if (issuesEbl(doc) && !(await primaryShipmentId(db, file))) {
      throw new FileDomainError("EBL_REQUIRES_PRIMARY_SHIPMENT", 422);
    }
    const now = opts.now ?? new Date();
    const year = now.getUTCFullYear();
    const { number, seq } = await peekNextNumber(
      db,
      file.companyId,
      doc.documentType,
      year,
    );
    const pdf = await renderRevision(caller, file, doc, {
      number,
      revision: 0,
      issuedAt: now,
    });

    let numberHeld = false;
    const committed = await commit(async (tx) => {
      const current = await loadForAction(tx, caller, fileId, docId, "issue");
      if (!unchanged(current.doc, doc)) return null;
      const taken = await takeNumber(
        tx,
        file.companyId,
        doc.documentType,
        year,
        seq,
      );
      // Another issue took it, or the series prefix changed under the render.
      if (taken !== number) {
        if (taken !== null) throw new TransactionRollbackError();
        return null;
      }
      const primary = await insertPdfRow(tx, file, doc, pdf);
      if (issuesEbl(doc) && !primary) {
        throw new FileDomainError("EBL_REQUIRES_PRIMARY_SHIPMENT", 422);
      }
      await tx
        .update(transportDocuments)
        .set({
          status: "ISSUED",
          number,
          issuedAt: now,
          pdfDocumentId: pdf.pdfId,
          updatedAt: new Date(),
        })
        .where(eq(transportDocuments.id, doc.id))
        .catch((err: unknown) => {
          if (!isFileNumberViolation(err)) throw err;
          numberHeld = true;
          throw new TransactionRollbackError();
        });
      const issued = await loadDocument(tx, file.id, doc.id);
      await recordDocumentMilestone(
        tx,
        caller,
        file,
        issued,
        "DOCUMENT_ISSUED",
        now,
        "SYSTEM",
      );
      if (doc.documentType === "HAWB" || doc.documentType === "MAWB") {
        await ensureAirwayBill(tx, caller, file, issued);
      }
      if (issuesEbl(doc) && primary) {
        await createEblForIssue(tx, caller, file, issued, pdf.pdfId, primary);
      }
      await publishFileEvent(
        tx,
        caller,
        "file.document_issued",
        file,
        eventPayload(issued),
      );
      return pdf.pdfId;
    }).catch((err: unknown) => {
      if (
        !(err instanceof FileDomainError) ||
        err.code !== "AWB_NUMBER_TAKEN"
      ) {
        throw err;
      }
      numberHeld = true;
      return null;
    });

    if (committed) {
      cacheDocumentPdf(committed, pdf.bytes);
      return getDocumentView(db, file, caller, doc.id);
    }
    // The rollback gave the number back: take it alone, or every retry gets it.
    if (numberHeld) {
      await commit((tx) =>
        takeNumber(tx, file.companyId, doc.documentType, year, seq),
      );
    }
  }
  throw new FileDomainError("DOCUMENT_NUMBER_CONFLICT", 409);
}

/**
 * Applies the changes to an Atlas-issued document and seals it as the next
 * revision. The number is kept, and so is the previous PDF row. The changes and
 * the revision are written together, or not at all.
 */
export async function amendDocument(
  caller: FileCaller,
  fileId: string,
  docId: string,
  body: AmendDocumentBody = {},
): Promise<TransportDocumentView> {
  const { forceCapacity, capacityReason, ...fields } = body;
  const changes = Object.fromEntries(
    Object.entries(fields).filter(([, value]) => value !== undefined),
  ) as typeof fields;
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
    const { file, doc } = await loadForAction(
      db,
      caller,
      fileId,
      docId,
      "amend",
    );
    // ISSUED documents always have both (CHECK and the issue above).
    if (!doc.number || !doc.issuedAt) {
      throw new FileDomainError("DOCUMENT_STATUS_INVALID", 409);
    }
    assertEblAmendable(doc, changes);
    const revision = doc.revision + 1;
    const merged = { ...doc, ...changes };
    await validateAmendment(db, file, merged);
    const pdf = await renderRevision(caller, file, merged, {
      number: doc.number,
      revision,
      issuedAt: doc.issuedAt,
    });

    const committed = await commit(async (tx) => {
      const current = await loadForAction(tx, caller, fileId, docId, "amend");
      if (!unchanged(current.doc, doc)) return null;
      const segment = await validateAmendment(tx, file, merged);
      const now = new Date();
      // A refused overload writes no PDF row and no revision.
      await withCargoChange(
        tx,
        caller,
        doc.id,
        { checkCapacity: true, force: { forceCapacity, capacityReason } },
        async () => {
          await insertPdfRow(tx, file, doc, pdf);
          await moveEblToRevision(tx, doc, pdf.pdfId);
          await tx
            .update(transportDocuments)
            .set({
              ...changes,
              revision,
              pdfDocumentId: pdf.pdfId,
              updatedAt: now,
            })
            .where(eq(transportDocuments.id, doc.id));
        },
      );
      // A moved range takes the document's milestones with it.
      if (merged.fromLegId !== doc.fromLegId) {
        await moveDocumentMilestones(tx, file.id, doc.id, segment.id, now);
      }
      await publishFileEvent(tx, caller, "file.document_amended", file, {
        ...eventPayload(doc),
        revision,
      });
      return pdf.pdfId;
    });

    if (committed) {
      cacheDocumentPdf(committed, pdf.bytes);
      return getDocumentView(db, file, caller, doc.id);
    }
  }
  throw new FileDomainError("DOCUMENT_STATUS_INVALID", 409);
}

// ==== 3. RELEASE AND VOID ====

/** Releases an issued document; without a date, as of now. */
export async function releaseDocument(
  caller: FileCaller,
  fileId: string,
  docId: string,
  body: ReleaseDocumentBody,
): Promise<TransportDocumentView> {
  return db.transaction(async (tx) => {
    const { file, doc } = await loadForAction(
      tx,
      caller,
      fileId,
      docId,
      "release",
    );
    const releasedAt = body.releasedAt ?? new Date();
    await tx
      .update(transportDocuments)
      .set({ status: "RELEASED", releasedAt, updatedAt: new Date() })
      .where(eq(transportDocuments.id, doc.id));
    await recordDocumentMilestone(
      tx,
      caller,
      file,
      doc,
      "DOCUMENT_RELEASED",
      releasedAt,
      body.releasedAt ? "MANUAL" : "SYSTEM",
    );
    await publishFileEvent(
      tx,
      caller,
      "file.document_released",
      file,
      eventPayload(doc),
    );
    return getDocumentView(tx, file, caller, doc.id);
  });
}

/** Voids a document. Its number stays used and its milestones stay. */
export async function voidDocument(
  caller: FileCaller,
  fileId: string,
  docId: string,
  body: VoidDocumentBody,
): Promise<TransportDocumentView> {
  return db.transaction(async (tx) => {
    const { file, doc } = await loadForAction(
      tx,
      caller,
      fileId,
      docId,
      "void",
    );
    const reason = body.reason.trim();
    if (!reason) throw new FileDomainError("VOID_REASON_REQUIRED", 422);
    await voidEblForDocument(tx, caller, file, doc, reason);
    const now = new Date();
    // The member falls back to its own figures; a void is never blocked.
    await withCargoChange(
      tx,
      caller,
      doc.id,
      { checkCapacity: false },
      async () => {
        await tx
          .update(transportDocuments)
          .set({
            status: "VOID",
            voidedAt: now,
            voidReason: reason,
            updatedAt: now,
          })
          .where(eq(transportDocuments.id, doc.id));
      },
    );
    await publishFileEvent(tx, caller, "file.document_voided", file, {
      ...eventPayload(doc),
      reason,
    });
    return getDocumentView(tx, file, caller, doc.id);
  });
}
