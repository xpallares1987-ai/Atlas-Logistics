/**
 * @file shipment-file-cleanup.ts
 * @description Shared, scoped teardown for tests that create shipment files
 * (ADR 0091). Deletes exactly the files a test names plus everything hanging
 * off them (estimates, milestones, legs, segments, links) and their outbox events,
 * so test suites never leave orphans in the shared SQLite WAL database and
 * never run unconstrained table wipes that would destroy seed fixtures.
 * @module tests/helpers/shipment-file-cleanup
 * @see AGENTS.md (Scoped Test Teardown & Seed Fixture Preservation)
 */
import { inArray } from "drizzle-orm";
import { db } from "../../src/db/index.js";
import {
  fileLegs,
  fileLinks,
  fileMilestoneCorrections,
  fileMilestoneEstimates,
  fileMilestones,
  filePhaseSegments,
  shipmentFiles,
} from "../../src/db/schema/index.js";
import { scmOutboxMessages } from "../../src/db/schema/scm_foundation.js";

// ==== 1. CLEANUP ====

/**
 * Deletes the given shipment files, their child rows and their outbox
 * messages. Children are removed explicitly, child-first, so the teardown
 * works whether or not the connection enforces the `ON DELETE CASCADE`
 * foreign keys. Unknown or already deleted ids are ignored.
 *
 * @param fileIds - Ids of the files the test created (lazily or directly).
 */
export async function deleteTestShipmentFiles(
  fileIds: readonly string[],
): Promise<void> {
  const ids = [...new Set(fileIds)];
  if (ids.length === 0) return;

  const milestoneIds = (
    await db
      .select({ id: fileMilestones.id })
      .from(fileMilestones)
      .where(inArray(fileMilestones.fileId, ids))
  ).map((m) => m.id);
  if (milestoneIds.length > 0) {
    await db
      .delete(fileMilestoneEstimates)
      .where(inArray(fileMilestoneEstimates.milestoneId, milestoneIds));
  }
  await db
    .delete(fileMilestoneCorrections)
    .where(inArray(fileMilestoneCorrections.fileId, ids));
  await db.delete(fileMilestones).where(inArray(fileMilestones.fileId, ids));
  await db.delete(fileLegs).where(inArray(fileLegs.fileId, ids));
  await db
    .delete(filePhaseSegments)
    .where(inArray(filePhaseSegments.fileId, ids));
  await db.delete(fileLinks).where(inArray(fileLinks.fileId, ids));
  await db.delete(shipmentFiles).where(inArray(shipmentFiles.id, ids));
  await db
    .delete(scmOutboxMessages)
    .where(inArray(scmOutboxMessages.aggregateId, ids));
}
