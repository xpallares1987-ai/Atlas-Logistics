/**
 * @file audit-phase4-zero-mocks.test.ts
 * @description Regression tests for phase 4 of the 2026-12-08 audit: no runtime demo data or
 * simulated integrations in production, no invented carrier/rate/tracking results, Settings API
 * keys accepted (and revocable), and uploads validated before anything is written.
 * @module @atlas/tests/security/audit-phase4-zero-mocks
 */

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import jwt from "jsonwebtoken";
import { randomBytes } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { eq, inArray } from "drizzle-orm";

if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32) {
  process.env.JWT_SECRET = "atlas-audit-phase4-test-jwt-secret-32chars-min";
}

import app from "../../src/app.js";
import { db } from "../../src/db/index.js";
import { apiKeys, shipments, users } from "../../src/db/schema/index.js";
import { getJWTConfig } from "../../src/config/jwt.js";
import {
  isRuntimeDemoDataEnabled,
  isSandboxIntegrationEnabled,
} from "../../src/lib/demo-data.js";
import { confirmBookingWorker } from "../../src/bpm/workers/booking/confirm-booking.worker.js";
import { fetchRatesWorker } from "../../src/bpm/workers/rates/fetch-rates.worker.js";

const suffix = randomBytes(4).toString("hex");
const USER_ID = `test_audit_p4_user_${suffix}`;
const SHIPMENT_ID = `test_audit_p4_shp_${suffix}`;
const TRACKING_NO = `TAP4${suffix.toUpperCase()}`;

const userToken = `Bearer ${jwt.sign(
  { id: USER_ID, role: "OPERATIONS", companyId: "c-1" },
  getJWTConfig().secret,
  { expiresIn: "1h" },
)}`;

function withEnv<T>(
  vars: Record<string, string | undefined>,
  fn: () => Promise<T> | T,
): Promise<T> {
  const previous: Record<string, string | undefined> = {};
  for (const [k, v] of Object.entries(vars)) {
    previous[k] = process.env[k];
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  return Promise.resolve()
    .then(fn)
    .finally(() => {
      for (const [k, v] of Object.entries(previous)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    });
}

beforeAll(async () => {
  await app.ready();
  await db.insert(users).values({
    id: USER_ID,
    email: `${USER_ID}@example.test`,
    role: "OPERATIONS",
    companyId: "c-1",
  });
  await db.insert(shipments).values({
    id: SHIPMENT_ID,
    trackingNumber: TRACKING_NO,
    status: "IN_TRANSIT",
    companyId: "c-1",
  });
});

afterAll(async () => {
  await db.delete(apiKeys).where(eq(apiKeys.userId, USER_ID));
  await db.delete(shipments).where(inArray(shipments.id, [SHIPMENT_ID]));
  await db.delete(users).where(eq(users.id, USER_ID));
  await app.close();
});

describe("runtime demo data and sandbox switches", () => {
  it("are off in production and on in development unless overridden", async () => {
    await withEnv(
      {
        NODE_ENV: "production",
        ATLAS_DEMO_DATA: undefined,
        ATLAS_SANDBOX_INTEGRATIONS: undefined,
      },
      () => {
        expect(isRuntimeDemoDataEnabled()).toBe(false);
        expect(isSandboxIntegrationEnabled()).toBe(false);
      },
    );
    await withEnv(
      {
        NODE_ENV: "development",
        ATLAS_DEMO_DATA: undefined,
        ATLAS_SANDBOX_INTEGRATIONS: undefined,
      },
      () => {
        expect(isRuntimeDemoDataEnabled()).toBe(true);
        expect(isSandboxIntegrationEnabled()).toBe(true);
      },
    );
    await withEnv(
      { NODE_ENV: "production", ATLAS_SANDBOX_INTEGRATIONS: "true" },
      () => expect(isSandboxIntegrationEnabled()).toBe(true),
    );
  });

  it("refuses ERP simulator writes when sandbox integrations are off", async () => {
    await withEnv({ ATLAS_SANDBOX_INTEGRATIONS: "false" }, async () => {
      const res = await app.inject({
        method: "POST",
        url: "/api/erp-integrations/sap/sync-po",
        headers: { authorization: userToken },
        payload: { poNumber: "PO-1" },
      });
      expect(res.statusCode).toBe(503);
      expect(res.json().code).toBe("INTEGRATION_NOT_CONNECTED");

      const status = await app.inject({
        method: "GET",
        url: "/api/erp-integrations/status",
        headers: { authorization: userToken },
      });
      expect(status.statusCode).toBe(200);
      expect(JSON.stringify(status.json())).not.toContain('"ONLINE"');
    });
  });
});

describe("no invented carrier, rate or tracking results", () => {
  it("does not confirm a booking without a carrier API", async () => {
    await expect(
      confirmBookingWorker.execute({
        variables: {
          shipmentId: SHIPMENT_ID,
          referenceNumber: "BK-P4",
          selectedCarrier: "Maersk",
          origin: "CNSHA",
          destination: "ESBCN",
          equipment: "40HC",
        },
      }),
    ).rejects.toMatchObject({ code: "CARRIER_REJECTION" });
  });

  it("returns no rates instead of mock rates for an unknown lane", async () => {
    const result = await fetchRatesWorker.execute({
      variables: {
        origin: `NOLANE${suffix}`,
        destination: `NOLANE${suffix}B`,
      },
    } as Parameters<typeof fetchRatesWorker.execute>[0]);
    expect(result.status).toBe("NO_RATES_FOUND");
    expect(result.rates).toEqual([]);
  });

  it("shows an empty timeline for a shipment with no recorded events", async () => {
    const res = await app.inject({
      method: "GET",
      url: `/api/tracking/${TRACKING_NO}`,
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().events).toEqual([]);
  });
});

describe("Settings API keys (M6)", () => {
  it("authenticate as their owner until revoked, and cannot manage keys", async () => {
    const created = await app.inject({
      method: "POST",
      url: "/api/settings/api-keys",
      headers: { authorization: userToken },
      payload: { name: "phase 4 test" },
    });
    expect(created.statusCode).toBe(201);
    const { plaintextKey, key } = created.json();
    expect(plaintextKey).toMatch(/^atk_live_/);
    const keyAuth = { authorization: `Bearer ${plaintextKey}` };

    const ok = await app.inject({
      method: "GET",
      url: "/api/erp-integrations/status",
      headers: keyAuth,
    });
    expect(ok.statusCode).toBe(200);

    const manage = await app.inject({
      method: "GET",
      url: "/api/settings/api-keys",
      headers: keyAuth,
    });
    expect(manage.statusCode).toBe(403);

    const revoke = await app.inject({
      method: "DELETE",
      url: `/api/settings/api-keys/${key.id}`,
      headers: { authorization: userToken },
    });
    expect(revoke.statusCode).toBe(200);

    const afterRevoke = await app.inject({
      method: "GET",
      url: "/api/erp-integrations/status",
      headers: keyAuth,
    });
    expect(afterRevoke.statusCode).toBe(401);
  });
});

describe("document upload (L2)", () => {
  it("requires a shipment and writes nothing when refused", async () => {
    const uploadDir = path.resolve(process.cwd(), "uploads");
    const before = await fs.readdir(uploadDir).catch(() => [] as string[]);

    const boundary = "----AtlasP4Boundary";
    const payload = [
      `--${boundary}`,
      'Content-Disposition: form-data; name="file"; filename="p4.pdf"',
      "Content-Type: application/pdf",
      "",
      "%PDF-1.4 p4",
      `--${boundary}--`,
      "",
    ].join("\r\n");

    const res = await app.inject({
      method: "POST",
      url: "/api/documents/upload",
      headers: {
        authorization: userToken,
        "content-type": `multipart/form-data; boundary=${boundary}`,
      },
      payload,
    });
    expect(res.statusCode).toBe(400);

    const after = await fs.readdir(uploadDir).catch(() => [] as string[]);
    expect(after.length).toBe(before.length);
  });
});
