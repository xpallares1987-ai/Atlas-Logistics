/**
 * @file consolidation-milestones.service.ts
 * @description Milestones of a consolidation's shared leg (ADR 0092, delivery
 * 4). A recorded milestone is written through to the leg of every member
 * file with source CONSOLIDATION and the rank the consolidation's own source
 * earned (D3). A member whose leg actual has higher trust, or whose file is
 * cancelled, is skipped and reported; the others are applied in the same
 * transaction. Clearing an actual needs a correction reason.
 * @module @atlas/modules/consolidations/milestones-service
 * @see docs/adr/0092-file-legs-documents-consolidations.md
 */
import { randomUUID } from "node:crypto";
import { and, asc, count, eq } from "drizzle-orm";
import { db } from "../../db/index.js";
import {
  consolidationMembers,
  consolidationMilestones,
  type ConsolidationMemberRow,
  type ConsolidationMilestoneRow,
} from "../../db/schema/consolidation-members.js";
import type { ConsolidationRow } from "../../db/schema/consolidations.js";
import {
  fileLegs,
  fileMilestones,
  shipmentFiles,
} from "../../db/schema/shipment-files.js";
import {
  CONSOLIDATION_MAX_MEMBERS,
  canRecordMilestones,
  isValidOccurrence,
} from "../../scm/engines/consolidations.engine.js";
import {
  canOverwriteActual,
  trustRankFor,
} from "../../scm/engines/file-status.engine.js";
import type { ConsolidationMilestoneCode } from "../../scm/engines/shipment-file.vocabulary.js";
import type { DbTx } from "../shipment-files/file-backfill.service.js";
import {
  recomputeFileStatus,
  rollUpLegActual,
  segmentOf,
  writeMilestone,
} from "../shipment-files/file-milestones.service.js";
import {
  FileDomainError,
  type FileCaller,
  type MilestoneSourceOpts,
  type PatchMilestoneBody,
} from "../shipment-files/shipment-files.schemas.js";
import {
  loadWritableConsolidation,
  publishConsolidationEvent,
} from "./consolidation-access.js";
import type {
  PatchConsolidationMilestoneBody,
  RecordConsolidationMilestoneBody,
} from "./consolidations.schemas.js";

// ==== 1. TYPES ====

/** Why a member leg did not take a propagated milestone. */
export type SkipReason = "HIGHER_TRUST_ACTUAL" | "FILE_CANCELLED";

/** The date fields a write carries; an absent field is left untouched. */
export type PropagatedFields = Pick<
  PatchMilestoneBody,
  "plannedAt" | "actualAt"
>;

export interface PropagationResult {
  milestone: ConsolidationMilestoneRow;
  /** Ids of the member files whose leg took the milestone. */
  applied: string[];
  skipped: { fileId: string; fileNumber: string; reason: SkipReason }[];
}

// ==== 2. MEMBER LEG WRITE-THROUGH ====

/** The non-null dates of a consolidation milestone: what a joining leg copies. */
function recordedFields(
  milestone: ConsolidationMilestoneRow,
): PropagatedFields {
  const fields: PropagatedFields = {};
  if (milestone.plannedAt) fields.plannedAt = milestone.plannedAt;
  if (milestone.actualAt) fields.actualAt = milestone.actualAt;
  return fields;
}

function sameInstant(a: Date | null | undefined, b: Date | null): boolean {
  return (a?.getTime() ?? null) === (b?.getTime() ?? null);
}

/**
 * Writes one consolidation milestone onto one member leg, finding or
 * creating the leg milestone row. The actual is written with the rank of the
 * consolidation milestone; a leg actual of higher trust is kept and the
 * member is skipped. Rolls a leg actual up into the segment and recomputes
 * the file status.
 * @param userReason - The caller's correction reason, appended to the
 * propagated one.
 * @param fields - The fields the request carried; by default the non-null
 * dates of the milestone (the join copy).
 */
export async function applyToMemberLeg(
  tx: DbTx,
  caller: FileCaller,
  cons: ConsolidationRow,
  milestone: ConsolidationMilestoneRow,
  member: Pick<ConsolidationMemberRow, "fileId" | "legId">,
  userReason?: string,
  fields: PropagatedFields = recordedFields(milestone),
): Promise<{ applied: true } | { skipped: SkipReason }> {
  const [file] = await tx
    .select()
    .from(shipmentFiles)
    .where(eq(shipmentFiles.id, member.fileId));
  if (!file) throw new FileDomainError("NOT_FOUND", 404);
  if (file.cancelledAt) return { skipped: "FILE_CANCELLED" };
  const [leg] = await tx
    .select()
    .from(fileLegs)
    .where(eq(fileLegs.id, member.legId));
  if (!leg) throw new FileDomainError("NOT_FOUND", 404);

  const rank = milestone.sourceTrustRank;
  const rowFilter = and(
    eq(fileMilestones.fileId, file.id),
    eq(fileMilestones.scopeType, "LEG"),
    eq(fileMilestones.scopeRefId, leg.id),
    eq(fileMilestones.code, milestone.code),
    eq(fileMilestones.occurrence, milestone.occurrence),
  );
  let [row] = await tx.select().from(fileMilestones).where(rowFilter);
  if (!row) {
    await tx.insert(fileMilestones).values({
      id: `fms_${randomUUID()}`,
      fileId: file.id,
      segmentId: leg.segmentId,
      scopeType: "LEG",
      scopeRefId: leg.id,
      code: milestone.code,
      occurrence: milestone.occurrence,
      ownerSide: "CARRIER",
      isDeadline: false,
      source: "CONSOLIDATION",
      sourceCode: cons.id,
      sourceTrustRank: rank,
    });
    [row] = await tx.select().from(fileMilestones).where(rowFilter);
  }

  const body: PatchMilestoneBody = {};
  if (fields.plannedAt !== undefined) body.plannedAt = fields.plannedAt;
  if (
    fields.actualAt !== undefined &&
    !sameInstant(fields.actualAt, row.actualAt)
  ) {
    if (!canOverwriteActual(row.actualAt ? row.sourceTrustRank : null, rank)) {
      return { skipped: "HIGHER_TRUST_ACTUAL" };
    }
    body.actualAt = fields.actualAt;
    body.correctionReason = userReason
      ? `Propagated from consolidation ${cons.consolidationNumber}: ${userReason}`
      : `Propagated from consolidation ${cons.consolidationNumber}`;
  }
  if (body.plannedAt === undefined && body.actualAt === undefined) {
    return { applied: true };
  }

  const segment = await segmentOf(tx, file.id, leg.segmentId);
  const written = await writeMilestone(tx, caller, file, segment, row, body, {
    source: "CONSOLIDATION",
    sourceCode: cons.id,
    trustRankOverride: rank,
    skipOwnershipCheck: true,
  });
  if (written.actualAt) await rollUpLegActual(tx, caller, file, written);
  await recomputeFileStatus(tx, caller, file.id);
  return { applied: true };
}

// ==== 3. CONSOLIDATION MILESTONE WRITES ====

/**
 * Validates and stores one consolidation milestone, then writes it through
 * to every member leg. Shared by record (POST) and patch (PATCH).
 */
async function writeAndPropagate(
  tx: DbTx,
  caller: FileCaller,
  cons: ConsolidationRow,
  target: {
    existing: ConsolidationMilestoneRow | undefined;
    code: ConsolidationMilestoneCode;
    occurrence: number;
  },
  body: PatchConsolidationMilestoneBody,
  opts: MilestoneSourceOpts,
): Promise<PropagationResult> {
  if (!canRecordMilestones(cons.status)) {
    throw new FileDomainError("CONSOLIDATION_READ_ONLY", 409);
  }
  const reason = body.correctionReason?.trim();
  if (body.actualAt === null && !reason) {
    throw new FileDomainError("CORRECTION_REASON_REQUIRED", 422);
  }
  if (
    body.correctionReason !== undefined &&
    (body.actualAt === undefined || !reason)
  ) {
    throw new FileDomainError("CORRECTION_REASON_REQUIRED", 422);
  }
  const [{ members }] = await tx
    .select({ members: count() })
    .from(consolidationMembers)
    .where(eq(consolidationMembers.consolidationId, cons.id));
  if (members > CONSOLIDATION_MAX_MEMBERS) {
    throw new FileDomainError("CONSOLIDATION_TOO_LARGE", 413);
  }

  const source = opts.source ?? "MANUAL";
  const rank = trustRankFor({
    source,
    isCorrection: Boolean(reason),
    isOwner: true,
  });
  const { existing } = target;
  if (
    body.actualAt !== undefined &&
    existing?.actualAt &&
    !canOverwriteActual(existing.sourceTrustRank, rank)
  ) {
    throw new FileDomainError("LOWER_TRUST_SOURCE", 409);
  }

  const now = new Date();
  const values: Partial<typeof consolidationMilestones.$inferInsert> = {
    updatedAt: now,
  };
  if (body.plannedAt !== undefined) values.plannedAt = body.plannedAt;
  if (body.actualAt !== undefined) {
    values.actualAt = body.actualAt;
    values.source = source;
    values.sourceTrustRank = rank;
  }
  let id = existing?.id;
  if (existing) {
    await tx
      .update(consolidationMilestones)
      .set(values)
      .where(eq(consolidationMilestones.id, existing.id));
  } else {
    id = `cmil_${randomUUID()}`;
    await tx.insert(consolidationMilestones).values({
      source,
      sourceTrustRank: rank,
      ...values,
      id,
      consolidationId: cons.id,
      code: target.code,
      occurrence: target.occurrence,
      createdAt: now,
    });
  }
  const [milestone] = await tx
    .select()
    .from(consolidationMilestones)
    .where(eq(consolidationMilestones.id, id as string));

  const rows = await tx
    .select({
      fileId: consolidationMembers.fileId,
      legId: consolidationMembers.legId,
      fileNumber: shipmentFiles.fileNumber,
    })
    .from(consolidationMembers)
    .innerJoin(shipmentFiles, eq(shipmentFiles.id, consolidationMembers.fileId))
    .where(eq(consolidationMembers.consolidationId, cons.id))
    .orderBy(asc(consolidationMembers.joinedAt), asc(consolidationMembers.id));
  const fields: PropagatedFields = {};
  if (body.plannedAt !== undefined) fields.plannedAt = body.plannedAt;
  if (body.actualAt !== undefined) fields.actualAt = body.actualAt;
  const result: PropagationResult = { milestone, applied: [], skipped: [] };
  for (const member of rows) {
    const outcome = await applyToMemberLeg(
      tx,
      caller,
      cons,
      milestone,
      member,
      reason,
      fields,
    );
    if ("skipped" in outcome) {
      result.skipped.push({
        fileId: member.fileId,
        fileNumber: member.fileNumber,
        reason: outcome.skipped,
      });
    } else {
      result.applied.push(member.fileId);
    }
  }

  await publishConsolidationEvent(
    tx,
    caller,
    "consolidation.milestone_recorded",
    cons,
    {
      milestoneId: milestone.id,
      code: milestone.code,
      occurrence: milestone.occurrence,
      source,
      applied: result.applied,
      skipped: result.skipped,
      ...(reason ? { correctionReason: reason } : {}),
    },
  );
  return result;
}

/**
 * Records a milestone of the shared leg (insert, or update of the same code
 * and occurrence) and writes it through to the member legs.
 * Errors: 409 CONSOLIDATION_READ_ONLY (COMPLETED or CANCELLED), 422
 * MILESTONE_OCCURRENCE_NOT_ALLOWED, 422 CORRECTION_REASON_REQUIRED, 409
 * LOWER_TRUST_SOURCE, 413 CONSOLIDATION_TOO_LARGE.
 */
export async function recordConsolidationMilestone(
  caller: FileCaller,
  id: string,
  body: RecordConsolidationMilestoneBody,
  opts: MilestoneSourceOpts = {},
): Promise<PropagationResult> {
  return db.transaction(async (tx) => {
    const cons = await loadWritableConsolidation(tx, caller, id);
    const occurrence = body.occurrence ?? 0;
    if (!isValidOccurrence(body.code, occurrence)) {
      throw new FileDomainError("MILESTONE_OCCURRENCE_NOT_ALLOWED", 422);
    }
    const [existing] = await tx
      .select()
      .from(consolidationMilestones)
      .where(
        and(
          eq(consolidationMilestones.consolidationId, cons.id),
          eq(consolidationMilestones.code, body.code),
          eq(consolidationMilestones.occurrence, occurrence),
        ),
      );
    return writeAndPropagate(
      tx,
      caller,
      cons,
      { existing, code: body.code, occurrence },
      {
        plannedAt: body.plannedAt,
        actualAt: body.actualAt,
        correctionReason: body.correctionReason,
      },
      opts,
    );
  });
}

/** Patches one consolidation milestone; same rules as the record. */
export async function patchConsolidationMilestone(
  caller: FileCaller,
  id: string,
  milestoneId: string,
  body: PatchConsolidationMilestoneBody,
  opts: MilestoneSourceOpts = {},
): Promise<PropagationResult> {
  return db.transaction(async (tx) => {
    const cons = await loadWritableConsolidation(tx, caller, id);
    const [existing] = await tx
      .select()
      .from(consolidationMilestones)
      .where(
        and(
          eq(consolidationMilestones.id, milestoneId),
          eq(consolidationMilestones.consolidationId, cons.id),
        ),
      );
    if (!existing) throw new FileDomainError("NOT_FOUND", 404);
    return writeAndPropagate(
      tx,
      caller,
      cons,
      { existing, code: existing.code, occurrence: existing.occurrence },
      body,
      opts,
    );
  });
}

/** Copies every recorded milestone of the consolidation onto a joining leg. */
export async function copyMilestonesToMemberLeg(
  tx: DbTx,
  caller: FileCaller,
  cons: ConsolidationRow,
  member: Pick<ConsolidationMemberRow, "fileId" | "legId">,
): Promise<void> {
  const milestones = await tx
    .select()
    .from(consolidationMilestones)
    .where(eq(consolidationMilestones.consolidationId, cons.id))
    .orderBy(
      asc(consolidationMilestones.code),
      asc(consolidationMilestones.occurrence),
    );
  for (const milestone of milestones) {
    await applyToMemberLeg(tx, caller, cons, milestone, member);
  }
}
