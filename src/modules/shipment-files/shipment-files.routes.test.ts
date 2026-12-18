/**
 * @file shipment-files.routes.test.ts
 * @description Route tests for /api/files (ADR 0091). The caller is operator
 * staff (ADMIN, c-1). Reads the canonical `file_demo_01` and deletes only the
 * files it created.
 * @module @atlas/modules/shipment-files/routes.test
 * @see docs/adr/0091-role-aware-door-to-door-shipment-file.md
 */
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";

vi.mock("../../middleware/auth.js", () => ({
  authMiddleware: vi.fn(async (req: { user?: unknown }) => {
    req.user = { id: "test-admin", role: "ADMIN", companyId: "c-1" };
  }),
  requireRole: vi.fn(() => async () => {}),
}));

import { and, eq, inArray } from "drizzle-orm";
import app from "../../app.js";
import { db } from "../../db/index.js";
import { shipmentFiles, fileMilestones } from "../../db/schema/index.js";

const createdFileIds: string[] = [];

describe("Shipment file routes", () => {
  beforeAll(async () => {
    await app.ready();
  }, 60_000);

  afterAll(async () => {
    if (createdFileIds.length > 0) {
      await db
        .delete(shipmentFiles)
        .where(inArray(shipmentFiles.id, createdFileIds));
    }
    await app.close();
  });

  async function createSeller() {
    const res = await app.inject({
      method: "POST",
      url: "/api/files",
      payload: {
        role: "SELLER",
        incotermRule: "FOB",
        title: "test_route_file",
      },
    });
    if (res.statusCode === 201) createdFileIds.push(res.json().file.id);
    return res;
  }

  it("rejects TRADER with 422 ROLE_NOT_YET_SUPPORTED", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/files",
      payload: { role: "TRADER" },
    });
    expect(res.statusCode).toBe(422);
    expect(res.json().error).toBe("ROLE_NOT_YET_SUPPORTED");
  });

  it("rejects an invalid body with 400", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/files",
      payload: { role: "NOT_A_ROLE" },
    });
    expect(res.statusCode).toBe(400);
  });

  it("creates a file with 11 segments", async () => {
    const res = await createSeller();
    expect(res.statusCode).toBe(201);
    expect(res.json().segments).toHaveLength(11);
  });

  it("reads the demo file with its primary shipment link", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/api/files/file_demo_01",
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().links[0].linkRole).toBe("PRIMARY_SHIPMENT");
  });

  it("resolves by-shipment without being shadowed by /:id", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/api/files/by-shipment/sh_demo_01",
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().id).toBe("file_demo_01");
  });

  it("lists files", async () => {
    const res = await app.inject({ method: "GET", url: "/api/files?limit=5" });
    expect(res.statusCode).toBe(200);
    expect(Array.isArray(res.json())).toBe(true);
  });

  it("answers 404 for a missing file", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/api/files/test_nope",
    });
    expect(res.statusCode).toBe(404);
    expect(res.json().error).toBe("NOT_FOUND");
  });

  it("never lets a request body set the milestone source (R15)", async () => {
    const created = await createSeller();
    const fileId = created.json().file.id as string;
    const res = await app.inject({
      method: "POST",
      url: `/api/files/${fileId}/milestones`,
      payload: {
        // Manual-only code in a segment the FOB seller owns.
        segmentCode: "PRODUCTION",
        code: "INSPECTION_DONE",
        actualAt: new Date().toISOString(),
        source: "AEAT",
        sourceCode: "AEAT-1",
      },
    });
    expect(res.statusCode).toBe(201);
    const [row] = await db
      .select()
      .from(fileMilestones)
      .where(
        and(
          eq(fileMilestones.fileId, fileId),
          eq(fileMilestones.code, "INSPECTION_DONE"),
        ),
      );
    expect(row?.source).toBe("MANUAL");
    expect(row?.sourceCode ?? null).not.toBe("AEAT-1");
  });

  it("answers 422 for a milestone code outside its segment (I2)", async () => {
    const created = await createSeller();
    const fileId = created.json().file.id as string;
    const res = await app.inject({
      method: "POST",
      url: `/api/files/${fileId}/milestones`,
      payload: { segmentCode: "PRODUCTION", code: "DEPARTED" },
    });
    expect(res.statusCode).toBe(422);
    expect(res.json().error).toBe("MILESTONE_CODE_NOT_IN_SEGMENT");
  });

  it("cancels a file and then refuses a second cancel with 409", async () => {
    const created = await createSeller();
    const id = created.json().file.id as string;
    const first = await app.inject({
      method: "POST",
      url: `/api/files/${id}/cancel`,
    });
    expect(first.statusCode).toBe(200);
    const second = await app.inject({
      method: "POST",
      url: `/api/files/${id}/cancel`,
    });
    expect(second.statusCode).toBe(409);
    expect(second.json().error).toBe("FILE_CANCELLED");
  });
});
