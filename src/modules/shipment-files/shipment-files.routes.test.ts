/**
 * @file shipment-files.routes.test.ts
 * @description Route tests for /api/files (ADR 0091). The caller is operator
 * staff (ADMIN, c-1). Reads the canonical `file_demo_01` and deletes only the
 * files it created. The auth mock drops the user id when the request carries
 * `x-test-anonymous` (m2), and `getFile("test_boom")` throws a raw error (m1).
 * @module @atlas/modules/shipment-files/routes.test
 * @see docs/adr/0091-role-aware-door-to-door-shipment-file.md
 */
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";

vi.mock("../../middleware/auth.js", () => ({
  authMiddleware: vi.fn(
    async (req: { user?: unknown; headers: Record<string, unknown> }) => {
      req.user = req.headers["x-test-anonymous"]
        ? { role: "ADMIN", companyId: "c-1" }
        : { id: "test-admin", role: "ADMIN", companyId: "c-1" };
    },
  ),
  requireRole: vi.fn(() => async () => {}),
}));

vi.mock("./shipment-files.service.js", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("./shipment-files.service.js")>();
  return {
    ...actual,
    getFile: vi.fn(async (...args: Parameters<typeof actual.getFile>) => {
      if (args[1] === "test_boom") {
        throw new Error("SQLITE_CONSTRAINT: internal table detail");
      }
      return actual.getFile(...args);
    }),
  };
});

import { and, eq, inArray } from "drizzle-orm";
import app from "../../app.js";
import { db } from "../../db/index.js";
import { deleteTestShipmentFiles } from "../../../tests/helpers/shipment-file-cleanup.js";
import { shipmentFiles, fileMilestones } from "../../db/schema/index.js";

const createdFileIds: string[] = [];

describe("Shipment file routes", () => {
  beforeAll(async () => {
    await app.ready();
  }, 60_000);

  afterAll(async () => {
    await deleteTestShipmentFiles(createdFileIds);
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

  it("creates a TRADER file with 201", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/files",
      payload: {
        role: "TRADER",
        incotermRule: "DAP",
        purchaseIncotermRule: "FOB",
        title: "test_route_trader",
      },
    });
    if (res.statusCode === 201) createdFileIds.push(res.json().file.id);
    expect(res.statusCode).toBe(201);
    expect(res.json().file.userRole).toBe("TRADER");
  });

  it("rejects a purchase Incoterm on a SELLER with 422", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/files",
      payload: { role: "SELLER", purchaseIncotermRule: "FOB" },
    });
    expect(res.statusCode).toBe(422);
    expect(res.json().error).toBe("PURCHASE_INCOTERM_TRADER_ONLY");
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

  it("clears an actual only with a correction reason (I7)", async () => {
    const created = await createSeller();
    const body = created.json() as {
      file: { id: string };
      milestones: Array<{ id: string; code: string }>;
    };
    const m = body.milestones.find((x) => x.code === "CARGO_READY")!;
    const url = `/api/files/${body.file.id}/milestones/${m.id}`;
    const set = await app.inject({
      method: "PATCH",
      url,
      payload: { actualAt: "2026-05-01T00:00:00Z" },
    });
    expect(set.statusCode).toBe(200);
    const refused = await app.inject({
      method: "PATCH",
      url,
      payload: { actualAt: null },
    });
    expect(refused.statusCode).toBe(422);
    expect(refused.json().error).toBe("CORRECTION_REASON_REQUIRED");
    const cleared = await app.inject({
      method: "PATCH",
      url,
      payload: {
        actualAt: null,
        correctionReason: "entered on the wrong file",
      },
    });
    expect(cleared.statusCode).toBe(200);
    const [row] = await db
      .select()
      .from(fileMilestones)
      .where(eq(fileMilestones.id, m.id));
    expect(row.actualAt).toBeNull();
    expect(row.sourceTrustRank).toBe(100);
  });

  it("answers a generic 500 without the raw error text (m1)", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/api/files/test_boom",
    });
    expect(res.statusCode).toBe(500);
    expect(res.json()).toEqual({
      error: "INTERNAL_ERROR",
      message: "Internal server error",
    });
    expect(res.body).not.toContain("SQLITE_CONSTRAINT");
  });

  it("answers 401 when the authenticated request has no user id (m2)", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/files",
      headers: { "x-test-anonymous": "1" },
      payload: { role: "SELLER", incotermRule: "FOB", title: "test_anon" },
    });
    expect(res.statusCode).toBe(401);
    expect(res.json().error).toBe("UNAUTHORIZED");
    const [row] = await db
      .select({ id: shipmentFiles.id })
      .from(shipmentFiles)
      .where(eq(shipmentFiles.title, "test_anon"));
    expect(row).toBeUndefined();
  });

  it("answers 422 for an unknown address id (m3)", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/files",
      payload: {
        role: "SELLER",
        incotermRule: "FOB",
        title: "test_route_file",
        sellerAddressId: "test_missing_address",
      },
    });
    expect(res.statusCode).toBe(422);
    expect(res.json().error).toBe("ADDRESS_NOT_FOUND");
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

  it("reads a milestone's corrections and estimates history", async () => {
    const created = await createSeller();
    const body = created.json();
    const m = body.milestones[0] as { id: string };
    const res = await app.inject({
      method: "GET",
      url: `/api/files/${body.file.id}/milestones/${m.id}/history`,
    });
    expect(res.statusCode).toBe(200);
    expect(Array.isArray(res.json().corrections)).toBe(true);
    expect(Array.isArray(res.json().estimates)).toBe(true);
    const missing = await app.inject({
      method: "GET",
      url: `/api/files/${body.file.id}/milestones/test_m/history`,
    });
    expect(missing.statusCode).toBe(404);
    expect(missing.json().error).toBe("NOT_FOUND");
  });

  it("searches link candidates, caps the limit and rejects the primary type", async () => {
    const created = await createSeller();
    const fileId = created.json().file.id as string;

    const ok = await app.inject({
      method: "GET",
      url: `/api/files/${fileId}/link-candidates?type=BOOKING&limit=500`,
    });
    expect(ok.statusCode).toBe(200);
    const body = ok.json() as {
      items: { id: string; alreadyLinked: boolean }[];
    };
    expect(Array.isArray(body.items)).toBe(true);
    expect(body.items.length).toBeLessThanOrEqual(50);

    const primary = await app.inject({
      method: "GET",
      url: `/api/files/${fileId}/link-candidates?type=PRIMARY_SHIPMENT`,
    });
    expect(primary.statusCode).toBe(400);

    const missing = await app.inject({
      method: "GET",
      url: "/api/files/test_missing_file/link-candidates?type=BOOKING",
    });
    expect(missing.statusCode).toBe(404);
  });
});
