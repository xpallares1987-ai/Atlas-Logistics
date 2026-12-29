/**
 * @file shipment-file-cleanup.ts
 * @description Shared, scoped teardown for tests that create shipment files
 * (ADR 0091, ADR 0092). Deletes exactly the files a test names plus everything
 * hanging off them (estimates, milestones, cost shares with their `costs` rows,
 * transport documents with their air waybills, PDFs and MLETR eBL records, legs, segments, links), the number series of their `test_`
 * companies and their outbox events,
 * so test suites never leave orphans in the shared SQLite WAL database and
 * never run unconstrained table wipes that would destroy seed fixtures.
 * @module tests/helpers/shipment-file-cleanup
 * @see AGENTS.md (Scoped Test Teardown & Seed Fixture Preservation)
 */
import fs from "node:fs";
import path from "node:path";
import { and, inArray, or, sql, type SQL } from "drizzle-orm";
import { db } from "../../src/db/index.js";
import {
  airwayBills,
  consolidationCapacityUnits,
  consolidationCostAllocations,
  consolidationMasterCosts,
  consolidationMembers,
  consolidationMilestones,
  consolidations,
  costs,
  documentNumberSeries,
  documents,
  fileLegs,
  fileLinks,
  fileMilestoneCorrections,
  fileMilestoneEstimates,
  fileMilestones,
  filePhaseSegments,
  mletrTransferableRecords,
  shipmentFiles,
  transportDocuments,
} from "../../src/db/schema/index.js";
import { scmOutboxMessages } from "../../src/db/schema/scm_foundation.js";

// ==== 1. TRANSPORT DOCUMENTS ====

/**
 * Deletes the transport documents of the files, then their air waybills, their
 * MLETR records (the ledger blocks cascade), their PDF rows and files, and the
 * number series of the files' `test_` companies. Documents go first because
 * they restrict both the air waybills and the MLETR records.
 */
async function deleteTestTransportDocuments(ids: string[]): Promise<void> {
  const rows = await db
    .select({
      airwayBillId: transportDocuments.airwayBillId,
      mletrRecordId: transportDocuments.mletrRecordId,
    })
    .from(transportDocuments)
    .where(inArray(transportDocuments.fileId, ids));
  await db
    .delete(transportDocuments)
    .where(inArray(transportDocuments.fileId, ids));

  const awbIds = rows.flatMap((r) => (r.airwayBillId ? [r.airwayBillId] : []));
  if (awbIds.length > 0) {
    await db.delete(airwayBills).where(inArray(airwayBills.id, awbIds));
  }
  const recordIds = rows.flatMap((r) =>
    r.mletrRecordId ? [r.mletrRecordId] : [],
  );
  if (recordIds.length > 0) {
    await db
      .delete(mletrTransferableRecords)
      .where(inArray(mletrTransferableRecords.id, recordIds));
  }

  const pdfRows = await db
    .delete(documents)
    .where(
      and(
        sql`substr(${documents.id}, 1, 9) = 'doc_tdoc_'`,
        or(
          ...ids.map(
            (id) =>
              sql`instr(${documents.url}, ${`/api/files/${id}/documents/`}) > 0`,
          ),
        ),
      ),
    )
    .returning({ id: documents.id });
  for (const { id } of pdfRows) {
    fs.rmSync(path.join(process.cwd(), "data", "documents", `${id}.pdf`), {
      force: true,
    });
  }

  const companyIds = (
    await db
      .select({ companyId: shipmentFiles.companyId })
      .from(shipmentFiles)
      .where(inArray(shipmentFiles.id, ids))
  )
    .map((f) => f.companyId)
    .filter((id) => id.startsWith("test_"));
  if (companyIds.length > 0) {
    await db
      .delete(documentNumberSeries)
      .where(inArray(documentNumberSeries.companyId, companyIds));
  }
}

// ==== 2. SHARES ====

/** Deletes the shares matching `where`, after the `costs` rows they posted. */
async function deleteTestShares(where: SQL): Promise<void> {
  const shares = await db
    .select({ costId: consolidationCostAllocations.costId })
    .from(consolidationCostAllocations)
    .where(where);
  const costIds = shares.flatMap((s) => (s.costId ? [s.costId] : []));
  if (costIds.length > 0) {
    await db.delete(costs).where(inArray(costs.id, costIds));
  }
  await db.delete(consolidationCostAllocations).where(where);
}

// ==== 3. CLEANUP ====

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
  // Links first (they restrict air waybills), documents before the legs they use.
  await db.delete(fileLinks).where(inArray(fileLinks.fileId, ids));
  await deleteTestShares(inArray(consolidationCostAllocations.fileId, ids));
  // Memberships restrict their legs and point at the files' house documents.
  await db
    .delete(consolidationMembers)
    .where(inArray(consolidationMembers.fileId, ids));
  await deleteTestTransportDocuments(ids);
  await db.delete(fileLegs).where(inArray(fileLegs.fileId, ids));
  await db
    .delete(filePhaseSegments)
    .where(inArray(filePhaseSegments.fileId, ids));
  await db.delete(shipmentFiles).where(inArray(shipmentFiles.id, ids));
  await db
    .delete(scmOutboxMessages)
    .where(inArray(scmOutboxMessages.aggregateId, ids));
}

// ==== 4. CONSOLIDATIONS ====

/**
 * Deletes the given consolidations with their milestones, members and master
 * documents, and clears `file_legs.consolidation_id` on their member legs.
 * Child consolidations must be listed too (the parent FK restricts); they are
 * detached from their parent first. Unknown ids are ignored.
 *
 * @param consolidationIds - Ids of the consolidations the test created.
 */
export async function deleteTestConsolidations(
  consolidationIds: readonly string[],
): Promise<void> {
  const ids = [...new Set(consolidationIds)];
  if (ids.length === 0) return;

  await db
    .delete(consolidationMilestones)
    .where(inArray(consolidationMilestones.consolidationId, ids));
  const lineIds = (
    await db
      .select({ id: consolidationMasterCosts.id })
      .from(consolidationMasterCosts)
      .where(inArray(consolidationMasterCosts.consolidationId, ids))
  ).map((l) => l.id);
  if (lineIds.length > 0) {
    await deleteTestShares(
      inArray(consolidationCostAllocations.masterCostId, lineIds),
    );
    await db
      .delete(consolidationMasterCosts)
      .where(inArray(consolidationMasterCosts.id, lineIds));
  }
  await db
    .delete(consolidationCapacityUnits)
    .where(inArray(consolidationCapacityUnits.consolidationId, ids));
  await db
    .delete(consolidationMembers)
    .where(inArray(consolidationMembers.consolidationId, ids));
  await db
    .update(fileLegs)
    .set({ consolidationId: null })
    .where(inArray(fileLegs.consolidationId, ids));
  await db
    .delete(transportDocuments)
    .where(inArray(transportDocuments.consolidationId, ids));
  await db
    .update(consolidations)
    .set({ parentConsolidationId: null })
    .where(inArray(consolidations.id, ids));
  await db.delete(consolidations).where(inArray(consolidations.id, ids));
  await db
    .delete(scmOutboxMessages)
    .where(inArray(scmOutboxMessages.aggregateId, ids));
}
