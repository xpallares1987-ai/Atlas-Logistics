/**
 * @file file-shipment-cascade.service.ts
 * @description Shipment-delete cascade for the shipment file (ADR 0091 phase
 * 1.1). `file_links.shipment_id` is `ON DELETE RESTRICT` by design, so a
 * shipment delete must first remove what points at it, inside the caller's
 * transaction: the file whose PRIMARY_SHIPMENT link targets the shipment is
 * deleted (segments, milestones, estimates and its other links follow through
 * the `ON DELETE CASCADE` foreign keys), and links of other files that target
 * the shipment (HOUSE_SHIPMENT) are detached so those files survive.
 * @module @atlas/modules/shipment-files/cascade
 * @see docs/adr/0091-role-aware-door-to-door-shipment-file.md
 */
import { eq, inArray } from "drizzle-orm";
import { fileLinks, shipmentFiles } from "../../db/schema/index.js";
import { outboxBus } from "../../scm/kernel/outbox-bus.js";
import type { SecurityActorContext } from "../../scm/kernel/primitives.js";
import type { DbTx } from "./file-backfill.service.js";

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

// ==== 3. HELPERS ====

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
