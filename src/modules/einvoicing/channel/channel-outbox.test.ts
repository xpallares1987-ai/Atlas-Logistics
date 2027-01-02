/**
 * @file channel-outbox.test.ts
 * @description Unit, contract, idempotency, route, and secret-hygiene tests for Slice 3 (EinvoicingChannelPort, SpfeStubChannelAdapter, SpfeHttpChannelAdapter, einvoicing_outbox, and reconciliation).
 * @module @atlas/modules/einvoicing/channel/channel-outbox.test
 * @see docs/superpowers/specs/2026-12-26-b2b-einvoicing-phase-3-issuance-design.md
 */
import crypto from "node:crypto";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

vi.mock("../../../middleware/auth.js", () => ({
  authMiddleware: vi.fn(
    async (req: { user?: unknown; headers: Record<string, unknown> }) => {
      req.user = req.headers["x-test-foreign"]
        ? {
            id: "test-einv-p3-foreign",
            role: "COMPLIANCE",
            companyId: "test_einv_p3_co_b",
          }
        : {
            id: "test-einv-p3-user",
            role: "COMPLIANCE",
            companyId: "test_einv_p3_co",
          };
    },
  ),
  requireRole: vi.fn(() => async () => {}),
}));

import { eq, inArray } from "drizzle-orm";
import app from "../../../app.js";
import { db } from "../../../db/index.js";
import { companies } from "../../../db/schema/core/entities.js";
import {
  einvoicingDocuments,
  einvoicingOutbox,
  einvoicingProfiles,
} from "../../../db/schema/einvoicing.js";
import { logger } from "../../../utils/logger.js";
import {
  computeSha256Hex,
  createInMemoryObjectStore,
} from "../formats/document-archive.service.js";
import { sanitizeChannelText } from "./channel-port.js";
import {
  computeNextAttemptAt,
  EinvoicingOutboxError,
  enqueueInvoiceIssuance,
  getDocumentReconciliation,
  planIssuanceTargets,
  processPendingOutboxBatch,
} from "./issuance-outbox.service.js";
import {
  SpfeHttpChannelAdapter,
  SpfeSpecNotPublishedError,
} from "./spfe-http.adapter.js";
import { SpfeStubChannelAdapter } from "./spfe-stub.adapter.js";
import {
  createEnvTenantCredentialsResolver,
  summarizeCredentialsForLog,
} from "./tenant-credentials.port.js";

// ==== 1. FIXTURES ====

const CO_A = "test_einv_p3_co";
const CO_B = "test_einv_p3_co_b";
const COMPANIES = [CO_A, CO_B];
const FOREIGN = { "x-test-foreign": "1" };

const FAKE_SECRET = ["test", "spfe", "secret", "value", "999"].join("-");

function makeSampleXml(code: string): Buffer {
  return Buffer.from(`<Invoice><cbc:ID>${code}</cbc:ID></Invoice>`, "utf8");
}

async function seedArchivedDoc(params: {
  companyId: string;
  code: string;
  store: ReturnType<typeof createInMemoryObjectStore>;
  direction?: "OUTBOUND" | "INBOUND";
  validationStatus?: "VALID" | "INVALID";
}) {
  const id = crypto.randomUUID();
  const xml = makeSampleXml(params.code);
  const sha256 = computeSha256Hex(xml);
  const objectKey = `einvoicing/${params.companyId}/${(params.direction ?? "OUTBOUND").toLowerCase()}/${id}.xml`;
  await params.store.putObject(
    objectKey,
    xml,
    "application/xml; charset=utf-8",
  );

  const [doc] = await db
    .insert(einvoicingDocuments)
    .values({
      id,
      companyId: params.companyId,
      invoiceId: null,
      direction: params.direction ?? "OUTBOUND",
      uniqueInvoiceCode: params.code,
      replacesInvoiceCode: null,
      documentType: "INVOICE",
      syntax: "UBL_2_1",
      schemaVersion: "UBL-2.1-EN16931-ES",
      rulesetVersion: "EN16931-ES-v1",
      objectKey,
      sha256,
      byteSize: xml.byteLength,
      pdfCompanionObjectKey: null,
      pdfCompanionSha256: null,
      validationStatus: params.validationStatus ?? "VALID",
      validationErrors:
        params.validationStatus === "INVALID"
          ? [
              {
                ruleId: "BR-01",
                severity: "ERROR",
                field: "id",
                message: "bad",
              },
            ]
          : null,
      createdAt: new Date().toISOString(),
      createdBy: "test-einv-p3-user",
    })
    .returning();

  return doc!;
}

async function setChannelMode(
  companyId: string,
  channelMode: "SPFE" | "PRIVATE_PLATFORM" | "BOTH" | null,
) {
  await db
    .insert(einvoicingProfiles)
    .values({
      companyId,
      priorYearVatTurnoverEur: 9_000_000,
      entityKind: "LEGAL_ENTITY",
      channelMode,
      updatedAt: new Date().toISOString(),
      updatedBy: "test-einv-p3-user",
    })
    .onConflictDoUpdate({
      target: einvoicingProfiles.companyId,
      set: { channelMode, updatedAt: new Date().toISOString() },
    });
}

// ==== 2. PURE CONTRACT & ADAPTER TESTS ====

describe("EinvoicingChannelPort adapters & credentials hygiene", () => {
  it("plans issuance targets according to channel_mode", () => {
    expect(planIssuanceTargets("SPFE")).toEqual([
      { messageKind: "ISSUE", channel: "SPFE" },
    ]);
    expect(planIssuanceTargets("PRIVATE_PLATFORM")).toEqual([
      { messageKind: "ISSUE", channel: "PRIVATE_PLATFORM" },
      { messageKind: "FAITHFUL_COPY", channel: "SPFE" },
    ]);
    expect(planIssuanceTargets("BOTH")).toEqual([
      { messageKind: "ISSUE", channel: "PRIVATE_PLATFORM" },
      { messageKind: "FAITHFUL_COPY", channel: "SPFE" },
    ]);
  });

  it("computes bounded exponential backoff with jitter", () => {
    const now = new Date("2027-01-02T10:00:00.000Z");
    const first = computeNextAttemptAt(1, now, 5_000, 60_000, () => 0);
    const second = computeNextAttemptAt(2, now, 5_000, 60_000, () => 0);
    const capped = computeNextAttemptAt(10, now, 5_000, 60_000, () => 0.5);
    expect(first).toBe("2027-01-02T10:00:05.000Z");
    expect(second).toBe("2027-01-02T10:00:10.000Z");
    // Capped at 60s + 10% jitter (6s) = 66s
    expect(capped).toBe("2027-01-02T10:01:06.000Z");
  });

  it("SpfeStubChannelAdapter fulfills ACK, dedupe, SHA check, rejection, query, inbound, and tenant-safe download", async () => {
    const stub = new SpfeStubChannelAdapter({ channel: "SPFE" });
    const xml = makeSampleXml("B12345678|A|001|2027-10-06");
    const sha256 = computeSha256Hex(xml);
    const ctxA = {
      companyId: CO_A,
      idempotencyKey: "k-1",
      credentials: null,
    };
    const ctxB = {
      companyId: CO_B,
      idempotencyKey: "k-2",
      credentials: null,
    };

    const badSha = await stub.sendInvoice(ctxA, {
      uniqueInvoiceCode: "B12345678|A|001|2027-10-06",
      documentType: "INVOICE",
      syntax: "UBL_2_1",
      sha256: "0".repeat(64),
      xmlBytes: xml,
    });
    expect(badSha.outcome).toBe("REJECTED");

    const ok1 = await stub.sendInvoice(ctxA, {
      uniqueInvoiceCode: "B12345678|A|001|2027-10-06",
      documentType: "INVOICE",
      syntax: "UBL_2_1",
      sha256,
      xmlBytes: xml,
    });
    expect(ok1.outcome).toBe("ACKED");
    if (ok1.outcome !== "ACKED") throw new Error("expected ACKED");

    const ok2 = await stub.sendInvoice(ctxA, {
      uniqueInvoiceCode: "B12345678|A|001|2027-10-06",
      documentType: "INVOICE",
      syntax: "UBL_2_1",
      sha256,
      xmlBytes: xml,
    });
    expect(ok2.outcome).toBe("ACKED");
    if (ok2.outcome !== "ACKED") throw new Error("expected ACKED");
    expect(ok2.externalMessageId).toBe(ok1.externalMessageId);
    expect(ok2.ackPayload?.deduplicated).toBe(true);

    const queried = await stub.queryInvoiceByCode(
      ctxA,
      "B12345678|A|001|2027-10-06",
    );
    expect(queried).toHaveLength(1);
    expect(queried[0]?.sha256).toBe(sha256);

    const foreignDownload = await stub.downloadDocument(
      ctxB,
      ok1.externalMessageId,
    );
    expect(foreignDownload).toBeNull();

    const ownDownload = await stub.downloadDocument(
      ctxA,
      ok1.externalMessageId,
    );
    expect(ownDownload?.sha256).toBe(sha256);

    stub.pushInbound(CO_A, {
      externalMessageId: "IN-001",
      uniqueInvoiceCode: "B87654321|F|010|2027-10-07",
      sha256,
      xmlBytes: xml,
      receivedAt: "2027-10-07T08:00:00.000Z",
    });
    expect(await stub.fetchInbound(ctxA)).toHaveLength(1);
    expect(await stub.fetchInbound(ctxB)).toHaveLength(0);
  });

  it("SpfeHttpChannelAdapter fails explicitly with SPFE_SPEC_NOT_PUBLISHED on every method", async () => {
    const http = new SpfeHttpChannelAdapter();
    const ctx = { companyId: CO_A, idempotencyKey: "k", credentials: null };
    const xml = makeSampleXml("CODE");
    const payload = {
      uniqueInvoiceCode: "CODE",
      documentType: "INVOICE" as const,
      syntax: "UBL_2_1" as const,
      sha256: computeSha256Hex(xml),
      xmlBytes: xml,
    };

    const calls = [
      () => http.sendInvoice(ctx, payload),
      () => http.sendFaithfulCopy(ctx, payload),
      () =>
        http.sendStatus(ctx, {
          uniqueInvoiceCode: "CODE",
          eventType: "ACCEPTED",
          effectiveDate: "2027-10-06",
        }),
      () => http.fetchInbound(ctx),
      () => http.queryInvoiceByCode(ctx, "CODE"),
      () => http.downloadDocument(ctx, "MSG-1"),
    ];

    for (const call of calls) {
      await expect(call()).rejects.toBeInstanceOf(SpfeSpecNotPublishedError);
      await expect(call()).rejects.toMatchObject({
        code: "SPFE_SPEC_NOT_PUBLISHED",
        statusCode: 501,
      });
    }
  });

  it("redacts tokens and never leaks secret material in summaries or error strings", async () => {
    const resolver = createEnvTenantCredentialsResolver({
      EINVOICING_SPFE_TOKEN_TEST_EINV_P3_CO: FAKE_SECRET,
      EINVOICING_SPFE_REPRESENTATIVE_TAX_ID_TEST_EINV_P3_CO: "B99999999",
    });
    const creds = await resolver.resolve(CO_A, "SPFE");
    expect(creds?.authMode).toBe("DELEGATED_REPRESENTATION");
    expect(creds?.representativeTaxId).toBe("B99999999");

    const summary = summarizeCredentialsForLog(creds);
    expect(summary?.hasSecretToken).toBe(true);
    expect(JSON.stringify(summary)).not.toContain(FAKE_SECRET);

    const sanitized = sanitizeChannelText(
      `Upstream failed with Bearer ${FAKE_SECRET} and -----BEGIN PRIVATE KEY-----`,
    );
    expect(sanitized).not.toContain(FAKE_SECRET);
    expect(sanitized).toContain("[REDACTED]");
  });
});

// ==== 3. OUTBOX, WORKER & ROUTE INTEGRATION TESTS ====

describe("Einvoicing outbox, faithful copy, worker, and routes", () => {
  const store = createInMemoryObjectStore();

  beforeAll(async () => {
    await app.ready();
    await db
      .insert(companies)
      .values(COMPANIES.map((id) => ({ id, name: `Test ${id}` })))
      .onConflictDoNothing();
  }, 60_000);

  beforeEach(async () => {
    store.objects.clear();
    await db
      .delete(einvoicingOutbox)
      .where(inArray(einvoicingOutbox.companyId, COMPANIES));
    await db
      .delete(einvoicingDocuments)
      .where(inArray(einvoicingDocuments.companyId, COMPANIES));
    await db
      .delete(einvoicingProfiles)
      .where(inArray(einvoicingProfiles.companyId, COMPANIES));
  });

  afterAll(async () => {
    await db
      .delete(einvoicingOutbox)
      .where(inArray(einvoicingOutbox.companyId, COMPANIES));
    await db
      .delete(einvoicingDocuments)
      .where(inArray(einvoicingDocuments.companyId, COMPANIES));
    await db
      .delete(einvoicingProfiles)
      .where(inArray(einvoicingProfiles.companyId, COMPANIES));
    await db.delete(companies).where(inArray(companies.id, COMPANIES));
    await app.close();
  });

  it("blocks enqueue when channel_mode is null, document is INVALID, or document is INBOUND", async () => {
    const validDoc = await seedArchivedDoc({
      companyId: CO_A,
      code: "B11111111|A|001|2027-10-06",
      store,
    });
    const invalidDoc = await seedArchivedDoc({
      companyId: CO_A,
      code: "B11111111|A|002|2027-10-06",
      store,
      validationStatus: "INVALID",
    });
    const inboundDoc = await seedArchivedDoc({
      companyId: CO_A,
      code: "B11111111|A|003|2027-10-06",
      store,
      direction: "INBOUND",
    });

    await setChannelMode(CO_A, null);
    await expect(
      enqueueInvoiceIssuance({ userId: "u1", companyId: CO_A }, validDoc.id),
    ).rejects.toMatchObject({
      code: "CHANNEL_NOT_CONFIGURED",
      statusCode: 409,
    });

    await setChannelMode(CO_A, "SPFE");
    await expect(
      enqueueInvoiceIssuance({ userId: "u1", companyId: CO_A }, invalidDoc.id),
    ).rejects.toMatchObject({ code: "DOCUMENT_INVALID", statusCode: 422 });

    await expect(
      enqueueInvoiceIssuance({ userId: "u1", companyId: CO_A }, inboundDoc.id),
    ).rejects.toMatchObject({
      code: "DOCUMENT_NOT_OUTBOUND",
      statusCode: 422,
    });
  });

  it("handles parallel double-enqueue idempotently with zero duplicate rows", async () => {
    await setChannelMode(CO_A, "SPFE");
    const doc = await seedArchivedDoc({
      companyId: CO_A,
      code: "B11111111|A|010|2027-10-06",
      store,
    });

    const [r1, r2] = await Promise.all([
      enqueueInvoiceIssuance({ userId: "u1", companyId: CO_A }, doc.id),
      enqueueInvoiceIssuance({ userId: "u1", companyId: CO_A }, doc.id),
    ]);

    expect(r1.entries).toHaveLength(1);
    expect(r2.entries).toHaveLength(1);
    expect(r1.entries[0]?.id).toBe(r2.entries[0]?.id);
    expect(r1.idempotentReplay || r2.idempotentReplay).toBe(true);

    const rows = await db
      .select()
      .from(einvoicingOutbox)
      .where(eq(einvoicingOutbox.documentId, doc.id));
    expect(rows).toHaveLength(1);
  });

  it("PRIVATE_PLATFORM creates ISSUE + FAITHFUL_COPY sharing identical sha256, dispatches cleanly, and reconciles", async () => {
    await setChannelMode(CO_A, "PRIVATE_PLATFORM");
    const code = "B11111111|A|020|2027-10-06";
    const doc = await seedArchivedDoc({ companyId: CO_A, code, store });

    const infoSpy = vi.spyOn(logger, "info");
    const warnSpy = vi.spyOn(logger, "warn");
    const credentialsResolver = createEnvTenantCredentialsResolver({
      EINVOICING_SPFE_TOKEN_TEST_EINV_P3_CO: FAKE_SECRET,
      EINVOICING_PRIVATE_PLATFORM_TOKEN_TEST_EINV_P3_CO: FAKE_SECRET,
    });

    const enqueued = await enqueueInvoiceIssuance(
      { userId: "u1", companyId: CO_A },
      doc.id,
      { now: new Date("2027-10-06T10:00:00.000Z") },
    );
    expect(enqueued.faithfulCopyRequired).toBe(true);
    expect(enqueued.entries.map((e) => e.messageKind)).toEqual([
      "FAITHFUL_COPY",
      "ISSUE",
    ]);

    const privateStub = new SpfeStubChannelAdapter({
      channel: "PRIVATE_PLATFORM",
    });
    const spfeStub = new SpfeStubChannelAdapter({ channel: "SPFE" });

    const privateRes = await processPendingOutboxBatch({
      adapter: privateStub,
      store,
      credentialsResolver,
      now: new Date("2027-10-06T10:00:01.000Z"),
    });
    expect(privateRes.acked).toBe(1);

    const spfeRes = await processPendingOutboxBatch({
      adapter: spfeStub,
      store,
      credentialsResolver,
      now: new Date("2027-10-06T10:00:01.000Z"),
    });
    expect(spfeRes.acked).toBe(1);

    const reconciliation = await getDocumentReconciliation(
      { userId: "u1", companyId: CO_A },
      doc.id,
      { spfeAdapter: spfeStub, credentialsResolver },
    );
    expect(reconciliation.reconciled).toBe(true);
    expect(reconciliation.faithfulCopyRequired).toBe(true);
    expect(reconciliation.faithfulCopyShaMatch).toBe(true);
    expect(reconciliation.spfeRecords?.[0]?.sha256).toBe(doc.sha256);

    const allLogs = JSON.stringify([
      ...infoSpy.mock.calls,
      ...warnSpy.mock.calls,
    ]);
    expect(allLogs).not.toContain(FAKE_SECRET);
    infoSpy.mockRestore();
    warnSpy.mockRestore();
  });

  it("retries TRANSIENT_ERROR with backoff and marks FAILED_PERMANENT at maxAttempts", async () => {
    await setChannelMode(CO_A, "SPFE");
    const docRetry = await seedArchivedDoc({
      companyId: CO_A,
      code: "B11111111|A|030|2027-10-06",
      store,
    });
    const docFail = await seedArchivedDoc({
      companyId: CO_A,
      code: "B11111111|A|031|2027-10-06",
      store,
    });

    const t0 = new Date("2027-10-06T10:00:00.000Z");
    await enqueueInvoiceIssuance(
      { userId: "u1", companyId: CO_A },
      docRetry.id,
      {
        now: t0,
        maxAttempts: 3,
      },
    );
    await enqueueInvoiceIssuance(
      { userId: "u1", companyId: CO_A },
      docFail.id,
      {
        now: t0,
        maxAttempts: 1,
      },
    );

    const stub = new SpfeStubChannelAdapter({ channel: "SPFE" });
    stub.enqueueBehavior(CO_A, docRetry.uniqueInvoiceCode, "ISSUE", [
      { type: "TRANSIENT_ERROR", errorCode: "SPFE_503", reason: "Busy" },
      { type: "ACK" },
    ]);
    stub.enqueueBehavior(CO_A, docFail.uniqueInvoiceCode, "ISSUE", [
      { type: "TRANSIENT_ERROR", errorCode: "SPFE_503", reason: "Down" },
    ]);

    const pass1 = await processPendingOutboxBatch({
      adapter: stub,
      store,
      now: t0,
      baseBackoffMs: 10_000,
      random: () => 0,
    });
    expect(pass1.retried).toBe(1);
    expect(pass1.failedPermanent).toBe(1);

    // Before backoff window elapses, nothing is claimed
    const passTooEarly = await processPendingOutboxBatch({
      adapter: stub,
      store,
      now: new Date("2027-10-06T10:00:05.000Z"),
    });
    expect(passTooEarly.claimed).toBe(0);

    // After backoff window elapses, retry succeeds
    const pass2 = await processPendingOutboxBatch({
      adapter: stub,
      store,
      now: new Date("2027-10-06T10:00:10.000Z"),
    });
    expect(pass2.acked).toBe(1);
  });

  it("enforces tenant isolation across issue, outbox list, and reconciliation routes", async () => {
    await setChannelMode(CO_A, "BOTH");
    const doc = await seedArchivedDoc({
      companyId: CO_A,
      code: "B11111111|A|040|2027-10-06",
      store,
    });

    const issueForeign = await app.inject({
      method: "POST",
      url: `/api/einvoicing/documents/${doc.id}/issue`,
      headers: FOREIGN,
    });
    expect(issueForeign.statusCode).toBe(404);

    const issueOwn = await app.inject({
      method: "POST",
      url: `/api/einvoicing/documents/${doc.id}/issue`,
    });
    expect(issueOwn.statusCode).toBe(202);
    expect(issueOwn.json().entries).toHaveLength(2);

    const listOwn = await app.inject({
      method: "GET",
      url: "/api/einvoicing/outbox?status=PENDING&limit=10",
    });
    expect(listOwn.statusCode).toBe(200);
    expect(listOwn.json().total).toBe(2);

    const listForeign = await app.inject({
      method: "GET",
      url: "/api/einvoicing/outbox",
      headers: FOREIGN,
    });
    expect(listForeign.statusCode).toBe(200);
    expect(listForeign.json().total).toBe(0);

    const reconForeign = await app.inject({
      method: "GET",
      url: `/api/einvoicing/documents/${doc.id}/reconciliation`,
      headers: FOREIGN,
    });
    expect(reconForeign.statusCode).toBe(404);

    const reconOwn = await app.inject({
      method: "GET",
      url: `/api/einvoicing/documents/${doc.id}/reconciliation`,
    });
    expect(reconOwn.statusCode).toBe(200);
    expect(reconOwn.json().reconciled).toBe(false);
    expect(reconOwn.json().faithfulCopyRequired).toBe(true);
  });

  it("exposes EinvoicingOutboxError with proper status codes", () => {
    const err = new EinvoicingOutboxError(
      "CHANNEL_NOT_CONFIGURED",
      "missing",
      409,
    );
    expect(err.code).toBe("CHANNEL_NOT_CONFIGURED");
    expect(err.statusCode).toBe(409);
  });
});
