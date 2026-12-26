/**
 * @file consolidations.routes.test.ts
 * @description Route tests for /api/consolidations (ADR 0092, delivery 4):
 * create with a series number, list filters, tenant isolation, status
 * transitions, the master document and parent cycles. The default caller is
 * operator staff (ADMIN, c-1); `x-test-foreign` runs as an operator of another
 * company. Deletes only the consolidations it created.
 * @module @atlas/modules/consolidations/routes.test
 * @see docs/adr/0092-file-legs-documents-consolidations.md
 */
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";

vi.mock("../../middleware/auth.js", () => ({
  authMiddleware: vi.fn(
    async (req: { user?: unknown; headers: Record<string, unknown> }) => {
      req.user = req.headers["x-test-foreign"]
        ? {
            id: "test-cons-foreign",
            role: "OPERATOR",
            companyId: "test_cons_foreign_co",
          }
        : { id: "test-cons-admin", role: "ADMIN", companyId: "c-1" };
    },
  ),
  requireRole: vi.fn(() => async () => {}),
}));

import { randomUUID } from "node:crypto";
import app from "../../app.js";
import { deleteTestConsolidations } from "../../../tests/helpers/shipment-file-cleanup.js";

// ==== 1. FIXTURES ====

const createdIds: string[] = [];
const FOREIGN = { "x-test-foreign": "1" };

interface CreatedConsolidation {
  id: string;
  consolidationNumber: string;
  status: string;
}

async function createConsolidation(
  payload: Record<string, unknown> = { type: "LCL_CONSOLE", mode: "SEA" },
): Promise<CreatedConsolidation> {
  const res = await app.inject({
    method: "POST",
    url: "/api/consolidations",
    payload,
  });
  expect(res.statusCode).toBe(201);
  const body = res.json() as CreatedConsolidation;
  createdIds.push(body.id);
  return body;
}

function seqOf(number: string): number {
  return Number(number.slice(number.lastIndexOf("-") + 1));
}

// ==== 2. TESTS ====

describe("Consolidation routes", () => {
  beforeAll(async () => {
    await app.ready();
  }, 60_000);

  afterAll(async () => {
    await deleteTestConsolidations(createdIds);
    await app.close();
  });

  it("creates an LCL console with consecutive series numbers (201)", async () => {
    const first = await createConsolidation();
    const second = await createConsolidation();
    expect(first.consolidationNumber).toMatch(/^CONS-\d{4}-\d{5}$/);
    expect(first.status).toBe("OPEN");
    expect(seqOf(second.consolidationNumber)).toBe(
      seqOf(first.consolidationNumber) + 1,
    );
  });

  it("refuses an air console by sea (422 CONSOLIDATION_MODE_MISMATCH)", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/consolidations",
      payload: { type: "AIR_CONSOLE", mode: "SEA" },
    });
    expect(res.statusCode).toBe(422);
    expect(res.json().error).toBe("CONSOLIDATION_MODE_MISMATCH");
  });

  it("lists by status and by number substring", async () => {
    const open = await createConsolidation();
    const cancelled = await createConsolidation();
    const patched = await app.inject({
      method: "PATCH",
      url: `/api/consolidations/${cancelled.id}`,
      payload: { status: "CANCELLED" },
    });
    expect(patched.statusCode).toBe(200);

    const byStatus = await app.inject({
      method: "GET",
      url: "/api/consolidations?status=OPEN",
    });
    expect(byStatus.statusCode).toBe(200);
    const ids = (byStatus.json() as { id: string; status: string }[]).map(
      (c) => c.id,
    );
    expect(ids).toContain(open.id);
    expect(ids).not.toContain(cancelled.id);

    const byNumber = await app.inject({
      method: "GET",
      url: `/api/consolidations?q=${encodeURIComponent(open.consolidationNumber)}`,
    });
    expect(byNumber.statusCode).toBe(200);
    const found = byNumber.json() as {
      id: string;
      memberCount: number;
    }[];
    expect(found.map((c) => c.id)).toEqual([open.id]);
    expect(found[0]?.memberCount).toBe(0);
  });

  it("refuses a foreign caller: 403 by the tenant guard, 404 in the service", async () => {
    const cons = await createConsolidation();
    const own = await app.inject({
      method: "GET",
      url: `/api/consolidations/${cons.id}`,
    });
    expect(own.statusCode).toBe(200);
    expect(own.json().consolidation.id).toBe(cons.id);
    expect(own.json().canChangeMembers).toBe(true);

    const foreign = await app.inject({
      method: "GET",
      url: `/api/consolidations/${cons.id}`,
      headers: FOREIGN,
    });
    expect(foreign.statusCode).toBe(403);

    const { getConsolidation } = await import("./consolidations.service.js");
    await expect(
      getConsolidation(
        {
          userId: "test-cons-foreign",
          companyId: "test_cons_foreign_co",
          role: "OPERATOR",
          isSuperAdmin: false,
        },
        cons.id,
      ),
    ).rejects.toMatchObject({ code: "NOT_FOUND", status: 404 });
  });

  it("cancels an empty consolidation but cannot close it", async () => {
    const toClose = await createConsolidation();
    const closed = await app.inject({
      method: "PATCH",
      url: `/api/consolidations/${toClose.id}`,
      payload: { status: "CLOSED" },
    });
    expect(closed.statusCode).toBe(409);
    expect(closed.json().error).toBe("CONSOLIDATION_STATUS_INVALID");

    const toCancel = await createConsolidation();
    const cancelled = await app.inject({
      method: "PATCH",
      url: `/api/consolidations/${toCancel.id}`,
      payload: { status: "CANCELLED" },
    });
    expect(cancelled.statusCode).toBe(200);
    expect(cancelled.json().consolidation.status).toBe("CANCELLED");
    expect(cancelled.json().canEdit).toBe(false);
  });

  it("keeps one live master document per consolidation", async () => {
    const cons = await createConsolidation();
    const mbl = (number: string) =>
      app.inject({
        method: "POST",
        url: `/api/consolidations/${cons.id}/master-document`,
        payload: {
          level: "MASTER",
          documentType: "MBL",
          number,
          status: "ISSUED",
          releaseType: "ORIGINAL",
        },
      });

    const first = await mbl(`TEST-MBL-${randomUUID().slice(0, 8)}`);
    expect(first.statusCode).toBe(201);
    const firstId = first.json().id as string;

    const second = await mbl(`TEST-MBL-${randomUUID().slice(0, 8)}`);
    expect(second.statusCode).toBe(409);
    expect(second.json().error).toBe("CONSOLIDATION_MASTER_EXISTS");

    const voided = await app.inject({
      method: "PATCH",
      url: `/api/consolidations/${cons.id}/master-document/${firstId}`,
      payload: { status: "VOID" },
    });
    expect(voided.statusCode).toBe(200);

    const third = await mbl(`TEST-MBL-${randomUUID().slice(0, 8)}`);
    expect(third.statusCode).toBe(201);
    const read = await app.inject({
      method: "GET",
      url: `/api/consolidations/${cons.id}`,
    });
    expect(read.json().masterDocument.id).toBe(third.json().id);
  });

  it("refuses a parent cycle (422 CONSOLIDATION_PARENT_INVALID)", async () => {
    const a = await createConsolidation();
    const b = await createConsolidation();
    const aUnderB = await app.inject({
      method: "PATCH",
      url: `/api/consolidations/${a.id}`,
      payload: { parentConsolidationId: b.id },
    });
    expect(aUnderB.statusCode).toBe(200);

    const bUnderA = await app.inject({
      method: "PATCH",
      url: `/api/consolidations/${b.id}`,
      payload: { parentConsolidationId: a.id },
    });
    expect(bUnderA.statusCode).toBe(422);
    expect(bUnderA.json().error).toBe("CONSOLIDATION_PARENT_INVALID");
  });
});
