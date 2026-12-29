/**
 * @file allocation.routes.test.ts
 * @description Route tests for consolidation cost allocation (ADR 0092,
 * delivery 5): master cost lines, the shares of each basis checked against the
 * `costs` table, recalculation on every change, the reconciled lock and two
 * parallel joins. The default caller is operator staff (ADMIN, c-1). Deletes
 * only what it created.
 * @module @atlas/modules/consolidations/allocation-routes.test
 * @see docs/adr/0092-file-legs-documents-consolidations.md
 */
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";

vi.mock("../../middleware/auth.js", () => ({
  authMiddleware: vi.fn(async (req: { user?: unknown }) => {
    req.user = { id: "test-cmc-admin", role: "ADMIN", companyId: "c-1" };
  }),
  requireRole: vi.fn(() => async () => {}),
}));

import { randomUUID } from "node:crypto";
import { eq, inArray } from "drizzle-orm";
import app from "../../app.js";
import { db } from "../../db/index.js";
import {
  consolidationCostAllocations,
  consolidationMasterCosts,
  consolidationMembers,
  costs,
  fileLinks,
  invoices,
  shipments,
} from "../../db/schema/index.js";
import {
  deleteTestConsolidations,
  deleteTestShipmentFiles,
} from "../../../tests/helpers/shipment-file-cleanup.js";

// ==== 1. FIXTURES ====

const suffix = randomUUID().slice(0, 8);
const INVOICE_ID = `test_cmc_inv_${suffix}`;
const createdFileIds: string[] = [];
const createdConsolidationIds: string[] = [];
const createdShipmentIds: string[] = [];

const call = (
  method: "GET" | "POST" | "PATCH" | "DELETE",
  url: string,
  payload?: object,
) => app.inject({ method, url, ...(payload ? { payload } : {}) });

const base = (id: string) => `/api/consolidations/${id}`;

/** A file, with its own primary shipment unless `withShipment` is false. */
async function createFile(withShipment = true): Promise<string> {
  const res = await call("POST", "/api/files", {
    title: "test_cmc_file",
    role: "FORWARDER",
    actingFor: "BUYER",
    incotermRule: "EXW",
    incotermNamedPlace: "Valencia",
  });
  expect(res.statusCode).toBe(201);
  const id = res.json().file.id as string;
  createdFileIds.push(id);
  if (!withShipment) return id;
  const shipmentId = `test_cmc_sh_${randomUUID().slice(0, 8)}`;
  await db.insert(shipments).values({
    id: shipmentId,
    companyId: "c-1",
    trackingNumber: `TRK-${shipmentId}`,
    status: "BOOKED",
    origin: "ESVLC",
    destination: "NLRTM",
  });
  createdShipmentIds.push(shipmentId);
  const link = await call("POST", `/api/files/${id}/links`, {
    linkRole: "PRIMARY_SHIPMENT",
    shipmentId,
  });
  expect(link.statusCode).toBe(201);
  return id;
}

async function createConsolidation(
  extra: object = { type: "LCL_CONSOLE", mode: "SEA" },
): Promise<string> {
  const res = await call("POST", "/api/consolidations", extra);
  expect(res.statusCode).toBe(201);
  const id = res.json().id as string;
  createdConsolidationIds.push(id);
  return id;
}

const join = (id: string, fileId: string, kg = 100, cbm = 1) =>
  call("POST", `${base(id)}/members`, {
    fileId,
    cargo: { grossWeightKg: kg, volumeCbm: cbm },
  });

async function joined(id: string, fileId: string, kg = 100, cbm = 1) {
  const res = await join(id, fileId, kg, cbm);
  expect(res.statusCode).toBe(201);
  return res.json().id as string;
}

const addLine = (id: string, extra: object = {}) =>
  call("POST", `${base(id)}/master-costs`, {
    description: "Ocean freight",
    costCategory: "FREIGHT_BUY",
    amount: 100,
    currency: "EUR",
    ...extra,
  });

interface Share {
  id: string;
  masterCostId: string;
  fileId: string;
  basisValue: number;
  shareRatio: number;
  amount: number;
  currency: string;
  status: string;
  costId: string | null;
}

async function sharesOf(id: string): Promise<Share[]> {
  const res = await call("GET", `${base(id)}/allocations`);
  expect(res.statusCode).toBe(200);
  return res.json() as Share[];
}

/** Every share ever written for a consolidation, VOID ones included. */
async function allShares(id: string) {
  return db
    .select({ share: consolidationCostAllocations })
    .from(consolidationCostAllocations)
    .innerJoin(
      consolidationMasterCosts,
      eq(
        consolidationMasterCosts.id,
        consolidationCostAllocations.masterCostId,
      ),
    )
    .where(eq(consolidationMasterCosts.consolidationId, id))
    .then((rows) => rows.map((r) => r.share));
}

/** The `costs` rows that name any share of a consolidation. */
async function costsOf(id: string) {
  const ids = (await allShares(id)).map((s) => s.id);
  if (ids.length === 0) return [];
  return db.select().from(costs).where(inArray(costs.sourceEntityId, ids));
}

const cents = (values: { amount: number }[]) =>
  values.reduce((sum, v) => sum + Math.round(v.amount * 100), 0);

/** Each line adds up, and one `costs` row exists per POSTED share. */
async function expectBalanced(id: string, lines: Record<string, number>) {
  const active = await sharesOf(id);
  for (const [lineId, amount] of Object.entries(lines)) {
    expect(cents(active.filter((s) => s.masterCostId === lineId))).toBe(
      Math.round(amount * 100),
    );
  }
  const posted = active.filter((s) => s.status === "POSTED");
  const rows = await costsOf(id);
  expect(rows.map((r) => r.id).sort()).toEqual(
    posted.map((s) => s.costId).sort(),
  );
  for (const row of rows) {
    const share = posted.find((s) => s.costId === row.id);
    expect(row).toMatchObject({
      sourceType: "CONSOLIDATION_PRORATE",
      sourceEntityId: share?.id,
      amount: share?.amount,
      currency: share?.currency,
    });
  }
}

const lineIdOf = (res: { json: () => unknown }, description: string) =>
  (
    res.json() as { masterCosts: { id: string; description: string }[] }
  ).masterCosts.find((l) => l.description === description)!.id;

// ==== 2. TESTS ====

describe("Consolidation cost allocation routes", () => {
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
    await deleteTestShipmentFiles(createdFileIds);
    if (createdShipmentIds.length > 0) {
      await db
        .delete(shipments)
        .where(inArray(shipments.id, createdShipmentIds));
    }
    await db.delete(invoices).where(eq(invoices.id, INVOICE_ID));
    await app.close();
  });

  it("adds up to the cent over three members through joins, leaves and cargo changes", async () => {
    const id = await createConsolidation();
    const big = lineIdOf(await addLine(id, { description: "big" }), "big");
    const small = lineIdOf(
      await addLine(id, { description: "small", amount: 0.01 }),
      "small",
    );
    const lines = { [big]: 100, [small]: 0.01 };
    const members: string[] = [];
    for (let i = 0; i < 3; i++) {
      members.push(await joined(id, await createFile()));
    }
    await expectBalanced(id, lines);
    expect(
      (await sharesOf(id))
        .filter((s) => s.masterCostId === big)
        .map((s) => s.amount)
        .sort(),
    ).toEqual([33.33, 33.33, 33.34]);
    expect(await sharesOf(id)).toHaveLength(6);
    const description = (await costsOf(id))[0]!.description;
    expect(description).toMatch(/\(CONS-\d{4}-\d+ share\)$/);

    const before = (await sharesOf(id)).map((s) => s.id);
    const patched = await call("PATCH", `${base(id)}/members/${members[0]}`, {
      cargo: { grossWeightKg: 700 },
    });
    expect(patched.statusCode).toBe(200);
    await expectBalanced(id, lines);
    const afterIds = (await sharesOf(id)).map((s) => s.id);
    expect(afterIds.filter((s) => before.includes(s))).toEqual([]);
    const voided = (await allShares(id)).filter((s) => before.includes(s.id));
    expect(voided.every((s) => s.status === "VOID" && s.voidedAt)).toBe(true);
    expect(voided.every((s) => s.costId === null)).toBe(true);

    const left = await call("DELETE", `${base(id)}/members/${members[1]}`);
    expect(left.statusCode).toBe(200);
    await expectBalanced(id, lines);
    expect(await sharesOf(id)).toHaveLength(4);

    const edited = await call("PATCH", `${base(id)}/master-costs/${big}`, {
      amount: 250.55,
    });
    expect(edited.statusCode).toBe(200);
    await expectBalanced(id, { ...lines, [big]: 250.55 });

    const removed = await call("DELETE", `${base(id)}/master-costs/${big}`);
    expect(removed.statusCode).toBe(200);
    await expectBalanced(id, { [small]: 0.01 });
    expect(await sharesOf(id)).toHaveLength(2);
    expect(await costsOf(id)).toHaveLength(2);
  });

  it.each([
    // 1,000 kg and 2 m3; 500 kg and 4 m3 in SEA: 2,000 and 4,000 chargeable kg.
    ["CHARGEABLE_WEIGHT", [2000, 4000], [30, 60]],
    ["VOLUME_CBM", [2, 4], [30, 60]],
    ["GROSS_WEIGHT", [1000, 500], [60, 30]],
  ] as const)("splits by %s", async (allocationBasis, basis, amounts) => {
    const id = await createConsolidation();
    const a = await createFile();
    const b = await createFile();
    await joined(id, a, 1000, 2);
    await joined(id, b, 500, 4);
    expect(
      (await addLine(id, { amount: 90, allocationBasis })).statusCode,
    ).toBe(201);
    const shares = await sharesOf(id);
    for (const [i, fileId] of [a, b].entries()) {
      const share = shares.find((s) => s.fileId === fileId)!;
      expect(share.basisValue).toBe(basis[i]);
      expect(share.amount).toBe(amounts[i]);
      expect(share.shareRatio).toBeCloseTo(basis[i]! / (basis[0]! + basis[1]!));
    }
  });

  it("keeps currencies apart and posts nothing without a primary shipment", async () => {
    const id = await createConsolidation();
    await joined(id, await createFile());
    const orphan = await createFile(false);
    await joined(id, orphan);
    const eur = lineIdOf(await addLine(id, { description: "eur" }), "eur");
    const res = await addLine(id, {
      description: "usd",
      currency: "USD",
      amount: 10,
    });
    const usd = lineIdOf(res, "usd");
    await expectBalanced(id, { [eur]: 100, [usd]: 10 });
    const shares = await sharesOf(id);
    expect(
      shares.filter((s) => s.masterCostId === usd).map((s) => s.currency),
    ).toEqual(["USD", "USD"]);
    for (const share of shares.filter((s) => s.fileId === orphan)) {
      expect(share).toMatchObject({
        status: "PENDING_NO_SHIPMENT",
        costId: null,
      });
    }
    expect(res.json().allocations).toHaveLength(4);
  });

  it("validates a line", async () => {
    const id = await createConsolidation();
    const url = `${base(id)}/master-costs`;
    for (const bad of [
      { amount: 0 },
      { amount: 1.005 },
      { currency: "eur" },
      { description: " " },
    ]) {
      expect((await addLine(id, bad)).statusCode).toBe(400);
    }
    const vendor = await addLine(id, { vendorAddressId: "test_cmc_missing" });
    expect(vendor.statusCode).toBe(422);
    expect(vendor.json().error).toBe("ADDRESS_NOT_FOUND");
    expect((await call("DELETE", `${url}/missing`)).statusCode).toBe(404);
  });

  it("refuses every change while a share is reconciled", async () => {
    const id = await createConsolidation();
    const member = await joined(id, await createFile());
    const line = lineIdOf(await addLine(id), "Ocean freight");
    const [posted] = await sharesOf(id);
    await db
      .update(costs)
      .set({ reconciledApInvoiceId: INVOICE_ID })
      .where(eq(costs.id, posted!.costId!));
    const snapshot = async () => ({
      members: await db
        .select()
        .from(consolidationMembers)
        .where(eq(consolidationMembers.consolidationId, id)),
      shares: await allShares(id),
      costs: await costsOf(id),
      lines: await db
        .select()
        .from(consolidationMasterCosts)
        .where(eq(consolidationMasterCosts.consolidationId, id)),
    });
    const before = await snapshot();
    const other = await createFile();
    for (const res of [
      await join(id, other),
      await call("DELETE", `${base(id)}/members/${member}`),
      await call("PATCH", `${base(id)}/members/${member}`, {
        cargo: { grossWeightKg: 5 },
      }),
      await call("PATCH", `${base(id)}/master-costs/${line}`, { amount: 1 }),
      await call("DELETE", `${base(id)}/master-costs/${line}`),
      await addLine(id),
    ]) {
      expect(res.statusCode).toBe(409);
      expect(res.json().error).toBe("ALLOCATION_RECONCILED");
    }
    expect(await snapshot()).toEqual(before);
  });

  it("survives two parallel joins of different files", async () => {
    const id = await createConsolidation();
    const line = lineIdOf(await addLine(id), "Ocean freight");
    const files = [await createFile(), await createFile()];
    const results = await Promise.all(files.map((f) => join(id, f)));
    expect(results.map((r) => r.statusCode)).toEqual([201, 201]);
    await expectBalanced(id, { [line]: 100 });
    expect(await sharesOf(id)).toHaveLength(2);
  });

  it("keeps the share on the oldest primary shipment of a file with two", async () => {
    const id = await createConsolidation();
    const fileId = await createFile();
    const first = createdShipmentIds.at(-1)!;
    await createFile();
    const second = createdShipmentIds.at(-1)!;
    // Hand the second file's shipment to the first file, as an older link.
    const setPrimary = (createdAt: Date) =>
      db
        .update(fileLinks)
        .set({ fileId, createdAt })
        .where(eq(fileLinks.shipmentId, second));
    await joined(id, fileId);
    await setPrimary(new Date(Date.now() + 60_000));
    await addLine(id);
    expect((await costsOf(id)).map((c) => c.shipmentId)).toEqual([first]);
    // Linked in the same second: the one inserted first keeps the share.
    const [{ createdAt }] = await db
      .select({ createdAt: fileLinks.createdAt })
      .from(fileLinks)
      .where(eq(fileLinks.shipmentId, first));
    await setPrimary(createdAt);
    const tied = await addLine(id, { description: "Tied line" });
    expect((await costsOf(id)).map((c) => c.shipmentId)).toEqual([
      first,
      first,
    ]);
    const tiedId = lineIdOf(tied, "Tied line");
    await call("DELETE", `${base(id)}/master-costs/${tiedId}`);
    await setPrimary(new Date(0));
    await addLine(id, { description: "Second line" });
    expect((await costsOf(id)).map((c) => c.shipmentId)).toEqual([
      second,
      second,
    ]);
  });

  it("moves a buyer's consolidation's shares when its mode changes", async () => {
    const id = await createConsolidation({
      type: "BUYERS_CONSOLIDATION",
      mode: "SEA",
    });
    const a = await createFile();
    await joined(id, a, 1000, 2);
    await joined(id, await createFile(), 500, 4);
    await addLine(id, { amount: 90 });
    const before = await sharesOf(id);
    expect(before.find((s) => s.fileId === a)?.amount).toBe(30);
    const patch = await call("PATCH", base(id), { mode: "AIR" });
    expect(patch.statusCode).toBe(200);
    // AIR: 1,000 kg gross against 666.668 volumetric.
    const after = await sharesOf(id);
    expect(after.find((s) => s.fileId === a)?.amount).toBe(54);
  });
});
