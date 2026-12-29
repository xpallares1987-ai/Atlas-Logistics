/**
 * @file transport-documents.service.ts
 * @description Transport documents of a shipment file (ADR 0092): register a
 * third-party document, draft one Atlas will issue, patch it, and build the
 * read model. Also hosts the helpers the lifecycle service shares: validation,
 * the document's segment and editing rule, and its milestones.
 * @module @atlas/modules/shipment-files/transport-documents
 * @see docs/adr/0092-file-legs-documents-consolidations.md
 * @see docs/superpowers/specs/2026-12-21-shipment-file-legs-documents-consolidations-design.md
 */
import { randomUUID } from "node:crypto";
import { and, asc, count, eq, inArray } from "drizzle-orm";
import { db } from "../../db/index.js";
import {
  addresses,
  fileLegs,
  fileMilestoneCorrections,
  fileMilestones,
  filePhaseSegments,
  transportDocuments,
  type TransportDocumentRow,
} from "../../db/schema/index.js";
import { DOCUMENT_ALLOWED_CODES } from "../../scm/engines/file-milestone-templates.js";
import { trustRankFor } from "../../scm/engines/file-status.engine.js";
import {
  TRANSPORT_DOCUMENT_LEVELS,
  TRANSPORT_SEGMENT_CODES,
  type TransportDocumentStatus,
  type TransportSegmentCode,
} from "../../scm/engines/shipment-file.vocabulary.js";
import {
  canIssueOnRole,
  documentActions,
  documentModeMatches,
  documentOwnerSide,
  legRange,
  levelAllowsType,
  modesForPrimaryMode,
  releaseTypeError,
  type DocumentActions,
} from "../../scm/engines/transport-documents.engine.js";
import { isUniqueViolation, type DbTx } from "./file-backfill.service.js";
import { withCargoChange } from "../consolidations/cargo-change.service.js";
import {
  canEditSegment,
  loadAddressLabels,
  placeLabel,
} from "./file-legs.service.js";
import { linkTargetPredicate } from "./file-link-ownership.js";
import {
  loadEblSummaries,
  type EblSummary,
} from "./transport-document-ebl.service.js";
import {
  loadWritableFile,
  milestoneFlags,
  publishFileEvent,
  writeMilestone,
  type FileRow,
  type SegmentRow,
} from "./file-milestones.service.js";
import type { MilestoneView } from "./shipment-files.service.js";
import {
  FileDomainError,
  type CreateDocumentBody,
  type FileCaller,
  type PatchDocumentBody,
} from "./shipment-files.schemas.js";
import {
  ensureAirwayBill,
  renameAirwayBill,
} from "./transport-document-awb.js";

// ==== 1. TYPES ====

/** A document of the read model, with rights, milestones and party labels. */
export type TransportDocumentView = TransportDocumentRow & {
  canEdit: boolean;
  canIssue: boolean;
  actions: DocumentActions;
  /** Segment of `from_leg`, or MAIN_CARRIAGE without a range. */
  segmentCode: TransportSegmentCode;
  milestones: MilestoneView[];
  /** `"<name>, <city>"`; null when unset or the address is gone. */
  issuerLabel: string | null;
  shipperLabel: string | null;
  consigneeLabel: string | null;
  notifyLabel: string | null;
  /** The MLETR record of an eBL document; null for every other document. */
  ebl: EblSummary | null;
};

/** The columns {@link validateDocument} checks; a stored row is one. */
export type DocumentValues = Pick<
  TransportDocumentRow,
  | "level"
  | "documentType"
  | "issuedByAtlas"
  | "releaseType"
  | "fromLegId"
  | "toLegId"
  | "roadConsignmentId"
  | "airwayBillId"
  | "issuerAddressId"
  | "shipperAddressId"
  | "consigneeAddressId"
  | "notifyAddressId"
> & {
  /**
   * The caller, only when this write changes `airwayBillId`: a stored link is
   * not re-authorized when someone else edits the document.
   */
  airwayBillChangedBy?: FileCaller;
};

type DocumentMilestoneCode = "DOCUMENT_ISSUED" | "DOCUMENT_RELEASED";

// ==== 2. SHARED HELPERS ====

/** A document of the file; a missing or foreign one is NOT_FOUND. */
export async function loadDocument(
  tx: DbTx,
  fileId: string,
  docId: string,
): Promise<TransportDocumentRow> {
  const [doc] = await tx
    .select()
    .from(transportDocuments)
    .where(
      and(
        eq(transportDocuments.id, docId),
        eq(transportDocuments.fileId, fileId),
      ),
    );
  if (!doc) throw new FileDomainError("NOT_FOUND", 404);
  return doc;
}

/** The segment of the document's `from_leg`, or MAIN_CARRIAGE without one. */
export async function documentSegment(
  tx: DbTx,
  file: FileRow,
  doc: Pick<TransportDocumentRow, "fromLegId">,
): Promise<SegmentRow> {
  let segmentId: string | undefined;
  if (doc.fromLegId) {
    const [leg] = await tx
      .select({ segmentId: fileLegs.segmentId })
      .from(fileLegs)
      .where(and(eq(fileLegs.id, doc.fromLegId), eq(fileLegs.fileId, file.id)));
    if (!leg) throw new FileDomainError("DOCUMENT_RANGE_INVALID", 422);
    segmentId = leg.segmentId;
  }
  const [segment] = await tx
    .select()
    .from(filePhaseSegments)
    .where(
      and(
        eq(filePhaseSegments.fileId, file.id),
        segmentId
          ? eq(filePhaseSegments.id, segmentId)
          : eq(filePhaseSegments.segmentCode, "MAIN_CARRIAGE"),
      ),
    );
  if (!segment) throw new FileDomainError("NOT_FOUND", 404);
  return segment;
}

/** 403 FILE_SEGMENT_NOT_OWNED unless the caller may edit in this segment. */
export function assertDocumentEditable(
  file: FileRow,
  segment: SegmentRow,
): void {
  if (!canEditSegment(file, segment)) {
    throw new FileDomainError("FILE_SEGMENT_NOT_OWNED", 403);
  }
}

/** Every party address must exist (the shared, untenanted partner registry). */
async function assertPartyAddresses(tx: DbTx, v: DocumentValues) {
  const ids = [
    ...new Set(
      [
        v.issuerAddressId,
        v.shipperAddressId,
        v.consigneeAddressId,
        v.notifyAddressId,
      ].filter((id): id is string => id !== null),
    ),
  ];
  if (ids.length === 0) return;
  const found = await tx
    .select({ id: addresses.id })
    .from(addresses)
    .where(inArray(addresses.id, ids));
  if (found.length !== ids.length) {
    throw new FileDomainError("ADDRESS_NOT_FOUND", 422);
  }
}

/** NOT_FOUND unless the file's company owns the target of this type. */
async function assertTargetExists(
  tx: DbTx,
  type: "ROAD_CONSIGNMENT" | "AIRWAY_BILL",
  id: string,
  file: FileRow,
): Promise<void> {
  // Only a super admin links an AWB to a document (the callers checked that),
  // so it is read with the super admin's view.
  const target = linkTargetPredicate(
    type,
    file.companyId,
    type === "AIRWAY_BILL",
  );
  const [row] = await tx
    .select({ id: target.idColumn })
    .from(target.table)
    .where(and(eq(target.idColumn, id), target.where));
  if (!row) throw new FileDomainError("NOT_FOUND", 404);
}

/**
 * Checks the values a document would have in `targetStatus`, in this order:
 * level/type, leg range, mode, release type, road consignment, air waybill and
 * party addresses.
 */
export async function validateDocument(
  tx: DbTx,
  file: FileRow,
  values: DocumentValues,
  targetStatus: TransportDocumentStatus,
): Promise<void> {
  const { documentType: type, fromLegId, toLegId } = values;
  if (!levelAllowsType(values.level, type)) {
    throw new FileDomainError("DOCUMENT_LEVEL_TYPE_MISMATCH", 422);
  }

  let modes = modesForPrimaryMode(file.primaryMode);
  if (fromLegId !== null || toLegId !== null) {
    const legs = await tx
      .select({
        id: fileLegs.id,
        sequence: fileLegs.sequence,
        mode: fileLegs.mode,
      })
      .from(fileLegs)
      .where(eq(fileLegs.fileId, file.id));
    const range =
      fromLegId && toLegId ? legRange(legs, fromLegId, toLegId) : null;
    if (!range) throw new FileDomainError("DOCUMENT_RANGE_INVALID", 422);
    modes = range.map((l) => l.mode);
  }
  if (!documentModeMatches(type, modes)) {
    throw new FileDomainError("DOCUMENT_MODE_MISMATCH", 422);
  }

  const releaseError = releaseTypeError({
    type,
    releaseType: values.releaseType,
    issuedByAtlas: values.issuedByAtlas,
    targetStatus,
  });
  if (releaseError) throw new FileDomainError(releaseError, 422);

  if (values.roadConsignmentId !== null) {
    if (type !== "CMR") throw new FileDomainError("NOT_FOUND", 404);
    await assertTargetExists(
      tx,
      "ROAD_CONSIGNMENT",
      values.roadConsignmentId,
      file,
    );
  }

  const changedBy = values.airwayBillChangedBy;
  const airType = type === "HAWB" || type === "MAWB";
  if (
    (changedBy && !changedBy.isSuperAdmin) ||
    (values.airwayBillId !== null && !airType)
  ) {
    throw new FileDomainError("LINK_TYPE_OPERATOR_ONLY", 403);
  }
  if (changedBy && values.airwayBillId !== null) {
    await assertTargetExists(tx, "AIRWAY_BILL", values.airwayBillId, file);
  }

  await assertPartyAddresses(tx, values);
}

/**
 * Writes the DOCUMENT milestone of this code, creating its row the first time.
 * The owner side follows the document level.
 */
export async function recordDocumentMilestone(
  tx: DbTx,
  caller: FileCaller,
  file: FileRow,
  doc: TransportDocumentRow,
  code: DocumentMilestoneCode,
  at: Date,
  source: "MANUAL" | "SYSTEM",
): Promise<void> {
  const segment = await documentSegment(tx, file, doc);
  const key = and(
    eq(fileMilestones.fileId, file.id),
    eq(fileMilestones.scopeType, "DOCUMENT"),
    eq(fileMilestones.scopeRefId, doc.id),
    eq(fileMilestones.code, code),
  );
  let [row] = await tx.select().from(fileMilestones).where(key);
  if (!row) {
    await tx.insert(fileMilestones).values({
      id: `fms_${randomUUID()}`,
      fileId: file.id,
      segmentId: segment.id,
      scopeType: "DOCUMENT",
      scopeRefId: doc.id,
      code,
      occurrence: 0,
      ownerSide: documentOwnerSide(doc.level),
      isDeadline: false,
      source: "SYSTEM",
      sourceTrustRank: trustRankFor({
        source: "SYSTEM",
        isCorrection: false,
        isOwner: false,
      }),
    });
    [row] = await tx.select().from(fileMilestones).where(key);
  }
  await writeMilestone(
    tx,
    caller,
    file,
    segment,
    row,
    { actualAt: at },
    { source },
  );
}

/** Moves the document's milestones to the segment its range now starts in. */
export async function moveDocumentMilestones(
  tx: DbTx,
  fileId: string,
  docId: string,
  segmentId: string,
  now: Date,
): Promise<void> {
  await tx
    .update(fileMilestones)
    .set({ segmentId, updatedAt: now })
    .where(
      and(
        eq(fileMilestones.fileId, fileId),
        eq(fileMilestones.scopeType, "DOCUMENT"),
        eq(fileMilestones.scopeRefId, docId),
      ),
    );
}

/**
 * A unique index refused the write: the air waybill already belongs to another
 * document, or the number is taken (per file, or per company when Atlas).
 */
function asNumberTaken(err: unknown): unknown {
  if (!isUniqueViolation(err)) return err;
  const cause = (err as { cause?: { message?: string } }).cause?.message;
  return new FileDomainError(
    `${(err as Error).message} ${cause}`.includes(
      "transport_documents.airway_bill_id",
    )
      ? "AWB_NUMBER_TAKEN"
      : "DOCUMENT_NUMBER_TAKEN",
    409,
  );
}

// ==== 3. READ ====

/** The file's documents, house first, then oldest first. */
export async function listDocumentsForFile(
  tx: DbTx,
  file: FileRow,
  _caller: FileCaller,
): Promise<TransportDocumentView[]> {
  const docs = await tx
    .select()
    .from(transportDocuments)
    .where(eq(transportDocuments.fileId, file.id))
    .orderBy(asc(transportDocuments.createdAt), asc(transportDocuments.id));
  if (docs.length === 0) return [];
  const segments = await tx
    .select()
    .from(filePhaseSegments)
    .where(eq(filePhaseSegments.fileId, file.id));
  const segmentById = new Map(segments.map((s) => [s.id, s]));
  const legs = await tx
    .select({ id: fileLegs.id, segmentId: fileLegs.segmentId })
    .from(fileLegs)
    .where(eq(fileLegs.fileId, file.id));
  const segmentOfLeg = new Map(legs.map((l) => [l.id, l.segmentId]));
  const milestoneRows = await tx
    .select()
    .from(fileMilestones)
    .where(
      and(
        eq(fileMilestones.fileId, file.id),
        eq(fileMilestones.scopeType, "DOCUMENT"),
      ),
    );
  const countRows = await tx
    .select({
      milestoneId: fileMilestoneCorrections.milestoneId,
      n: count(),
    })
    .from(fileMilestoneCorrections)
    .where(eq(fileMilestoneCorrections.fileId, file.id))
    .groupBy(fileMilestoneCorrections.milestoneId);
  const correctionCounts = new Map(countRows.map((r) => [r.milestoneId, r.n]));
  const labels = await loadAddressLabels(
    tx,
    docs.flatMap((d) => [
      d.issuerAddressId,
      d.shipperAddressId,
      d.consigneeAddressId,
      d.notifyAddressId,
    ]),
  );
  const eblByDoc = await loadEblSummaries(
    tx,
    docs.filter((d) => d.mletrRecordId).map((d) => d.id),
  );
  const codeOrder = (code: string) =>
    (DOCUMENT_ALLOWED_CODES as readonly string[]).indexOf(code);
  const levelOrder = (d: TransportDocumentRow) =>
    TRANSPORT_DOCUMENT_LEVELS.indexOf(d.level);

  // The sort is stable, so the creation order survives inside each level.
  return docs
    .sort((a, b) => levelOrder(a) - levelOrder(b))
    .map((doc): TransportDocumentView => {
      const segment = doc.fromLegId
        ? segmentById.get(segmentOfLeg.get(doc.fromLegId) ?? "")
        : segments.find((s) => s.segmentCode === "MAIN_CARRIAGE");
      const segmentCode = TRANSPORT_SEGMENT_CODES.find(
        (c) => c === segment?.segmentCode,
      );
      if (!segment || !segmentCode) {
        throw new FileDomainError("NOT_FOUND", 404);
      }
      const canEdit = canEditSegment(file, segment);
      const canIssue = canEdit && canIssueOnRole(file.userRole);
      const ebl = eblByDoc.get(doc.id) ?? null;
      return {
        ...doc,
        canEdit,
        canIssue,
        actions: documentActions({
          status: doc.status,
          issuedByAtlas: doc.issuedByAtlas,
          canEdit,
          canIssue,
          ebl: ebl && { status: ebl.status },
        }),
        segmentCode,
        milestones: milestoneRows
          .filter((m) => m.scopeRefId === doc.id)
          .sort((a, b) => codeOrder(a.code) - codeOrder(b.code))
          .map((m) => ({
            ...m,
            ...milestoneFlags(
              file,
              segmentById.get(m.segmentId ?? ""),
              m.ownerSide,
            ),
            correctionCount: correctionCounts.get(m.id) ?? 0,
          })),
        issuerLabel: placeLabel(labels, doc.issuerAddressId),
        shipperLabel: placeLabel(labels, doc.shipperAddressId),
        consigneeLabel: placeLabel(labels, doc.consigneeAddressId),
        notifyLabel: placeLabel(labels, doc.notifyAddressId),
        ebl,
      };
    });
}

/** One document of the read model; NOT_FOUND when it is not on the file. */
export async function getDocumentView(
  tx: DbTx,
  file: FileRow,
  caller: FileCaller,
  docId: string,
): Promise<TransportDocumentView> {
  const views = await listDocumentsForFile(tx, file, caller);
  const view = views.find((d) => d.id === docId);
  if (!view) throw new FileDomainError("NOT_FOUND", 404);
  return view;
}

// ==== 4. WRITES ====

/**
 * Registers a third-party document (`issuedByAtlas: false`, ISSUED, with its
 * number) or drafts one Atlas will issue (DRAFT, numbered at issue).
 * `opts.id` fixes the document id (demo seed only; no route passes it).
 */
export async function createDocument(
  caller: FileCaller,
  fileId: string,
  body: CreateDocumentBody,
  opts: { id?: string } = {},
): Promise<TransportDocumentView> {
  return db.transaction(async (tx) => {
    const file = await loadWritableFile(tx, caller, fileId);
    const { issuedAt, number, ...fields } = body;
    const draft = fields.issuedByAtlas;
    if (draft && number !== undefined) {
      throw new FileDomainError("DOCUMENT_NUMBER_NOT_ALLOWED", 422);
    }
    if (!draft && !number) {
      throw new FileDomainError("DOCUMENT_NUMBER_REQUIRED", 422);
    }
    if (draft && !canIssueOnRole(file.userRole)) {
      throw new FileDomainError("DOCUMENT_ISSUE_NOT_ALLOWED", 403);
    }

    const status: TransportDocumentStatus = draft ? "DRAFT" : "ISSUED";
    const values: DocumentValues = {
      level: fields.level,
      documentType: fields.documentType,
      issuedByAtlas: fields.issuedByAtlas,
      releaseType: fields.releaseType ?? null,
      fromLegId: fields.fromLegId ?? null,
      toLegId: fields.toLegId ?? null,
      roadConsignmentId: fields.roadConsignmentId ?? null,
      airwayBillId: fields.airwayBillId ?? null,
      issuerAddressId: fields.issuerAddressId ?? null,
      shipperAddressId: fields.shipperAddressId ?? null,
      consigneeAddressId: fields.consigneeAddressId ?? null,
      notifyAddressId: fields.notifyAddressId ?? null,
      airwayBillChangedBy:
        fields.airwayBillId === undefined ? undefined : caller,
    };
    await validateDocument(tx, file, values, status);
    assertDocumentEditable(file, await documentSegment(tx, file, values));

    const id = opts.id ?? `tdoc_${randomUUID()}`;
    const registeredAt = draft ? null : (issuedAt ?? new Date());
    try {
      await tx.insert(transportDocuments).values({
        ...fields,
        id,
        companyId: file.companyId,
        fileId: file.id,
        status,
        number: number ?? null,
        issuedAt: registeredAt,
      });
    } catch (err: unknown) {
      throw asNumberTaken(err);
    }

    if (registeredAt) {
      const doc = await loadDocument(tx, file.id, id);
      if (doc.documentType === "HAWB" || doc.documentType === "MAWB") {
        await ensureAirwayBill(tx, caller, file, doc);
      }
      await recordDocumentMilestone(
        tx,
        caller,
        file,
        doc,
        "DOCUMENT_ISSUED",
        registeredAt,
        "MANUAL",
      );
      await publishFileEvent(tx, caller, "file.document_registered", file, {
        documentId: id,
        level: doc.level,
        documentType: doc.documentType,
        number: doc.number,
      });
    }
    return getDocumentView(tx, file, caller, id);
  });
}

/**
 * Patches a draft, or an issued third-party document. The merged values are
 * re-validated for the current status, and a moved range needs both the old
 * and the new segment editable; the document's milestones follow it. The air
 * waybill of a registered HAWB or MAWB follows its number.
 */
export async function patchDocument(
  caller: FileCaller,
  fileId: string,
  docId: string,
  body: PatchDocumentBody,
): Promise<TransportDocumentView> {
  return db.transaction(async (tx) => {
    const file = await loadWritableFile(tx, caller, fileId);
    const doc = await loadDocument(tx, file.id, docId);
    const from = await documentSegment(tx, file, doc);
    assertDocumentEditable(file, from);
    const { edit } = documentActions({
      status: doc.status,
      issuedByAtlas: doc.issuedByAtlas,
      canEdit: true,
      canIssue: canIssueOnRole(file.userRole),
      ebl: null,
    });
    if (!edit) throw new FileDomainError("DOCUMENT_STATUS_INVALID", 409);

    const { issuedAt, forceCapacity, capacityReason, ...sent } = body;
    const draft = doc.status === "DRAFT";
    if (draft && sent.number != null) {
      throw new FileDomainError("DOCUMENT_NUMBER_NOT_ALLOWED", 422);
    }
    if (!draft && sent.number === null) {
      throw new FileDomainError("DOCUMENT_NUMBER_REQUIRED", 422);
    }

    const changes = Object.fromEntries(
      Object.entries(sent).filter(([, v]) => v !== undefined),
    ) as typeof sent;
    const merged = { ...doc, ...changes };
    await validateDocument(
      tx,
      file,
      {
        ...merged,
        airwayBillChangedBy:
          merged.airwayBillId === doc.airwayBillId ? undefined : caller,
      },
      doc.status,
    );
    const to = await documentSegment(tx, file, merged);
    assertDocumentEditable(file, to);

    // A draft has no issue date; on a registered one null keeps the current.
    const newIssuedAt = draft ? null : (issuedAt ?? null);
    const now = new Date();
    await withCargoChange(
      tx,
      caller,
      doc.id,
      { checkCapacity: true, force: { forceCapacity, capacityReason } },
      async () => {
        try {
          await tx
            .update(transportDocuments)
            .set({
              ...changes,
              ...(newIssuedAt ? { issuedAt: newIssuedAt } : {}),
              updatedAt: now,
            })
            .where(eq(transportDocuments.id, doc.id));
        } catch (err: unknown) {
          throw asNumberTaken(err);
        }
      },
    );

    const renumbered = merged.number !== doc.number;
    const relinked = merged.airwayBillId !== doc.airwayBillId;
    if (!doc.issuedByAtlas && (renumbered || relinked)) {
      if (merged.airwayBillId === null) {
        await ensureAirwayBill(
          tx,
          caller,
          file,
          await loadDocument(tx, file.id, doc.id),
        );
      } else if (!relinked && merged.number) {
        // A newly chosen air waybill keeps its own number.
        await renameAirwayBill(tx, merged.airwayBillId, merged.number);
      }
    }

    if (to.id !== from.id) {
      await moveDocumentMilestones(tx, file.id, doc.id, to.id, now);
    }
    if (newIssuedAt && newIssuedAt.getTime() !== doc.issuedAt?.getTime()) {
      await recordDocumentMilestone(
        tx,
        caller,
        file,
        await loadDocument(tx, file.id, doc.id),
        "DOCUMENT_ISSUED",
        newIssuedAt,
        "MANUAL",
      );
    }
    return getDocumentView(tx, file, caller, doc.id);
  });
}
