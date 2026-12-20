/**
 * @file shipment-files-history.test.ts
 * @description Integration tests for the milestone corrections history
 * (ADR 0091 phase 2): audit rows written by `writeMilestone`, the
 * `correctionCount` on the aggregate and the history read. Uses namespaced
 * `test_sfh_*` fixtures and deletes only its own rows.
 * @module @atlas/tests/shipment-files-history
 * @see docs/adr/0091-role-aware-door-to-door-shipment-file.md
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { db } from "../src/db/index.js";
import { companies, fileMilestoneCorrections } from "../src/db/schema/index.js";
import { deleteTestShipmentFiles } from "./helpers/shipment-file-cleanup.js";
import {
  cancelFile,
  createFile,
  getFile,
} from "../src/modules/shipment-files/shipment-files.service.js";
import {
  getMilestoneHistory,
  patchMilestone,
} from "../src/modules/shipment-files/file-milestones.service.js";
import {
  FileDomainError,
  type CreateFileBody,
  type FileCaller,
} from "../src/modules/shipment-files/shipment-files.schemas.js";

// ==== 1. FIXTURES ====

const suffix = randomUUID().slice(0, 8);
const coA = `test_sfh_co_a_${suffix}`;
const callerA: FileCaller = {
  userId: `test_sfh_user_a_${suffix}`,
  companyId: coA,
  role: "OPERATOR",
  isSuperAdmin: false,
};
const createdFileIds: string[] = [];

async function make(body: CreateFileBody) {
  const agg = await createFile(callerA, body);
  createdFileIds.push(agg.file.id);
  return agg;
}

function rowsOf(milestoneId: string) {
  return db
    .select()
    .from(fileMilestoneCorrections)
    .where(eq(fileMilestoneCorrections.milestoneId, milestoneId));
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

const D1 = new Date("2026-05-03T00:00:00Z");
const D2 = new Date("2026-05-04T00:00:00Z");
const D3 = new Date("2026-05-05T00:00:00Z");

async function sellerFile() {
  const agg = await make({ role: "SELLER", incotermRule: "CIF" });
  const m = agg.milestones.find((x) => x.code === "DEPARTED" && x.editable);
  if (!m) throw new Error("no editable DEPARTED milestone");
  return { agg, m };
}

// ==== 2. TESTS ====

describe("milestone corrections history", () => {
  beforeAll(async () => {
    await db
      .insert(companies)
      .values({ id: coA, name: `Test SFH Co ${suffix}` });
  });

  afterAll(async () => {
    await deleteTestShipmentFiles(createdFileIds);
    await db.delete(companies).where(eq(companies.id, coA));
  });

  it("writes no history for a first report", async () => {
    const { agg, m } = await sellerFile();
    await patchMilestone(callerA, agg.file.id, m.id, { actualAt: D1 });
    expect(await rowsOf(m.id)).toHaveLength(0);
  });

  it("writes one ACTUAL row for a correction", async () => {
    const { agg, m } = await sellerFile();
    await patchMilestone(callerA, agg.file.id, m.id, { actualAt: D1 });
    await patchMilestone(callerA, agg.file.id, m.id, {
      actualAt: D2,
      correctionReason: " wrong day ",
    });
    const rows = await rowsOf(m.id);
    expect(rows).toHaveLength(1);
    expect(rows[0].field).toBe("ACTUAL");
    expect(rows[0].previousAt?.getTime()).toBe(D1.getTime());
    expect(rows[0].newAt?.getTime()).toBe(D2.getTime());
    expect(rows[0].previousTrustRank).toBe(60);
    expect(rows[0].newTrustRank).toBe(100);
    expect(rows[0].previousSource).toBe("MANUAL");
    expect(rows[0].newSource).toBe("MANUAL");
    expect(rows[0].reason).toBe("wrong day");
    expect(rows[0].userId).toBe(callerA.userId);
    expect(rows[0].fileId).toBe(agg.file.id);
  });

  it("writes one row with a null new value when the actual is cleared", async () => {
    const { agg, m } = await sellerFile();
    await patchMilestone(callerA, agg.file.id, m.id, { actualAt: D1 });
    await patchMilestone(callerA, agg.file.id, m.id, {
      actualAt: null,
      correctionReason: "wrong vessel",
    });
    const rows = await rowsOf(m.id);
    expect(rows).toHaveLength(1);
    expect(rows[0].newAt).toBeNull();
    expect(rows[0].previousAt?.getTime()).toBe(D1.getTime());
  });

  it("writes one PLANNED row for a planned change, none for a first set", async () => {
    const { agg, m } = await sellerFile();
    await patchMilestone(callerA, agg.file.id, m.id, { plannedAt: D1 });
    expect(await rowsOf(m.id)).toHaveLength(0);
    await patchMilestone(callerA, agg.file.id, m.id, { plannedAt: D2 });
    const rows = await rowsOf(m.id);
    expect(rows).toHaveLength(1);
    expect(rows[0].field).toBe("PLANNED");
    expect(rows[0].previousAt?.getTime()).toBe(D1.getTime());
    expect(rows[0].newAt?.getTime()).toBe(D2.getTime());
    // A planned change says nothing about the actual date's source or trust.
    expect(rows[0].previousSource).toBeNull();
    expect(rows[0].previousTrustRank).toBeNull();
    expect(rows[0].newSource).toBeNull();
    expect(rows[0].newTrustRank).toBeNull();
    expect(rows[0].reason).toBeNull();
  });

  it("keeps the caller's reason on a PLANNED row and null source/trust", async () => {
    const { agg, m } = await sellerFile();
    await patchMilestone(callerA, agg.file.id, m.id, {
      actualAt: D1,
      plannedAt: D1,
    });
    await patchMilestone(callerA, agg.file.id, m.id, {
      actualAt: D2,
      plannedAt: D2,
      correctionReason: " rescheduled ",
    });
    const rows = await rowsOf(m.id);
    const planned = rows.find((r) => r.field === "PLANNED");
    const actual = rows.find((r) => r.field === "ACTUAL");
    expect(planned?.reason).toBe("rescheduled");
    expect(planned?.newSource).toBeNull();
    expect(planned?.newTrustRank).toBeNull();
    expect(planned?.previousSource).toBeNull();
    expect(planned?.previousTrustRank).toBeNull();
    expect(actual?.newSource).toBe("MANUAL");
    expect(actual?.newTrustRank).toBe(100);
  });

  it("writes nothing when the value is unchanged", async () => {
    const { agg, m } = await sellerFile();
    await patchMilestone(callerA, agg.file.id, m.id, {
      actualAt: D1,
      plannedAt: D1,
    });
    await patchMilestone(callerA, agg.file.id, m.id, {
      actualAt: D1,
      plannedAt: D1,
    });
    expect(await rowsOf(m.id)).toHaveLength(0);
  });

  it("leaves no row when the write is refused (403, 409, 422)", async () => {
    const { agg, m } = await sellerFile();
    await patchMilestone(
      callerA,
      agg.file.id,
      m.id,
      { actualAt: D1 },
      { source: "DCSA" },
    );
    // 409: a manual overwrite cannot beat a carrier feed.
    await expectDomainError(
      patchMilestone(callerA, agg.file.id, m.id, { actualAt: D2 }),
      "LOWER_TRUST_SOURCE",
      409,
    );
    // 422: a reason without an actual.
    await expectDomainError(
      patchMilestone(callerA, agg.file.id, m.id, { correctionReason: "x" }),
      "CORRECTION_REASON_REQUIRED",
      422,
    );
    // 403: a counterparty milestone refuses a planned change.
    const foreign = agg.milestones.find((x) => !x.editable && x.segmentId);
    if (!foreign) throw new Error("no counterparty milestone");
    await expectDomainError(
      patchMilestone(callerA, agg.file.id, foreign.id, { plannedAt: D3 }),
      "FILE_SEGMENT_NOT_OWNED",
      403,
    );
    expect(await rowsOf(m.id)).toHaveLength(0);
    expect(await rowsOf(foreign.id)).toHaveLength(0);
  });

  it("stores a null user for a system write", async () => {
    const { agg, m } = await sellerFile();
    const system: FileCaller = { ...callerA, isSystem: true };
    await patchMilestone(system, agg.file.id, m.id, { actualAt: D1 });
    await patchMilestone(system, agg.file.id, m.id, { actualAt: D2 });
    const rows = await rowsOf(m.id);
    expect(rows).toHaveLength(1);
    expect(rows[0].userId).toBeNull();
  });

  it("returns the history newest first with the estimates", async () => {
    const { agg, m } = await sellerFile();
    await patchMilestone(callerA, agg.file.id, m.id, {
      actualAt: D1,
      estimatedAt: D1,
    });
    await patchMilestone(callerA, agg.file.id, m.id, {
      actualAt: D2,
      correctionReason: "first fix",
    });
    await patchMilestone(callerA, agg.file.id, m.id, {
      actualAt: D3,
      correctionReason: "second fix",
    });
    const history = await getMilestoneHistory(agg.file.id, m.id, callerA);
    expect(history.corrections).toHaveLength(2);
    expect(history.corrections[0].createdAt.getTime()).toBeGreaterThanOrEqual(
      history.corrections[1].createdAt.getTime(),
    );
    expect(history.corrections[0].userEmail).toBeNull();
    expect(history.estimates).toHaveLength(1);
  });

  it("answers NOT_FOUND for another file's milestone", async () => {
    const one = await sellerFile();
    const other = await sellerFile();
    await expectDomainError(
      getMilestoneHistory(one.agg.file.id, other.m.id, callerA),
      "NOT_FOUND",
      404,
    );
  });

  it("still reads the history of a cancelled file", async () => {
    const { agg, m } = await sellerFile();
    await patchMilestone(callerA, agg.file.id, m.id, { actualAt: D1 });
    // Clearing the actual returns the file to DRAFT, so it can be cancelled.
    await patchMilestone(callerA, agg.file.id, m.id, {
      actualAt: null,
      correctionReason: "fix",
    });
    await cancelFile(callerA, agg.file.id);
    const history = await getMilestoneHistory(agg.file.id, m.id, callerA);
    expect(history.corrections).toHaveLength(1);
  });

  it("counts the corrections on the aggregate", async () => {
    const { agg, m } = await sellerFile();
    await patchMilestone(callerA, agg.file.id, m.id, { actualAt: D1 });
    await patchMilestone(callerA, agg.file.id, m.id, {
      actualAt: D2,
      correctionReason: "fix",
    });
    const read = await getFile(callerA, agg.file.id);
    const view = read.milestones.find((x) => x.id === m.id);
    expect(view?.correctionCount).toBe(1);
    const other = read.milestones.find((x) => x.id !== m.id);
    expect(other?.correctionCount).toBe(0);
  });
});
