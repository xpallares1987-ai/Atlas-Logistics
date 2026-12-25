/**
 * @file mletr-ledger.service.test.ts
 * @description Tests for the MLETR ledger service: writes inside a caller's
 * transaction, voiding a record, and the fence that keeps shipment-file
 * managed records out of the generic ledger endpoints (ADR 0092, delivery 3).
 * Every row lives on a `test_mlt_` shipment and is deleted in `afterAll`.
 * @module @atlas/services/mletr/mletr-ledger.service.test
 * @see docs/adr/0092-file-legs-documents-consolidations.md
 */
import { afterAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { eq, inArray } from "drizzle-orm";
import type { FastifyReply, FastifyRequest } from "fastify";
import { db } from "../../db/index.js";
import {
  companies,
  mletrEndorsementsLedger,
  mletrTransferableRecords,
  shipments,
  transportDocuments,
} from "../../db/schema/index.js";
import { scmOutboxMessages } from "../../db/schema/scm_foundation.js";
import {
  FILE_MANAGED_RECORD,
  MletrLedgerService,
} from "./mletr-ledger.service.js";
import { handleEndorseMletr } from "../../modules/smart-contracts/mletr-handlers.js";
import { createFile } from "../../modules/shipment-files/shipment-files.service.js";
import { deleteTestShipmentFiles } from "../../../tests/helpers/shipment-file-cleanup.js";

// ==== 1. FIXTURES ====

const suffix = randomUUID().slice(0, 8);
const companyId = `test_mlt_co_${suffix}`;
const shipmentIds: string[] = [];
const recordIds: string[] = [];
const fileIds: string[] = [];
let companyReady = false;

async function ensureCompany() {
  if (companyReady) return;
  await db.insert(companies).values({ id: companyId, name: "Test MLT Co" });
  companyReady = true;
}

/** A fresh `test_mlt_` shipment. */
async function newShipment(): Promise<string> {
  await ensureCompany();
  const id = `test_mlt_sh_${suffix}_${shipmentIds.length}`;
  shipmentIds.push(id);
  await db
    .insert(shipments)
    .values({ id, status: "ACTIVE", serviceType: "SEA", companyId });
  return id;
}

const createParams = (shipmentId: string) => ({
  shipmentId,
  documentReference: `HBL-TEST-${shipmentId}`,
  issuerName: "Test Issuer",
  consigneeName: "TO ORDER",
  signerName: "TEST_USER",
});

async function newRecord(shipmentId?: string): Promise<string> {
  const { recordId } = await MletrLedgerService.createTransferableRecord(
    createParams(shipmentId ?? (await newShipment())),
  );
  recordIds.push(recordId);
  return recordId;
}

const endorseToBank = (recordId: string) => ({
  recordId,
  toParty: "TEST_BANK",
  toRole: "BANK" as const,
  transferType: "PLEDGE_TO_BANK" as const,
  signerName: "TEST_USER",
});

const blocksOf = (recordId: string) =>
  db
    .select()
    .from(mletrEndorsementsLedger)
    .where(eq(mletrEndorsementsLedger.recordId, recordId));

const recordRow = async (recordId: string) =>
  (
    await db
      .select()
      .from(mletrTransferableRecords)
      .where(eq(mletrTransferableRecords.id, recordId))
  )[0];

/** Links the record to a `test_` transport document of a fresh file. */
async function linkToFile(recordId: string) {
  await ensureCompany();
  const agg = await createFile(
    {
      userId: `test_mlt_user_${suffix}`,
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
  fileIds.push(agg.file.id);
  await db.insert(transportDocuments).values({
    id: `test_mlt_doc_${recordId}`,
    fileId: agg.file.id,
    companyId,
    level: "HOUSE",
    documentType: "HBL",
    issuedByAtlas: true,
    status: "ISSUED",
    number: `HBL-TEST-${recordId}`,
    releaseType: "EBL",
    mletrRecordId: recordId,
  });
}

afterAll(async () => {
  await deleteTestShipmentFiles(fileIds);
  if (recordIds.length > 0) {
    await db
      .delete(mletrTransferableRecords)
      .where(inArray(mletrTransferableRecords.id, recordIds));
    await db
      .delete(scmOutboxMessages)
      .where(inArray(scmOutboxMessages.aggregateId, recordIds));
  }
  if (shipmentIds.length > 0) {
    await db
      .delete(mletrTransferableRecords)
      .where(inArray(mletrTransferableRecords.shipmentId, shipmentIds));
    await db.delete(shipments).where(inArray(shipments.id, shipmentIds));
  }
  await db.delete(companies).where(eq(companies.id, companyId));
});

// ==== 2. TRANSACTIONS ====

describe("MletrLedgerService inside a transaction", () => {
  it("create + endorse inside db.transaction with { tx } commits once", async () => {
    const shipmentId = await newShipment();
    const recordId = await db.transaction(async (tx) => {
      const created = await MletrLedgerService.createTransferableRecord(
        createParams(shipmentId),
        { tx },
      );
      await MletrLedgerService.endorseRecord(endorseToBank(created.recordId), {
        tx,
      });
      return created.recordId;
    });
    recordIds.push(recordId);
    expect(await blocksOf(recordId)).toHaveLength(2);
    expect((await recordRow(recordId)).totalEndorsements).toBe(2);
    expect(
      (await MletrLedgerService.verifyChainIntegrity(recordId)).isValid,
    ).toBe(true);
  });

  it("rolls back with the transaction", async () => {
    const recordId = await newRecord();
    await expect(
      db.transaction(async (tx) => {
        await MletrLedgerService.endorseRecord(endorseToBank(recordId), { tx });
        throw new Error("abort");
      }),
    ).rejects.toThrow("abort");
    expect((await recordRow(recordId)).totalEndorsements).toBe(1);
    const blocks = await blocksOf(recordId);
    expect(blocks.map((b) => b.blockNumber)).toEqual([1]);
  });
});

// ==== 3. VOID ====

describe("voidRecord", () => {
  it("voidRecord keeps the holder", async () => {
    const recordId = await newRecord();
    await MletrLedgerService.endorseRecord(endorseToBank(recordId));
    const result = await MletrLedgerService.voidRecord(
      recordId,
      "TEST_USER",
      "Document voided",
    );
    expect(result).toEqual({ recordId, newBlockNumber: 3, status: "VOIDED" });
    const row = await recordRow(recordId);
    expect(row.status).toBe("VOIDED");
    expect(row.currentHolder).toBe("TEST_BANK");
    expect(row.currentHolderRole).toBe("BANK");
    const blocks = await blocksOf(recordId);
    expect(blocks.find((b) => b.blockNumber === 3)?.transferType).toBe(
      "VOID_RECORD",
    );
    expect(
      (await MletrLedgerService.verifyChainIntegrity(recordId)).isValid,
    ).toBe(true);
  });
});

// ==== 4. FILE FENCE ====

describe("file-managed fence", () => {
  it("fence: writes refuse a file-managed record unless allowed", async () => {
    const recordId = await newRecord();
    await linkToFile(recordId);
    expect(await MletrLedgerService.isFileManaged(recordId)).toBe(true);

    await expect(
      MletrLedgerService.endorseRecord(endorseToBank(recordId)),
    ).rejects.toThrow(FILE_MANAGED_RECORD);
    await expect(
      MletrLedgerService.voidRecord(recordId, "TEST_USER", "x"),
    ).rejects.toThrow(FILE_MANAGED_RECORD);
    expect(await blocksOf(recordId)).toHaveLength(1);

    await MletrLedgerService.endorseRecord(endorseToBank(recordId), {
      allowFileManaged: true,
    });
    expect(await blocksOf(recordId)).toHaveLength(2);
  });

  it("findRecordByShipmentId skips file-managed records", async () => {
    const shipmentId = await newShipment();
    const free = await newRecord(shipmentId);
    await db
      .update(mletrTransferableRecords)
      .set({ createdAt: new Date(Date.now() - 60_000) })
      .where(eq(mletrTransferableRecords.id, free));
    const managed = await newRecord(shipmentId);
    await linkToFile(managed);
    const found = await MletrLedgerService.findRecordByShipmentId(shipmentId);
    expect(found?.record.id).toBe(free);

    const onlyManaged = await newShipment();
    await linkToFile(await newRecord(onlyManaged));
    expect(
      await MletrLedgerService.findRecordByShipmentId(onlyManaged),
    ).toBeNull();
  });

  it("handleEndorseMletr answers 400 on a file-managed record", async () => {
    const recordId = await newRecord();
    await linkToFile(recordId);
    const sent: { code?: number; body?: unknown } = {};
    const reply = {
      code(c: number) {
        sent.code = c;
        return this;
      },
      send(b: unknown) {
        sent.body = b;
        return this;
      },
    } as unknown as FastifyReply;
    const request = {
      body: { recordId, toParty: "TEST_BANK", toRole: "BANK" },
      user: { id: "test_mlt_user" },
    } as unknown as FastifyRequest;
    await handleEndorseMletr(request, reply);
    expect(sent.code).toBe(400);
    expect(sent.body).toMatchObject({ error: FILE_MANAGED_RECORD });
    expect(await blocksOf(recordId)).toHaveLength(1);
  });
});
