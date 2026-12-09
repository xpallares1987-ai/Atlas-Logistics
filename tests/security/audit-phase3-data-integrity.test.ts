/**
 * @file audit-phase3-data-integrity.test.ts
 * @description Regression tests for phase 3 of the 2026-12-08 audit: the offline sync queue is
 * applied for real (one verdict per job, through the live endpoints), and the ERP queue no longer
 * reports undelivered mutations as COMPLETED.
 * @module @atlas/tests/security/audit-phase3-data-integrity
 */

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import jwt from "jsonwebtoken";
import { randomBytes } from "node:crypto";
import { inArray, like } from "drizzle-orm";

if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32) {
  process.env.JWT_SECRET = "atlas-audit-phase3-test-jwt-secret-32chars-min";
}

import app from "../../src/app.js";
import { db } from "../../src/db/index.js";
import { locations, warehouseInventory } from "../../src/db/schema/index.js";
import { getJWTConfig } from "../../src/config/jwt.js";
import {
  MAX_SYNC_BATCH_JOBS,
  toLiveRequest,
} from "../../src/services/sync/offline-sync-batch.js";

const suffix = randomBytes(4).toString("hex");
const LOCATION = `test_audit_p3_loc_${suffix}`;
const ITEM_PREFIX = `test_audit_p3_inv_${suffix}`;

const operatorAuth = `Bearer ${jwt.sign(
  { id: "test_audit_p3_ops", role: "OPERATIONS", companyId: "c-1" },
  getJWTConfig().secret,
  { expiresIn: "1h" },
)}`;

beforeAll(async () => {
  await app.ready();
  await db
    .insert(locations)
    .values({ id: LOCATION, name: "Audit phase 3 DC", type: "WAREHOUSE" })
    .onConflictDoNothing();
});

afterAll(async () => {
  await db
    .delete(warehouseInventory)
    .where(like(warehouseInventory.id, `${ITEM_PREFIX}%`));
  await db.delete(locations).where(inArray(locations.id, [LOCATION]));
  await app.close();
});

function syncBatch(payload: unknown) {
  return app.inject({
    method: "POST",
    url: "/api/sync/batch",
    headers: { authorization: operatorAuth },
    payload: payload as Record<string, unknown>,
  });
}

describe("offline sync batch (A2)", () => {
  it("maps queued jobs to the live endpoints the UI uses", () => {
    expect(
      toLiveRequest({
        entity: "warehouseInventory",
        action: "CREATE",
        payload: { id: "x" },
      }),
    ).toMatchObject({
      method: "POST",
      url: "/api/operations/warehouse/inventory",
      payload: { items: [{ id: "x" }] },
    });
    expect(
      toLiveRequest({
        entity: "warehouseTraffic",
        action: "UPDATE",
        payload: { id: "t/1", status: "DOCK_ASSIGNED" },
      }),
    ).toMatchObject({
      method: "PUT",
      url: "/api/operations/warehouse/traffic/t%2F1",
    });
    expect(
      typeof toLiveRequest({
        entity: "invoices",
        action: "DELETE",
        payload: {},
      }),
    ).toBe("string");
  });

  it("applies the client's jobs and reports one result per job", async () => {
    const itemId = `${ITEM_PREFIX}_offline`;
    const res = await syncBatch({
      jobs: [
        {
          id: 1,
          entity: "warehouseInventory",
          action: "CREATE",
          payload: {
            id: itemId,
            warehouseId: LOCATION,
            productCode: "P3-OFFLINE",
            description: "Captured offline",
            quantity: 3,
          },
        },
        { id: 2, entity: "invoices", action: "DELETE", payload: {} },
      ],
    });

    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.processedCount).toBe(1);
    expect(body.failedCount).toBe(1);
    expect(body.success).toBe(false);
    expect(body.results).toEqual([
      expect.objectContaining({ id: 1, status: "COMPLETED" }),
      expect.objectContaining({ id: 2, status: "FAILED" }),
    ]);

    const rows = await db
      .select({ quantity: warehouseInventory.quantity })
      .from(warehouseInventory)
      .where(inArray(warehouseInventory.id, [itemId]));
    expect(rows).toEqual([{ quantity: 3 }]);
  });

  it("rejects the old entities-shaped body instead of silently dropping it", async () => {
    const res = await syncBatch({ entities: [{ id: 1 }] });
    expect(res.statusCode).toBe(400);
  });

  it("caps the batch size", async () => {
    const jobs = Array.from({ length: MAX_SYNC_BATCH_JOBS + 1 }, (_, i) => ({
      id: i,
      entity: "invoices",
      action: "DELETE",
      payload: {},
    }));
    const res = await syncBatch({ jobs });
    expect(res.statusCode).toBe(400);
  });
});

describe("ERP offline queue (A3)", () => {
  it("never reports an undelivered mutation as COMPLETED", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/erp-integrations/queue/batch",
      headers: { authorization: operatorAuth },
      payload: {
        mutations: [
          {
            id: "tx-p3-1",
            erpSystem: "SAP_S4HANA",
            operation: "POST_INBOUND_DELIVERY",
            payloadJson: "{}",
          },
        ],
      },
    });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.processedCount).toBe(0);
    expect(body.results[0]).toMatchObject({
      id: "tx-p3-1",
      status: "FAILED",
      error: "ERP_NOT_CONNECTED",
    });
  });
});
