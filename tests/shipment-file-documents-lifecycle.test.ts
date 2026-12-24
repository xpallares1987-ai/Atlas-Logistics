/**
 * @file shipment-file-documents-lifecycle.test.ts
 * @description Service-level tests for issuing, amending, releasing and voiding
 * the transport documents of a shipment file (delivery 2), including series
 * numbering under concurrency and the sealed PDF. Each test gets its own
 * `test_sfl_*` company, so its number series starts at 1; deletes only its own
 * rows.
 * @module @atlas/tests/shipment-file-documents-lifecycle
 * @see docs/adr/0092-file-legs-documents-consolidations.md
 */
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import crypto, { randomUUID } from "node:crypto";
import fs from "node:fs";
import { and, eq, inArray } from "drizzle-orm";
import { db } from "../src/db/index.js";
import {
  companies,
  documentNumberSeries,
  documents,
  fileLinks,
  fileMilestones,
  shipmentFiles,
  shipments,
  transportDocuments,
} from "../src/db/schema/index.js";
import { scmOutboxMessages } from "../src/db/schema/scm_foundation.js";
import { DocumentSignerService } from "../src/services/documents/document-signer.service.js";
import { deleteTestShipmentFiles } from "./helpers/shipment-file-cleanup.js";
import { createFile } from "../src/modules/shipment-files/shipment-files.service.js";
import { addLeg } from "../src/modules/shipment-files/file-legs.service.js";
import {
  createDocument,
  patchDocument,
} from "../src/modules/shipment-files/transport-documents.service.js";
import {
  amendDocument,
  issueDocument,
  releaseDocument,
  voidDocument,
} from "../src/modules/shipment-files/transport-document-lifecycle.service.js";
import { readDocumentPdf } from "../src/modules/shipment-files/transport-document-pdf.js";
import {
  FileDomainError,
  type CreateDocumentBody,
  type FileCaller,
} from "../src/modules/shipment-files/shipment-files.schemas.js";

// ==== 1. FIXTURES ====

const suffix = randomUUID().slice(0, 8);
const year = new Date().getUTCFullYear();
const companyIds: string[] = [];
const fileIds: string[] = [];
const shipmentIds: string[] = [];

/** A forwarder file with a SEA leg, in a company of its own. */
async function setup() {
  const companyId = `test_sfl_co_${suffix}_${companyIds.length}`;
  companyIds.push(companyId);
  await db
    .insert(companies)
    .values({ id: companyId, name: `Test SFL Co ${companyId}` });
  const caller: FileCaller = {
    userId: `test_sfl_user_${suffix}`,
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

  const draft = async (extra: Partial<CreateDocumentBody> = {}) =>
    createDocument(caller, fileId, {
      level: "HOUSE",
      documentType: "HBL",
      issuedByAtlas: true,
      releaseType: "ORIGINAL",
      fromLegId: leg.id,
      toLegId: leg.id,
      ...extra,
    });
  const issue = (docId: string, opts?: { now?: Date }) =>
    issueDocument(caller, fileId, docId, opts);
  return { caller, companyId, fileId, legId: leg.id, draft, issue };
}

const hbl = (n: number, y = year) => `HBL-${y}-${String(n).padStart(5, "0")}`;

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

const pdfRow = async (id: string) =>
  (await db.select().from(documents).where(eq(documents.id, id)))[0];

const pdfRowsOf = (number: string, fileId: string, docId: string) =>
  db
    .select()
    .from(documents)
    .where(
      and(
        eq(documents.documentReference, number),
        eq(documents.url, `/api/files/${fileId}/documents/${docId}/pdf`),
      ),
    );

const milestonesOf = (docId: string) =>
  db
    .select()
    .from(fileMilestones)
    .where(
      and(
        eq(fileMilestones.scopeType, "DOCUMENT"),
        eq(fileMilestones.scopeRefId, docId),
      ),
    );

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

// ==== 2. TESTS ====

describe("transport document lifecycle", () => {
  afterEach(() => vi.restoreAllMocks());

  afterAll(async () => {
    await deleteTestShipmentFiles(fileIds);
    if (shipmentIds.length > 0) {
      await db.delete(shipments).where(inArray(shipments.id, shipmentIds));
    }
    await db.delete(companies).where(inArray(companies.id, companyIds));
  });

  // ---- issue ----

  it("issues a draft with the next series number", async () => {
    const { fileId, companyId, draft, issue } = await setup();
    const { id } = await draft();
    const doc = await issue(id);

    expect(doc.status).toBe("ISSUED");
    expect(doc.number).toBe(hbl(1));
    expect(doc.issuedAt).toBeInstanceOf(Date);
    expect(doc.pdfDocumentId).toMatch(/^doc_tdoc_[0-9a-f-]{36}$/);

    const row = await pdfRow(doc.pdfDocumentId!);
    expect(row).toMatchObject({
      type: "HBL",
      name: hbl(1),
      documentReference: hbl(1),
      status: "SIGNED",
      shipmentId: null,
      url: `/api/files/${fileId}/documents/${id}/pdf`,
      signerTitle: `Test SFL Co ${companyId}`,
    });
    expect(row.payloadData).toMatchObject({
      renderType: "HBL",
      blNumber: hbl(1),
    });
    const stored = fs.readFileSync(
      DocumentSignerService.storagePath(doc.pdfDocumentId!),
    );
    expect(row.sha256Hash).toBe(
      crypto.createHash("sha256").update(stored).digest("hex"),
    );
    expect(row.fileSize).toBe(stored.length);

    const milestones = await milestonesOf(id);
    expect(milestones).toHaveLength(1);
    expect(milestones[0].code).toBe("DOCUMENT_ISSUED");
    expect(milestones[0].source).toBe("SYSTEM");
    expect(milestones[0].actualAt).toEqual(doc.issuedAt);
    expect(await eventsOf(fileId, "file.document_issued")).toHaveLength(1);
  });

  it("links the PDF to the primary shipment of the file", async () => {
    const { fileId, companyId, draft, issue } = await setup();
    const shipmentId = `test_sfl_sh_${suffix}`;
    shipmentIds.push(shipmentId);
    await db.insert(shipments).values({
      id: shipmentId,
      status: "ACTIVE",
      serviceType: "SEA",
      companyId,
    });
    await db.insert(fileLinks).values({
      id: `test_sfl_link_${suffix}`,
      fileId,
      companyId,
      linkRole: "PRIMARY_SHIPMENT",
      shipmentId,
    });
    const doc = await issue((await draft()).id);
    expect((await pdfRow(doc.pdfDocumentId!)).shipmentId).toBe(shipmentId);
  });

  it("second issue takes 00002; a different year starts at 00001", async () => {
    const { draft, issue } = await setup();
    expect((await issue((await draft()).id)).number).toBe(hbl(1));
    expect((await issue((await draft()).id)).number).toBe(hbl(2));
    const next = new Date(Date.UTC(year + 1, 0, 2));
    const later = await issue((await draft()).id, { now: next });
    expect(later.number).toBe(hbl(1, year + 1));
    expect(later.issuedAt).toEqual(next);
  });

  it("a failed render consumes no number", async () => {
    const { caller, companyId, fileId, draft, issue } = await setup();
    const { id } = await draft();
    vi.spyOn(DocumentSignerService, "renderPdf").mockRejectedValueOnce(
      new Error("boom"),
    );
    await expectDomainError(issue(id), "DOCUMENT_RENDER_FAILED", 500);

    const [row] = await db
      .select()
      .from(transportDocuments)
      .where(eq(transportDocuments.id, id));
    expect(row.status).toBe("DRAFT");
    expect(row.number).toBeNull();
    expect(row.pdfDocumentId).toBeNull();
    expect(await pdfRowsOf(hbl(1), fileId, id)).toEqual([]);
    expect(
      await db
        .select()
        .from(documentNumberSeries)
        .where(eq(documentNumberSeries.companyId, companyId)),
    ).toEqual([]);
    expect((await issueDocument(caller, fileId, id)).number).toBe(hbl(1));
  });

  it("issues two drafts concurrently with consecutive numbers", async () => {
    const { fileId, draft, issue } = await setup();
    const a = await draft();
    const b = await draft();
    const docs = await Promise.all([issue(a.id), issue(b.id)]);

    expect(docs.map((d) => d.number).sort()).toEqual([hbl(1), hbl(2)]);
    for (const d of docs) {
      expect(await pdfRowsOf(d.number!, fileId, d.id)).toHaveLength(1);
      // The number printed on the PDF is the one taken.
      expect((await pdfRow(d.pdfDocumentId!)).payloadData).toMatchObject({
        blNumber: d.number,
      });
    }
  });

  it("tries again when the database is busy", async () => {
    const { draft, issue } = await setup();
    const { id } = await draft();
    const tx = vi
      .spyOn(db, "transaction")
      .mockRejectedValueOnce(new Error("SQLITE_BUSY: database is locked"));
    expect((await issue(id)).number).toBe(hbl(1));
    expect(tx).toHaveBeenCalledTimes(2);
  });

  it("issuing one draft twice at once issues it once", async () => {
    const { fileId, companyId, draft, issue } = await setup();
    const { id } = await draft();
    const results = await Promise.allSettled([issue(id), issue(id)]);

    expect(results.map((r) => r.status).sort()).toEqual([
      "fulfilled",
      "rejected",
    ]);
    const rejected = results.find((r) => r.status === "rejected");
    expect(rejected?.reason).toMatchObject({
      code: "DOCUMENT_STATUS_INVALID",
    });
    expect(await pdfRowsOf(hbl(1), fileId, id)).toHaveLength(1);
    const [series] = await db
      .select()
      .from(documentNumberSeries)
      .where(eq(documentNumberSeries.companyId, companyId));
    expect(series.nextNumber).toBe(2);
  });

  it("skips a series number a registered document of the file holds", async () => {
    const { companyId, draft, issue } = await setup();
    await draft({ issuedByAtlas: false, number: hbl(1) });
    const { id } = await draft();

    expect((await issue(id)).number).toBe(hbl(2));

    const [series] = await db
      .select()
      .from(documentNumberSeries)
      .where(eq(documentNumberSeries.companyId, companyId));
    expect(series.nextNumber).toBe(3);
  });

  it("gives up when registered documents hold every attempted number", async () => {
    const { draft, issue } = await setup();
    for (const n of [1, 2, 3]) {
      await draft({ issuedByAtlas: false, number: hbl(n) });
    }
    const { id } = await draft();
    await expectDomainError(issue(id), "DOCUMENT_NUMBER_CONFLICT", 409);
    // The three held numbers are behind the series now.
    expect((await issue(id)).number).toBe(hbl(4));
  });

  it("renders again when the draft changes during the render", async () => {
    const { caller, fileId, draft, issue } = await setup();
    const { id } = await draft({ goodsDescription: "Before" });
    const render = DocumentSignerService.renderPdf.bind(DocumentSignerService);
    vi.spyOn(DocumentSignerService, "renderPdf").mockImplementationOnce(
      async (type, data) => {
        await patchDocument(caller, fileId, id, { goodsDescription: "After" });
        return render(type, data);
      },
    );
    const doc = await issue(id);
    expect(doc.number).toBe(hbl(1));
    const payload = JSON.stringify(
      (await pdfRow(doc.pdfDocumentId!)).payloadData,
    );
    expect(payload).toContain("After");
    expect(payload).not.toContain("Before");
  });

  it("renders again when the series prefix changes during the render", async () => {
    const { companyId, draft, issue } = await setup();
    await issue((await draft()).id);
    const { id } = await draft();
    const render = DocumentSignerService.renderPdf.bind(DocumentSignerService);
    vi.spyOn(DocumentSignerService, "renderPdf").mockImplementationOnce(
      async (type, data) => {
        await db
          .update(documentNumberSeries)
          .set({ prefix: "TEST-NEW-" })
          .where(eq(documentNumberSeries.companyId, companyId));
        return render(type, data);
      },
    );
    const doc = await issue(id);
    // The refused take was rolled back, so sequence 2 is not skipped.
    expect(doc.number).toBe("TEST-NEW-00002");
    expect((await pdfRow(doc.pdfDocumentId!)).payloadData).toMatchObject({
      blNumber: "TEST-NEW-00002",
    });
  });

  it("gives up with DOCUMENT_NUMBER_CONFLICT when the series keeps moving", async () => {
    const { companyId, draft, issue } = await setup();
    await issue((await draft()).id);
    const { id } = await draft();
    const render = DocumentSignerService.renderPdf.bind(DocumentSignerService);
    const spy = vi
      .spyOn(DocumentSignerService, "renderPdf")
      .mockImplementation(async (type, data) => {
        const [s] = await db
          .select()
          .from(documentNumberSeries)
          .where(eq(documentNumberSeries.companyId, companyId));
        await db
          .update(documentNumberSeries)
          .set({ nextNumber: s.nextNumber + 1 })
          .where(eq(documentNumberSeries.id, s.id));
        return render(type, data);
      });
    await expectDomainError(issue(id), "DOCUMENT_NUMBER_CONFLICT", 409);
    expect(spy).toHaveBeenCalledTimes(3);
  });

  it("issue a HOUSE draft without a range is DOCUMENT_RANGE_REQUIRED", async () => {
    const { draft, issue } = await setup();
    const { id } = await draft({ fromLegId: undefined, toLegId: undefined });
    await expectDomainError(issue(id), "DOCUMENT_RANGE_REQUIRED", 422);
  });

  it("issue without a release type is RELEASE_TYPE_REQUIRED", async () => {
    const { draft, issue } = await setup();
    const { id } = await draft({ releaseType: undefined });
    await expectDomainError(issue(id), "RELEASE_TYPE_REQUIRED", 422);
  });

  it("issue on a SELLER-role file is DOCUMENT_ISSUE_NOT_ALLOWED", async () => {
    const { fileId, draft, issue } = await setup();
    const { id } = await draft();
    await db
      .update(shipmentFiles)
      .set({ userRole: "SELLER" })
      .where(eq(shipmentFiles.id, fileId));
    await expectDomainError(issue(id), "DOCUMENT_ISSUE_NOT_ALLOWED", 403);
  });

  // ---- PDF ----

  it("stays ISSUED when the storage write fails after the commit", async () => {
    const { caller, fileId, draft, issue } = await setup();
    const { id } = await draft();
    const write = vi.spyOn(fs, "writeFileSync").mockImplementationOnce(() => {
      throw new Error("disk full");
    });
    const doc = await issue(id);
    expect(write).toHaveBeenCalled();
    write.mockRestore();
    expect(doc.status).toBe("ISSUED");
    const target = DocumentSignerService.storagePath(doc.pdfDocumentId!);
    expect(fs.existsSync(target)).toBe(false);

    // A re-render is unsealed: it is served but never stored, so each read
    // renders again.
    const render = vi.spyOn(DocumentSignerService, "renderPdf");
    for (const reads of [1, 2]) {
      const { bytes } = await readDocumentPdf(caller, fileId, id);
      expect(bytes.subarray(0, 4).toString()).toBe("%PDF");
      expect(fs.existsSync(target)).toBe(false);
      expect(render).toHaveBeenCalledTimes(reads);
    }
  });

  it("re-renders the PDF when the stored file is missing", async () => {
    const { caller, fileId, draft, issue } = await setup();
    const { id } = await draft();
    await expectDomainError(
      readDocumentPdf(caller, fileId, id),
      "NOT_FOUND",
      404,
    );
    const doc = await issue(id);
    const target = DocumentSignerService.storagePath(doc.pdfDocumentId!);
    const stored = await readDocumentPdf(caller, fileId, id);
    expect(stored.number).toBe(doc.number);
    expect(stored.bytes.equals(fs.readFileSync(target))).toBe(true);
    fs.rmSync(target);

    const { bytes } = await readDocumentPdf(caller, fileId, id);
    expect(bytes.subarray(0, 4).toString()).toBe("%PDF");
    expect(fs.existsSync(target)).toBe(false);

    await expectDomainError(
      readDocumentPdf(
        { ...caller, companyId: `test_sfl_other_${suffix}` },
        fileId,
        id,
      ),
      "NOT_FOUND",
      404,
    );
  });

  // ---- amend ----

  it("amend raises the revision and keeps the number", async () => {
    const { caller, fileId, draft, issue } = await setup();
    const { id } = await draft();
    const issued = await issue(id);
    const amended = await amendDocument(caller, fileId, id);

    expect(amended.revision).toBe(1);
    expect(amended.number).toBe(issued.number);
    expect(amended.status).toBe("ISSUED");
    expect(amended.pdfDocumentId).not.toBe(issued.pdfDocumentId);
    expect(await pdfRow(issued.pdfDocumentId!)).toBeDefined();
    expect((await pdfRow(amended.pdfDocumentId!)).payloadData).toMatchObject({
      amendment: 1,
      blNumber: issued.number,
    });
    expect(
      fs.existsSync(DocumentSignerService.storagePath(amended.pdfDocumentId!)),
    ).toBe(true);
    expect(await eventsOf(fileId, "file.document_amended")).toHaveLength(1);
  });

  it("amend applies the changed fields to the stored document and the PDF", async () => {
    const { caller, fileId, draft, issue } = await setup();
    const { id } = await draft({ goodsDescription: "test_sfl_before" });
    const issued = await issue(id);

    const amended = await amendDocument(caller, fileId, id, {
      goodsDescription: "test_sfl_after",
      packages: 7,
    });

    expect(amended).toMatchObject({
      revision: 1,
      number: issued.number,
      status: "ISSUED",
      goodsDescription: "test_sfl_after",
      packages: 7,
    });
    expect((await pdfRow(amended.pdfDocumentId!)).payloadData).toMatchObject({
      amendment: 1,
      commodities: [{ description: "test_sfl_after", pieces: 7 }],
    });
  });

  it("amend refuses values an issued document cannot have and writes nothing", async () => {
    const { caller, fileId, draft, issue } = await setup();
    const { id } = await draft();
    const issued = await issue(id);

    await expectDomainError(
      amendDocument(caller, fileId, id, { fromLegId: null, toLegId: null }),
      "DOCUMENT_RANGE_REQUIRED",
      422,
    );
    await expectDomainError(
      amendDocument(caller, fileId, id, { releaseType: null }),
      "RELEASE_TYPE_REQUIRED",
      422,
    );
    await expectDomainError(
      amendDocument(caller, fileId, id, { shipperAddressId: "test_sfl_none" }),
      "ADDRESS_NOT_FOUND",
      422,
    );

    expect(await pdfRowsOf(issued.number!, fileId, id)).toHaveLength(1);
    expect(await eventsOf(fileId, "file.document_amended")).toHaveLength(0);
  });

  it("a failed render of an amendment stores none of its changes", async () => {
    const { caller, fileId, draft, issue } = await setup();
    const { id } = await draft();
    const issued = await issue(id);
    vi.spyOn(DocumentSignerService, "renderPdf").mockRejectedValueOnce(
      new Error("test_sfl_render"),
    );

    await expectDomainError(
      amendDocument(caller, fileId, id, { packages: 9 }),
      "DOCUMENT_RENDER_FAILED",
      500,
    );

    const [row] = await db
      .select()
      .from(transportDocuments)
      .where(eq(transportDocuments.id, id));
    expect(row).toMatchObject({
      revision: 0,
      packages: null,
      pdfDocumentId: issued.pdfDocumentId,
    });
  });

  it("amend on a draft or a registered document is DOCUMENT_STATUS_INVALID", async () => {
    const { caller, fileId, draft } = await setup();
    const registered = await draft({
      issuedByAtlas: false,
      number: `TEST-REG-${suffix}`,
    });
    for (const { id } of [registered, await draft()]) {
      await expectDomainError(
        amendDocument(caller, fileId, id),
        "DOCUMENT_STATUS_INVALID",
        409,
      );
    }
  });

  // ---- release and void ----

  it("release sets RELEASED and writes DOCUMENT_RELEASED", async () => {
    const { caller, fileId, draft, issue } = await setup();
    const { id } = await draft();
    await expectDomainError(
      releaseDocument(caller, fileId, id, {}),
      "DOCUMENT_STATUS_INVALID",
      409,
    );
    await issue(id);
    const released = await releaseDocument(caller, fileId, id, {});

    expect(released.status).toBe("RELEASED");
    expect(released.releasedAt).toBeInstanceOf(Date);
    const row = (await milestonesOf(id)).find(
      (m) => m.code === "DOCUMENT_RELEASED",
    );
    expect(row?.source).toBe("SYSTEM");
    expect(await eventsOf(fileId, "file.document_released")).toHaveLength(1);

    await expectDomainError(
      patchDocument(caller, fileId, id, { goodsDescription: "Late" }),
      "DOCUMENT_STATUS_INVALID",
      409,
    );
    const voided = await voidDocument(caller, fileId, id, { reason: "Test" });
    expect(voided.status).toBe("VOID");
  });

  it("a given release date is recorded as MANUAL", async () => {
    const { caller, fileId, draft, issue } = await setup();
    const { id } = await draft();
    await issue(id);
    const releasedAt = new Date("2026-03-05T12:00:00.000Z");
    const doc = await releaseDocument(caller, fileId, id, { releasedAt });
    expect(doc.releasedAt).toEqual(releasedAt);
    const row = (await milestonesOf(id)).find(
      (m) => m.code === "DOCUMENT_RELEASED",
    );
    expect(row?.source).toBe("MANUAL");
    expect(row?.actualAt).toEqual(releasedAt);
  });

  it("void needs a reason", async () => {
    const { caller, fileId, draft, issue } = await setup();
    const { id } = await draft();
    const issued = await issue(id);
    await expectDomainError(
      voidDocument(caller, fileId, id, { reason: "  " }),
      "VOID_REASON_REQUIRED",
      422,
    );
    const voided = await voidDocument(caller, fileId, id, {
      reason: " Wrong consignee ",
    });
    expect(voided.status).toBe("VOID");
    expect(voided.number).toBe(issued.number);
    expect(voided.voidReason).toBe("Wrong consignee");
    expect(voided.voidedAt).toBeInstanceOf(Date);
    expect(await milestonesOf(id)).toHaveLength(1);
    expect(await eventsOf(fileId, "file.document_voided")).toHaveLength(1);
  });
});
