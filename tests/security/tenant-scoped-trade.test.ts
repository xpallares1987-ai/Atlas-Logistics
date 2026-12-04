/**
 * @file tenant-scoped-trade.test.ts
 * @description Proves commercial contracts only reach a tenant-bound caller
 * when its company is the seller or the buyer, and that the operator's
 * treasury and certification books (trade finance, ISO 20022 payments, air
 * cargo agent clearing, AEO audits) refuse tenant-bound callers.
 * @see {@link docs/adr/0076-central-tenant-isolation-guard.md}
 */

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import jwt from "jsonwebtoken";
import { randomBytes } from "node:crypto";
import { eq, inArray } from "drizzle-orm";

if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32) {
  process.env.JWT_SECRET = "atlas-tenant-guard-test-jwt-secret-32chars-min";
}

import app from "../../src/app.js";
import { db } from "../../src/db/index.js";
import { commercialContracts, companies } from "../../src/db/schema/index.js";
import { getJWTConfig } from "../../src/config/jwt.js";

// ============================================================================
// 1. FIXTURES
// ============================================================================

const suffix = randomBytes(4).toString("hex");
const SELLER_CO = `test_tenant_trd_seller_${suffix}`;
const BUYER_CO = `test_tenant_trd_buyer_${suffix}`;
const FOREIGN_CO = `test_tenant_trd_foreign_${suffix}`;
const contractId = `test_tenant_trd_ctr_${suffix}`;

function token(payload: { id: string; role: string; companyId?: string }) {
  return `Bearer ${jwt.sign(payload, getJWTConfig().secret, { expiresIn: "1h" })}`;
}

const auth = (companyId: string, role = "ACCOUNTING") =>
  token({ id: `test_tenant_trd_${companyId}`, role, companyId });

const sellerAuth = auth(SELLER_CO);
const buyerAuth = auth(BUYER_CO);
const foreignAuth = auth(FOREIGN_CO);
const operatorStaffAuth = auth("c-1");

beforeAll(async () => {
  await app.ready();
  await db
    .insert(companies)
    .values([
      { id: SELLER_CO, name: "Tenant Trade Seller Co" },
      { id: BUYER_CO, name: "Tenant Trade Buyer Co" },
      { id: FOREIGN_CO, name: "Tenant Trade Foreign Co" },
    ])
    .onConflictDoNothing();
  await db.insert(commercialContracts).values({
    id: contractId,
    contractNumber: `CTR-TG-${suffix}`,
    title: "Tenant trade contract",
    sellerCompanyId: SELLER_CO,
    buyerCompanyId: BUYER_CO,
    incotermCode: "CIP",
    namedPlace: "JFK International Airport, New York, US",
    goodsValue: 10_000,
    effectiveDate: new Date(),
  });
}, 60_000);

afterAll(async () => {
  await db
    .delete(commercialContracts)
    .where(eq(commercialContracts.id, contractId));
  await db
    .delete(companies)
    .where(inArray(companies.id, [SELLER_CO, BUYER_CO, FOREIGN_CO]));
});

async function get(url: string, authorization: string) {
  return app.inject({ method: "GET", url, headers: { authorization } });
}

function rowsOf(body: unknown): { id: string }[] {
  if (Array.isArray(body)) return body as { id: string }[];
  for (const key of ["data", "contracts"]) {
    const v = (body as Record<string, unknown>)?.[key];
    if (Array.isArray(v)) return v as { id: string }[];
  }
  return [];
}

// ============================================================================
// 2. COMMERCIAL CONTRACTS
// ============================================================================

describe("Commercial contracts scoped to the seller and the buyer", () => {
  const contractIds = async (authorization: string) => {
    const res = await get("/api/incoterms/contracts", authorization);
    expect(res.statusCode).toBe(200);
    return rowsOf(res.json()).map((c) => c.id);
  };

  it("lists the contract for the seller and the buyer", async () => {
    expect(await contractIds(sellerAuth)).toContain(contractId);
    expect(await contractIds(buyerAuth)).toContain(contractId);
  });

  it("hides the contract from another company", async () => {
    expect(await contractIds(foreignAuth)).not.toContain(contractId);
  });

  it("lists every contract for operator staff", async () => {
    expect(await contractIds(operatorStaffAuth)).toContain(contractId);
  });

  it("answers 404 to another company's contract", async () => {
    const res = await get(
      `/api/incoterms/contracts/${contractId}`,
      foreignAuth,
    );
    expect(res.statusCode).toBe(404);
    const owner = await get(
      `/api/incoterms/contracts/${contractId}`,
      buyerAuth,
    );
    expect(owner.statusCode).toBe(200);
  });
});

// ============================================================================
// 3. OPERATOR TREASURY AND CERTIFICATION BOOKS
// ============================================================================

describe("Operator treasury and certification books refuse tenant-bound callers", () => {
  for (const url of [
    "/api/trade-finance/instruments",
    "/api/financial/iso20022/transmissions",
    "/api/air/clearing/agents/test_tenant_trd_agent/balance",
    "/api/aeo-security/audits",
  ]) {
    it(`refuses ${url} to another company's staff`, async () => {
      const res = await get(url, foreignAuth);
      expect(res.statusCode).toBe(403);
      expect(res.json().code).toBe("TENANT_ACCESS_DENIED");
    });
  }

  for (const url of [
    "/api/trade-finance/instruments",
    "/api/aeo-security/audits",
  ]) {
    it(`serves ${url} to operator staff`, async () => {
      const res = await get(url, operatorStaffAuth);
      expect(res.statusCode).toBe(200);
    });
  }
});
