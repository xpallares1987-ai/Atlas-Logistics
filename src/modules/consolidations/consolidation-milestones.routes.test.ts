/**
 * @file consolidation-milestones.routes.test.ts
 * @description Route tests for consolidation milestones (ADR 0092, delivery
 * 4): a recorded consolidation milestone is propagated onto every member leg
 * (source CONSOLIDATION), corrections leave an audit row per member, a member
 * actual of higher trust is skipped, cancelled member files are skipped
 * (Review Focus 2), clearing needs a reason (Review Focus 3), a late joiner
 * gets the recorded milestones, and a leg keeps its propagated source after
 * leaving (Review Focus 4). The caller is operator staff (ADMIN, c-1).
 * Deletes only what it created.
 * @module @atlas/modules/consolidations/milestones-routes.test
 * @see docs/adr/0092-file-legs-documents-consolidations.md
 */
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";

vi.mock("../../middleware/auth.js", () => ({
  authMiddleware: vi.fn(async (req: { user?: unknown }) => {
    req.user = { id: "test-cmil-admin", role: "ADMIN", companyId: "c-1" };
  }),
  requireRole: vi.fn(() => async () => {}),
}));

import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import app from "../../app.js";
import { db } from "../../db/index.js";
import {
  addresses,
  fileMilestoneCorrections,
  fileMilestones,
} from "../../db/schema/index.js";
import {
  deleteTestConsolidations,
  deleteTestShipmentFiles,
} from "../../../tests/helpers/shipment-file-cleanup.js";

// ==== 1. FIXTURES ====

const suffix = randomUUID().slice(0, 8);
const OCA_ID = `test_cmil_oca_${suffix}`;
const createdFileIds: string[] = [];
const createdConsolidationIds: string[] = [];
const CARGO = { grossWeightKg: 800, volumeCbm: 2.5, packages: 4 };
const DEPARTED_AT = "2026-12-20T08:00:00.000Z";
const CORRECTED_AT = "2026-12-20T10:30:00.000Z";

interface Skip {
  fileId: string;
  fileNumber: string;
  reason: string;
}
interface Propagation {
  milestone: { id: string; code: string; occurrence: number };
  applied: string[];
  skipped: Skip[];
}

async function createFile(): Promise<{ id: string; fileNumber: string }> {
  const res = await app.inject({
    method: "POST",
    url: "/api/files",
    payload: {
      title: "test_cmil_route_file",
      role: "FORWARDER",
      actingFor: "BUYER",
      incotermRule: "EXW",
      incotermNamedPlace: "Valencia",
    },
  });
  expect(res.statusCode).toBe(201);
  const file = res.json().file as { id: string; fileNumber: string };
  createdFileIds.push(file.id);
  return file;
}

async function createConsolidation(): Promise<{
  id: string;
  consolidationNumber: string;
}> {
  const res = await app.inject({
    method: "POST",
    url: "/api/consolidations",
    payload: {
      type: "LCL_CONSOLE",
      mode: "SEA",
      contractingCarrierAddressId: OCA_ID,
      transportRef: "VOY-7",
    },
  });
  expect(res.statusCode).toBe(201);
  const body = res.json() as { id: string; consolidationNumber: string };
  createdConsolidationIds.push(body.id);
  return body;
}

/** Joins a file with a new MAIN_CARRIAGE leg and returns the member id. */
async function join(consolidationId: string, fileId: string): Promise<string> {
  const res = await app.inject({
    method: "POST",
    url: `/api/consolidations/${consolidationId}/members`,
    payload: { fileId, cargo: CARGO },
  });
  expect(res.statusCode).toBe(201);
  return res.json().id as string;
}

/** A consolidation with two member files A and B. */
async function consolidationWithTwoMembers() {
  const cons = await createConsolidation();
  const a = await createFile();
  const b = await createFile();
  await join(cons.id, a.id);
  await join(cons.id, b.id);
  return { cons, a, b };
}

async function record(
  consolidationId: string,
  payload: Record<string, unknown>,
) {
  return app.inject({
    method: "POST",
    url: `/api/consolidations/${consolidationId}/milestones`,
    payload,
  });
}

async function patchConsMilestone(
  consolidationId: string,
  milestoneId: string,
  payload: Record<string, unknown>,
) {
  return app.inject({
    method: "PATCH",
    url: `/api/consolidations/${consolidationId}/milestones/${milestoneId}`,
    payload,
  });
}

async function legMilestone(fileId: string, code: string, occurrence = 0) {
  const [row] = await db
    .select()
    .from(fileMilestones)
    .where(
      and(
        eq(fileMilestones.fileId, fileId),
        eq(fileMilestones.scopeType, "LEG"),
        eq(fileMilestones.code, code as "DEPARTED"),
        eq(fileMilestones.occurrence, occurrence),
      ),
    );
  return row;
}

async function segmentMilestone(fileId: string, code: string) {
  const [row] = await db
    .select()
    .from(fileMilestones)
    .where(
      and(
        eq(fileMilestones.fileId, fileId),
        eq(fileMilestones.scopeType, "SEGMENT"),
        eq(fileMilestones.code, code as "DEPARTED"),
        eq(fileMilestones.occurrence, 0),
      ),
    );
  return row;
}

async function setStatus(consolidationId: string, status: string) {
  const res = await app.inject({
    method: "PATCH",
    url: `/api/consolidations/${consolidationId}`,
    payload: { status },
  });
  expect(res.statusCode).toBe(200);
}

// ==== 2. TESTS ====

describe("Consolidation milestone routes", () => {
  beforeAll(async () => {
    await app.ready();
    await db.insert(addresses).values({
      id: OCA_ID,
      companyId: "c-1",
      addressType: "OCA",
      companyName: "Test CMIL Ocean Carrier",
      street1: "Test Street 1",
      zipCode: "00000",
      city: "Test City",
      country: "ES",
    });
  }, 60_000);

  afterAll(async () => {
    await deleteTestConsolidations(createdConsolidationIds);
    await deleteTestShipmentFiles(createdFileIds);
    await db.delete(addresses).where(eq(addresses.id, OCA_ID));
    await app.close();
  });

  it("propagates DEPARTED onto every member leg and rolls it up", async () => {
    const { cons, a, b } = await consolidationWithTwoMembers();
    const res = await record(cons.id, {
      code: "DEPARTED",
      actualAt: DEPARTED_AT,
    });
    expect(res.statusCode).toBe(201);
    const body = res.json() as Propagation;
    expect(body.applied.sort()).toEqual([a.id, b.id].sort());
    expect(body.skipped).toEqual([]);

    for (const file of [a, b]) {
      const leg = await legMilestone(file.id, "DEPARTED");
      expect(leg?.actualAt?.toISOString()).toBe(DEPARTED_AT);
      expect(leg?.source).toBe("CONSOLIDATION");
      expect(leg?.sourceCode).toBe(cons.id);
      expect(leg?.sourceTrustRank).toBe(60);
      const segment = await segmentMilestone(file.id, "DEPARTED");
      expect(segment?.actualAt?.toISOString()).toBe(DEPARTED_AT);
    }
  });

  it("writes a correction row per member when the actual is corrected", async () => {
    const { cons, a, b } = await consolidationWithTwoMembers();
    const first = await record(cons.id, {
      code: "DEPARTED",
      actualAt: DEPARTED_AT,
    });
    const milestoneId = (first.json() as Propagation).milestone.id;
    const res = await patchConsMilestone(cons.id, milestoneId, {
      actualAt: CORRECTED_AT,
      correctionReason: "wrong date",
    });
    expect(res.statusCode).toBe(200);
    expect((res.json() as Propagation).applied).toHaveLength(2);

    for (const file of [a, b]) {
      const leg = await legMilestone(file.id, "DEPARTED");
      expect(leg?.actualAt?.toISOString()).toBe(CORRECTED_AT);
      const corrections = await db
        .select()
        .from(fileMilestoneCorrections)
        .where(eq(fileMilestoneCorrections.milestoneId, leg!.id));
      expect(corrections).toHaveLength(1);
      expect(corrections[0]?.reason).toContain(
        "Propagated from consolidation CONS-",
      );
      expect(corrections[0]?.reason).toContain("wrong date");
      expect(corrections[0]?.newTrustRank).toBe(100);
    }
  });

  it("skips a member whose leg actual has higher trust", async () => {
    const { cons, a, b } = await consolidationWithTwoMembers();
    const bLeg = await legMilestone(b.id, "DEPARTED");
    const carrierAt = new Date("2026-12-19T06:00:00.000Z");
    await db
      .update(fileMilestones)
      .set({ actualAt: carrierAt, source: "DCSA", sourceTrustRank: 80 })
      .where(eq(fileMilestones.id, bLeg!.id));

    const res = await record(cons.id, {
      code: "DEPARTED",
      actualAt: DEPARTED_AT,
    });
    expect(res.statusCode).toBe(201);
    const body = res.json() as Propagation;
    expect(body.applied).toEqual([a.id]);
    expect(body.skipped).toEqual([
      { fileId: b.id, fileNumber: b.fileNumber, reason: "HIGHER_TRUST_ACTUAL" },
    ]);
    const after = await legMilestone(b.id, "DEPARTED");
    expect(after?.actualAt?.getTime()).toBe(carrierAt.getTime());
    expect(after?.source).toBe("DCSA");
  });

  it("creates TRANSHIPPED occurrences and refuses a repeated DEPARTED", async () => {
    const { cons, a, b } = await consolidationWithTwoMembers();
    const res = await record(cons.id, {
      code: "TRANSHIPPED",
      occurrence: 1,
      actualAt: DEPARTED_AT,
    });
    expect(res.statusCode).toBe(201);
    for (const file of [a, b]) {
      const row = await legMilestone(file.id, "TRANSHIPPED", 1);
      expect(row?.actualAt?.toISOString()).toBe(DEPARTED_AT);
      expect(row?.source).toBe("CONSOLIDATION");
    }

    const repeated = await record(cons.id, {
      code: "DEPARTED",
      occurrence: 1,
      actualAt: DEPARTED_AT,
    });
    expect(repeated.statusCode).toBe(422);
    expect(repeated.json().error).toBe("MILESTONE_OCCURRENCE_NOT_ALLOWED");
  });

  it("clears member actuals only with a correction reason", async () => {
    const { cons, a, b } = await consolidationWithTwoMembers();
    const first = await record(cons.id, {
      code: "DEPARTED",
      actualAt: DEPARTED_AT,
    });
    const milestoneId = (first.json() as Propagation).milestone.id;

    const noReason = await patchConsMilestone(cons.id, milestoneId, {
      actualAt: null,
    });
    expect(noReason.statusCode).toBe(422);
    expect(noReason.json().error).toBe("CORRECTION_REASON_REQUIRED");
    expect((await legMilestone(a.id, "DEPARTED"))?.actualAt).not.toBeNull();

    const cleared = await patchConsMilestone(cons.id, milestoneId, {
      actualAt: null,
      correctionReason: "vessel did not sail",
    });
    expect(cleared.statusCode).toBe(200);
    for (const file of [a, b]) {
      expect((await legMilestone(file.id, "DEPARTED"))?.actualAt).toBeNull();
    }
  });

  it("skips a cancelled member file and applies the others", async () => {
    const { cons, a, b } = await consolidationWithTwoMembers();
    const cancel = await app.inject({
      method: "POST",
      url: `/api/files/${b.id}/cancel`,
    });
    expect(cancel.statusCode).toBe(200);

    const res = await record(cons.id, {
      code: "ARRIVED",
      actualAt: CORRECTED_AT,
    });
    expect(res.statusCode).toBe(201);
    const body = res.json() as Propagation;
    expect(body.applied).toEqual([a.id]);
    expect(body.skipped).toEqual([
      { fileId: b.id, fileNumber: b.fileNumber, reason: "FILE_CANCELLED" },
    ]);
    expect((await legMilestone(b.id, "ARRIVED"))?.actualAt).toBeNull();
  });

  it("propagates to a member whose segment ownership changed after joining", async () => {
    const { cons, a, b } = await consolidationWithTwoMembers();
    const repartition = await app.inject({
      method: "PATCH",
      url: `/api/files/${b.id}`,
      payload: { role: "SELLER", incotermRule: "FOB" },
    });
    expect(repartition.statusCode).toBe(200);

    const res = await record(cons.id, {
      code: "DEPARTED",
      actualAt: DEPARTED_AT,
      plannedAt: DEPARTED_AT,
    });
    expect(res.statusCode).toBe(201);
    const body = res.json() as Propagation;
    expect(body.applied.sort()).toEqual([a.id, b.id].sort());
    expect(body.skipped).toEqual([]);
    const leg = await legMilestone(b.id, "DEPARTED");
    expect(leg?.actualAt?.toISOString()).toBe(DEPARTED_AT);
    expect(leg?.plannedAt?.toISOString()).toBe(DEPARTED_AT);
  });

  it("gives a late joiner the milestones already recorded", async () => {
    const { cons } = await consolidationWithTwoMembers();
    await record(cons.id, { code: "DEPARTED", actualAt: DEPARTED_AT });
    const late = await createFile();
    await join(cons.id, late.id);
    const leg = await legMilestone(late.id, "DEPARTED");
    expect(leg?.actualAt?.toISOString()).toBe(DEPARTED_AT);
    expect(leg?.source).toBe("CONSOLIDATION");
  });

  it("keeps the propagated source after leaving and unlocks the milestone", async () => {
    const cons = await createConsolidation();
    const a = await createFile();
    const memberId = await join(cons.id, a.id);
    await record(cons.id, { code: "DEPARTED", actualAt: DEPARTED_AT });
    const left = await app.inject({
      method: "DELETE",
      url: `/api/consolidations/${cons.id}/members/${memberId}`,
    });
    expect(left.statusCode).toBe(200);

    const leg = await legMilestone(a.id, "DEPARTED");
    const patched = await app.inject({
      method: "PATCH",
      url: `/api/files/${a.id}/milestones/${leg!.id}`,
      payload: { plannedAt: "2026-12-18T00:00:00.000Z" },
    });
    expect(patched.statusCode).toBe(200);
    expect(patched.json().milestone.source).toBe("CONSOLIDATION");
  });

  it("accepts milestones while CLOSED and refuses them once COMPLETED", async () => {
    const { cons } = await consolidationWithTwoMembers();
    await setStatus(cons.id, "CLOSED");
    const closed = await record(cons.id, {
      code: "DEPARTED",
      actualAt: DEPARTED_AT,
    });
    expect(closed.statusCode).toBe(201);

    await setStatus(cons.id, "COMPLETED");
    const completed = await record(cons.id, {
      code: "ARRIVED",
      actualAt: CORRECTED_AT,
    });
    expect(completed.statusCode).toBe(409);
    expect(completed.json().error).toBe("CONSOLIDATION_READ_ONLY");
  });
});
