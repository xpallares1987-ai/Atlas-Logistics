/**
 * @file tenant-scoped-spot-marketplace.test.ts
 * @description Proves spot rate RFQs are pinned to the publishing company:
 * a tenant-bound caller publishes under its own company whatever tenantId it
 * sends, only lists its own RFQs, cannot read, evaluate or award another
 * company's RFQ, and cannot rewrite the fuel benchmark indexes.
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
import { spotRateRequests } from "../../src/db/schema/index.js";
import { getJWTConfig } from "../../src/config/jwt.js";

const suffix = randomBytes(4).toString("hex");
const OWNER_CO = `test_tenant_spot_owner_${suffix}`;
const FOREIGN_CO = `test_tenant_spot_foreign_${suffix}`;

const auth = (companyId: string) =>
  `Bearer ${jwt.sign(
    { id: `test_tenant_spot_${companyId}`, role: "OPERATIONS", companyId },
    getJWTConfig().secret,
    { expiresIn: "1h" },
  )}`;

const ownerAuth = auth(OWNER_CO);
const foreignAuth = auth(FOREIGN_CO);
const operatorStaffAuth = auth("c-1");

let rfqId = "";

beforeAll(async () => {
  await app.ready();
  const res = await app.inject({
    method: "POST",
    url: "/api/spot-marketplace/rfq",
    headers: { authorization: ownerAuth },
    payload: {
      tenantId: FOREIGN_CO,
      stationCode: "BCN",
      shipperId: OWNER_CO,
      transportMode: "OCEAN_FCL",
      originUnlocode: "ESBCN",
      destinationUnlocode: "USNYC",
      equipmentType: "40HC",
      cargoWeightKg: "12000",
      cargoVolumeCbm: "60",
      etdWindowStart: "2026-12-20",
      etdWindowEnd: "2026-12-27",
      biddingExpiresAt: "2026-12-15T00:00:00Z",
    },
  });
  expect(res.statusCode).toBe(201);
  rfqId = res.json().id;
}, 60_000);

afterAll(async () => {
  if (rfqId) {
    await db.delete(spotRateRequests).where(eq(spotRateRequests.id, rfqId));
  }
});

async function call(
  method: "GET" | "POST",
  url: string,
  authorization: string,
  payload?: object,
) {
  return app.inject({ method, url, headers: { authorization }, payload });
}

describe("Spot RFQs pinned to the publishing company", () => {
  it("publishes under the caller's company whatever tenantId it sends", async () => {
    const [row] = await db
      .select({ tenantId: spotRateRequests.tenantId })
      .from(spotRateRequests)
      .where(eq(spotRateRequests.id, rfqId));
    expect(row.tenantId).toBe(OWNER_CO);
  });

  const listed = async (authorization: string, tenantId = OWNER_CO) => {
    const res = await call(
      "GET",
      `/api/spot-marketplace/rfq?tenantId=${tenantId}`,
      authorization,
    );
    expect(res.statusCode).toBe(200);
    return (res.json() as { id: string }[]).map((r) => r.id);
  };

  it("lists the RFQ for its owner and for operator staff", async () => {
    expect(await listed(ownerAuth)).toContain(rfqId);
    expect(await listed(operatorStaffAuth)).toContain(rfqId);
  });

  it("ignores another company's tenantId in the list query", async () => {
    expect(await listed(foreignAuth)).not.toContain(rfqId);
  });

  for (const [method, path] of [
    ["GET", ""],
    ["GET", "/evaluate"],
    ["POST", "/award"],
  ] as const) {
    it(`answers 404 to ${method} /rfq/:id${path} from another company`, async () => {
      const res = await call(
        method,
        `/api/spot-marketplace/rfq/${rfqId}${path}`,
        foreignAuth,
        method === "POST" ? { bidId: "none" } : undefined,
      );
      expect(res.statusCode).toBe(404);
    });
  }

  it("serves the RFQ to its owner", async () => {
    const res = await call(
      "GET",
      `/api/spot-marketplace/rfq/${rfqId}`,
      ownerAuth,
    );
    expect(res.statusCode).toBe(200);
  });

  it("refuses fuel index updates from another company", async () => {
    const res = await call(
      "POST",
      "/api/spot-marketplace/fuel-indexes",
      foreignAuth,
      {},
    );
    expect(res.statusCode).toBe(403);
    expect(res.json().code).toBe("TENANT_ACCESS_DENIED");
  });
});
