/**
 * @file consolidation-members.routes.test.ts
 * @description Route tests for consolidation members (ADR 0092, delivery 4):
 * join with a new or an existing leg, the shared leg copied onto member legs,
 * the lock on member legs, join refusals, two parallel joins of one leg
 * (Review Focus 1), leaving (Review Focus 4) and the member candidates. The
 * default caller is operator staff (ADMIN, c-1). Deletes only what it created.
 * @module @atlas/modules/consolidations/members-routes.test
 * @see docs/adr/0092-file-legs-documents-consolidations.md
 */
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";

vi.mock("../../middleware/auth.js", () => ({
  authMiddleware: vi.fn(
    async (req: { user?: unknown; headers: Record<string, unknown> }) => {
      req.user = req.headers["x-test-foreign"]
        ? {
            id: "test-cmem-foreign",
            role: "OPERATOR",
            companyId: "test_cmem_foreign_co",
          }
        : { id: "test-cmem-admin", role: "ADMIN", companyId: "c-1" };
    },
  ),
  requireRole: vi.fn(() => async () => {}),
}));

import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import app from "../../app.js";
import { db } from "../../db/index.js";
import {
  addresses,
  companies,
  documentNumberSeries,
} from "../../db/schema/index.js";
import {
  deleteTestConsolidations,
  deleteTestShipmentFiles,
} from "../../../tests/helpers/shipment-file-cleanup.js";

// ==== 1. FIXTURES ====

const suffix = randomUUID().slice(0, 8);
const OCA_ID = `test_cmem_oca_${suffix}`;
const FOREIGN_CO = "test_cmem_foreign_co";
const createdFileIds: string[] = [];
const createdConsolidationIds: string[] = [];
const CARGO = { grossWeightKg: 1200, volumeCbm: 3.5, packages: 10 };

interface LegJson {
  id: string;
  segmentCode: string;
  mode: string;
  canEdit: boolean;
  transportRef: string | null;
  contractingCarrierAddressId: string | null;
  consolidation: { id: string; number: string; type: string } | null;
  milestones: { id: string; code: string; source: string }[];
}

async function createFile(
  payload: Record<string, unknown> = {
    role: "FORWARDER",
    actingFor: "BUYER",
    incotermRule: "EXW",
    incotermNamedPlace: "Valencia",
  },
): Promise<{ id: string; fileNumber: string }> {
  const res = await app.inject({
    method: "POST",
    url: "/api/files",
    payload: { title: "test_cmem_route_file", ...payload },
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
      transportRef: "VOY-1",
    },
  });
  expect(res.statusCode).toBe(201);
  const body = res.json() as { id: string; consolidationNumber: string };
  createdConsolidationIds.push(body.id);
  return body;
}

async function legsOf(fileId: string): Promise<LegJson[]> {
  const res = await app.inject({ method: "GET", url: `/api/files/${fileId}` });
  expect(res.statusCode).toBe(200);
  return res.json().legs as LegJson[];
}

async function join(consolidationId: string, payload: Record<string, unknown>) {
  return app.inject({
    method: "POST",
    url: `/api/consolidations/${consolidationId}/members`,
    payload,
  });
}

async function addSeaLeg(fileId: string): Promise<string> {
  const res = await app.inject({
    method: "POST",
    url: `/api/files/${fileId}/legs`,
    payload: { segmentCode: "MAIN_CARRIAGE", mode: "SEA" },
  });
  expect(res.statusCode).toBe(201);
  return res.json().id as string;
}

// ==== 2. TESTS ====

describe("Consolidation member routes", () => {
  beforeAll(async () => {
    await app.ready();
    await db
      .insert(companies)
      .values({ id: FOREIGN_CO, name: "Test CMEM Foreign Co" })
      .onConflictDoNothing();
    await db.insert(addresses).values({
      id: OCA_ID,
      companyId: "c-1",
      addressType: "OCA",
      companyName: "Test CMEM Ocean Carrier",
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
    await db
      .delete(documentNumberSeries)
      .where(eq(documentNumberSeries.companyId, FOREIGN_CO));
    await db.delete(companies).where(eq(companies.id, FOREIGN_CO));
    await app.close();
  });

  it("joins with a new MAIN_CARRIAGE leg that copies the shared leg and is locked", async () => {
    const file = await createFile();
    const cons = await createConsolidation();
    const res = await join(cons.id, { fileId: file.id, cargo: CARGO });
    expect(res.statusCode).toBe(201);
    expect(res.json().fileId).toBe(file.id);

    const [leg] = await legsOf(file.id);
    expect(leg?.segmentCode).toBe("MAIN_CARRIAGE");
    expect(leg?.consolidation?.number).toBe(cons.consolidationNumber);
    expect(leg?.consolidation?.type).toBe("LCL_CONSOLE");
    expect(leg?.canEdit).toBe(false);
    expect(leg?.mode).toBe("SEA");
    expect(leg?.contractingCarrierAddressId).toBe(OCA_ID);
    expect(leg?.transportRef).toBe("VOY-1");
  });

  it("copies a shared-leg patch onto every member leg", async () => {
    const a = await createFile();
    const b = await createFile();
    const cons = await createConsolidation();
    expect(
      (await join(cons.id, { fileId: a.id, cargo: CARGO })).statusCode,
    ).toBe(201);
    expect(
      (await join(cons.id, { fileId: b.id, cargo: CARGO })).statusCode,
    ).toBe(201);
    const patch = await app.inject({
      method: "PATCH",
      url: `/api/consolidations/${cons.id}`,
      payload: { transportRef: "VOY-42" },
    });
    expect(patch.statusCode).toBe(200);
    for (const file of [a, b]) {
      const [leg] = await legsOf(file.id);
      expect(leg?.transportRef).toBe("VOY-42");
    }
  });

  it("locks the member leg and its milestones (409 LEG_LOCKED_BY_CONSOLIDATION)", async () => {
    const file = await createFile();
    const cons = await createConsolidation();
    expect(
      (await join(cons.id, { fileId: file.id, cargo: CARGO })).statusCode,
    ).toBe(201);
    const [leg] = await legsOf(file.id);
    const legId = leg?.id ?? "";
    const departed = leg?.milestones.find((m) => m.code === "DEPARTED");

    const patch = await app.inject({
      method: "PATCH",
      url: `/api/files/${file.id}/legs/${legId}`,
      payload: { transportRef: "MINE" },
    });
    expect(patch.statusCode).toBe(409);
    expect(patch.json().error).toBe("LEG_LOCKED_BY_CONSOLIDATION");

    const del = await app.inject({
      method: "DELETE",
      url: `/api/files/${file.id}/legs/${legId}`,
    });
    expect(del.statusCode).toBe(409);
    expect(del.json().error).toBe("LEG_LOCKED_BY_CONSOLIDATION");

    const milestone = await app.inject({
      method: "PATCH",
      url: `/api/files/${file.id}/milestones/${departed?.id ?? ""}`,
      payload: { plannedAt: "2027-02-01T08:00:00.000Z" },
    });
    expect(milestone.statusCode).toBe(409);
    expect(milestone.json().error).toBe("LEG_LOCKED_BY_CONSOLIDATION");
  });

  it("refuses a join without cargo or house document (422 MEMBER_CARGO_REQUIRED)", async () => {
    const file = await createFile();
    const cons = await createConsolidation();
    const res = await join(cons.id, { fileId: file.id });
    expect(res.statusCode).toBe(422);
    expect(res.json().error).toBe("MEMBER_CARGO_REQUIRED");
    expect(await legsOf(file.id)).toEqual([]);
  });

  it("refuses foreign, cancelled, closed and not-owned joins", async () => {
    const cons = await createConsolidation();

    // Another company's consolidation cannot take a c-1 file: the service
    // answers 404 for the file (the HTTP tenant guard would answer 403 first).
    const foreignCaller = {
      userId: "test-cmem-foreign",
      companyId: FOREIGN_CO,
      role: "OPERATOR",
      isSuperAdmin: false,
    };
    const { createConsolidation: createAs } =
      await import("./consolidations.service.js");
    const { joinConsolidation } =
      await import("./consolidation-members.service.js");
    const foreignCons = await createAs(foreignCaller, {
      type: "LCL_CONSOLE",
      mode: "SEA",
    });
    createdConsolidationIds.push(foreignCons.id);
    const ownFile = await createFile();
    await expect(
      joinConsolidation(foreignCaller, foreignCons.id, {
        fileId: ownFile.id,
        cargo: CARGO,
      }),
    ).rejects.toMatchObject({ code: "NOT_FOUND", status: 404 });

    const cancelled = await createFile();
    const cancel = await app.inject({
      method: "POST",
      url: `/api/files/${cancelled.id}/cancel`,
    });
    expect(cancel.statusCode).toBe(200);
    const cancelledJoin = await join(cons.id, {
      fileId: cancelled.id,
      cargo: CARGO,
    });
    expect(cancelledJoin.statusCode).toBe(409);
    expect(cancelledJoin.json().error).toBe("FILE_CANCELLED");

    const seller = await createFile({
      role: "SELLER",
      incotermRule: "FOB",
      incotermNamedPlace: "Valencia",
    });
    const notOwned = await join(cons.id, { fileId: seller.id, cargo: CARGO });
    expect(notOwned.statusCode).toBe(403);
    expect(notOwned.json().error).toBe("FILE_SEGMENT_NOT_OWNED");

    const member = await createFile();
    expect(
      (await join(cons.id, { fileId: member.id, cargo: CARGO })).statusCode,
    ).toBe(201);
    const close = await app.inject({
      method: "PATCH",
      url: `/api/consolidations/${cons.id}`,
      payload: { status: "CLOSED" },
    });
    expect(close.statusCode).toBe(200);
    const late = await createFile();
    const closedJoin = await join(cons.id, { fileId: late.id, cargo: CARGO });
    expect(closedJoin.statusCode).toBe(409);
    expect(closedJoin.json().error).toBe("CONSOLIDATION_NOT_OPEN");
  });

  it("refuses a foreign company's file with 404 when the caller owns the consolidation", async () => {
    const cons = await createConsolidation();
    const res = await join(cons.id, {
      fileId: `test_cmem_missing_${suffix}`,
      cargo: CARGO,
    });
    expect(res.statusCode).toBe(404);
  });

  it("refuses a super admin joining a file into another company's consolidation (404)", async () => {
    const superAdmin = {
      userId: "test-cmem-super",
      companyId: "c-1",
      role: "SUPER_ADMIN",
      isSuperAdmin: true,
    };
    const { createConsolidation: createAs } =
      await import("./consolidations.service.js");
    const { joinConsolidation } =
      await import("./consolidation-members.service.js");
    const foreignCons = await createAs(
      { ...superAdmin, companyId: FOREIGN_CO },
      { type: "LCL_CONSOLE", mode: "SEA" },
    );
    createdConsolidationIds.push(foreignCons.id);
    const ownFile = await createFile();
    await expect(
      joinConsolidation(superAdmin, foreignCons.id, {
        fileId: ownFile.id,
        cargo: CARGO,
      }),
    ).rejects.toMatchObject({ code: "NOT_FOUND", status: 404 });
  });

  it("answers two parallel joins of one leg with one 201 and one 409 (Review Focus 1)", async () => {
    const file = await createFile();
    const legId = await addSeaLeg(file.id);
    const first = await createConsolidation();
    const second = await createConsolidation();
    const results = await Promise.all([
      join(first.id, { fileId: file.id, legId, cargo: CARGO }),
      join(second.id, { fileId: file.id, legId, cargo: CARGO }),
    ]);
    const codes = results.map((r) => r.statusCode).sort();
    expect(codes).toEqual([201, 409]);
    const refused = results.find((r) => r.statusCode === 409);
    expect(refused?.json().error).toBe("LEG_ALREADY_CONSOLIDATED");
  });

  it("refuses a second consolidation of a leg already locked (409 LEG_ALREADY_CONSOLIDATED)", async () => {
    const file = await createFile();
    const legId = await addSeaLeg(file.id);
    const first = await createConsolidation();
    const second = await createConsolidation();
    expect(
      (await join(first.id, { fileId: file.id, legId, cargo: CARGO }))
        .statusCode,
    ).toBe(201);
    const res = await join(second.id, { fileId: file.id, legId, cargo: CARGO });
    expect(res.statusCode).toBe(409);
    expect(res.json().error).toBe("LEG_ALREADY_CONSOLIDATED");
  });

  it("leaves and unlocks the leg and its milestones (Review Focus 4)", async () => {
    const file = await createFile();
    const cons = await createConsolidation();
    const joined = await join(cons.id, { fileId: file.id, cargo: CARGO });
    expect(joined.statusCode).toBe(201);
    const memberId = joined.json().id as string;

    const left = await app.inject({
      method: "DELETE",
      url: `/api/consolidations/${cons.id}/members/${memberId}`,
    });
    expect(left.statusCode).toBe(200);
    expect(left.json()).toEqual({ left: true });

    const [leg] = await legsOf(file.id);
    expect(leg?.consolidation).toBeNull();
    expect(leg?.canEdit).toBe(true);
    const departed = leg?.milestones.find((m) => m.code === "DEPARTED");
    const res = await app.inject({
      method: "PATCH",
      url: `/api/files/${file.id}/milestones/${departed?.id ?? ""}`,
      payload: { plannedAt: "2027-02-01T08:00:00.000Z" },
    });
    expect(res.statusCode).toBe(200);
  });

  it("lists member candidates without cancelled files", async () => {
    const cons = await createConsolidation();
    const open = await createFile();
    const cancelled = await createFile();
    await app.inject({
      method: "POST",
      url: `/api/files/${cancelled.id}/cancel`,
    });
    const list = async (q: string) => {
      const res = await app.inject({
        method: "GET",
        url: `/api/consolidations/${cons.id}/member-candidates?q=${encodeURIComponent(q)}`,
      });
      expect(res.statusCode).toBe(200);
      return res.json() as { fileId: string; editableSegments: string[] }[];
    };
    const found = await list(open.fileNumber);
    expect(found.map((c) => c.fileId)).toContain(open.id);
    expect(found.find((c) => c.fileId === open.id)?.editableSegments).toContain(
      "MAIN_CARRIAGE",
    );
    const none = await list(cancelled.fileNumber);
    expect(none.map((c) => c.fileId)).not.toContain(cancelled.id);
  });
});
