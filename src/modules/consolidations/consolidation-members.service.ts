/**
 * @file consolidation-members.service.ts
 * @description Members of a consolidation (ADR 0092, delivery 4): a file joins
 * with one of its legs (existing or new), which takes the shared leg and is
 * locked (`file_legs.consolidation_id`); leaving unlocks it. Also changes a
 * member's cargo and lists the files that could join. Joining, leaving and
 * cargo changes settle the consolidation (delivery 5).
 * @module @atlas/modules/consolidations/members-service
 * @see docs/superpowers/specs/2026-12-21-shipment-file-legs-documents-consolidations-design.md
 */
import { randomUUID } from "node:crypto";
import { and, count, desc, eq, isNull, notInArray, sql } from "drizzle-orm";
import { db } from "../../db/index.js";
import {
  consolidationMembers,
  type ConsolidationMemberRow,
} from "../../db/schema/consolidation-members.js";
import type { ConsolidationRow } from "../../db/schema/consolidations.js";
import {
  fileLegs,
  filePhaseSegments,
  shipmentFiles,
  type FileLegRow,
} from "../../db/schema/shipment-files.js";
import { transportDocuments } from "../../db/schema/shipment-file-transport.js";
import {
  CONSOLIDATION_MAX_MEMBERS,
  canChangeMembers,
  isModeAllowed,
} from "../../scm/engines/consolidations.engine.js";
import { modeAllowsVesselFields } from "../../scm/engines/file-legs.engine.js";
import type { TransportSegmentCode } from "../../scm/engines/shipment-file.vocabulary.js";
import { scopeByTenant } from "../../lib/tenancy/tenancy-context.js";
import {
  isUniqueViolation,
  type DbTx,
} from "../shipment-files/file-backfill.service.js";
import {
  canEditSegment,
  editableLegSegments,
  insertLegInTx,
  syncDerivedMode,
} from "../shipment-files/file-legs.service.js";
import {
  loadWritableFile,
  publishFileEvent,
  type FileRow,
} from "../shipment-files/file-milestones.service.js";
import {
  FileDomainError,
  type FileCaller,
} from "../shipment-files/shipment-files.schemas.js";
import {
  loadConsolidationForCaller,
  loadWritableConsolidation,
  publishConsolidationEvent,
} from "./consolidation-access.js";
import { copyMilestonesToMemberLeg } from "./milestones.service.js";
import type {
  JoinConsolidationBody,
  PatchMemberBody,
} from "./consolidations.schemas.js";
import {
  memberViewOf,
  readConsolidationAggregate,
  sharedLegOf,
  type ConsolidationAggregate,
  type MemberView,
} from "./consolidations.service.js";
import {
  loadMemberCargo,
  measure,
  settleConsolidation,
} from "./settlement.service.js";

// ==== 1. TYPES ====

export interface MemberCandidate {
  fileId: string;
  fileNumber: string;
  editableSegments: TransportSegmentCode[];
}

interface MemberCargo {
  packages: number | null;
  grossWeightKg: number | null;
  volumeCbm: number | null;
}

const CANDIDATE_LIMIT = 50;

// ==== 2. JOIN ====

/** Loads a consolidation that still accepts members (409 otherwise). */
async function loadOpenConsolidation(
  tx: DbTx,
  caller: FileCaller,
  id: string,
): Promise<ConsolidationRow> {
  const cons = await loadWritableConsolidation(tx, caller, id);
  if (!canChangeMembers(cons.status)) {
    throw new FileDomainError("CONSOLIDATION_NOT_OPEN", 409);
  }
  return cons;
}

/**
 * The member cargo: the sent figures, else the house document's. Without a
 * live house document both weight and volume are required (422): a VOID one
 * supplies nothing.
 */
async function resolveCargo(
  tx: DbTx,
  file: FileRow,
  body: JoinConsolidationBody,
): Promise<MemberCargo> {
  let house: MemberCargo = {
    packages: null,
    grossWeightKg: null,
    volumeCbm: null,
  };
  let hasLiveHouse = false;
  if (body.houseDocumentId) {
    const [doc] = await tx
      .select({
        status: transportDocuments.status,
        packages: transportDocuments.packages,
        grossWeightKg: transportDocuments.grossWeightKg,
        volumeCbm: transportDocuments.volumeCbm,
      })
      .from(transportDocuments)
      .where(
        and(
          eq(transportDocuments.id, body.houseDocumentId),
          eq(transportDocuments.fileId, file.id),
          eq(transportDocuments.level, "HOUSE"),
        ),
      );
    if (!doc) throw new FileDomainError("NOT_FOUND", 404);
    hasLiveHouse = doc.status !== "VOID";
    if (hasLiveHouse) house = doc;
  }
  const cargo: MemberCargo = {
    packages: body.cargo?.packages ?? house.packages,
    grossWeightKg: body.cargo?.grossWeightKg ?? house.grossWeightKg,
    volumeCbm: body.cargo?.volumeCbm ?? house.volumeCbm,
  };
  if (
    !hasLiveHouse &&
    (cargo.grossWeightKg === null || cargo.volumeCbm === null)
  ) {
    throw new FileDomainError("MEMBER_CARGO_REQUIRED", 422);
  }
  return cargo;
}

/** An existing leg of the file the caller may hand to the consolidation. */
async function loadJoinableLeg(
  tx: DbTx,
  cons: ConsolidationRow,
  file: FileRow,
  legId: string,
): Promise<FileLegRow> {
  const [found] = await tx
    .select({ leg: fileLegs, segment: filePhaseSegments })
    .from(fileLegs)
    .innerJoin(filePhaseSegments, eq(filePhaseSegments.id, fileLegs.segmentId))
    .where(and(eq(fileLegs.id, legId), eq(fileLegs.fileId, file.id)));
  if (!found) throw new FileDomainError("NOT_FOUND", 404);
  if (!canEditSegment(file, found.segment)) {
    throw new FileDomainError("FILE_SEGMENT_NOT_OWNED", 403);
  }
  if (found.leg.consolidationId !== null) {
    throw new FileDomainError("LEG_ALREADY_CONSOLIDATED", 409);
  }
  if (!isModeAllowed(cons.type, found.leg.mode)) {
    throw new FileDomainError("CONSOLIDATION_MODE_MISMATCH", 422);
  }
  return found.leg;
}

/**
 * Joins a file: its leg (given, or new at the end of the segment) takes the
 * shared leg and is locked; the member row records the cargo. A leg another
 * request locks first answers 409 LEG_ALREADY_CONSOLIDATED.
 */
export async function joinConsolidation(
  caller: FileCaller,
  id: string,
  body: JoinConsolidationBody,
): Promise<MemberView> {
  try {
    return await db.transaction(async (tx) => {
      const cons = await loadOpenConsolidation(tx, caller, id);
      const file = await loadWritableFile(tx, caller, body.fileId);
      // A super admin passes both tenant checks: members share the company.
      if (file.companyId !== cons.companyId) {
        throw new FileDomainError("NOT_FOUND", 404);
      }
      const [already] = await tx
        .select({ id: consolidationMembers.id })
        .from(consolidationMembers)
        .where(
          and(
            eq(consolidationMembers.consolidationId, cons.id),
            eq(consolidationMembers.fileId, file.id),
          ),
        );
      if (already) {
        throw new FileDomainError("FILE_ALREADY_IN_CONSOLIDATION", 409);
      }
      const [{ members }] = await tx
        .select({ members: count() })
        .from(consolidationMembers)
        .where(eq(consolidationMembers.consolidationId, cons.id));
      if (members >= CONSOLIDATION_MAX_MEMBERS) {
        throw new FileDomainError("CONSOLIDATION_TOO_LARGE", 413);
      }
      const cargo = await resolveCargo(tx, file, body);
      const before = await measure(tx, cons.id);

      const shared = sharedLegOf(cons);
      const legId = body.legId
        ? (await loadJoinableLeg(tx, cons, file, body.legId)).id
        : (
            await insertLegInTx(
              tx,
              caller,
              file,
              { segmentCode: body.segmentCode ?? "MAIN_CARRIAGE", ...shared },
              {},
            )
          ).id;
      const locked = await tx
        .update(fileLegs)
        .set({
          ...shared,
          ...(modeAllowsVesselFields(shared.mode) ? {} : { loadType: null }),
          consolidationId: cons.id,
          updatedAt: new Date(),
        })
        .where(and(eq(fileLegs.id, legId), isNull(fileLegs.consolidationId)))
        .returning({ id: fileLegs.id });
      if (locked.length === 0) {
        throw new FileDomainError("LEG_ALREADY_CONSOLIDATED", 409);
      }

      const member: ConsolidationMemberRow = {
        id: `cmem_${randomUUID()}`,
        consolidationId: cons.id,
        fileId: file.id,
        legId,
        houseDocumentId: body.houseDocumentId ?? null,
        ...cargo,
        joinedAt: new Date(),
      };
      await tx.insert(consolidationMembers).values(member);
      // The joining leg takes every milestone the consolidation recorded.
      await copyMilestonesToMemberLeg(tx, caller, cons, member);
      await syncDerivedMode(tx, caller, file);
      await publishConsolidationEvent(
        tx,
        caller,
        "consolidation.member_joined",
        cons,
        { memberId: member.id, fileId: file.id, legId },
      );
      await publishFileEvent(tx, caller, "file.leg_changed", file, {
        legIds: [legId],
        consolidationId: cons.id,
      });
      await settleConsolidation(tx, caller, cons.id, {
        before,
        checkCapacity: true,
        reallocate: true,
        force: body,
      });
      const joined = (await loadMemberCargo(tx, cons.id)).find(
        (m) => m.member.id === member.id,
      );
      if (!joined) throw new FileDomainError("NOT_FOUND", 404);
      return memberViewOf(joined);
    });
  } catch (err) {
    if (isUniqueViolation(err)) {
      throw new FileDomainError("LEG_ALREADY_CONSOLIDATED", 409);
    }
    throw err;
  }
}

// ==== 3. LEAVE ====

/**
 * Removes a member inside the caller's transaction: unlocks its leg (which
 * keeps the shared values and its milestones) and deletes the member row.
 */
export async function leaveConsolidationInTx(
  tx: DbTx,
  caller: FileCaller,
  member: ConsolidationMemberRow,
): Promise<void> {
  const cons = await loadConsolidationForCaller(
    tx,
    caller,
    member.consolidationId,
  );
  const before = await measure(tx, cons.id);
  await tx
    .update(fileLegs)
    .set({ consolidationId: null, updatedAt: new Date() })
    .where(eq(fileLegs.id, member.legId));
  await tx
    .delete(consolidationMembers)
    .where(eq(consolidationMembers.id, member.id));
  await publishConsolidationEvent(
    tx,
    caller,
    "consolidation.member_left",
    cons,
    { memberId: member.id, fileId: member.fileId, legId: member.legId },
  );
  const [file] = await tx
    .select()
    .from(shipmentFiles)
    .where(eq(shipmentFiles.id, member.fileId));
  if (file) {
    await publishFileEvent(tx, caller, "file.leg_changed", file, {
      legIds: [member.legId],
      consolidationId: null,
    });
  }
  await settleConsolidation(tx, caller, cons.id, {
    before,
    checkCapacity: false,
    reallocate: true,
  });
}

/** Removes a member while the consolidation is OPEN (409 otherwise). */
export async function leaveConsolidation(
  caller: FileCaller,
  id: string,
  memberId: string,
): Promise<{ left: true }> {
  return db.transaction(async (tx) => {
    const cons = await loadOpenConsolidation(tx, caller, id);
    const [member] = await tx
      .select()
      .from(consolidationMembers)
      .where(
        and(
          eq(consolidationMembers.id, memberId),
          eq(consolidationMembers.consolidationId, cons.id),
        ),
      );
    if (!member) throw new FileDomainError("NOT_FOUND", 404);
    await leaveConsolidationInTx(tx, caller, member);
    return { left: true as const };
  });
}

// ==== 4. CARGO ====

/**
 * Changes a member's own cargo figures while the consolidation is OPEN or
 * CLOSED. A figure a live house document supplies is refused (409
 * MEMBER_CARGO_FROM_DOCUMENT): change it on the document.
 */
export async function patchMemberCargo(
  caller: FileCaller,
  id: string,
  memberId: string,
  body: PatchMemberBody,
): Promise<ConsolidationAggregate> {
  return db.transaction(async (tx) => {
    const cons = await loadWritableConsolidation(tx, caller, id);
    const current = (await loadMemberCargo(tx, cons.id)).find(
      (m) => m.member.id === memberId,
    );
    if (!current) throw new FileDomainError("NOT_FOUND", 404);
    const sent = Object.fromEntries(
      Object.entries(body.cargo).filter(([, v]) => v !== undefined),
    ) as typeof body.cargo;
    const { houseDocumentId } = current.member;
    if (houseDocumentId && current.cargo.cargoSource === "HOUSE_DOCUMENT") {
      const [house] = await tx
        .select()
        .from(transportDocuments)
        .where(eq(transportDocuments.id, houseDocumentId));
      const supplied = (Object.keys(sent) as (keyof typeof sent)[]).some(
        (key) => house?.[key] != null,
      );
      if (supplied) {
        throw new FileDomainError("MEMBER_CARGO_FROM_DOCUMENT", 409);
      }
    }

    const before = await measure(tx, cons.id);
    await tx
      .update(consolidationMembers)
      .set(sent)
      .where(eq(consolidationMembers.id, memberId));
    const after = (await loadMemberCargo(tx, cons.id)).find(
      (m) => m.member.id === memberId,
    );
    await settleConsolidation(tx, caller, cons.id, {
      before,
      checkCapacity: true,
      reallocate:
        after?.cargo.grossWeightKg !== current.cargo.grossWeightKg ||
        after.cargo.volumeCbm !== current.cargo.volumeCbm,
      force: body,
    });
    await publishConsolidationEvent(tx, caller, "consolidation.changed", cons, {
      changes: { memberId, cargo: sent },
    });
    return readConsolidationAggregate(tx, caller, cons.id);
  });
}

// ==== 5. CANDIDATES ====

/**
 * Files of the consolidation's company that could join: not cancelled, not
 * yet members, with at least one segment the caller edits. Up to 50, newest
 * first, filtered by file number or title.
 */
export async function listMemberCandidates(
  caller: FileCaller,
  id: string,
  q?: string,
): Promise<MemberCandidate[]> {
  return db.transaction(async (tx) => {
    const cons = await loadConsolidationForCaller(tx, caller, id);
    const memberFileIds = tx
      .select({ fileId: consolidationMembers.fileId })
      .from(consolidationMembers)
      .where(eq(consolidationMembers.consolidationId, cons.id));
    const conditions = [
      scopeByTenant(shipmentFiles.companyId, cons.companyId),
      isNull(shipmentFiles.cancelledAt),
      notInArray(shipmentFiles.id, memberFileIds),
    ];
    const needle = q?.toLowerCase();
    if (needle) {
      conditions.push(
        sql`(instr(lower(${shipmentFiles.fileNumber}), ${needle}) > 0
          or instr(lower(coalesce(${shipmentFiles.title}, '')), ${needle}) > 0)`,
      );
    }
    const files = await tx
      .select()
      .from(shipmentFiles)
      .where(and(...conditions))
      .orderBy(desc(shipmentFiles.createdAt), desc(shipmentFiles.id))
      .limit(CANDIDATE_LIMIT);
    const candidates: MemberCandidate[] = [];
    for (const file of files) {
      const segments = await tx
        .select()
        .from(filePhaseSegments)
        .where(eq(filePhaseSegments.fileId, file.id));
      const editableSegments = editableLegSegments(file, segments);
      if (editableSegments.length > 0) {
        candidates.push({
          fileId: file.id,
          fileNumber: file.fileNumber,
          editableSegments,
        });
      }
    }
    return candidates;
  });
}
