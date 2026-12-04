/**
 * @file tenant-scoped-in-bond.test.ts
 * @description Proves the operator's in-bond custodial ledger (CBP Form 7512
 * movements under the operator's bond) refuses tenant-bound callers while
 * operator staff keep access.
 * @see {@link docs/adr/0076-central-tenant-isolation-guard.md}
 */

import { beforeAll, describe, expect, it } from "vitest";
import jwt from "jsonwebtoken";

if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32) {
  process.env.JWT_SECRET = "atlas-tenant-guard-test-jwt-secret-32chars-min";
}

import app from "../../src/app.js";
import { getJWTConfig } from "../../src/config/jwt.js";

const auth = (companyId: string) =>
  `Bearer ${jwt.sign(
    { id: `test_tenant_inbond_${companyId}`, role: "CUSTOMS", companyId },
    getJWTConfig().secret,
    { expiresIn: "1h" },
  )}`;

beforeAll(async () => {
  await app.ready();
}, 60_000);

describe("In-bond custodial ledger refuses tenant-bound callers", () => {
  it("refuses the ledger to another company's staff", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/api/customs/in-bond/ledger",
      headers: { authorization: auth("test_tenant_inbond_foreign") },
    });
    expect(res.statusCode).toBe(403);
    expect(res.json().code).toBe("TENANT_ACCESS_DENIED");
  });

  it("refuses to open a movement for another company's staff", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/customs/in-bond/create",
      headers: { authorization: auth("test_tenant_inbond_foreign") },
      payload: {},
    });
    expect(res.statusCode).toBe(403);
    expect(res.json().code).toBe("TENANT_ACCESS_DENIED");
  });

  it("serves the ledger to operator staff", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/api/customs/in-bond/ledger",
      headers: { authorization: auth("c-1") },
    });
    expect(res.statusCode).toBe(200);
  });
});
