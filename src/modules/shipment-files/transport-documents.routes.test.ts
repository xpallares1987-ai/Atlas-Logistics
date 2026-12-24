/**
 * @file transport-documents.routes.test.ts
 * @description Route tests for /api/files/:id/documents (ADR 0092). The default
 * caller is an ADMIN of a `test_tdr_*` company of this file, so its number
 * series starts at 1. A request with `x-test-foreign` runs as a non-super-admin
 * of another company, refused by the tenant guard with 403
 * TENANT_ACCESS_DENIED (ADR 0076). Deletes only the rows it created.
 * @module @atlas/modules/shipment-files/transport-documents-routes.test
 * @see docs/adr/0092-file-legs-documents-consolidations.md
 */
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";

const { companyId } = vi.hoisted(() => ({
  companyId: `test_tdr_co_${Math.random().toString(36).slice(2, 10)}`,
}));

vi.mock("../../middleware/auth.js", () => ({
  authMiddleware: vi.fn(
    async (req: { user?: unknown; headers: Record<string, unknown> }) => {
      req.user = req.headers["x-test-foreign"]
        ? {
            id: "test-tdr-foreign",
            role: "OPERATOR",
            companyId: "test_tdr_foreign_co",
          }
        : { id: "test-tdr-admin", role: "ADMIN", companyId };
    },
  ),
  requireRole: vi.fn(() => async () => {}),
}));

import { eq } from "drizzle-orm";
import app from "../../app.js";
import { db } from "../../db/index.js";
import {
  companies,
  documentNumberSeries,
  documents,
  transportDocuments,
} from "../../db/schema/index.js";
import { DocumentSignerService } from "../../services/documents/document-signer.service.js";
import { deleteTestShipmentFiles } from "../../../tests/helpers/shipment-file-cleanup.js";

// ==== 1. FIXTURES ====

const createdFileIds: string[] = [];
const FOREIGN = { "x-test-foreign": "1" };
const year = new Date().getUTCFullYear();

async function createFile(): Promise<{ fileId: string; legId: string }> {
  const res = await app.inject({
    method: "POST",
    url: "/api/files",
    payload: {
      role: "FORWARDER",
      actingFor: "BUYER",
      incotermRule: "EXW",
      incotermNamedPlace: "Valencia",
      title: "test_tdr_file",
    },
  });
  expect(res.statusCode).toBe(201);
  const fileId = res.json().file.id as string;
  createdFileIds.push(fileId);
  const leg = await app.inject({
    method: "POST",
    url: `/api/files/${fileId}/legs`,
    payload: { segmentCode: "MAIN_CARRIAGE", mode: "SEA" },
  });
  expect(leg.statusCode).toBe(201);
  return { fileId, legId: leg.json().id as string };
}

const post = (url: string, payload?: object) =>
  app.inject({ method: "POST", url, ...(payload ? { payload } : {}) });

/** A file with an HBL draft (or another house sea type) Atlas will issue. */
async function createDraft(documentType = "HBL") {
  const { fileId, legId } = await createFile();
  const res = await post(`/api/files/${fileId}/documents`, {
    level: "HOUSE",
    documentType,
    issuedByAtlas: true,
    releaseType: "ORIGINAL",
    fromLegId: legId,
    toLegId: legId,
  });
  expect(res.statusCode).toBe(201);
  const docId = res.json().id as string;
  return { fileId, docId, url: `/api/files/${fileId}/documents/${docId}` };
}

async function createIssued(documentType = "HBL") {
  const draft = await createDraft(documentType);
  const res = await post(`${draft.url}/issue`);
  expect(res.statusCode).toBe(200);
  return { ...draft, view: res.json() };
}

const storedPdfId = async (docId: string) =>
  (
    await db
      .select({ pdfDocumentId: transportDocuments.pdfDocumentId })
      .from(transportDocuments)
      .where(eq(transportDocuments.id, docId))
  )[0].pdfDocumentId as string;

const pdfRow = async (id: string) =>
  (await db.select().from(documents).where(eq(documents.id, id)))[0];

// ==== 2. TESTS ====

describe("Transport document routes", () => {
  beforeAll(async () => {
    await db
      .insert(companies)
      .values({ id: companyId, name: `Test TDR Co ${companyId}` });
    await app.ready();
  }, 60_000);

  afterAll(async () => {
    await deleteTestShipmentFiles(createdFileIds);
    await db.delete(companies).where(eq(companies.id, companyId));
    await app.close();
  });

  it("registers a document with 201 and rejects an invalid body with 400", async () => {
    const { fileId } = await createFile();
    const url = `/api/files/${fileId}/documents`;
    const res = await post(url, {
      level: "MASTER",
      documentType: "MBL",
      issuedByAtlas: false,
      number: "test_tdr_mbl_1",
      releaseType: "SEAWAY",
    });
    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({
      status: "ISSUED",
      number: "test_tdr_mbl_1",
    });

    const invalid = await post(url, {
      level: "BOAT",
      documentType: "MBL",
      issuedByAtlas: false,
    });
    expect(invalid.statusCode).toBe(400);
    expect(invalid.json().error).toBe("VALIDATION_ERROR");
  });

  it("patches a draft with 200 and rejects an empty patch with 400", async () => {
    const { url } = await createDraft();
    const res = await app.inject({
      method: "PATCH",
      url,
      payload: { packages: 7 },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().packages).toBe(7);

    const empty = await app.inject({ method: "PATCH", url, payload: {} });
    expect(empty.statusCode).toBe(400);
    expect(empty.json().error).toBe("VALIDATION_ERROR");
  });

  it("previews the number the issue then uses, without consuming it", async () => {
    const { url } = await createDraft();
    const preview = await app.inject({
      method: "GET",
      url: `${url}/issue-preview`,
    });
    expect(preview.statusCode).toBe(200);
    const again = await app.inject({
      method: "GET",
      url: `${url}/issue-preview`,
    });
    expect(again.json()).toEqual(preview.json());

    const issued = await post(`${url}/issue`);
    expect(issued.statusCode).toBe(200);
    expect(issued.json().status).toBe("ISSUED");
    expect(issued.json().number).toBe(preview.json().number);

    const after = await app.inject({
      method: "GET",
      url: `${url}/issue-preview`,
    });
    expect(after.statusCode).toBe(409);
    expect(after.json().error).toBe("DOCUMENT_STATUS_INVALID");
  });

  it("amends, releases and voids with 200; a void needs a reason", async () => {
    const { url } = await createIssued();
    const amended = await post(`${url}/amend`);
    expect(amended.statusCode).toBe(200);
    expect(amended.json().revision).toBe(1);

    const badDate = await post(`${url}/release`, { releasedAt: "yesterday" });
    expect(badDate.statusCode).toBe(400);

    // No body: released as of now.
    const released = await post(`${url}/release`);
    expect(released.statusCode).toBe(200);
    expect(released.json().status).toBe("RELEASED");

    const noReason = await post(`${url}/void`, {});
    expect(noReason.statusCode).toBe(422);
    expect(noReason.json().error).toBe("VOID_REASON_REQUIRED");

    const voided = await post(`${url}/void`, { reason: "test_wrong_goods" });
    expect(voided.statusCode).toBe(200);
    expect(voided.json()).toMatchObject({
      status: "VOID",
      voidReason: "test_wrong_goods",
    });
  });

  it("amends with a changed field and refuses a number in the body with 400", async () => {
    const { url, view } = await createIssued();
    const amended = await post(`${url}/amend`, { packages: 3 });
    expect(amended.statusCode).toBe(200);
    expect(amended.json()).toMatchObject({
      revision: 1,
      packages: 3,
      number: view.number,
    });

    for (const body of [
      { number: "test_tdr_other" },
      { level: "MASTER" },
      { documentType: "FBL" },
      { issuedAt: "2026-01-01T00:00:00Z" },
    ]) {
      const refused = await post(`${url}/amend`, body);
      expect(refused.statusCode).toBe(400);
      expect(refused.json().error).toBe("VALIDATION_ERROR");
    }
  });

  it("answers the owner's PDF as application/pdf named after the number", async () => {
    const { url, view } = await createIssued();
    const res = await app.inject({ method: "GET", url: `${url}/pdf` });
    expect(res.statusCode).toBe(200);
    expect(res.headers["content-type"]).toBe("application/pdf");
    expect(res.headers["content-disposition"]).toBe(
      `inline; filename="${view.number}.pdf"`,
    );
    expect(res.rawPayload.subarray(0, 4).toString()).toBe("%PDF");
  });

  it("sanitizes a number with a quote and a space in the filename", async () => {
    // Only Atlas documents have a PDF; their number carries the series prefix.
    await db.insert(documentNumberSeries).values({
      id: `test_tdr_dns_${companyId}`,
      companyId,
      documentType: "FBL",
      year,
      prefix: 'test "x" ',
      nextNumber: 1,
      padding: 3,
    });
    const { url, view } = await createIssued("FBL");
    expect(view.number).toBe('test "x" 001');
    const res = await app.inject({ method: "GET", url: `${url}/pdf` });
    expect(res.statusCode).toBe(200);
    expect(res.headers["content-disposition"]).toBe(
      'inline; filename="test__x__001.pdf"',
    );
  });

  it("answers 404 for the PDF of a draft", async () => {
    const { url } = await createDraft();
    const res = await app.inject({ method: "GET", url: `${url}/pdf` });
    expect(res.statusCode).toBe(404);
    expect(res.json().error).toBe("NOT_FOUND");
  });

  it("refuses another company's caller through the tenant guard", async () => {
    const { url } = await createIssued();
    const responses = await Promise.all(
      (
        [
          ["GET", `${url}/pdf`],
          ["GET", `${url}/issue-preview`],
          ["POST", `${url}/release`],
        ] as const
      ).map(([method, target]) =>
        app.inject({ method, url: target, headers: FOREIGN }),
      ),
    );
    // The central tenant guard (ADR 0076) answers before the service, whose
    // own cross-tenant answer is 404 (service tests).
    for (const res of responses) {
      expect(res.statusCode).toBe(403);
      expect(res.json().code).toBe("TENANT_ACCESS_DENIED");
    }
  });

  it("vault PDF route refuses transport document ids", async () => {
    const { docId } = await createIssued();
    const pdfId = await storedPdfId(docId);
    expect(pdfId).toMatch(/^doc_tdoc_/);
    const res = await app.inject({
      method: "GET",
      url: `/api/documents/${pdfId}/pdf`,
    });
    expect(res.statusCode).toBe(404);
    expect(res.json().error).toBe("Document PDF not found");
  });

  it.each([
    ["sign", { signedBy: "test_forger", signerTitle: "test_title" }],
    ["confirm", { sha256Hash: "test_forged_hash", fileSize: 1 }],
  ])(
    "vault %s route leaves a sealed transport PDF row unchanged",
    async (action, payload) => {
      const { docId } = await createIssued();
      const pdfId = await storedPdfId(docId);
      const sealed = await pdfRow(pdfId);
      for (const id of [pdfId, pdfId.toUpperCase()]) {
        const res = await post(`/api/documents/${id}/${action}`, payload);
        expect(res.statusCode).toBe(404);
      }
      expect(await pdfRow(pdfId)).toEqual(sealed);
    },
  );

  it("signDocument refuses a transport PDF id from any caller", async () => {
    const { docId } = await createIssued();
    const pdfId = await storedPdfId(docId);
    const sealed = await pdfRow(pdfId);
    await expect(
      DocumentSignerService.signDocument(pdfId, {
        signedBy: "test_forger",
        signerTitle: "test_title",
      }),
    ).rejects.toThrow(`Document with ID ${pdfId} not found`);
    expect(await pdfRow(pdfId)).toEqual(sealed);
  });

  it("vault PDF route refuses an upper-cased transport document id", async () => {
    const { docId } = await createIssued();
    const pdfId = await storedPdfId(docId);
    const res = await app.inject({
      method: "GET",
      url: `/api/documents/${pdfId.toUpperCase()}/pdf`,
    });
    expect(res.statusCode).toBe(404);
  });

  it("includes documents with rights and actions in the file aggregate", async () => {
    const { fileId, docId } = await createDraft();
    const res = await app.inject({
      method: "GET",
      url: `/api/files/${fileId}`,
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().documents).toEqual([
      expect.objectContaining({
        id: docId,
        canEdit: true,
        canIssue: true,
        actions: expect.objectContaining({ issue: true, release: false }),
      }),
    ]);
  });
});
