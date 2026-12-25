/**
 * @file shipment-file-cleanup.test.ts
 * @description Proves the shared shipment file teardown also removes the MLETR
 * records (and their ledger blocks) linked to the files' transport documents,
 * and leaves unrelated MLETR records alone.
 * @module @atlas/tests/helpers/shipment-file-cleanup
 * @see docs/adr/0092-file-legs-documents-consolidations.md
 */
import { afterAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { eq, inArray } from "drizzle-orm";
import { db } from "../../src/db/index.js";
import {
  companies,
  mletrEndorsementsLedger,
  mletrTransferableRecords,
  transportDocuments,
} from "../../src/db/schema/index.js";
import { deleteTestShipmentFiles } from "./shipment-file-cleanup.js";
import { createFile } from "../../src/modules/shipment-files/shipment-files.service.js";

// ==== 1. FIXTURES ====

const suffix = randomUUID().slice(0, 8);
const companyId = `test_sfc_co_${suffix}`;
let fileId = "";
const linkedRecordId = `test_mletr_linked_${suffix}`;
const otherRecordId = `test_mletr_other_${suffix}`;

/** A bare MLETR record on the canonical shipment, with no ledger blocks. */
function recordRow(id: string) {
  const now = new Date();
  return {
    id,
    shipmentId: "sh_demo_01",
    documentReference: `HBL-TEST-${id}`,
    currentHolder: "Test Shipper",
    issuerName: "Test Issuer",
    consigneeName: "TO ORDER",
    genesisHash: "0".repeat(64),
    latestTxHash: "0".repeat(64),
    createdAt: now,
    updatedAt: now,
  };
}

afterAll(async () => {
  if (fileId) await deleteTestShipmentFiles([fileId]);
  await db
    .delete(mletrTransferableRecords)
    .where(
      inArray(mletrTransferableRecords.id, [linkedRecordId, otherRecordId]),
    );
  await db.delete(companies).where(eq(companies.id, companyId));
});

// ==== 2. TESTS ====

describe("deleteTestShipmentFiles", () => {
  it("deletes the MLETR records linked to the files' documents", async () => {
    await db.insert(companies).values({ id: companyId, name: "Test SFC Co" });
    const agg = await createFile(
      {
        userId: `test_sfc_user_${suffix}`,
        companyId,
        role: "OPERATOR",
        isSuperAdmin: false,
      },
      {
        role: "FORWARDER",
        actingFor: "BUYER",
        incotermRule: "EXW",
        incotermNamedPlace: "Valencia",
        primaryMode: "SEA_FCL",
      },
    );
    fileId = agg.file.id;
    await db
      .insert(mletrTransferableRecords)
      .values([recordRow(linkedRecordId), recordRow(otherRecordId)]);
    const now = new Date();
    await db.insert(mletrEndorsementsLedger).values({
      id: `test_blk_${suffix}`,
      recordId: linkedRecordId,
      blockNumber: 1,
      previousHash: "0".repeat(64),
      txHash: "1".repeat(64),
      transferType: "ORIGINAL_ISSUE",
      fromParty: "Test Issuer",
      toParty: "Test Shipper",
      signerName: "TEST_USER",
      signature: "sig",
      details: "issue",
      timestamp: now,
      createdAt: now,
    });
    await db.insert(transportDocuments).values({
      id: `test_sfc_doc_${suffix}`,
      fileId,
      companyId,
      level: "HOUSE",
      documentType: "HBL",
      issuedByAtlas: true,
      status: "ISSUED",
      number: `HBL-TEST-${suffix}`,
      releaseType: "EBL",
      mletrRecordId: linkedRecordId,
    });

    await deleteTestShipmentFiles([fileId]);

    const records = await db
      .select({ id: mletrTransferableRecords.id })
      .from(mletrTransferableRecords)
      .where(
        inArray(mletrTransferableRecords.id, [linkedRecordId, otherRecordId]),
      );
    expect(records.map((r) => r.id)).toEqual([otherRecordId]);
    const blocks = await db
      .select()
      .from(mletrEndorsementsLedger)
      .where(eq(mletrEndorsementsLedger.recordId, linkedRecordId));
    expect(blocks).toHaveLength(0);
    const docs = await db
      .select()
      .from(transportDocuments)
      .where(eq(transportDocuments.fileId, fileId));
    expect(docs).toHaveLength(0);
  });
});
