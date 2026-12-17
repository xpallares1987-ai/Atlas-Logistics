/**
 * @file tenant-scoped-shipment-files.test.ts
 * @description Proves /api/files never exposes one company's shipment file to
 * another: reads, patches and links by a foreign company fail, and the list
 * excludes foreign files. Uses real JWTs and `test_*` fixtures.
 * @module @atlas/tests/security/tenant-scoped-shipment-files
 * @see docs/adr/0091-role-aware-door-to-door-shipment-file.md
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import jwt from "jsonwebtoken";
import { randomUUID } from "node:crypto";
import { inArray } from "drizzle-orm";

if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32) {
  process.env.JWT_SECRET = "atlas-tenant-guard-test-jwt-secret-32chars-min";
}

import app from "../../src/app.js";
import { db } from "../../src/db/index.js";
import {
  companies,
  shipments,
  shipmentFiles,
} from "../../src/db/schema/index.js";
import { getJWTConfig } from "../../src/config/jwt.js";

const suffix = randomUUID().slice(0, 8);
const coA = `test_co_a_${suffix}`;
const coB = `test_co_b_${suffix}`;
const shA = `test_sh_a_${suffix}`;

const auth = (companyId: string) =>
  `Bearer ${jwt.sign(
    { id: `test_user_${companyId}`, role: "OPERATIONS", companyId },
    getJWTConfig().secret,
    { expiresIn: "1h" },
  )}`;
const authA = auth(coA);
const authB = auth(coB);

let fileA = "";
let fileB = "";

beforeAll(async () => {
  await app.ready();
  await db.insert(companies).values([
    { id: coA, name: `Test Co A ${suffix}` },
    { id: coB, name: `Test Co B ${suffix}` },
  ]);
  await db
    .insert(shipments)
    .values({ id: shA, status: "BOOKED", companyId: coA });
  const a = await app.inject({
    method: "POST",
    url: "/api/files",
    headers: { authorization: authA },
    payload: { role: "SELLER", incotermRule: "FOB" },
  });
  expect(a.statusCode).toBe(201);
  fileA = a.json().file.id;
  const b = await app.inject({
    method: "POST",
    url: "/api/files",
    headers: { authorization: authB },
    payload: { role: "SELLER", incotermRule: "FOB" },
  });
  expect(b.statusCode).toBe(201);
  fileB = b.json().file.id;
}, 60_000);

afterAll(async () => {
  await db
    .delete(shipmentFiles)
    .where(inArray(shipmentFiles.companyId, [coA, coB]));
  await db.delete(shipments).where(inArray(shipments.id, [shA]));
  await db.delete(companies).where(inArray(companies.id, [coA, coB]));
});

describe("Shipment files are tenant scoped", () => {
  it("lets the owner read its own file", async () => {
    const res = await app.inject({
      method: "GET",
      url: `/api/files/${fileA}`,
      headers: { authorization: authA },
    });
    expect(res.statusCode).toBe(200);
  });

  it("hides another company's file on GET is denied", async () => {
    const res = await app.inject({
      method: "GET",
      url: `/api/files/${fileA}`,
      headers: { authorization: authB },
    });
    expect(res.statusCode).toBe(403);
    expect(res.json().code).toBe("TENANT_ACCESS_DENIED");
  });

  it("refuses another company's PATCH is denied", async () => {
    const res = await app.inject({
      method: "PATCH",
      url: `/api/files/${fileA}`,
      headers: { authorization: authB },
      payload: { title: "hijacked" },
    });
    expect(res.statusCode).toBe(403);
    expect(res.json().code).toBe("TENANT_ACCESS_DENIED");
  });

  it("excludes foreign files from the list", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/api/files",
      headers: { authorization: authB },
    });
    expect(res.statusCode).toBe(200);
    const ids = (res.json() as Array<{ id: string }>).map((f) => f.id);
    expect(ids).toContain(fileB);
    expect(ids).not.toContain(fileA);
  });

  it("refuses linking another company's shipment to the caller's own file is denied", async () => {
    const res = await app.inject({
      method: "POST",
      url: `/api/files/${fileB}/links`,
      headers: { authorization: authB },
      payload: { linkRole: "HOUSE_SHIPMENT", shipmentId: shA },
    });
    expect(res.statusCode).toBe(403);
    expect(res.json().code).toBe("TENANT_ACCESS_DENIED");
  });

  it("refuses posting a link onto another company's file is denied", async () => {
    const res = await app.inject({
      method: "POST",
      url: `/api/files/${fileA}/links`,
      headers: { authorization: authB },
      payload: { linkRole: "HOUSE_SHIPMENT", shipmentId: shA },
    });
    expect(res.statusCode).toBe(403);
    expect(res.json().code).toBe("TENANT_ACCESS_DENIED");
  });

  it("hides the by-shipment lookup of a foreign shipment is denied", async () => {
    const res = await app.inject({
      method: "GET",
      url: `/api/files/by-shipment/${shA}`,
      headers: { authorization: authB },
    });
    expect(res.statusCode).toBe(403);
    expect(res.json().code).toBe("TENANT_ACCESS_DENIED");
  });
});
