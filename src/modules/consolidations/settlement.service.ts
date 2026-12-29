/**
 * @file settlement.service.ts
 * @description The one function every change of a consolidation's weight,
 * volume or membership ends in (ADR 0092, delivery 5): it checks the capacity,
 * keeps the override of a forced overload and recalculates the cost shares,
 * inside the caller's transaction, so a refusal rolls the change back.
 * @module @atlas/modules/consolidations/settlement
 * @see docs/superpowers/specs/2026-12-21-shipment-file-legs-documents-consolidations-design.md
 */
import { asc, eq } from "drizzle-orm";
import { consolidationCapacityUnits } from "../../db/schema/consolidation-costing.js";
import {
  consolidationMembers,
  type ConsolidationMemberRow,
} from "../../db/schema/consolidation-members.js";
import {
  consolidations,
  type ConsolidationRow,
} from "../../db/schema/consolidations.js";
import { transportDocuments } from "../../db/schema/shipment-file-transport.js";
import { shipmentFiles } from "../../db/schema/shipment-files.js";
import {
  consolidationUtilisation,
  effectiveCargo,
  exceedsCapacity,
  type EffectiveCargo,
  type Utilisation,
} from "../../scm/engines/consolidations.engine.js";
import type { DbTx } from "../shipment-files/file-backfill.service.js";
import {
  FileDomainError,
  type FileCaller,
} from "../shipment-files/shipment-files.schemas.js";
import { reallocate } from "./allocation.service.js";
import { publishConsolidationEvent } from "./consolidation-access.js";

// ==== 1. TYPES ====

/** The fields that repeat a refused change past the capacity block. */
export type CapacityForce = {
  forceCapacity?: boolean;
  capacityReason?: string;
};

export interface MemberCargoRow {
  member: ConsolidationMemberRow;
  fileNumber: string;
  houseDocumentNumber: string | null;
  cargo: EffectiveCargo;
}

// ==== 2. READ ====

/** The members with their effective cargo (D1), in joining order. */
export async function loadMemberCargo(
  tx: DbTx,
  consolidationId: string,
): Promise<MemberCargoRow[]> {
  const rows = await tx
    .select({
      member: consolidationMembers,
      fileNumber: shipmentFiles.fileNumber,
      house: {
        status: transportDocuments.status,
        number: transportDocuments.number,
        packages: transportDocuments.packages,
        grossWeightKg: transportDocuments.grossWeightKg,
        volumeCbm: transportDocuments.volumeCbm,
      },
    })
    .from(consolidationMembers)
    .innerJoin(shipmentFiles, eq(shipmentFiles.id, consolidationMembers.fileId))
    .leftJoin(
      transportDocuments,
      eq(transportDocuments.id, consolidationMembers.houseDocumentId),
    )
    .where(eq(consolidationMembers.consolidationId, consolidationId))
    .orderBy(asc(consolidationMembers.joinedAt), asc(consolidationMembers.id));
  return rows.map(({ member, fileNumber, house }) => ({
    member,
    fileNumber,
    houseDocumentNumber: house?.number ?? null,
    cargo: effectiveCargo(member, house?.status ? house : null),
  }));
}

/** The utilisation as it stands; null without capacity units. */
export async function measure(
  tx: DbTx,
  consolidationId: string,
): Promise<Utilisation | null> {
  const units = await tx
    .select()
    .from(consolidationCapacityUnits)
    .where(eq(consolidationCapacityUnits.consolidationId, consolidationId));
  if (units.length === 0) return null;
  const members = await loadMemberCargo(tx, consolidationId);
  return consolidationUtilisation(
    units,
    members.map((m) => m.cargo),
  );
}

// ==== 3. CAPACITY ====

async function setOverride(
  tx: DbTx,
  consolidationId: string,
  override: { reason: string; userId: string } | null,
): Promise<void> {
  await tx
    .update(consolidations)
    .set({
      capacityOverrideReason: override?.reason ?? null,
      capacityOverrideBy: override?.userId ?? null,
      capacityOverrideAt: override ? new Date() : null,
    })
    .where(eq(consolidations.id, consolidationId));
}

/**
 * Refuses an overload that grew (409 CAPACITY_EXCEEDED) unless forced with a
 * reason (422 without one), and clears the override at 100% or below.
 */
async function enforceCapacity(
  tx: DbTx,
  caller: FileCaller,
  cons: ConsolidationRow,
  before: Utilisation | null,
  checkCapacity: boolean,
  force: CapacityForce,
): Promise<void> {
  const after = await measure(tx, cons.id);
  if (after?.level !== "blocked") {
    if (cons.capacityOverrideReason !== null) {
      await setOverride(tx, cons.id, null);
    }
    return;
  }
  if (!checkCapacity || !exceedsCapacity(before, after)) return;
  const figures = {
    weightPercent: after.weightPercent,
    volumePercent: after.volumePercent,
    percent: after.percent,
  };
  if (!force.forceCapacity) {
    throw new FileDomainError("CAPACITY_EXCEEDED", 409, figures);
  }
  const reason = force.capacityReason?.trim();
  if (!reason) throw new FileDomainError("CAPACITY_REASON_REQUIRED", 422);
  await setOverride(tx, cons.id, { reason, userId: caller.userId });
  await publishConsolidationEvent(
    tx,
    caller,
    "consolidation.capacity_forced",
    cons,
    { reason, percent: after.percent },
  );
}

// ==== 4. SETTLE ====

/**
 * Settles a consolidation after a write: callers `measure` before they write
 * and call this after, in the same transaction.
 */
export async function settleConsolidation(
  tx: DbTx,
  caller: FileCaller,
  consolidationId: string,
  opts: {
    before: Utilisation | null;
    checkCapacity: boolean;
    reallocate: boolean;
    force?: CapacityForce;
    /** A master cost line this settlement deletes. */
    dropLineId?: string;
  },
): Promise<void> {
  const [cons] = await tx
    .select()
    .from(consolidations)
    .where(eq(consolidations.id, consolidationId));
  if (!cons) throw new FileDomainError("NOT_FOUND", 404);
  await enforceCapacity(
    tx,
    caller,
    cons,
    opts.before,
    opts.checkCapacity,
    opts.force ?? {},
  );
  if (opts.reallocate) {
    await reallocate(
      tx,
      caller,
      cons,
      await loadMemberCargo(tx, cons.id),
      opts.dropLineId,
    );
  }
}
