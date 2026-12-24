/**
 * @file file-legs.routes.test.ts
 * @description Route tests for /api/files/:id/legs (ADR 0092). The default
 * caller is operator staff (ADMIN, c-1). A request with `x-test-foreign` runs
 * as a non-super-admin of another company, refused by the tenant guard with
 * 403 TENANT_ACCESS_DENIED (Review Focus 5, ADR 0076). Deletes only the files
 * it created.
 * @module @atlas/modules/shipment-files/legs-routes.test
 * @see docs/adr/0092-file-legs-documents-consolidations.md
 */
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";

vi.mock("../../middleware/auth.js", () => ({
  authMiddleware: vi.fn(
    async (req: { user?: unknown; headers: Record<string, unknown> }) => {
      req.user = req.headers["x-test-foreign"]
        ? {
            id: "test-legs-foreign",
            role: "OPERATOR",
            companyId: "test_legs_foreign_co",
          }
        : { id: "test-legs-admin", role: "ADMIN", companyId: "c-1" };
    },
  ),
  requireRole: vi.fn(() => async () => {}),
}));

import app from "../../app.js";
import { deleteTestShipmentFiles } from "../../../tests/helpers/shipment-file-cleanup.js";

// ==== 1. FIXTURES ====

const createdFileIds: string[] = [];
const FOREIGN = { "x-test-foreign": "1" };

/** Buyer's forwarder on EXW: every transport segment is editable. */
async function createFile(): Promise<string> {
  const res = await app.inject({
    method: "POST",
    url: "/api/files",
    payload: {
      role: "FORWARDER",
      actingFor: "BUYER",
      incotermRule: "EXW",
      incotermNamedPlace: "Valencia",
      title: "test_legs_route_file",
    },
  });
  expect(res.statusCode).toBe(201);
  const id = res.json().file.id as string;
  createdFileIds.push(id);
  return id;
}

async function addRoadLeg(
  fileId: string,
  segmentCode = "PRE_CARRIAGE",
): Promise<string> {
  const res = await app.inject({
    method: "POST",
    url: `/api/files/${fileId}/legs`,
    payload: { segmentCode, mode: "ROAD" },
  });
  expect(res.statusCode).toBe(201);
  return res.json().id as string;
}

// ==== 2. TESTS ====

describe("Shipment file legs routes", () => {
  beforeAll(async () => {
    await app.ready();
  }, 60_000);

  afterAll(async () => {
    await deleteTestShipmentFiles(createdFileIds);
    await app.close();
  });

  it("proposes no legs for a file without links (200)", async () => {
    const fileId = await createFile();
    const res = await app.inject({
      method: "GET",
      url: `/api/files/${fileId}/legs/proposal`,
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().legs).toEqual([]);
  });

  it("adds a leg with 201 and returns its two milestones", async () => {
    const fileId = await createFile();
    const res = await app.inject({
      method: "POST",
      url: `/api/files/${fileId}/legs`,
      payload: { segmentCode: "PRE_CARRIAGE", mode: "ROAD" },
    });
    expect(res.statusCode).toBe(201);
    expect(res.json().sequence).toBe(1);
    expect(res.json().milestones).toHaveLength(2);
  });

  it("rejects an unknown mode with 400 VALIDATION_ERROR", async () => {
    const fileId = await createFile();
    const res = await app.inject({
      method: "POST",
      url: `/api/files/${fileId}/legs`,
      payload: { segmentCode: "MAIN_CARRIAGE", mode: "BOAT" },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toBe("VALIDATION_ERROR");
  });

  it("saves legs in bulk with 201", async () => {
    const fileId = await createFile();
    const res = await app.inject({
      method: "POST",
      url: `/api/files/${fileId}/legs/bulk`,
      payload: {
        legs: [
          { segmentCode: "PRE_CARRIAGE", mode: "ROAD" },
          {
            segmentCode: "MAIN_CARRIAGE",
            mode: "SEA",
            plannedDepartureAt: "2027-01-10T08:00:00.000Z",
          },
        ],
      },
    });
    expect(res.statusCode).toBe(201);
    expect(
      res.json().legs.map((l: { sequence: number }) => l.sequence),
    ).toEqual([1, 2]);
  });

  it("patches a leg with 200", async () => {
    const fileId = await createFile();
    const legId = await addRoadLeg(fileId);
    const res = await app.inject({
      method: "PATCH",
      url: `/api/files/${fileId}/legs/${legId}`,
      payload: { transportRef: "TRK-001" },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().transportRef).toBe("TRK-001");
  });

  it("reorders legs within a segment with 200", async () => {
    const fileId = await createFile();
    const first = await addRoadLeg(fileId);
    const second = await addRoadLeg(fileId);
    const res = await app.inject({
      method: "PUT",
      url: `/api/files/${fileId}/legs/order`,
      payload: { legIds: [second, first] },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().legs.map((l: { id: string }) => l.id)).toEqual([
      second,
      first,
    ]);
  });

  it("deletes a leg with 200 and 404 on an unknown leg id", async () => {
    const fileId = await createFile();
    const legId = await addRoadLeg(fileId);
    const res = await app.inject({
      method: "DELETE",
      url: `/api/files/${fileId}/legs/${legId}`,
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ deleted: true });
    const again = await app.inject({
      method: "DELETE",
      url: `/api/files/${fileId}/legs/${legId}`,
    });
    expect(again.statusCode).toBe(404);
    expect(again.json().error).toBe("NOT_FOUND");
  });

  it("returns legs and legGaps in the file aggregate", async () => {
    const fileId = await createFile();
    await addRoadLeg(fileId);
    const res = await app.inject({
      method: "GET",
      url: `/api/files/${fileId}`,
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().legs[0].milestones).toHaveLength(2);
    expect(Array.isArray(res.json().legGaps)).toBe(true);
  });

  it("sets a LEG milestone's actual through the milestone endpoint", async () => {
    const fileId = await createFile();
    await addRoadLeg(fileId);
    const agg = (
      await app.inject({ method: "GET", url: `/api/files/${fileId}` })
    ).json();
    const departed = agg.legs[0].milestones.find(
      (m: { code: string }) => m.code === "DEPARTED",
    );
    const res = await app.inject({
      method: "PATCH",
      url: `/api/files/${fileId}/milestones/${departed.id}`,
      payload: { actualAt: "2027-01-10T09:00:00.000Z" },
    });
    expect(res.statusCode).toBe(200);
    const after = (
      await app.inject({ method: "GET", url: `/api/files/${fileId}` })
    ).json();
    const updated = after.legs[0].milestones.find(
      (m: { id: string }) => m.id === departed.id,
    );
    expect(updated.actualAt).not.toBeNull();
  });

  it("refuses another company's caller through the tenant guard", async () => {
    const fileId = await createFile();
    const legId = await addRoadLeg(fileId);
    const proposal = await app.inject({
      method: "GET",
      url: `/api/files/${fileId}/legs/proposal`,
      headers: FOREIGN,
    });
    const add = await app.inject({
      method: "POST",
      url: `/api/files/${fileId}/legs`,
      headers: FOREIGN,
      payload: { segmentCode: "PRE_CARRIAGE", mode: "ROAD" },
    });
    const del = await app.inject({
      method: "DELETE",
      url: `/api/files/${fileId}/legs/${legId}`,
      headers: FOREIGN,
    });
    // The central tenant guard (ADR 0076) answers before the service, whose
    // own cross-tenant answer is 404 (service tests).
    for (const res of [proposal, add, del]) {
      expect(res.statusCode).toBe(403);
      expect(res.json().code).toBe("TENANT_ACCESS_DENIED");
    }
  });
});
