/**
 * @file sales-cost-side-reads.test.ts
 * @description SALES may not read EDI trading partner configuration or freight
 * cost-side extractions; operations and finance roles still can.
 */

if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32) {
  process.env.JWT_SECRET = "atlas-sales-reads-test-jwt-secret-32chars-minimum";
}

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import jwt from "jsonwebtoken";
import app from "../../src/app.js";
import { getJWTConfig } from "../../src/config/jwt.js";

function bearer(role: string, companyId = "c-sales-reads"): string {
  return `Bearer ${jwt.sign(
    { id: "usr_sales_reads", role, companyId },
    getJWTConfig().secret,
    { expiresIn: "1h" },
  )}`;
}

const COST_SIDE_READS = [
  "/api/edi/partners",
  "/api/financial/freight-matching/extractions",
];

describe("cost-side reads on the real app", () => {
  beforeAll(async () => {
    await app.ready();
  }, 120_000);

  afterAll(async () => {
    await app.close();
  });

  it.each(COST_SIDE_READS)("refuses SALES on GET %s", async (url) => {
    const res = await app.inject({
      method: "GET",
      url,
      headers: { authorization: bearer("SALES") },
    });
    expect(res.statusCode).toBe(403);
    expect(["INSUFFICIENT_ROLE", "TENANT_ACCESS_DENIED"]).toContain(
      res.json().code,
    );
  });

  it.each(COST_SIDE_READS)(
    "does not refuse OPERATIONS on GET %s",
    async (url) => {
      const res = await app.inject({
        method: "GET",
        url,
        headers: { authorization: bearer("OPERATIONS", "org_default") },
      });
      expect(res.json().code).not.toBe("INSUFFICIENT_ROLE");
    },
  );
});
