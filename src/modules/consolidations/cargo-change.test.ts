/**
 * @file cargo-change.test.ts
 * @description The shipment-file changes that settle a consolidation (ADR 0092,
 * delivery 5): a house document patched, amended or voided, a new primary
 * shipment link and a shipment delete. The default caller is operator staff
 * (ADMIN, c-1). Deletes only what it created.
 * @module @atlas/modules/consolidations/cargo-change.test
 * @see docs/adr/0092-file-legs-documents-consolidations.md
 */
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";

vi.mock("../../middleware/auth.js", () => ({
  authMiddleware: vi.fn(async (req: { user?: unknown }) => {
    req.user = { id: "test-ccc-admin", role: "ADMIN", companyId: "c-1" };
  }),
  requireRole: vi.fn(() => async () => {}),
}));

import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { eq, inArray } from "drizzle-orm";
import app from "../../app.js";
import { db } from "../../db/index.js";
import {
  consolidationMembers,
  costs,
  documents,
  invoices,
  shipments,
  shipmentFiles,
} from "../../db/schema/index.js";
import {
  deleteTestConsolidations,
  deleteTestShipmentFiles,
} from "../../../tests/helpers/shipment-file-cleanup.js";

// ==== 1. FIXTURES ====

const suffix = randomUUID().slice(0, 8);
const INVOICE_ID = `test_ccc_inv_${suffix}`;
const createdFileIds: string[] = [];
const createdConsolidationIds: string[] = [];
const createdShipmentIds: string[] = [];

const call = (
  method: "GET" | "POST" | "PATCH" | "DELETE",
  url: string,
  payload?: object,
) => app.inject({ method, url, ...(payload ? { payload } : {}) });

const base = (id: string) => `/api/consolidations/${id}`;

async function insertShipment(): Promise<string> {
  const id = `test_ccc_sh_${randomUUID().slice(0, 8)}`;
  await db.insert(shipments).values({
    id,
    companyId: "c-1",
    trackingNumber: `TRK-${id}`,
    status: "BOOKED",
    origin: "ESVLC",
    destination: "NLRTM",
  });
  createdShipmentIds.push(id);
  return id;
}

const linkPrimary = (fileId: string, shipmentId: string) =>
  call("POST", `/api/files/${fileId}/links`, {
    linkRole: "PRIMARY_SHIPMENT",
    shipmentId,
  });

/** A file with a SEA main leg and, unless asked not to, a primary shipment. */
async function createFile(withShipment = true) {
  const res = await call("POST", "/api/files", {
    title: "test_ccc_file",
    role: "FORWARDER",
    actingFor: "BUYER",
    incotermRule: "EXW",
    incotermNamedPlace: "Valencia",
  });
  expect(res.statusCode).toBe(201);
  const fileId = res.json().file.id as string;
  createdFileIds.push(fileId);
  const leg = await call("POST", `/api/files/${fileId}/legs`, {
    segmentCode: "MAIN_CARRIAGE",
    mode: "SEA",
  });
  expect(leg.statusCode).toBe(201);
  let shipmentId: string | null = null;
  if (withShipment) {
    shipmentId = await insertShipment();
    expect((await linkPrimary(fileId, shipmentId)).statusCode).toBe(201);
  }
  return { fileId, legId: leg.json().id as string, shipmentId };
}

/** An HBL draft of 100 kg and 1 m3 over the file's leg. */
async function draft(fileId: string, legId: string) {
  const res = await call("POST", `/api/files/${fileId}/documents`, {
    level: "HOUSE",
    documentType: "HBL",
    issuedByAtlas: true,
    releaseType: "TELEX",
    fromLegId: legId,
    toLegId: legId,
    grossWeightKg: 100,
    volumeCbm: 1,
  });
  expect(res.statusCode).toBe(201);
  return `/api/files/${fileId}/documents/${res.json().id}`;
}

/**
 * A console with a 1,000 kg unit, a 100.00 line and two members of 100 kg:
 * `a` with an HBL draft, `b` with figures of its own.
 */
async function setUp() {
  const cons = await call("POST", "/api/consolidations", {
    type: "LCL_CONSOLE",
    mode: "SEA",
  });
  const id = cons.json().id as string;
  createdConsolidationIds.push(id);
  await call("POST", `${base(id)}/capacity-units`, {
    unitKind: "TRUCK",
    maxPayloadKg: 1000,
    maxVolumeCbm: 100,
  });
  const a = await createFile();
  const b = await createFile();
  const doc = await draft(a.fileId, a.legId);
  const docId = doc.split("/").pop()!;
  for (const [file, houseDocumentId] of [
    [a, docId],
    [b, undefined],
  ] as const) {
    const res = await call("POST", `${base(id)}/members`, {
      fileId: file.fileId,
      legId: file.legId,
      houseDocumentId,
      cargo: { grossWeightKg: 100, volumeCbm: 1 },
    });
    expect(res.statusCode).toBe(201);
  }
  const line = await call("POST", `${base(id)}/master-costs`, {
    description: "Ocean freight",
    costCategory: "FREIGHT_BUY",
    amount: 100,
    currency: "EUR",
    allocationBasis: "GROSS_WEIGHT",
  });
  expect(line.statusCode).toBe(201);
  return { id, a, b, doc };
}

async function sharesOf(id: string) {
  const res = await call("GET", `${base(id)}/allocations`);
  return res.json() as {
    id: string;
    fileId: string;
    amount: number;
    status: string;
    costId: string | null;
  }[];
}

const amountOf = async (id: string, fileId: string) =>
  (await sharesOf(id)).find((s) => s.fileId === fileId)?.amount;

const documentOf = async (doc: string) => {
  const fileUrl = doc.slice(0, doc.indexOf("/documents/"));
  const res = await call("GET", fileUrl);
  return (
    res.json().documents as {
      id: string;
      grossWeightKg: number;
      revision: number;
      status: string;
    }[]
  ).find((d) => doc.endsWith(d.id))!;
};

const costsOfShipment = (shipmentId: string) =>
  db.select().from(costs).where(eq(costs.shipmentId, shipmentId));

// ==== 2. TESTS ====

describe("shipment-file changes settle the consolidation", () => {
  beforeAll(async () => {
    await app.ready();
    await db.insert(invoices).values({
      id: INVOICE_ID,
      companyId: "c-1",
      invoiceNumber: `INV-${suffix}`,
      type: "AP",
      amountCents: 100,
      currency: "EUR",
      dueDate: new Date(),
      status: "Draft",
    });
  }, 60_000);

  afterAll(async () => {
    await deleteTestConsolidations(createdConsolidationIds);
    const pdfs = await db
      .select({ id: documents.id })
      .from(documents)
      .where(inArray(documents.shipmentId, createdShipmentIds));
    await deleteTestShipmentFiles(createdFileIds);
    if (pdfs.length > 0) {
      await db.delete(documents).where(
        inArray(
          documents.id,
          pdfs.map((p) => p.id),
        ),
      );
      for (const { id } of pdfs) {
        fs.rmSync(path.join(process.cwd(), "data", "documents", `${id}.pdf`), {
          force: true,
        });
      }
    }
    await db.delete(shipments).where(inArray(shipments.id, createdShipmentIds));
    await db.delete(invoices).where(eq(invoices.id, INVOICE_ID));
    await app.close();
  });

  it("moves the shares when a draft's weight changes, and blocks above 100%", async () => {
    const { id, a, doc } = await setUp();
    expect(await amountOf(id, a.fileId)).toBe(50);
    const heavier = await call("PATCH", doc, { grossWeightKg: 300 });
    expect(heavier.statusCode).toBe(200);
    expect(await amountOf(id, a.fileId)).toBe(75);
    expect((await costsOfShipment(a.shipmentId!)).map((c) => c.amount)).toEqual(
      [75],
    );

    const refused = await call("PATCH", doc, { grossWeightKg: 1000 });
    expect(refused.statusCode).toBe(409);
    expect(refused.json()).toMatchObject({
      error: "CAPACITY_EXCEEDED",
      details: { weightPercent: 110 },
    });
    expect((await documentOf(doc)).grossWeightKg).toBe(300);
    expect(await amountOf(id, a.fileId)).toBe(75);

    const forceOnly = await call("PATCH", doc, { forceCapacity: true });
    expect(forceOnly.statusCode).toBe(400);
    const forced = await call("PATCH", doc, {
      grossWeightKg: 1000,
      forceCapacity: true,
      capacityReason: "agreed",
    });
    expect(forced.statusCode).toBe(200);
    expect((await call("GET", base(id))).json().capacity.override.reason).toBe(
      "agreed",
    );

    const before = (await sharesOf(id)).map((s) => s.id);
    const marks = await call("PATCH", doc, { marksAndNumbers: "N/M" });
    expect(marks.statusCode).toBe(200);
    expect((await sharesOf(id)).map((s) => s.id)).toEqual(before);
  });

  it("checks an amendment and falls back to the member's figures on a void", async () => {
    const { id, a, doc } = await setUp();
    const issued = await call("POST", `${doc}/issue`, {});
    expect(issued.statusCode).toBe(200);

    const refused = await call("POST", `${doc}/amend`, {
      grossWeightKg: 2000,
    });
    expect(refused.statusCode).toBe(409);
    expect(refused.json().error).toBe("CAPACITY_EXCEEDED");
    expect(await documentOf(doc)).toMatchObject({
      grossWeightKg: 100,
      revision: 0,
    });

    const amended = await call("POST", `${doc}/amend`, {
      grossWeightKg: 300,
    });
    expect(amended.statusCode).toBe(200);
    expect(await amountOf(id, a.fileId)).toBe(75);

    const voided = await call("POST", `${doc}/void`, { reason: "wrong" });
    expect(voided.statusCode).toBe(200);
    expect(await amountOf(id, a.fileId)).toBe(50);
    const member = (await call("GET", base(id)))
      .json()
      .members.find((m: { fileId: string }) => m.fileId === a.fileId);
    expect(member).toMatchObject({
      grossWeightKg: 100,
      cargoSource: "MEMBER",
    });
  });

  it("leaves a completed consolidation alone", async () => {
    const { id, a, doc } = await setUp();
    for (const status of ["CLOSED", "COMPLETED"]) {
      await call("PATCH", base(id), { status });
    }
    const before = await sharesOf(id);
    const patch = await call("PATCH", doc, { grossWeightKg: 5000 });
    expect(patch.statusCode).toBe(200);
    expect(await sharesOf(id)).toEqual(before);
    expect(await amountOf(id, a.fileId)).toBe(50);
  });

  it("posts a pending share when the primary shipment is linked", async () => {
    const { id } = await setUp();
    const late = await createFile(false);
    await call("POST", `${base(id)}/members`, {
      fileId: late.fileId,
      legId: late.legId,
      cargo: { grossWeightKg: 200, volumeCbm: 1 },
    });
    const pending = async () =>
      (await call("GET", `/api/files/${late.fileId}`)).json().legs[0]
        .consolidation.pendingShares;
    expect(await pending()).toBe(1);
    await call("PATCH", base(id), { status: "CLOSED" });
    await call("PATCH", base(id), { status: "COMPLETED" });

    const shipmentId = await insertShipment();
    expect((await linkPrimary(late.fileId, shipmentId)).statusCode).toBe(201);
    expect(await pending()).toBe(0);
    const share = (await sharesOf(id)).find((s) => s.fileId === late.fileId)!;
    expect(share.status).toBe("POSTED");
    expect(await costsOfShipment(shipmentId)).toEqual([
      expect.objectContaining({
        id: share.costId,
        amount: 50,
        sourceEntityId: share.id,
      }),
    ]);
  });

  it("recalculates when a member's shipment is deleted, unless reconciled", async () => {
    const { id, a, b } = await setUp();
    const mine = (await sharesOf(id)).find((s) => s.fileId === b.fileId)!;
    await db
      .update(costs)
      .set({ reconciledApInvoiceId: INVOICE_ID })
      .where(eq(costs.id, mine.costId!));
    const refused = await call("DELETE", `/api/shipments/${b.shipmentId}`);
    expect(refused.statusCode).toBe(409);
    expect(
      await db
        .select()
        .from(shipmentFiles)
        .where(eq(shipmentFiles.id, b.fileId)),
    ).toHaveLength(1);
    expect(await costsOfShipment(b.shipmentId!)).toHaveLength(1);
    expect(await sharesOf(id)).toHaveLength(2);

    await db
      .update(costs)
      .set({ reconciledApInvoiceId: null })
      .where(eq(costs.id, mine.costId!));
    const deleted = await call("DELETE", `/api/shipments/${b.shipmentId}`);
    expect(deleted.statusCode).toBe(200);
    expect(await costsOfShipment(b.shipmentId!)).toEqual([]);
    expect(
      await db
        .select()
        .from(consolidationMembers)
        .where(eq(consolidationMembers.fileId, b.fileId)),
    ).toEqual([]);
    expect(await amountOf(id, a.fileId)).toBe(100);
    expect(await sharesOf(id)).toHaveLength(1);
  });
});
