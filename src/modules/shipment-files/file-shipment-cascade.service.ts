/**
 * @file file-shipment-cascade.service.ts
 * @description Shipment-delete cascade for the shipment file (ADR 0091 phase
 * 1.1). `file_links.shipment_id` is `ON DELETE RESTRICT` by design, so a
 * shipment delete must first remove what points at it, inside the caller's
 * transaction: the file whose PRIMARY_SHIPMENT link targets the shipment is
 * deleted (segments, milestones, estimates and its other links follow through
 * the `ON DELETE CASCADE` foreign keys), and links of other files that target
 * the shipment (HOUSE_SHIPMENT) are detached so those files survive.
 * ADR 0092 delivery 4: a file that has issued or released a transport
 * document, holds an eBL, or belongs to a CLOSED or COMPLETED consolidation
 * refuses the delete (409 FILE_HAS_ISSUED_DOCUMENTS); an OPEN membership is
 * left through the domain first, so the consolidation records it.
 * @module @atlas/modules/shipment-files/cascade
 * @see docs/adr/0091-role-aware-door-to-door-shipment-file.md
 * @see docs/adr/0092-file-legs-documents-consolidations.md
 */
import { and, eq, inArray, isNotNull, or } from "drizzle-orm";
import {
  consolidationMembers,
  consolidations,
  fileLinks,
  shipmentFiles,
  transportDocuments,
} from "../../db/schema/index.js";
import { leaveConsolidationInTx } from "../consolidations/consolidation-members.service.js";
import { outboxBus } from "../../scm/kernel/outbox-bus.js";
import type { SecurityActorContext } from "../../scm/kernel/primitives.js";
import type { DbTx } from "./file-backfill.service.js";
import { FileDomainError, type FileCaller } from "./shipment-files.schemas.js";

// ==== 1. TYPES ====

/** What the cascade removed, for the caller's logs and tests. */
export interface ShipmentFileCascadeResult {
  /** Files deleted because the shipment was their primary shipment. */
  deletedFileIds: string[];
  /** Links detached from files that survive the delete. */
  detachedLinkIds: string[];
}

// ==== 2. CASCADE ====

/**
 * Removes every shipment-file row that references `shipmentId`, so the
 * shipment itself can be deleted next in the same transaction. Publishes
 * `file.deleted` per deleted file and `file.link_removed` per detached link.
 *
 * @param tx - The open transaction that will also delete the shipment.
 * @param shipmentId - The shipment about to be deleted.
 * @param actor - Full security actor for the outbox events.
 * @returns The deleted file ids and the detached link ids.
 */
export async function deleteFilesForShipment(
  tx: DbTx,
  shipmentId: string,
  actor: SecurityActorContext,
): Promise<ShipmentFileCascadeResult> {
  const links = await tx
    .select({
      id: fileLinks.id,
      fileId: fileLinks.fileId,
      companyId: fileLinks.companyId,
      linkRole: fileLinks.linkRole,
    })
    .from(fileLinks)
    .where(eq(fileLinks.shipmentId, shipmentId));

  const primary = links.filter((l) => l.linkRole === "PRIMARY_SHIPMENT");
  const deletedFileIds = [...new Set(primary.map((l) => l.fileId))];
  const deleted = new Set(deletedFileIds);
  const detached = links.filter((l) => !deleted.has(l.fileId));
  const detachedLinkIds = detached.map((l) => l.id);

  if (deletedFileIds.length > 0) {
    await assertFilesDeletable(tx, deletedFileIds);
    await leaveOpenConsolidations(tx, deletedFileIds, actor);
  }
  if (detachedLinkIds.length > 0) {
    await tx.delete(fileLinks).where(inArray(fileLinks.id, detachedLinkIds));
  }
  if (deletedFileIds.length > 0) {
    await tx
      .delete(shipmentFiles)
      .where(inArray(shipmentFiles.id, deletedFileIds));
  }

  for (const link of detached) {
    await publish(tx, actor, "file.link_removed", link.fileId, link.companyId, {
      linkId: link.id,
      linkRole: link.linkRole,
      reason: "SHIPMENT_DELETED",
      shipmentId,
    });
  }
  for (const link of primary) {
    await publish(tx, actor, "file.deleted", link.fileId, link.companyId, {
      reason: "SHIPMENT_DELETED",
      shipmentId,
    });
  }

  return { deletedFileIds, detachedLinkIds };
}

// ==== 3. GUARD ====

/**
 * Throws 409 FILE_HAS_ISSUED_DOCUMENTS when a file about to be deleted has
 * an ISSUED or RELEASED transport document, any eBL record, or a membership
 * in a CLOSED or COMPLETED consolidation: those records must survive.
 */
async function assertFilesDeletable(
  tx: DbTx,
  fileIds: string[],
): Promise<void> {
  const [document] = await tx
    .select({ id: transportDocuments.id })
    .from(transportDocuments)
    .where(
      and(
        inArray(transportDocuments.fileId, fileIds),
        or(
          inArray(transportDocuments.status, ["ISSUED", "RELEASED"]),
          isNotNull(transportDocuments.mletrRecordId),
        ),
      ),
    )
    .limit(1);
  const [member] = await tx
    .select({ id: consolidationMembers.id })
    .from(consolidationMembers)
    .innerJoin(
      consolidations,
      eq(consolidations.id, consolidationMembers.consolidationId),
    )
    .where(
      and(
        inArray(consolidationMembers.fileId, fileIds),
        inArray(consolidations.status, ["CLOSED", "COMPLETED"]),
      ),
    )
    .limit(1);
  if (document || member) {
    throw new FileDomainError("FILE_HAS_ISSUED_DOCUMENTS", 409);
  }
}

/**
 * Leaves every OPEN consolidation the files belong to, so each one publishes
 * `consolidation.member_left` before the FK cascade would drop the row.
 * The caller is the delete's actor acting for the consolidation's company,
 * whose tenant access the shipment route already checked.
 */
async function leaveOpenConsolidations(
  tx: DbTx,
  fileIds: string[],
  actor: SecurityActorContext,
): Promise<void> {
  const rows = await tx
    .select({
      member: consolidationMembers,
      companyId: consolidations.companyId,
    })
    .from(consolidationMembers)
    .innerJoin(
      consolidations,
      eq(consolidations.id, consolidationMembers.consolidationId),
    )
    .where(
      and(
        inArray(consolidationMembers.fileId, fileIds),
        eq(consolidations.status, "OPEN"),
      ),
    );
  for (const { member, companyId } of rows) {
    const caller: FileCaller = {
      userId: actor.userId,
      companyId,
      role: actor.roles[0] ?? "OPERATOR",
      isSuperAdmin: false,
    };
    await leaveConsolidationInTx(tx, caller, member);
  }
}

// ==== 4. HELPERS ====

/** Publishes one shipment-file outbox event inside the transaction. */
async function publish(
  tx: DbTx,
  actor: SecurityActorContext,
  eventType: "file.deleted" | "file.link_removed",
  fileId: string,
  companyId: string,
  payload: Record<string, unknown>,
): Promise<void> {
  await outboxBus.publish(
    {
      eventType,
      producerContext: "shipment-files",
      aggregateType: "shipment_file",
      aggregateId: fileId,
      actor,
      payload: { ...payload, companyId, fileId },
    },
    tx,
  );
}
