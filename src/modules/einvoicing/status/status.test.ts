/**
 * @file status.test.ts
 * @description Tests for Slice 4 (#291): pure state machine, 2027/2028/2029 reporting calendar matrix, UBL Annex II scaffold + XXE guard, append-only persistence, out-of-order buffering, idempotency, replacement linking, outbox sendStatus dispatch, and tenant-scoped routes.
 * @module @atlas/modules/einvoicing/status/status.test
 * @see docs/superpowers/specs/2026-12-26-b2b-einvoicing-phase-4-status-design.md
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
            id: "test-einv-p4-foreign",
            role: "COMPLIANCE",
            companyId: "test_einv_p4_co_b",
          }
        : {
            id: "test-einv-p4-user",
            role: "COMPLIANCE",
            companyId: "test_einv_p4_co",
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
  einvoicingStatusEvents,
} from "../../../db/schema/einvoicing.js";
import { processPendingOutboxBatch } from "../channel/issuance-outbox.service.js";
import { SpfeStubChannelAdapter } from "../channel/spfe-stub.adapter.js";
import {
  computeSha256Hex,
  createInMemoryObjectStore,
} from "../formats/document-archive.service.js";
import {
  evaluateStatusReportingObligation,
  replayStatusEvents,
  validateStatusTransition,
} from "./state-machine.js";
import {
  buildStatusMessageXml,
  MAX_STATUS_XML_BYTES,
  parseStatusMessageXml,
} from "./status-message.ubl.js";
import {
  createReplacementInvoiceLink,
  getDocumentStatus,
  ingestInboundStatusMessage,
  recordStatusTransition,
} from "./status.service.js";

// ==== 1. FIXTURES ====

const CO_A = "test_einv_p4_co";
const CO_B = "test_einv_p4_co_b";
const COMPANIES = [CO_A, CO_B];
const FOREIGN = { "x-test-foreign": "1" };

async function seedDoc(
  companyId: string,
  code: string,
  store: ReturnType<typeof createInMemoryObjectStore>,
) {
  const id = crypto.randomUUID();
  const xml = Buffer.from(
    `<Invoice><cbc:ID>${code}</cbc:ID></Invoice>`,
    "utf8",
  );
  const sha256 = computeSha256Hex(xml);
  const objectKey = `einvoicing/${companyId}/outbound/${id}.xml`;
  await store.putObject(objectKey, xml, "application/xml; charset=utf-8");

  const [doc] = await db
    .insert(einvoicingDocuments)
    .values({
      id,
      companyId,
      invoiceId: null,
      direction: "OUTBOUND",
      uniqueInvoiceCode: code,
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
      validationStatus: "VALID",
      validationErrors: null,
      createdAt: new Date().toISOString(),
      createdBy: "test-einv-p4-user",
    })
    .returning();
  return doc!;
}

async function seedProfile(
  companyId: string,
  turnover: number,
  entityKind: "LEGAL_ENTITY" | "INDIVIDUAL" | "INCOME_ATTRIBUTION",
  channelMode: "SPFE" | "PRIVATE_PLATFORM" | "BOTH" | null = "SPFE",
) {
  await db
    .insert(einvoicingProfiles)
    .values({
      companyId,
      priorYearVatTurnoverEur: turnover,
      entityKind,
      channelMode,
      updatedAt: new Date().toISOString(),
      updatedBy: "test-einv-p4-user",
    })
    .onConflictDoUpdate({
      target: einvoicingProfiles.companyId,
      set: {
        priorYearVatTurnoverEur: turnover,
        entityKind,
        channelMode,
        updatedAt: new Date().toISOString(),
      },
    });
}

// ==== 2. PURE STATE MACHINE, CALENDAR & UBL TESTS ====

describe("E-invoicing phase 4 state machine, calendar matrix, and UBL Annex II scaffold", () => {
  it("never infers acceptance or payment from silence and blocks invalid/terminal transitions", () => {
    expect(replayStatusEvents([]).currentState).toBe("DRAFT");
    expect(
      validateStatusTransition("DRAFT", "ACCEPTED", "2027-10-06"),
    ).toMatchObject({ ok: false, code: "REQUIRES_ISSUED_STATE" });
    expect(
      validateStatusTransition("ISSUED", "REJECTED", "2027-10-06", {
        reason: "  ",
      }),
    ).toMatchObject({ ok: false, code: "REASON_REQUIRED_ON_REJECT" });
    expect(
      validateStatusTransition("REJECTED", "ACCEPTED", "2027-10-07"),
    ).toMatchObject({ ok: false, code: "REJECTED_IS_TERMINAL" });
    expect(
      validateStatusTransition("PAID_IN_FULL", "REJECTED", "2027-10-08", {
        reason: "late",
      }),
    ).toMatchObject({ ok: false, code: "ALREADY_PAID" });
    expect(
      validateStatusTransition("ACCEPTED", "PAID_IN_FULL", "2027-10-10", {
        dueDate: "2027-11-05",
      }),
    ).toEqual({ ok: true, nextState: "PAID_IN_FULL" });
  });

  it("enforces exact 2027/2028/2029 status reporting calendar thresholds", () => {
    const over8M = {
      priorYearVatTurnoverEur: 9_000_000,
      entityKind: "LEGAL_ENTITY" as const,
    };
    expect(
      evaluateStatusReportingObligation(over8M, "2027-10-05")
        .statusReportingRequired,
    ).toBe(false);
    expect(
      evaluateStatusReportingObligation(over8M, "2027-10-06")
        .statusReportingRequired,
    ).toBe(true);

    const le8MLegal = {
      priorYearVatTurnoverEur: 8_000_000,
      entityKind: "LEGAL_ENTITY" as const,
    };
    expect(
      evaluateStatusReportingObligation(le8MLegal, "2028-10-05")
        .statusReportingRequired,
    ).toBe(false);
    expect(
      evaluateStatusReportingObligation(le8MLegal, "2028-10-06")
        .statusReportingRequired,
    ).toBe(true);

    const le8MIndividual = {
      priorYearVatTurnoverEur: 250_000,
      entityKind: "INDIVIDUAL" as const,
    };
    expect(
      evaluateStatusReportingObligation(le8MIndividual, "2029-10-05")
        .statusReportingRequired,
    ).toBe(false);
    expect(
      evaluateStatusReportingObligation(le8MIndividual, "2029-10-06")
        .statusReportingRequired,
    ).toBe(true);

    const le8MAttribution = {
      priorYearVatTurnoverEur: 250_000,
      entityKind: "INCOME_ATTRIBUTION" as const,
    };
    expect(
      evaluateStatusReportingObligation(le8MAttribution, "2029-10-05")
        .statusReportingRequired,
    ).toBe(false);
    expect(
      evaluateStatusReportingObligation(le8MAttribution, "2029-10-06")
        .statusReportingRequired,
    ).toBe(true);
  });

  it("round-trips Annex II UBL status XML safely and rejects DTD/XXE and oversized payloads", () => {
    const xml = buildStatusMessageXml({
      uniqueInvoiceCode: "B12345678|A|001|2027-10-06",
      eventType: "REJECTED",
      effectiveDate: "2027-10-07",
      dueDate: "2027-11-06",
      reason: "Amount & VAT mismatch <line 2>",
      externalEventId: "EXT-001",
      sequenceNo: 2,
    });
    const parsed = parseStatusMessageXml(xml);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) throw new Error("expected ok");
    expect(parsed.message).toMatchObject({
      uniqueInvoiceCode: "B12345678|A|001|2027-10-06",
      eventType: "REJECTED",
      effectiveDate: "2027-10-07",
      dueDate: "2027-11-06",
      reason: "Amount & VAT mismatch <line 2>",
      externalEventId: "EXT-001",
      sequenceNo: 2,
    });

    const xxe =
      '<!DOCTYPE foo [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><ApplicationResponse>&xxe;</ApplicationResponse>';
    expect(parseStatusMessageXml(xxe).ok).toBe(false);

    const huge = Buffer.alloc(MAX_STATUS_XML_BYTES + 1, "a");
    expect(parseStatusMessageXml(huge).ok).toBe(false);
  });
});

// ==== 3. PERSISTENCE, ORDERING, OUTBOX & ROUTE TESTS ====

describe("E-invoicing phase 4 status service and routes", () => {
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
      .delete(einvoicingStatusEvents)
      .where(inArray(einvoicingStatusEvents.companyId, COMPANIES));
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
      .delete(einvoicingStatusEvents)
      .where(inArray(einvoicingStatusEvents.companyId, COMPANIES));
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

  it("records explicit transitions, queues STATUS_REPORT / PAYMENT_REPORT only when due, and dispatches via sendStatus", async () => {
    await seedProfile(CO_A, 9_000_000, "LEGAL_ENTITY", "SPFE");
    const doc = await seedDoc(CO_A, "B11111111|S4|001|2027-10-06", store);

    const issued = await recordStatusTransition(
      { userId: "u1", companyId: CO_A },
      doc.id,
      { eventType: "ISSUED", effectiveDate: "2027-10-06", source: "SYSTEM" },
    );
    expect(issued.currentState).toBe("ISSUED");
    expect(issued.outboxQueued).toBe(false);

    const accepted = await recordStatusTransition(
      { userId: "u1", companyId: CO_A },
      doc.id,
      { eventType: "ACCEPTED", effectiveDate: "2027-10-07", source: "USER" },
    );
    expect(accepted.currentState).toBe("ACCEPTED");
    expect(accepted.outboxQueued).toBe(true);

    const paid = await recordStatusTransition(
      { userId: "u1", companyId: CO_A },
      doc.id,
      {
        eventType: "PAID_IN_FULL",
        effectiveDate: "2027-10-20",
        dueDate: "2027-11-05",
        source: "USER",
      },
    );
    expect(paid.currentState).toBe("PAID_IN_FULL");
    expect(paid.outboxQueued).toBe(true);

    const stub = new SpfeStubChannelAdapter({ channel: "SPFE" });
    const dispatched = await processPendingOutboxBatch({
      adapter: stub,
      store,
      now: new Date("2027-10-21T00:00:00.000Z"),
    });
    expect(dispatched.acked).toBe(2);

    const rows = await db
      .select()
      .from(einvoicingOutbox)
      .where(eq(einvoicingOutbox.documentId, doc.id));
    expect(rows.map((r) => r.messageKind).sort()).toEqual([
      "PAYMENT_REPORT",
      "STATUS_REPORT",
    ]);
  });

  it("skips outbox queueing before statusReportingFrom date (e.g. <= 8M legal entity in 2027)", async () => {
    await seedProfile(CO_A, 500_000, "LEGAL_ENTITY", "SPFE");
    const doc = await seedDoc(CO_A, "B11111111|S4|002|2027-10-06", store);

    await recordStatusTransition({ userId: "u1", companyId: CO_A }, doc.id, {
      eventType: "ISSUED",
      effectiveDate: "2027-10-06",
      source: "SYSTEM",
    });
    const paid = await recordStatusTransition(
      { userId: "u1", companyId: CO_A },
      doc.id,
      {
        eventType: "PAID_IN_FULL",
        effectiveDate: "2027-10-15",
        source: "USER",
      },
    );
    expect(paid.statusReportingRequired).toBe(false);
    expect(paid.outboxQueued).toBe(false);
  });

  it("buffers out-of-order inbound messages, applies them when predecessor arrives, and deduplicates externalEventId", async () => {
    await seedProfile(CO_A, 9_000_000, "LEGAL_ENTITY", "SPFE");
    const code = "B11111111|S4|003|2027-10-06";
    const doc = await seedDoc(CO_A, code, store);

    await recordStatusTransition({ userId: "u1", companyId: CO_A }, doc.id, {
      eventType: "ISSUED",
      effectiveDate: "2027-10-06",
      source: "SYSTEM",
      sequenceNo: 1,
    });

    // seq 3 arrives BEFORE seq 2 -> buffered with applied = false
    const earlyPaid = await ingestInboundStatusMessage(
      { userId: "sys", companyId: CO_A },
      {
        uniqueInvoiceCode: code,
        eventType: "PAID_IN_FULL",
        effectiveDate: "2027-10-20",
        externalEventId: "MSG-SEQ-3",
        sequenceNo: 3,
      },
    );
    expect(earlyPaid.bufferedOutOfOrder).toBe(true);
    expect(earlyPaid.event.applied).toBe(false);
    expect(earlyPaid.currentState).toBe("ISSUED");

    // duplicate externalEventId is strictly idempotent
    const replay = await ingestInboundStatusMessage(
      { userId: "sys", companyId: CO_A },
      {
        uniqueInvoiceCode: code,
        eventType: "PAID_IN_FULL",
        effectiveDate: "2027-10-20",
        externalEventId: "MSG-SEQ-3",
        sequenceNo: 3,
      },
    );
    expect(replay.idempotentReplay).toBe(true);
    expect(replay.event.id).toBe(earlyPaid.event.id);

    // seq 2 arrives via UBL XML -> applies seq 2 AND automatically promotes seq 3!
    const xmlSeq2 = buildStatusMessageXml({
      uniqueInvoiceCode: code,
      eventType: "ACCEPTED",
      effectiveDate: "2027-10-10",
      externalEventId: "MSG-SEQ-2",
      sequenceNo: 2,
    });
    const seq2Result = await ingestInboundStatusMessage(
      { userId: "sys", companyId: CO_A },
      { xml: xmlSeq2 },
    );
    expect(seq2Result.bufferedOutOfOrder).toBe(false);
    expect(seq2Result.appliedBufferedCount).toBe(1);
    expect(seq2Result.currentState).toBe("PAID_IN_FULL");

    const view = await getDocumentStatus(
      { userId: "u1", companyId: CO_A },
      doc.id,
      "2027-10-21",
    );
    expect(view.state.pendingOutOfOrderCount).toBe(0);
    expect(view.state.appliedCount).toBe(3);
  });

  it("keeps REJECTED invoice immutable and links a new replacement invoice with a new code", async () => {
    await seedProfile(CO_A, 9_000_000, "LEGAL_ENTITY", "SPFE");
    const original = await seedDoc(CO_A, "B11111111|S4|010|2027-10-06", store);
    const replacement = await seedDoc(
      CO_A,
      "B11111111|S4|011|2027-10-08",
      store,
    );

    await recordStatusTransition(
      { userId: "u1", companyId: CO_A },
      original.id,
      {
        eventType: "ISSUED",
        effectiveDate: "2027-10-06",
        source: "SYSTEM",
      },
    );
    await recordStatusTransition(
      { userId: "u1", companyId: CO_A },
      original.id,
      {
        eventType: "REJECTED",
        effectiveDate: "2027-10-07",
        reason: "Wrong PO reference",
        source: "USER",
      },
    );

    await expect(
      recordStatusTransition({ userId: "u1", companyId: CO_A }, original.id, {
        eventType: "ACCEPTED",
        effectiveDate: "2027-10-08",
        source: "USER",
      }),
    ).rejects.toMatchObject({ code: "INVALID_TRANSITION", statusCode: 409 });

    const linked = await createReplacementInvoiceLink(
      { userId: "u1", companyId: CO_A },
      original.id,
      replacement.id,
    );
    expect(linked.replacesInvoiceCode).toBe(original.uniqueInvoiceCode);

    const view = await getDocumentStatus(
      { userId: "u1", companyId: CO_A },
      original.id,
    );
    expect(view.replacementDocuments).toEqual([
      { id: replacement.id, uniqueInvoiceCode: replacement.uniqueInvoiceCode },
    ]);
  });

  it("enforces tenant isolation on GET/POST /documents/:id/status and POST /status/ingest", async () => {
    await seedProfile(CO_A, 9_000_000, "LEGAL_ENTITY", "SPFE");
    const doc = await seedDoc(CO_A, "B11111111|S4|020|2027-10-06", store);

    expect(
      (
        await app.inject({
          method: "GET",
          url: `/api/einvoicing/documents/${doc.id}/status`,
          headers: FOREIGN,
        })
      ).statusCode,
    ).toBe(404);

    expect(
      (
        await app.inject({
          method: "POST",
          url: `/api/einvoicing/documents/${doc.id}/status`,
          payload: { eventType: "ISSUED", effectiveDate: "2027-10-06" },
        })
      ).statusCode,
    ).toBe(201);

    expect(
      (
        await app.inject({
          method: "POST",
          url: `/api/einvoicing/documents/${doc.id}/status`,
          headers: FOREIGN,
          payload: { eventType: "ACCEPTED", effectiveDate: "2027-10-07" },
        })
      ).statusCode,
    ).toBe(404);

    expect(
      (
        await app.inject({
          method: "POST",
          url: "/api/einvoicing/status/ingest",
          headers: FOREIGN,
          payload: {
            uniqueInvoiceCode: doc.uniqueInvoiceCode,
            eventType: "ACCEPTED",
            effectiveDate: "2027-10-07",
            externalEventId: "FOREIGN-EXT-1",
          },
        })
      ).statusCode,
    ).toBe(404);

    const ownIngest = await app.inject({
      method: "POST",
      url: "/api/einvoicing/status/ingest",
      payload: {
        uniqueInvoiceCode: doc.uniqueInvoiceCode,
        eventType: "ACCEPTED",
        effectiveDate: "2027-10-07",
        externalEventId: "OWN-EXT-1",
      },
    });
    expect(ownIngest.statusCode).toBe(201);
    expect(ownIngest.json().currentState).toBe("ACCEPTED");
  });
});
