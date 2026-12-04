/**
 * @file tenant-scoped-fleet-sync.test.ts
 * @description Proves CRDT replication pins a tenant-bound caller to its own
 * company whatever tenantId it sends, and that the operator's unowned books
 * (IoT fleet telemetry, IATA ONE Record waybills, CRDT station peers, UNECE
 * statistics refresh) refuse tenant-bound callers.
 * @see {@link docs/adr/0076-central-tenant-isolation-guard.md}
 */

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import jwt from "jsonwebtoken";
import { randomBytes } from "node:crypto";
import { eq } from "drizzle-orm";

if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32) {
  process.env.JWT_SECRET = "atlas-tenant-guard-test-jwt-secret-32chars-min";
}

import app from "../../src/app.js";
import { db } from "../../src/db/index.js";
import { crdtEntityStates } from "../../src/db/schema/index.js";
import { getJWTConfig } from "../../src/config/jwt.js";

const suffix = randomBytes(4).toString("hex");
const OWNER_CO = `test_tenant_sync_owner_${suffix}`;
const FOREIGN_CO = `test_tenant_sync_foreign_${suffix}`;
const stateId = `test_tenant_sync_state_${suffix}`;
const entityId = `test_tenant_sync_entity_${suffix}`;

const auth = (companyId: string) =>
  `Bearer ${jwt.sign(
    { id: `test_tenant_sync_${companyId}`, role: "OPERATIONS", companyId },
    getJWTConfig().secret,
    { expiresIn: "1h" },
  )}`;

const ownerAuth = auth(OWNER_CO);
const foreignAuth = auth(FOREIGN_CO);
const operatorStaffAuth = auth("c-1");

beforeAll(async () => {
  await app.ready();
  const now = new Date().toISOString();
  await db.insert(crdtEntityStates).values({
    id: stateId,
    tenantId: OWNER_CO,
    entityType: "SHIPMENT",
    entityId,
    vectorClock: { owner: 1 },
    statePayload: { status: "IN_TRANSIT" },
    lastModifiedNodeId: "owner",
    lastHlcTimestamp: now,
    createdAt: now,
    updatedAt: now,
  });
}, 60_000);

afterAll(async () => {
  await db.delete(crdtEntityStates).where(eq(crdtEntityStates.id, stateId));
});

async function call(
  method: "GET" | "POST",
  url: string,
  authorization: string,
  payload?: object,
) {
  return app.inject({ method, url, headers: { authorization }, payload });
}

// ============================================================================
// 1. CRDT REPLICATION
// ============================================================================

describe("CRDT replication pins the caller's company", () => {
  const stateUrl = `/api/sync/states/SHIPMENT/${entityId}?tenantId=${OWNER_CO}`;

  it("ignores another company's tenantId when reading an entity state", async () => {
    const res = await call("GET", stateUrl, foreignAuth);
    expect(res.statusCode).toBe(404);
  });

  it("serves the entity state to its owner and to operator staff", async () => {
    expect((await call("GET", stateUrl, ownerAuth)).statusCode).toBe(200);
    expect((await call("GET", stateUrl, operatorStaffAuth)).statusCode).toBe(
      200,
    );
  });

  it("never pulls another company's deltas", async () => {
    const res = await call("POST", "/api/sync/pull", foreignAuth, {
      clientNodeId: "foreign-node",
      clientVectorClock: {},
      tenantId: OWNER_CO,
    });
    expect(res.statusCode).toBe(200);
    expect(JSON.stringify(res.json())).not.toContain(entityId);
  });
});

// ============================================================================
// 2. OPERATOR-ONLY BOOKS
// ============================================================================

describe("Unowned operator books refuse tenant-bound callers", () => {
  for (const [method, url] of [
    ["GET", "/api/telemetry/summary"],
    ["GET", "/api/telemetry/assets"],
    ["GET", "/api/one-record/waybills"],
    ["GET", "/api/sync/peers"],
    ["POST", "/api/analytics/unece-transport/sync"],
  ] as const) {
    it(`refuses ${method} ${url} to another company's staff`, async () => {
      const res = await call(
        method,
        url,
        foreignAuth,
        method === "POST" ? {} : undefined,
      );
      expect(res.statusCode).toBe(403);
      expect(res.json().code).toBe("TENANT_ACCESS_DENIED");
    });
  }

  for (const url of [
    "/api/telemetry/summary",
    "/api/one-record/waybills",
    "/api/sync/peers",
  ]) {
    it(`serves ${url} to operator staff`, async () => {
      expect((await call("GET", url, operatorStaffAuth)).statusCode).toBe(200);
    });
  }

  it("keeps the public UNECE benchmarks readable", async () => {
    const res = await call(
      "GET",
      "/api/analytics/unece-transport",
      foreignAuth,
    );
    expect(res.statusCode).toBe(200);
  });
});
