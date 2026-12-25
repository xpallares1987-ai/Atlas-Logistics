/**
 * @file transport-document-ebl.service.test.ts
 * @description Service tests for the eBL of a shipment file transport document
 * (ADR 0092, delivery 3): issuing an EBL house bill creates its MLETR record in
 * the same transaction, amend and void follow the record, and the read model
 * carries its summary. Every row hangs off a `test_ebl_` company and is
 * deleted in `afterAll`.
 * @module @atlas/modules/shipment-files/transport-document-ebl.service.test
 * @see docs/adr/0092-file-legs-documents-consolidations.md
 */
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import { db } from "../../db/index.js";
import {
  addresses,
  companies,
  documentNumberSeries,
  documents,
  fileLinks,
  mletrTransferableRecords,
  shipments,
  transportDocuments,
} from "../../db/schema/index.js";
import { scmOutboxMessages } from "../../db/schema/scm_foundation.js";
import { outboxBus } from "../../scm/kernel/outbox-bus.js";
import { MletrLedgerService } from "../../services/mletr/mletr-ledger.service.js";
import { deleteTestShipmentFiles } from "../../../tests/helpers/shipment-file-cleanup.js";
import { createFile } from "./shipment-files.service.js";
import { addLeg } from "./file-legs.service.js";
import { loadFileForCaller } from "./file-milestones.service.js";
import {
  createDocument,
  getDocumentView,
} from "./transport-documents.service.js";
import {
  amendDocument,
  issueDocument,
  releaseDocument,
  voidDocument,
} from "./transport-document-lifecycle.service.js";
import {
  FileDomainError,
  type CreateDocumentBody,
  type FileCaller,
} from "./shipment-files.schemas.js";

// ==== 1. FIXTURES ====

const suffix = randomUUID().slice(0, 8);
const year = new Date().getUTCFullYear();
const companyIds: string[] = [];
const fileIds: string[] = [];
const shipmentIds: string[] = [];
const addressIds: string[] = [];

/** A forwarder file with a SEA leg and party addresses, in its own company. */
async function setup(opts: { primary?: boolean } = {}) {
  const n = companyIds.length;
  const companyId = `test_ebl_co_${suffix}_${n}`;
  companyIds.push(companyId);
  await db
    .insert(companies)
    .values({ id: companyId, name: `Test EBL Co ${n}` });
  const caller: FileCaller = {
    userId: `test_ebl_user_${suffix}`,
    companyId,
    role: "OPERATOR",
    isSuperAdmin: false,
  };
  const agg = await createFile(caller, {
    role: "FORWARDER",
    actingFor: "BUYER",
    incotermRule: "EXW",
    incotermNamedPlace: "Valencia",
    primaryMode: "SEA_FCL",
  });
  const fileId = agg.file.id;
  fileIds.push(fileId);
  const leg = await addLeg(caller, fileId, {
    segmentCode: "MAIN_CARRIAGE",
    mode: "SEA",
  });

  const addr = {
    issuer: `test_ebl_addr_iss_${suffix}_${n}`,
    consignee: `test_ebl_addr_cne_${suffix}_${n}`,
    other: `test_ebl_addr_oth_${suffix}_${n}`,
  };
  addressIds.push(...Object.values(addr));
  const base = {
    companyId,
    street1: "Test Street 1",
    zipCode: "00000",
    city: "Test City",
    country: "ES",
  };
  await db.insert(addresses).values([
    {
      ...base,
      id: addr.issuer,
      addressType: "FFC",
      companyName: "Test Issuer",
    },
    {
      ...base,
      id: addr.consignee,
      addressType: "DAG",
      companyName: "Test Consignee",
    },
    {
      ...base,
      id: addr.other,
      addressType: "DAG",
      companyName: "Test Other",
    },
  ]);

  const shipmentId = `test_ebl_sh_${suffix}_${n}`;
  if (opts.primary !== false) {
    shipmentIds.push(shipmentId);
    await db.insert(shipments).values({
      id: shipmentId,
      status: "ACTIVE",
      serviceType: "SEA",
      companyId,
    });
    await db.insert(fileLinks).values({
      id: `test_ebl_link_${suffix}_${n}`,
      fileId,
      companyId,
      linkRole: "PRIMARY_SHIPMENT",
      shipmentId,
    });
  }

  const draft = async (extra: Partial<CreateDocumentBody> = {}) =>
    createDocument(caller, fileId, {
      level: "HOUSE",
      documentType: "HBL",
      issuedByAtlas: true,
      releaseType: "EBL",
      fromLegId: leg.id,
      toLegId: leg.id,
      issuerAddressId: addr.issuer,
      consigneeAddressId: addr.consignee,
      ...extra,
    });
  const issue = (docId: string) => issueDocument(caller, fileId, docId);
  return { caller, companyId, fileId, shipmentId, addr, draft, issue };
}

async function expectDomainError(
  p: Promise<unknown>,
  code: string,
  status: number,
) {
  const err = await p.then(
    () => null,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(FileDomainError);
  expect((err as FileDomainError).code).toBe(code);
  expect((err as FileDomainError).status).toBe(status);
}

const recordOf = async (recordId: string) =>
  (
    await db
      .select()
      .from(mletrTransferableRecords)
      .where(eq(mletrTransferableRecords.id, recordId))
  )[0];

const docRow = async (docId: string) =>
  (
    await db
      .select()
      .from(transportDocuments)
      .where(eq(transportDocuments.id, docId))
  )[0];

const eventsOf = (fileId: string, eventType: string) =>
  db
    .select()
    .from(scmOutboxMessages)
    .where(
      and(
        eq(scmOutboxMessages.aggregateId, fileId),
        eq(scmOutboxMessages.eventType, eventType),
      ),
    );

const seriesRow = async (companyId: string) =>
  (
    await db
      .select()
      .from(documentNumberSeries)
      .where(
        and(
          eq(documentNumberSeries.companyId, companyId),
          eq(documentNumberSeries.documentType, "HBL"),
          eq(documentNumberSeries.year, year),
        ),
      )
  )[0];

const pledge = (recordId: string) =>
  MletrLedgerService.endorseRecord(
    {
      recordId,
      toParty: "TEST_BANK",
      toRole: "BANK",
      transferType: "PLEDGE_TO_BANK",
      signerName: "TEST_USER",
    },
    { allowFileManaged: true },
  );

// ==== 2. TESTS ====

describe("eBL of a shipment file transport document", () => {
  afterEach(() => vi.restoreAllMocks());

  afterAll(async () => {
    await deleteTestShipmentFiles(fileIds);
    if (shipmentIds.length > 0) {
      await db
        .delete(mletrTransferableRecords)
        .where(inArray(mletrTransferableRecords.shipmentId, shipmentIds));
      await db.delete(shipments).where(inArray(shipments.id, shipmentIds));
    }
    await db.delete(addresses).where(inArray(addresses.id, addressIds));
    await db.delete(companies).where(inArray(companies.id, companyIds));
  });

  // ---- issue ----

  it("issuing an EBL HBL creates the record", async () => {
    const { fileId, shipmentId, issue, draft } = await setup();
    const doc = await issue((await draft()).id);

    expect(doc.mletrRecordId).toBeTruthy();
    const record = await recordOf(doc.mletrRecordId!);
    expect(record.documentId).toBe(doc.pdfDocumentId);
    expect(record.shipmentId).toBe(shipmentId);
    expect(record.documentReference).toBe(doc.number);
    expect(record.status).toBe("ISSUED");
    expect(record.currentHolderRole).toBe("SHIPPER");
    expect(record.issuerName).toBe("Test Issuer");
    expect(record.consigneeName).toBe("Test Consignee");
    expect(await eventsOf(fileId, "file.ebl_issued")).toHaveLength(1);
  });

  it("no primary shipment → 422 EBL_REQUIRES_PRIMARY_SHIPMENT", async () => {
    const { companyId, fileId, draft, issue } = await setup({
      primary: false,
    });
    const { id } = await draft();
    await expectDomainError(issue(id), "EBL_REQUIRES_PRIMARY_SHIPMENT", 422);

    const row = await docRow(id);
    expect(row.status).toBe("DRAFT");
    expect(row.mletrRecordId).toBeNull();
    expect((await seriesRow(companyId))?.nextNumber ?? 1).toBe(1);
    const pdfs = await db
      .select()
      .from(documents)
      .where(eq(documents.url, `/api/files/${fileId}/documents/${id}/pdf`));
    expect(pdfs).toHaveLength(0);
  });

  it("consignee fallback", async () => {
    const { draft, issue } = await setup();
    const doc = await issue(
      (
        await draft({
          consigneeAddressId: undefined,
          issuerAddressId: undefined,
        })
      ).id,
    );
    const record = await recordOf(doc.mletrRecordId!);
    expect(record.consigneeName).toBe("TO ORDER");
    expect(record.issuerName).toMatch(/^Test EBL Co \d+$/);
  });

  it("rollback", async () => {
    const { companyId, shipmentId, draft, issue } = await setup();
    const { id } = await draft();
    const original = outboxBus.publish.bind(outboxBus);
    vi.spyOn(outboxBus, "publish").mockImplementation(async (...args) => {
      if (args[0].eventType === "file.ebl_issued") {
        throw new Error("outbox down");
      }
      return original(...args);
    });
    const before = (await seriesRow(companyId))?.nextNumber ?? 1;

    await expect(issue(id)).rejects.toThrow("outbox down");

    const row = await docRow(id);
    expect(row.status).toBe("DRAFT");
    expect(row.number).toBeNull();
    expect(row.mletrRecordId).toBeNull();
    const records = await db
      .select()
      .from(mletrTransferableRecords)
      .where(eq(mletrTransferableRecords.shipmentId, shipmentId));
    expect(records).toHaveLength(0);
    expect((await seriesRow(companyId))?.nextNumber ?? 1).toBe(before);
  });

  // ---- amend ----

  it("amend while ISSUED moves documentId", async () => {
    const { caller, fileId, draft, issue } = await setup();
    const doc = await issue((await draft()).id);
    const amended = await amendDocument(caller, fileId, doc.id, {});

    expect(amended.pdfDocumentId).not.toBe(doc.pdfDocumentId);
    const record = await recordOf(doc.mletrRecordId!);
    expect(record.documentId).toBe(amended.pdfDocumentId);
    expect(record.totalEndorsements).toBe(1);
  });

  it("amend locks", async () => {
    const { caller, fileId, addr, draft, issue } = await setup();
    const doc = await issue((await draft()).id);

    await expectDomainError(
      amendDocument(caller, fileId, doc.id, { releaseType: "ORIGINAL" }),
      "EBL_AMEND_LOCKED",
      409,
    );
    await expectDomainError(
      amendDocument(caller, fileId, doc.id, { consigneeAddressId: addr.other }),
      "EBL_AMEND_LOCKED",
      409,
    );
    await pledge(doc.mletrRecordId!);
    await expectDomainError(
      amendDocument(caller, fileId, doc.id, {}),
      "DOCUMENT_STATUS_INVALID",
      409,
    );
  });

  // ---- release and void ----

  it("release is refused on an eBL document", async () => {
    const { caller, fileId, draft, issue } = await setup();
    const doc = await issue((await draft()).id);
    await expectDomainError(
      releaseDocument(caller, fileId, doc.id, {}),
      "DOCUMENT_STATUS_INVALID",
      409,
    );
  });

  it("void voids the record", async () => {
    const { caller, fileId, draft, issue } = await setup();
    const doc = await issue((await draft()).id);
    await pledge(doc.mletrRecordId!);

    const voided = await voidDocument(caller, fileId, doc.id, {
      reason: "Issued in error",
    });
    expect(voided.status).toBe("VOID");
    const record = await recordOf(doc.mletrRecordId!);
    expect(record.status).toBe("VOIDED");
    expect(record.currentHolder).toBe("TEST_BANK");
    expect(record.currentHolderRole).toBe("BANK");
    expect(await eventsOf(fileId, "file.ebl_voided")).toHaveLength(1);
  });

  it("void after surrender", async () => {
    const { caller, fileId, draft, issue } = await setup();
    const doc = await issue((await draft()).id);
    await MletrLedgerService.surrenderRecord(
      doc.mletrRecordId!,
      "Test Issuer",
      "TEST_USER",
      undefined,
      { allowFileManaged: true },
    );

    await expectDomainError(
      voidDocument(caller, fileId, doc.id, { reason: "Too late" }),
      "EBL_RECORD_SURRENDERED",
      409,
    );
    expect((await docRow(doc.id)).status).toBe("ISSUED");
    expect((await recordOf(doc.mletrRecordId!)).status).toBe("SURRENDERED");
    expect(await eventsOf(fileId, "file.ebl_voided")).toHaveLength(0);
  });

  // ---- read model ----

  it("the view carries the summary", async () => {
    const { caller, fileId, draft, issue } = await setup();
    const doc = await issue((await draft()).id);
    const file = await loadFileForCaller(db, caller, fileId);
    const view = await getDocumentView(db, file, caller, doc.id);

    expect(view.ebl).toEqual({
      recordId: doc.mletrRecordId,
      status: "ISSUED",
      currentHolder: "Test Issuer",
      currentHolderRole: "SHIPPER",
      totalEndorsements: 1,
    });
    expect(view.actions.endorse).toBe(true);
    expect(view.actions.surrender).toBe(true);
    expect(view.actions.release).toBe(false);
  });
});
