/**
 * @file consolidation-costing.schema.test.ts
 * @description Database-level guards of the capacity and cost allocation
 * tables (delivery 5): every CHECK of the units, master cost lines and shares,
 * and the one-active-share-per-line-and-file partial UNIQUE index. Uses
 * `test_ccst_*` fixtures and deletes only its own rows.
 * @module @atlas/db/schema/consolidation-costing.schema.test
 * @see docs/adr/0092-file-legs-documents-consolidations.md
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { db } from "../index.js";
import {
  companies,
  consolidationCapacityUnits,
  consolidationCostAllocations,
  consolidationMasterCosts,
  consolidations,
  containerIsoTypes,
} from "./index.js";
import { createFile } from "../../modules/shipment-files/shipment-files.service.js";
import type { FileCaller } from "../../modules/shipment-files/shipment-files.schemas.js";
import {
  deleteTestConsolidations,
  deleteTestShipmentFiles,
} from "../../../tests/helpers/shipment-file-cleanup.js";

// ==== 1. FIXTURES ====

const suffix = randomUUID().slice(0, 8);
const companyId = `test_ccst_co_${suffix}`;
const consId = `test_ccst_cons_${suffix}`;
const lineId = `test_ccst_cmc_${suffix}`;
const caller: FileCaller = {
  userId: `test_ccst_user_${suffix}`,
  companyId,
  role: "OPERATOR",
  isSuperAdmin: false,
};
let fileId = "";
let isoCode = "";

const unit = (
  extra: Partial<typeof consolidationCapacityUnits.$inferInsert> = {},
): typeof consolidationCapacityUnits.$inferInsert => ({
  id: `test_ccst_u_${randomUUID().slice(0, 8)}`,
  consolidationId: consId,
  unitKind: "TRUCK",
  maxPayloadKg: 100,
  maxVolumeCbm: 10,
  ...extra,
});

const line = (
  extra: Partial<typeof consolidationMasterCosts.$inferInsert> = {},
): typeof consolidationMasterCosts.$inferInsert => ({
  id: `test_ccst_l_${randomUUID().slice(0, 8)}`,
  consolidationId: consId,
  description: "Ocean freight",
  costCategory: "FREIGHT_BUY",
  amount: 100,
  currency: "EUR",
  ...extra,
});

const share = (
  extra: Partial<typeof consolidationCostAllocations.$inferInsert> = {},
): typeof consolidationCostAllocations.$inferInsert => ({
  id: `test_ccst_s_${randomUUID().slice(0, 8)}`,
  masterCostId: lineId,
  fileId,
  basisValue: 1,
  shareRatio: 1,
  amount: 100,
  currency: "EUR",
  status: "PENDING_NO_SHIPMENT",
  ...extra,
});

async function rejects(p: PromiseLike<unknown>, pattern: RegExp) {
  const err = await Promise.resolve(p).then(
    () => null,
    (e: unknown) => e,
  );
  expect(err).not.toBeNull();
  const message = `${(err as Error).message} ${String((err as { cause?: unknown }).cause ?? "")}`;
  expect(message).toMatch(pattern);
}

const CHECK = /CHECK constraint failed/;
const UNIQUE = /UNIQUE constraint failed/;

// ==== 2. TESTS ====

describe("consolidation costing schema guards", () => {
  beforeAll(async () => {
    await db
      .insert(companies)
      .values({ id: companyId, name: "Test CCST Co" })
      .onConflictDoNothing();
    const [iso] = await db
      .select({ isoCode: containerIsoTypes.isoCode })
      .from(containerIsoTypes)
      .limit(1);
    isoCode = iso!.isoCode;
    await db.insert(consolidations).values({
      id: consId,
      companyId,
      consolidationNumber: `CONS-T-${suffix}`,
      type: "LCL_CONSOLE",
      mode: "SEA",
    });
    fileId = (
      await createFile(caller, {
        title: "test_ccst_file",
        role: "FORWARDER",
        actingFor: "BUYER",
        incotermRule: "EXW",
        incotermNamedPlace: "Valencia",
      })
    ).file.id;
    await db.insert(consolidationMasterCosts).values(line({ id: lineId }));
  }, 60_000);

  afterAll(async () => {
    await deleteTestConsolidations([consId]);
    await deleteTestShipmentFiles([fileId]);
    await db.delete(companies).where(eq(companies.id, companyId));
  });

  it("guards the capacity units", async () => {
    const insert = (extra: Parameters<typeof unit>[0]) =>
      db.insert(consolidationCapacityUnits).values(unit(extra));
    await rejects(insert({ unitKind: "BOAT" as never }), CHECK);
    await rejects(insert({ maxPayloadKg: 0 }), CHECK);
    await rejects(insert({ maxVolumeCbm: -1 }), CHECK);
    await rejects(insert({ unitKind: "CONTAINER" }), CHECK);
    await rejects(insert({ containerIsoCode: isoCode }), CHECK);
    await insert({ unitKind: "CONTAINER", containerIsoCode: isoCode });
  });

  it("guards the master cost lines", async () => {
    const insert = (extra: Parameters<typeof line>[0]) =>
      db.insert(consolidationMasterCosts).values(line(extra));
    await rejects(insert({ amount: 0 }), CHECK);
    await rejects(insert({ currency: "EURO" }), CHECK);
    await rejects(insert({ costCategory: "TIPS" as never }), CHECK);
    await rejects(insert({ allocationBasis: "PIECES" as never }), CHECK);
  });

  it("guards the shares and keeps one active share per line and file", async () => {
    const insert = (extra: Parameters<typeof share>[0]) =>
      db.insert(consolidationCostAllocations).values(share(extra));
    await rejects(insert({ status: "PAID" as never }), CHECK);
    await rejects(insert({ amount: -1 }), CHECK);
    await rejects(insert({ status: "VOID" }), CHECK);
    await rejects(insert({ voidedAt: new Date() }), CHECK);

    const first = share();
    await db.insert(consolidationCostAllocations).values(first);
    await rejects(insert({}), UNIQUE);
    await db
      .update(consolidationCostAllocations)
      .set({ status: "VOID", voidedAt: new Date() })
      .where(eq(consolidationCostAllocations.id, first.id));
    await insert({});
  });
});
