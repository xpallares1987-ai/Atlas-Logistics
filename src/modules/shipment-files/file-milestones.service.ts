/**
 * @file file-milestones.service.ts
 * @description Milestone writes for the shipment file (ADR 0091): add and patch
 * milestones with segment-ownership checks, source-trust arbitration, the
 * append-only estimate history, derived-status recompute and outbox events.
 * Also hosts the helpers shared with the file service (tenant-scoped load,
 * actor mapping, event publishing, status recompute).
 * @module @atlas/modules/shipment-files/file-milestones
 * @see docs/adr/0091-role-aware-door-to-door-shipment-file.md
 * @see docs/superpowers/specs/2026-12-17-shipment-file-design.md section 6.7
 * @see docs/superpowers/specs/2026-12-19-shipment-file-phase-2-design.md section 6.3
 * @see docs/adr/0092-file-legs-documents-consolidations.md
 */
import { randomUUID } from "node:crypto";
import { and, desc, eq } from "drizzle-orm";
import { db } from "../../db/index.js";
import {
  shipmentFiles,
  filePhaseSegments,
  fileMilestones,
  fileMilestoneEstimates,
  fileMilestoneCorrections,
  fileLegs,
  users,
} from "../../db/schema/index.js";
import type { FileMilestoneCorrectionRow } from "../../db/schema/index.js";
import {
  assertTenantAccess,
  TenantAccessDeniedError,
} from "../../lib/tenancy/tenancy-context.js";
import { outboxBus } from "../../scm/kernel/outbox-bus.js";
import { DEFAULT_OPERATOR_ACTOR } from "../../scm/kernel/primitives.js";
import type { SecurityActorContext } from "../../scm/kernel/primitives.js";
import { canEditMilestone } from "../../scm/engines/file-ownership.engine.js";
import {
  canOverwriteActual,
  deriveOpsStatus,
  trustRankFor,
} from "../../scm/engines/file-status.engine.js";
import {
  TRANSPORT_SEGMENT_CODES,
  type SegmentCode,
  type TransportSegmentCode,
} from "../../scm/engines/shipment-file.vocabulary.js";
import {
  defaultMilestoneShape,
  isMilestoneCodeAllowed,
  isOccurrenceAllowed,
} from "../../scm/engines/file-milestone-templates.js";
import { rollUpTarget } from "../../scm/engines/file-legs.engine.js";
import { isUniqueViolation, type DbTx } from "./file-backfill.service.js";
import {
  FileDomainError,
  type AddMilestoneBody,
  type FileCaller,
  type MilestoneSourceOpts,
  type PatchMilestoneBody,
} from "./shipment-files.schemas.js";

// ==== 1. TYPES ====

export type FileRow = typeof shipmentFiles.$inferSelect;
export type SegmentRow = typeof filePhaseSegments.$inferSelect;
export type MilestoneRow = typeof fileMilestones.$inferSelect;
export type EstimateRow = typeof fileMilestoneEstimates.$inferSelect;
/** A correction row with the author's email (null for a system write or a deleted user). */
export type CorrectionView = FileMilestoneCorrectionRow & {
  userEmail: string | null;
};

// ==== 2. SHARED HELPERS ====

/** Full security actor for outbox events: the default operator mapped to the caller. */
export function fileActor(caller: FileCaller): SecurityActorContext {
  return {
    ...DEFAULT_OPERATOR_ACTOR,
    userId: caller.userId,
    roles: [caller.role],
    organizationId: caller.companyId,
  };
}

/** Publishes a shipment-file outbox event inside the caller's transaction. */
export async function publishFileEvent(
  tx: DbTx,
  caller: FileCaller,
  eventType:
    | "file.created"
    | "file.ownership_changed"
    | "file.incoterms_changed"
    | "file.milestone_recorded"
    | "file.status_changed"
    | "file.link_added"
    | "file.link_removed"
    | "file.leg_added"
    | "file.leg_changed"
    | "file.leg_removed"
    | "file.document_registered"
    | "file.document_issued"
    | "file.document_amended"
    | "file.document_released"
    | "file.document_voided"
    | "file.ebl_issued"
    | "file.ebl_endorsed"
    | "file.ebl_surrendered"
    | "file.ebl_voided",
  file: Pick<FileRow, "id" | "companyId">,
  payload: Record<string, unknown>,
): Promise<void> {
  await outboxBus.publish(
    {
      eventType,
      producerContext: "shipment-files",
      aggregateType: "shipment_file",
      aggregateId: file.id,
      actor: fileActor(caller),
      payload: { ...payload, companyId: file.companyId, fileId: file.id },
    },
    tx,
  );
}

/** Throws NOT_FOUND (404) when the caller may not see a file of this company. */
export function assertFileAccess(file: FileRow, caller: FileCaller): void {
  try {
    assertTenantAccess(file.companyId, {
      organizationId: caller.companyId,
      userId: caller.userId,
      role: caller.role,
      isSuperAdmin: caller.isSuperAdmin,
    });
  } catch (err) {
    if (err instanceof TenantAccessDeniedError) {
      throw new FileDomainError("NOT_FOUND", 404);
    }
    throw err;
  }
}

/** Loads a file and enforces tenancy; a foreign or missing file is NOT_FOUND. */
export async function loadFileForCaller(
  tx: DbTx,
  caller: FileCaller,
  fileId: string,
): Promise<FileRow> {
  const [file] = await tx
    .select()
    .from(shipmentFiles)
    .where(eq(shipmentFiles.id, fileId));
  if (!file) throw new FileDomainError("NOT_FOUND", 404);
  assertFileAccess(file, caller);
  return file;
}

/** Loads a file for a write: also rejects a cancelled file. */
export async function loadWritableFile(
  tx: DbTx,
  caller: FileCaller,
  fileId: string,
): Promise<FileRow> {
  const file = await loadFileForCaller(tx, caller, fileId);
  if (file.cancelledAt) throw new FileDomainError("FILE_CANCELLED", 409);
  return file;
}

// ==== 3. STATUS RECOMPUTE ====

/**
 * Recomputes `ops_status` and `incoterm_delivered_at` from the file's
 * milestones, stores them, and emits `file.status_changed` only when the
 * derived status actually changed.
 * @returns The (possibly unchanged) derived status.
 */
export async function recomputeFileStatus(
  tx: DbTx,
  caller: FileCaller,
  fileId: string,
): Promise<FileRow["opsStatus"]> {
  const [file] = await tx
    .select()
    .from(shipmentFiles)
    .where(eq(shipmentFiles.id, fileId));
  if (!file) throw new FileDomainError("NOT_FOUND", 404);
  // LEG and DOCUMENT milestones never drive the file status (ADR 0092): legs
  // reach it only through the segment milestones they roll up into.
  const milestones = (
    await tx
      .select()
      .from(fileMilestones)
      .where(eq(fileMilestones.fileId, fileId))
  ).filter((m) => m.scopeType !== "LEG" && m.scopeType !== "DOCUMENT");

  const next = deriveOpsStatus(milestones, {
    cancelledAt: file.cancelledAt,
    hasEquipment: milestones.some((m) => m.code === "EMPTY_RETURNED"),
  });
  const delivered =
    milestones.find((m) => m.code === "DELIVERED_PER_INCOTERM" && m.actualAt)
      ?.actualAt ?? null;
  const deliveredChanged =
    (delivered?.getTime() ?? null) !==
    (file.incotermDeliveredAt?.getTime() ?? null);

  if (next === file.opsStatus && !deliveredChanged) return next;
  await tx
    .update(shipmentFiles)
    .set({
      opsStatus: next,
      incotermDeliveredAt: delivered,
      updatedAt: new Date(),
    })
    .where(eq(shipmentFiles.id, fileId));
  if (next !== file.opsStatus) {
    await publishFileEvent(tx, caller, "file.status_changed", file, {
      from: file.opsStatus,
      to: next,
    });
  }
  return next;
}

// ==== 4. MILESTONE WRITES ====

/**
 * Write options of `writeMilestone`. `trustRankOverride` is server-internal:
 * a consolidation propagates the rank its own source earned (ADR 0092 D3).
 * It is never part of `MilestoneSourceOptsSchema`, so no request can set it.
 */
export type WriteMilestoneOpts = MilestoneSourceOpts & {
  trustRankOverride?: number;
  /**
   * Skips the segment-ownership check. Only consolidation propagation sets
   * it: members passed the phase check when they joined (spec §6.6).
   */
  skipOwnershipCheck?: boolean;
};

function canEditRow(
  file: FileRow,
  segment: SegmentRow | undefined,
  ownerSide: MilestoneRow["ownerSide"],
): boolean {
  if (!segment) return false;
  return canEditMilestone({
    role: file.userRole,
    actingFor: file.actingFor,
    segmentOwnership: segment.ownership,
    segmentCode: segment.segmentCode,
    ownerSide,
  });
}

/** Server-computed UI affordances of one milestone (spec G4: the UI only mirrors them). */
export interface MilestoneFlags {
  /** The caller may plan, estimate, record and correct this milestone. */
  editable: boolean;
  /** The caller may only report an actual/estimate at counterparty trust (rank 10). */
  reportable: boolean;
}

/**
 * Mirrors the write rules of {@link writeMilestone} for the read model.
 * A cancelled file refuses every write (409 FILE_CANCELLED), so both flags are
 * false.
 * A milestone without a segment cannot be written at all.
 * @param file - The file row (role, principal, cancellation).
 * @param segment - The milestone's segment, when it has one.
 * @param ownerSide - The milestone's owner side.
 * @returns The `editable` / `reportable` flags.
 */
export function milestoneFlags(
  file: FileRow,
  segment: SegmentRow | undefined,
  ownerSide: MilestoneRow["ownerSide"],
): MilestoneFlags {
  if (file.cancelledAt || !segment) {
    return { editable: false, reportable: false };
  }
  const editable = canEditRow(file, segment, ownerSide);
  return { editable, reportable: !editable };
}

/**
 * Applies planned/estimated/actual writes to one milestone row. Rules:
 * - `plannedAt` needs an editable milestone (FILE_SEGMENT_NOT_OWNED);
 * - `correctionReason` needs `actualAt` and an editable milestone;
 * - `actualAt` is arbitrated by source trust rank (LOWER_TRUST_SOURCE);
 * - `actualAt: null` clears the actual; it is a correction (rank 100), so it
 *   needs a `correctionReason` (CORRECTION_REASON_REQUIRED) and an editable
 *   milestone, and the event carries the previous value and source (R18);
 * - `estimatedAt` always updates the value and appends to the history;
 *   `estimatedAt: null` clears the value without a history row (the history
 *   column is NOT NULL and append-only).
 *
 * Module-internal; used by the leg services (ADR 0092).
 */
export async function writeMilestone(
  tx: DbTx,
  caller: FileCaller,
  file: FileRow,
  segment: SegmentRow | undefined,
  row: MilestoneRow,
  body: PatchMilestoneBody,
  opts: WriteMilestoneOpts,
): Promise<MilestoneRow> {
  const canEdit =
    opts.skipOwnershipCheck === true ||
    canEditRow(file, segment, row.ownerSide);
  if (body.plannedAt !== undefined && !canEdit) {
    throw new FileDomainError("FILE_SEGMENT_NOT_OWNED", 403);
  }
  const reason = body.correctionReason?.trim();
  if (body.actualAt === null && !reason) {
    throw new FileDomainError("CORRECTION_REASON_REQUIRED", 422);
  }
  if (body.correctionReason !== undefined) {
    if (body.actualAt === undefined || !reason) {
      throw new FileDomainError("CORRECTION_REASON_REQUIRED", 422);
    }
    if (!canEdit) throw new FileDomainError("FILE_SEGMENT_NOT_OWNED", 403);
  }

  const source = opts.source ?? "MANUAL";
  const now = new Date();
  const updates: Partial<typeof fileMilestones.$inferInsert> = {
    updatedAt: now,
  };
  const recorded: Record<string, unknown> = {};

  if (body.plannedAt !== undefined) updates.plannedAt = body.plannedAt;

  if (body.actualAt !== undefined) {
    const incoming =
      opts.trustRankOverride ??
      trustRankFor({
        source,
        isCorrection: Boolean(reason),
        isOwner: canEdit,
      });
    const existing = row.actualAt ? row.sourceTrustRank : null;
    if (!canOverwriteActual(existing, incoming)) {
      throw new FileDomainError("LOWER_TRUST_SOURCE", 409);
    }
    updates.actualAt = body.actualAt;
    updates.source = source;
    updates.sourceCode = opts.sourceCode ?? null;
    updates.sourceTrustRank = incoming;
    recorded.actualAt = body.actualAt ? body.actualAt.toISOString() : null;
    if (body.actualAt === null) recorded.cleared = true;
    recorded.trustRank = incoming;
    if (row.actualAt) {
      recorded.previous = {
        actualAt: row.actualAt.toISOString(),
        source: row.source,
        trustRank: row.sourceTrustRank,
      };
    }
    if (reason) recorded.correctionReason = reason;
  }

  if (body.estimatedAt === null) {
    updates.estimatedAt = null;
    recorded.estimatedAt = null;
    recorded.estimateCleared = true;
  } else if (body.estimatedAt !== undefined) {
    updates.estimatedAt = body.estimatedAt;
    await tx.insert(fileMilestoneEstimates).values({
      id: `fmest_${randomUUID()}`,
      milestoneId: row.id,
      estimatedAt: body.estimatedAt,
      source,
      sourceCode: opts.sourceCode ?? null,
    });
    recorded.estimatedAt = body.estimatedAt.toISOString();
  }

  await tx
    .update(fileMilestones)
    .set(updates)
    .where(eq(fileMilestones.id, row.id));

  // History rows: only after every check passed, in the same transaction.
  const history = {
    milestoneId: row.id,
    fileId: file.id,
    reason: reason ?? null,
    userId: caller.isSystem ? null : caller.userId,
    createdAt: now,
  };
  if (
    body.plannedAt !== undefined &&
    row.plannedAt &&
    row.plannedAt.getTime() !== (body.plannedAt?.getTime() ?? null)
  ) {
    await tx.insert(fileMilestoneCorrections).values({
      ...history,
      id: `fmcor_${randomUUID()}`,
      field: "PLANNED",
      previousAt: row.plannedAt,
      newAt: body.plannedAt,
      // Source and trust describe the actual date only: PLANNED rows keep
      // them null so the audit trail never claims a change that did not occur.
      previousSource: null,
      previousTrustRank: null,
      newSource: null,
      newTrustRank: null,
    });
  }
  if (
    body.actualAt !== undefined &&
    row.actualAt &&
    row.actualAt.getTime() !== (body.actualAt?.getTime() ?? null)
  ) {
    await tx.insert(fileMilestoneCorrections).values({
      ...history,
      id: `fmcor_${randomUUID()}`,
      field: "ACTUAL",
      newSource: source,
      previousAt: row.actualAt,
      newAt: body.actualAt,
      previousSource: row.source,
      previousTrustRank: row.sourceTrustRank,
      newTrustRank: updates.sourceTrustRank ?? row.sourceTrustRank,
    });
  }

  if (Object.keys(recorded).length > 0) {
    await publishFileEvent(tx, caller, "file.milestone_recorded", file, {
      milestoneId: row.id,
      code: row.code,
      segmentCode: segment?.segmentCode ?? null,
      source,
      ...recorded,
    });
  }
  const [updated] = await tx
    .select()
    .from(fileMilestones)
    .where(eq(fileMilestones.id, row.id));
  return updated;
}

/** Loads a segment of the file, or undefined when the id is null or foreign. */
export async function segmentOf(
  tx: DbTx,
  fileId: string,
  segmentId: string | null,
): Promise<SegmentRow | undefined> {
  if (!segmentId) return undefined;
  const [segment] = await tx
    .select()
    .from(filePhaseSegments)
    .where(
      and(
        eq(filePhaseSegments.id, segmentId),
        eq(filePhaseSegments.fileId, fileId),
      ),
    );
  return segment;
}

/**
 * Adds a non-template milestone to a segment. The server decides what may be
 * created (spec G4): the code must belong to the segment (422
 * MILESTONE_CODE_NOT_IN_SEGMENT), `occurrence > 0` is only accepted for
 * repeatable codes up to a cap (422 MILESTONE_OCCURRENCE_NOT_ALLOWED), the
 * owner side and deadline flag come from the templates table, and phase 1
 * milestones are always SEGMENT-scoped. Editability is then checked against
 * the derived owner side.
 */
export async function addMilestone(
  caller: FileCaller,
  fileId: string,
  body: AddMilestoneBody,
  opts: MilestoneSourceOpts = {},
): Promise<{ milestone: MilestoneRow; opsStatus: FileRow["opsStatus"] }> {
  return db.transaction(async (tx) => {
    const file = await loadWritableFile(tx, caller, fileId);
    const segmentCode = body.segmentCode as SegmentCode;
    const [segment] = await tx
      .select()
      .from(filePhaseSegments)
      .where(
        and(
          eq(filePhaseSegments.fileId, fileId),
          eq(filePhaseSegments.segmentCode, segmentCode),
        ),
      );
    if (!segment) throw new FileDomainError("NOT_FOUND", 404);

    const shape = defaultMilestoneShape({
      segmentCode,
      code: body.code,
      arranges: segment.arranges,
      rule: file.incotermRule,
      fcaOnboardBlRequested: file.fcaOnboardBlRequested,
    });
    const allowed = isMilestoneCodeAllowed({
      segmentCode,
      code: body.code,
      rule: file.incotermRule,
      namedPlaceIsSellerPremises: file.namedPlaceIsSellerPremises,
    });
    if (!shape || !allowed) {
      throw new FileDomainError("MILESTONE_CODE_NOT_IN_SEGMENT", 422);
    }
    const occurrence = body.occurrence ?? 0;
    if (!isOccurrenceAllowed(body.code, occurrence)) {
      throw new FileDomainError("MILESTONE_OCCURRENCE_NOT_ALLOWED", 422);
    }
    if (!canEditRow(file, segment, shape.ownerSide)) {
      throw new FileDomainError("FILE_SEGMENT_NOT_OWNED", 403);
    }

    const [duplicate] = await tx
      .select({ id: fileMilestones.id })
      .from(fileMilestones)
      .where(
        and(
          eq(fileMilestones.fileId, fileId),
          eq(fileMilestones.scopeType, "SEGMENT"),
          eq(fileMilestones.scopeRefId, ""),
          eq(fileMilestones.code, body.code),
          eq(fileMilestones.occurrence, occurrence),
        ),
      );
    if (duplicate) throw new FileDomainError("MILESTONE_ALREADY_EXISTS", 409);

    const id = `fms_${randomUUID()}`;
    try {
      await tx.insert(fileMilestones).values({
        id,
        fileId,
        segmentId: segment.id,
        scopeType: "SEGMENT",
        scopeRefId: "",
        code: body.code,
        occurrence,
        ownerSide: shape.ownerSide,
        isDeadline: shape.isDeadline,
        source: "MANUAL",
        sourceTrustRank: 60,
      });
    } catch (err: unknown) {
      // A concurrent add of the same key won the race past the pre-check.
      if (isUniqueViolation(err)) {
        throw new FileDomainError("MILESTONE_ALREADY_EXISTS", 409);
      }
      throw err;
    }
    const [row] = await tx
      .select()
      .from(fileMilestones)
      .where(eq(fileMilestones.id, id));
    const milestone = await writeMilestone(
      tx,
      caller,
      file,
      segment,
      row,
      {
        plannedAt: body.plannedAt,
        estimatedAt: body.estimatedAt,
        actualAt: body.actualAt,
      },
      opts,
    );
    const opsStatus = await recomputeFileStatus(tx, caller, fileId);
    return { milestone, opsStatus };
  });
}

/** Patches planned/estimated/actual values of one milestone. */
export async function patchMilestone(
  caller: FileCaller,
  fileId: string,
  milestoneId: string,
  body: PatchMilestoneBody,
  opts: MilestoneSourceOpts = {},
): Promise<{ milestone: MilestoneRow; opsStatus: FileRow["opsStatus"] }> {
  return db.transaction(async (tx) => {
    const file = await loadWritableFile(tx, caller, fileId);
    const [row] = await tx
      .select()
      .from(fileMilestones)
      .where(
        and(
          eq(fileMilestones.id, milestoneId),
          eq(fileMilestones.fileId, fileId),
        ),
      );
    if (!row) throw new FileDomainError("NOT_FOUND", 404);
    if (row.scopeType === "LEG" && row.scopeRefId) {
      // A consolidation owns its member legs' milestones (ADR 0092 D7).
      const [leg] = await tx
        .select({ consolidationId: fileLegs.consolidationId })
        .from(fileLegs)
        .where(eq(fileLegs.id, row.scopeRefId));
      if (leg?.consolidationId) {
        throw new FileDomainError("LEG_LOCKED_BY_CONSOLIDATION", 409);
      }
    }
    const segment = await segmentOf(tx, fileId, row.segmentId);
    const milestone = await writeMilestone(
      tx,
      caller,
      file,
      segment,
      row,
      body,
      opts,
    );
    if (milestone.scopeType === "LEG" && milestone.actualAt) {
      await rollUpLegActual(tx, caller, file, milestone);
    }
    const opsStatus = await recomputeFileStatus(tx, caller, fileId);
    return { milestone, opsStatus };
  });
}

function isTransportSegmentCode(
  code: SegmentCode,
): code is TransportSegmentCode {
  return (TRANSPORT_SEGMENT_CODES as readonly SegmentCode[]).includes(code);
}

/**
 * Rolls a leg actual up into its segment (ADR 0092): the first leg's DEPARTED
 * and the last MAIN_CARRIAGE leg's ARRIVED fill the matching segment milestone
 * with source SYSTEM, only when that segment actual is still empty. It never
 * overwrites a recorded actual, so later leg corrections leave it untouched.
 */
export async function rollUpLegActual(
  tx: DbTx,
  caller: FileCaller,
  file: FileRow,
  legMilestone: MilestoneRow,
): Promise<void> {
  if (legMilestone.code !== "DEPARTED" && legMilestone.code !== "ARRIVED") {
    return;
  }
  const [leg] = await tx
    .select()
    .from(fileLegs)
    .where(
      and(
        eq(fileLegs.id, legMilestone.scopeRefId),
        eq(fileLegs.fileId, file.id),
      ),
    );
  if (!leg) return;
  const segment = await segmentOf(tx, file.id, leg.segmentId);
  if (!segment || !isTransportSegmentCode(segment.segmentCode)) return;

  const siblings = await tx
    .select({ sequence: fileLegs.sequence })
    .from(fileLegs)
    .where(eq(fileLegs.segmentId, leg.segmentId));
  const sequences = siblings.map((s) => s.sequence);
  const target = rollUpTarget({
    segmentCode: segment.segmentCode,
    code: legMilestone.code,
    isFirst: leg.sequence === Math.min(...sequences),
    isLast: leg.sequence === Math.max(...sequences),
  });
  if (!target) return;

  const [segmentRow] = await tx
    .select()
    .from(fileMilestones)
    .where(
      and(
        eq(fileMilestones.fileId, file.id),
        eq(fileMilestones.segmentId, segment.id),
        eq(fileMilestones.scopeType, "SEGMENT"),
        eq(fileMilestones.code, target),
        // The template row is occurrence 0 (0-based; see the schema default).
        eq(fileMilestones.occurrence, 0),
      ),
    );
  if (!segmentRow || segmentRow.actualAt) return;
  await writeMilestone(
    tx,
    caller,
    file,
    segment,
    segmentRow,
    { actualAt: legMilestone.actualAt },
    { source: "SYSTEM" },
  );
}

// ==== 5. HISTORY ====

/**
 * Reads the corrections and the estimate history of one milestone, newest
 * first (ties by id). Reads work on a cancelled file.
 * @param fileId - The owning file.
 * @param milestoneId - A milestone of that file (otherwise NOT_FOUND).
 * @param caller - The authenticated caller (tenant-scoped).
 */
export async function getMilestoneHistory(
  fileId: string,
  milestoneId: string,
  caller: FileCaller,
): Promise<{ corrections: CorrectionView[]; estimates: EstimateRow[] }> {
  const file = await loadFileForCaller(db, caller, fileId);
  const [milestone] = await db
    .select({ id: fileMilestones.id })
    .from(fileMilestones)
    .where(
      and(
        eq(fileMilestones.id, milestoneId),
        eq(fileMilestones.fileId, file.id),
      ),
    );
  if (!milestone) throw new FileDomainError("NOT_FOUND", 404);

  const rows = await db
    .select({
      correction: fileMilestoneCorrections,
      userEmail: users.email,
    })
    .from(fileMilestoneCorrections)
    .leftJoin(users, eq(users.id, fileMilestoneCorrections.userId))
    .where(eq(fileMilestoneCorrections.milestoneId, milestone.id))
    .orderBy(
      desc(fileMilestoneCorrections.createdAt),
      desc(fileMilestoneCorrections.id),
    );
  const estimates = await db
    .select()
    .from(fileMilestoneEstimates)
    .where(eq(fileMilestoneEstimates.milestoneId, milestone.id))
    .orderBy(
      desc(fileMilestoneEstimates.createdAt),
      desc(fileMilestoneEstimates.id),
    );
  return {
    corrections: rows.map((r) => ({
      ...r.correction,
      userEmail: r.userEmail ?? null,
    })),
    estimates,
  };
}
