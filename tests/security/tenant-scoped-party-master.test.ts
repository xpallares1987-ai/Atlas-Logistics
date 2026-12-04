/**
 * @file tenant-scoped-party-master.test.ts
 * @description Proves the operator's party master (address book, corporate
 * groups and their credit limits), forwarding alliances and carrier
 * allocation contracts refuse tenant-bound callers, that branch stations
 * only list the caller's company's offices, and that reference lookups stay
 * open.
 * @see {@link docs/adr/0076-central-tenant-isolation-guard.md}
 */

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import jwt from "jsonwebtoken";
import { eq } from "drizzle-orm";

if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32) {
  process.env.JWT_SECRET = "atlas-tenant-guard-test-jwt-secret-32chars-min";
}

import app from "../../src/app.js";
import { db } from "../../src/db/index.js";
import { companies } from "../../src/db/schema/index.js";
import { getJWTConfig } from "../../src/config/jwt.js";

const FOREIGN_CO = "test_tenant_party_foreign";
const VICTIM_GROUP = "test_tenant_party_victim";

const auth = (companyId: string, role = "ACCOUNTING") =>
  `Bearer ${jwt.sign(
    { id: `test_tenant_party_${companyId}`, role, companyId },
    getJWTConfig().secret,
    { expiresIn: "1h" },
  )}`;

const foreignAuth = auth(FOREIGN_CO);
const operatorStaffAuth = auth("c-1");

beforeAll(async () => {
  await app.ready();
  await db
    .insert(companies)
    .values({ id: VICTIM_GROUP, name: "Victim Group", creditLimit: 50_000 })
    .onConflictDoNothing();
}, 60_000);

afterAll(async () => {
  await db.delete(companies).where(eq(companies.id, VICTIM_GROUP));
});

async function call(
  method: "GET" | "POST",
  url: string,
  authorization: string,
  payload?: object,
) {
  return app.inject({ method, url, headers: { authorization }, payload });
}

describe("Party master refuses tenant-bound callers", () => {
  for (const url of [
    "/api/addresses",
    "/api/addresses/groups",
    "/api/addresses/companies",
    "/api/organization/alliances",
    "/api/organization/contracts",
  ]) {
    it(`refuses ${url} to another company's staff`, async () => {
      const res = await call("GET", url, foreignAuth);
      expect(res.statusCode).toBe(403);
      expect(res.json().code).toBe("TENANT_ACCESS_DENIED");
    });
  }

  it("refuses to overwrite another company's corporate group", async () => {
    const res = await call("POST", "/api/addresses/groups", foreignAuth, {
      id: VICTIM_GROUP,
      name: "Hijacked",
      creditLimit: 99_999_999,
    });
    expect(res.statusCode).toBe(403);
    const [row] = await db
      .select({ name: companies.name, creditLimit: companies.creditLimit })
      .from(companies)
      .where(eq(companies.id, VICTIM_GROUP));
    expect(row).toEqual({ name: "Victim Group", creditLimit: 50_000 });
  });

  for (const url of ["/api/addresses", "/api/addresses/groups"]) {
    it(`serves ${url} to operator staff`, async () => {
      expect((await call("GET", url, operatorStaffAuth)).statusCode).toBe(200);
    });
  }

  it("keeps the address type catalogue open", async () => {
    expect(
      (await call("GET", "/api/addresses/types", foreignAuth)).statusCode,
    ).toBe(200);
  });
});

describe("Branch stations scoped to the caller's company", () => {
  const stationCompanies = async (authorization: string) => {
    const res = await call("GET", "/api/organization/stations", authorization);
    expect(res.statusCode).toBe(200);
    const body = res.json() as { stations: { companyId: string }[] };
    return body.stations.map((s) => s.companyId);
  };

  it("never lists another company's stations", async () => {
    const ids = await stationCompanies(foreignAuth);
    expect(ids.every((id) => id === FOREIGN_CO)).toBe(true);
  });

  it("lists every station for operator staff", async () => {
    const ids = await stationCompanies(operatorStaffAuth);
    expect(ids.length).toBeGreaterThan(0);
  });
});
