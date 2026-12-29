/**
 * @file cargo-change.service.ts
 * @description Wraps a write on a house document so the consolidations that
 * take a member's cargo from it are settled in the same transaction (ADR 0092,
 * delivery 5). Imports no shipment-file service, so those services can use it.
 * @module @atlas/modules/consolidations/cargo-change
 * @see docs/superpowers/specs/2026-12-21-shipment-file-legs-documents-consolidations-design.md
 */
import { and, eq, inArray } from "drizzle-orm";
import { consolidationMembers } from "../../db/schema/consolidation-members.js";
import { consolidations } from "../../db/schema/consolidations.js";
import type { DbTx } from "../shipment-files/file-backfill.service.js";
import type { FileCaller } from "../shipment-files/shipment-files.schemas.js";
import {
  loadMemberCargo,
  measure,
  settleConsolidation,
  type CapacityForce,
} from "./settlement.service.js";

/**
 * Runs `write`, then settles each OPEN or CLOSED consolidation with a member
 * on this document whose effective weight or volume changed. Without such a
 * member it only runs `write`.
 */
export async function withCargoChange<T>(
  tx: DbTx,
  caller: FileCaller,
  docId: string,
  opts: { checkCapacity: boolean; force?: CapacityForce },
  write: () => Promise<T>,
): Promise<T> {
  const members = await tx
    .select({
      memberId: consolidationMembers.id,
      consolidationId: consolidationMembers.consolidationId,
    })
    .from(consolidationMembers)
    .innerJoin(
      consolidations,
      eq(consolidations.id, consolidationMembers.consolidationId),
    )
    .where(
      and(
        eq(consolidationMembers.houseDocumentId, docId),
        inArray(consolidations.status, ["OPEN", "CLOSED"]),
      ),
    );
  if (members.length === 0) return write();

  const cargoOf = async (consolidationId: string, memberId: string) =>
    (await loadMemberCargo(tx, consolidationId)).find(
      (m) => m.member.id === memberId,
    )?.cargo;
  const before = [];
  for (const member of members) {
    before.push({
      ...member,
      cargo: await cargoOf(member.consolidationId, member.memberId),
      utilisation: await measure(tx, member.consolidationId),
    });
  }
  const result = await write();
  for (const { consolidationId, memberId, cargo, utilisation } of before) {
    const after = await cargoOf(consolidationId, memberId);
    if (
      after?.grossWeightKg === cargo?.grossWeightKg &&
      after?.volumeCbm === cargo?.volumeCbm
    ) {
      continue;
    }
    await settleConsolidation(tx, caller, consolidationId, {
      before: utilisation,
      checkCapacity: opts.checkCapacity,
      reallocate: true,
      force: opts.force,
    });
  }
  return result;
}
