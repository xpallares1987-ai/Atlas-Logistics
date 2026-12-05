/**
 * @file documents.ts
 * @description Versioned operational documents with SHA-256 integrity and approval workflows.
 * @module scm/contexts/trade-consolidation/documents
 * @see docs/architecture/README.md
 */

import crypto from "crypto";
import { v4 as uuidv4 } from "uuid";
import { eq, desc } from "drizzle-orm";
import { db } from "../../../db/index.js";
import { scmDocuments } from "../../../db/schema/scm_foundation.js";
import {
  SecurityActorContext,
  DEFAULT_OPERATOR_ACTOR,
  assertInvariant,
} from "../../kernel/primitives.js";
import { outboxBus } from "../../kernel/outbox-bus.js";

// ==== 1. DOCUMENT MANAGEMENT TYPES ====

export interface DocumentVersionEntry {
  versionId: string;
  versionNumber: number;
  storageObjectKey: string;
  fileName: string;
  mimeType: string;
  byteSize: number;
  sha256Hash: string;
  changeNotes: string;
  createdBy: string;
  createdAt: string;
}

export interface DocumentApprovalEntry {
  approvalId: string;
  versionNumber: number;
  reviewerRole: string;
  reviewerUserId: string;
  decision: "APPROVED" | "REJECTED";
  comments: string;
  decidedAt: string;
}

export interface DocumentReadModel {
  documentId: string;
  shipmentId: string;
  ownerEntityType: string;
  ownerEntityId: string;
  documentType: string;
  documentReference: string;
  title: string;
  requiresApproval: boolean;
  currentVersionNo: number;
  lifecycleState:
    | "DRAFT"
    | "GENERATED"
    | "UNDER_REVIEW"
    | "APPROVED"
    | "REJECTED"
    | "ISSUED"
    | "SUPERSEDED"
    | "ARCHIVED";
  latestSha256Hash: string;
  versions: DocumentVersionEntry[];
  approvals: DocumentApprovalEntry[];
  updatedAt: string;
}

// ==== 2. ROW MAPPER ====

function mapDocumentRow(
  row: typeof scmDocuments.$inferSelect,
): DocumentReadModel {
  const versions: DocumentVersionEntry[] = JSON.parse(row.versionsJson || "[]");
  const approvals: DocumentApprovalEntry[] = JSON.parse(
    row.approvalsJson || "[]",
  );
  const latestVer = versions[versions.length - 1];

  return {
    documentId: row.id,
    shipmentId: row.shipmentId,
    ownerEntityType: row.ownerEntityType,
    ownerEntityId: row.ownerEntityId,
    documentType: row.documentType,
    documentReference: row.documentReference,
    title: row.title,
    requiresApproval: Boolean(row.requiresApproval),
    currentVersionNo: row.currentVersionNo,
    lifecycleState: row.lifecycleState as DocumentReadModel["lifecycleState"],
    latestSha256Hash: latestVer?.sha256Hash || "",
    versions,
    approvals,
    updatedAt: row.updatedAt.toISOString(),
  };
}

// ==== 3. COMMANDS & QUERIES ====

/**
 * Generates or uploads a new immutable document version, enforcing post-issue review reset.
 */
export async function generateOrUploadDocumentVersion(
  input: {
    documentId?: string;
    shipmentId: string;
    ownerEntityType?: string;
    ownerEntityId?: string;
    documentType: string;
    documentReference: string;
    title: string;
    requiresApproval?: boolean;
    fileName?: string;
    contentPayload?: string;
    changeNotes?: string;
  },
  actor: SecurityActorContext = DEFAULT_OPERATOR_ACTOR,
): Promise<DocumentReadModel> {
  const now = new Date();
  const rawContent =
    input.contentPayload ||
    `${input.documentType}:${input.documentReference}:${input.shipmentId}:${now.toISOString()}`;
  const sha256Hash = crypto
    .createHash("sha256")
    .update(rawContent)
    .digest("hex");

  if (input.documentId) {
    const existingRows = await db
      .select()
      .from(scmDocuments)
      .where(eq(scmDocuments.id, input.documentId))
      .limit(1);

    assertInvariant(
      existingRows.length > 0,
      "document_mgmt",
      "DOCUMENT_NOT_FOUND",
      `Document '${input.documentId}' not found`,
    );

    const doc = existingRows[0];
    const versions: DocumentVersionEntry[] = JSON.parse(
      doc.versionsJson || "[]",
    );
    const nextVersionNo = doc.currentVersionNo + 1;

    const newVersionEntry: DocumentVersionEntry = {
      versionId: `dver_${uuidv4()}`,
      versionNumber: nextVersionNo,
      storageObjectKey: `s3://atlas-scm-docs/${doc.shipmentId}/${doc.documentType}/v${nextVersionNo}_${input.fileName || `${doc.documentReference}.pdf`}`,
      fileName:
        input.fileName || `${doc.documentReference}_v${nextVersionNo}.pdf`,
      mimeType: "application/pdf",
      byteSize: Buffer.byteLength(rawContent, "utf8") + 4096,
      sha256Hash,
      changeNotes:
        input.changeNotes ||
        (doc.lifecycleState === "ISSUED"
          ? `Manifest Corrector / Amendment sobre versión emitida v${doc.currentVersionNo}`
          : `Nueva versión documental v${nextVersionNo}`),
      createdBy: actor.userId,
      createdAt: now.toISOString(),
    };

    versions.push(newVersionEntry);

    // Post-Issue Immutability Invariant: uploading an amendment after ISSUED resets lifecycleState to UNDER_REVIEW for v+1
    const nextLifecycleState = doc.requiresApproval
      ? "UNDER_REVIEW"
      : "GENERATED";

    await db
      .update(scmDocuments)
      .set({
        currentVersionNo: nextVersionNo,
        lifecycleState: nextLifecycleState,
        versionsJson: JSON.stringify(versions),
        version: doc.version + 1,
        updatedAt: now,
      })
      .where(eq(scmDocuments.id, doc.id));

    const updated = (
      await db
        .select()
        .from(scmDocuments)
        .where(eq(scmDocuments.id, doc.id))
        .limit(1)
    )[0];
    const model = mapDocumentRow(updated);

    await outboxBus.enqueueEvents([
      {
        eventId: `evt_${uuidv4()}`,
        eventType: "document_mgmt.DocumentGenerated.v1",
        schemaVersion: 1,
        producerContext: "document_mgmt",
        aggregateType: "Document",
        aggregateId: doc.id,
        aggregateVersion: doc.version + 1,
        correlationId: `corr_${uuidv4()}`,
        causationId: `cmd_upload_document_version`,
        actor,
        occurredAt: now.toISOString(),
        payload: model,
      },
    ]);

    await outboxBus.relayPendingEvents();
    return model;
  }

  // Create new Document at version 1
  const docId = `doc_${uuidv4()}`;
  const requiresApproval = input.requiresApproval ?? true;
  const v1Entry: DocumentVersionEntry = {
    versionId: `dver_${uuidv4()}`,
    versionNumber: 1,
    storageObjectKey: `s3://atlas-scm-docs/${input.shipmentId}/${input.documentType}/v1_${input.fileName || `${input.documentReference}.pdf`}`,
    fileName: input.fileName || `${input.documentReference}_v1.pdf`,
    mimeType: "application/pdf",
    byteSize: Buffer.byteLength(rawContent, "utf8") + 4096,
    sha256Hash,
    changeNotes: input.changeNotes || "Generación inicial v1",
    createdBy: actor.userId,
    createdAt: now.toISOString(),
  };

  await db.insert(scmDocuments).values({
    id: docId,
    shipmentId: input.shipmentId,
    ownerEntityType: input.ownerEntityType || "SHIPMENT",
    ownerEntityId: input.ownerEntityId || input.shipmentId,
    documentType: input.documentType,
    documentReference: input.documentReference,
    title: input.title,
    requiresApproval,
    currentVersionNo: 1,
    lifecycleState: requiresApproval ? "UNDER_REVIEW" : "GENERATED",
    versionsJson: JSON.stringify([v1Entry]),
    approvalsJson: "[]",
    organizationId: actor.organizationId,
    branchId: actor.branchId,
    version: 1,
    createdAt: now,
    updatedAt: now,
  });

  const created = (
    await db
      .select()
      .from(scmDocuments)
      .where(eq(scmDocuments.id, docId))
      .limit(1)
  )[0];
  const model = mapDocumentRow(created);

  await outboxBus.enqueueEvents([
    {
      eventId: `evt_${uuidv4()}`,
      eventType: "document_mgmt.DocumentGenerated.v1",
      schemaVersion: 1,
      producerContext: "document_mgmt",
      aggregateType: "Document",
      aggregateId: docId,
      aggregateVersion: 1,
      correlationId: `corr_${uuidv4()}`,
      causationId: `cmd_generate_document`,
      actor,
      occurredAt: now.toISOString(),
      payload: model,
    },
  ]);

  await outboxBus.relayPendingEvents();
  return model;
}

/**
 * Records an APPROVED or REJECTED review decision against the current document version.
 */
export async function reviewAndApproveDocument(
  input: {
    documentId: string;
    decision: "APPROVED" | "REJECTED";
    comments?: string;
  },
  actor: SecurityActorContext = DEFAULT_OPERATOR_ACTOR,
): Promise<DocumentReadModel> {
  const rows = await db
    .select()
    .from(scmDocuments)
    .where(eq(scmDocuments.id, input.documentId))
    .limit(1);

  assertInvariant(
    rows.length > 0,
    "document_mgmt",
    "DOCUMENT_NOT_FOUND",
    `Document '${input.documentId}' not found`,
  );

  const doc = rows[0];
  const approvals: DocumentApprovalEntry[] = JSON.parse(
    doc.approvalsJson || "[]",
  );
  const now = new Date();

  approvals.push({
    approvalId: `dappr_${uuidv4()}`,
    versionNumber: doc.currentVersionNo,
    reviewerRole: actor.roles[0] || "OPERATIONS_SUPERVISOR",
    reviewerUserId: actor.userId,
    decision: input.decision,
    comments:
      input.comments ||
      `Revisión documental de versión v${doc.currentVersionNo}: ${input.decision}`,
    decidedAt: now.toISOString(),
  });

  const nextState = input.decision === "APPROVED" ? "APPROVED" : "REJECTED";

  await db
    .update(scmDocuments)
    .set({
      lifecycleState: nextState,
      approvalsJson: JSON.stringify(approvals),
      version: doc.version + 1,
      updatedAt: now,
    })
    .where(eq(scmDocuments.id, doc.id));

  const updated = (
    await db
      .select()
      .from(scmDocuments)
      .where(eq(scmDocuments.id, doc.id))
      .limit(1)
  )[0];
  const model = mapDocumentRow(updated);

  await outboxBus.enqueueEvents([
    {
      eventId: `evt_${uuidv4()}`,
      eventType: "document_mgmt.DocumentApproved.v1",
      schemaVersion: 1,
      producerContext: "document_mgmt",
      aggregateType: "Document",
      aggregateId: doc.id,
      aggregateVersion: doc.version + 1,
      correlationId: `corr_${uuidv4()}`,
      causationId: `cmd_approve_document`,
      actor,
      occurredAt: now.toISOString(),
      payload: model,
    },
  ]);

  await outboxBus.relayPendingEvents();
  return model;
}

/**
 * Transitions an approved (or approval-exempt) document into ISSUED state.
 */
export async function issueDocument(
  documentId: string,
  actor: SecurityActorContext = DEFAULT_OPERATOR_ACTOR,
): Promise<DocumentReadModel> {
  const rows = await db
    .select()
    .from(scmDocuments)
    .where(eq(scmDocuments.id, documentId))
    .limit(1);

  assertInvariant(
    rows.length > 0,
    "document_mgmt",
    "DOCUMENT_NOT_FOUND",
    `Document '${documentId}' not found`,
  );

  const doc = rows[0];
  const approvals: DocumentApprovalEntry[] = JSON.parse(
    doc.approvalsJson || "[]",
  );

  if (doc.requiresApproval) {
    const approvedForCurrentVersion = approvals.some(
      (a) =>
        a.versionNumber === doc.currentVersionNo && a.decision === "APPROVED",
    );

    assertInvariant(
      approvedForCurrentVersion,
      "document_mgmt",
      "DOCUMENT_ISSUE_REQUIRES_APPROVAL",
      `Document '${doc.documentReference}' (v${doc.currentVersionNo}) requires an APPROVED review for version v${doc.currentVersionNo} before transitioning to ISSUED`,
    );
  }

  const now = new Date();
  await db
    .update(scmDocuments)
    .set({
      lifecycleState: "ISSUED",
      version: doc.version + 1,
      updatedAt: now,
    })
    .where(eq(scmDocuments.id, doc.id));

  const updated = (
    await db
      .select()
      .from(scmDocuments)
      .where(eq(scmDocuments.id, doc.id))
      .limit(1)
  )[0];
  const model = mapDocumentRow(updated);

  await outboxBus.enqueueEvents([
    {
      eventId: `evt_${uuidv4()}`,
      eventType: "document_mgmt.DocumentIssued.v1",
      schemaVersion: 1,
      producerContext: "document_mgmt",
      aggregateType: "Document",
      aggregateId: doc.id,
      aggregateVersion: doc.version + 1,
      correlationId: `corr_${uuidv4()}`,
      causationId: `cmd_issue_document`,
      actor,
      occurredAt: now.toISOString(),
      payload: model,
    },
  ]);

  await outboxBus.relayPendingEvents();
  return model;
}

/**
 * Lists all versioned documents belonging to a shipment.
 */
export async function getDocumentsForShipment(
  shipmentId: string,
): Promise<DocumentReadModel[]> {
  const rows = await db
    .select()
    .from(scmDocuments)
    .where(eq(scmDocuments.shipmentId, shipmentId))
    .orderBy(desc(scmDocuments.updatedAt));
  return rows.map(mapDocumentRow);
}
