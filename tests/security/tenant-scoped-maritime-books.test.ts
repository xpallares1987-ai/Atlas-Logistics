/**
 * @file tenant-scoped-maritime-books.test.ts
 * @description Proves the operator's unowned maritime and insurance books
 * (bulk vessel operations, cargo insurance, general average, chartering and
 * laytime, BPMN workflow diagrams) refuse tenant-bound callers, while their
 * calculators stay open and operator staff keep access.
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
    { id: `test_tenant_maritime_${companyId}`, role: "OPERATIONS", companyId },
    getJWTConfig().secret,
    { expiresIn: "1h" },
  )}`;

const foreignAuth = auth("test_tenant_maritime_foreign");
const operatorStaffAuth = auth("c-1");

beforeAll(async () => {
  await app.ready();
}, 60_000);

const books = [
  "/api/bulk-operations/vessel-operations",
  "/api/cargo-insurance/open-policies",
  "/api/cargo-insurance/certificates",
  "/api/general-average/cases",
  "/api/chartering/fixtures",
  "/api/chartering/sofs",
  "/api/bpmn/diagrams",
];

describe("Unowned maritime and insurance books refuse tenant-bound callers", () => {
  for (const url of books) {
    it(`refuses ${url} to another company's staff`, async () => {
      const res = await app.inject({
        method: "GET",
        url,
        headers: { authorization: foreignAuth },
      });
      expect(res.statusCode).toBe(403);
      expect(res.json().code).toBe("TENANT_ACCESS_DENIED");
    });

    it(`serves ${url} to operator staff`, async () => {
      const res = await app.inject({
        method: "GET",
        url,
        headers: { authorization: operatorStaffAuth },
      });
      expect(res.statusCode).toBe(200);
    });
  }

  it("keeps the calculators open to another company's staff", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/cargo-insurance/calculate-insured-value",
      headers: { authorization: foreignAuth },
      payload: {},
    });
    expect(res.statusCode).not.toBe(403);
  });
});
