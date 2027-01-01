/**
 * @file tenant-scoped-linked-bookings.test.ts
 * @description Proves file parties read only the bookings linked to their files:
 * a forwarder sees a booking tied to its file through file_links, never a
 * foreign booking, never writes, and loses access once the link is soft-deleted.
 * Uses real JWTs and `test_*` fixtures.
 * @module @atlas/tests/security/tenant-scoped-linked-bookings
 * @see docs/reference/seller-sites-review-2026-12-30.md
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import jwt from "jsonwebtoken";
import { randomUUID } from "node:crypto";
import { eq, inArray } from "drizzle-orm";

if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32) {
  process.env.JWT_SECRET = "atlas-tenant-guard-test-jwt-secret-32chars-min";
}

import app from "../../src/app.js";
import { db } from "../../src/db/index.js";
import { companies } from "../../src/db/schema/index.js";
import { bookings } from "../../src/db/schema/operations.js";
import {
  fileLinks,
  shipmentFiles,
} from "../../src/db/schema/shipment-files.js";
import { getJWTConfig } from "../../src/config/jwt.js";

const suffix = randomUUID().slice(0, 8);
const coOwner = `test_lb_owner_${suffix}`;
const coForwarder = `test_lb_fwd_${suffix}`;
const coSupplier = `test_lb_sup_${suffix}`;
const bkLinked = `test_bkg_linked_${suffix}`;
const bkForeign = `test_bkg_foreign_${suffix}`;
const linkId = `test_fl_${suffix}`;

const auth = (role: string, companyId: string) =>
  `Bearer ${jwt.sign(
    { id: `test_user_${companyId}`, role, companyId },
    getJWTConfig().secret,
    { expiresIn: "1h" },
  )}`;
const authOwner = auth("OPERATIONS", coOwner);
const authForwarder = auth("FORWARDER", coForwarder);
const authSupplier = auth("SUPPLIER", coSupplier);

let fileId = "";

beforeAll(async () => {
  await app.ready();
  await db.insert(companies).values([
    { id: coOwner, name: `Test LB Owner ${suffix}` },
    { id: coForwarder, name: `Test LB Forwarder ${suffix}` },
    { id: coSupplier, name: `Test LB Supplier ${suffix}` },
  ]);
  await db.insert(bookings).values([
    {
      id: bkLinked,
      referenceNumber: `TEST-LB-L-${suffix}`,
      customerId: coOwner,
      status: "Pending",
      serviceType: "Ocean",
      origin: "VLC",
      destination: "HAM",
    },
    {
      id: bkForeign,
      referenceNumber: `TEST-LB-F-${suffix}`,
      customerId: coOwner,
      status: "Pending",
      serviceType: "Ocean",
      origin: "VLC",
      destination: "ROT",
    },
  ]);
  const created = await app.inject({
    method: "POST",
    url: "/api/files",
    headers: { authorization: authOwner },
    payload: { role: "SELLER", incotermRule: "FOB" },
  });
  expect(created.statusCode).toBe(201);
  fileId = created.json().file.id;
  await db.insert(fileLinks).values({
    id: linkId,
    fileId,
    companyId: coForwarder,
    linkRole: "BOOKING",
    bookingId: bkLinked,
  });
}, 60_000);

afterAll(async () => {
  await db.delete(fileLinks).where(eq(fileLinks.id, linkId));
  await db
    .delete(shipmentFiles)
    .where(inArray(shipmentFiles.companyId, [coOwner]));
  await db.delete(bookings).where(inArray(bookings.id, [bkLinked, bkForeign]));
  await db
    .delete(companies)
    .where(inArray(companies.id, [coOwner, coForwarder, coSupplier]));
});

describe("Bookings are visible to file parties only through their files", () => {
  it("lets the forwarder read a booking linked to its file", async () => {
    const res = await app.inject({
      method: "GET",
      url: `/api/bookings/${bkLinked}`,
      headers: { authorization: authForwarder },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().id).toBe(bkLinked);
  });

  it("refuses the forwarder a booking that no file of its company links", async () => {
    const res = await app.inject({
      method: "GET",
      url: `/api/bookings/${bkForeign}`,
      headers: { authorization: authForwarder },
    });
    expect(res.statusCode).toBe(403);
    expect(res.json().code).toBe("TENANT_ACCESS_DENIED");
  });

  it("lists only the linked booking for the forwarder", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/api/bookings?limit=500",
      headers: { authorization: authForwarder },
    });
    expect(res.statusCode).toBe(200);
    const ids = (res.json() as Array<{ id: string }>).map((b) => b.id);
    expect(ids).toContain(bkLinked);
    expect(ids).not.toContain(bkForeign);
  });

  it("gives a supplier with no file link nothing of the owner's bookings", async () => {
    const detail = await app.inject({
      method: "GET",
      url: `/api/bookings/${bkLinked}`,
      headers: { authorization: authSupplier },
    });
    expect(detail.statusCode).toBe(403);
    const list = await app.inject({
      method: "GET",
      url: "/api/bookings?limit=500",
      headers: { authorization: authSupplier },
    });
    const ids = (list.json() as Array<{ id: string }>).map((b) => b.id);
    expect(ids).not.toContain(bkLinked);
  });

  it("keeps the owner's own view of its bookings", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/api/bookings?limit=500",
      headers: { authorization: authOwner },
    });
    expect(res.statusCode).toBe(200);
    const ids = (res.json() as Array<{ id: string }>).map((b) => b.id);
    expect(ids).toContain(bkLinked);
    expect(ids).toContain(bkForeign);
  });

  it("never lets the forwarder change a linked booking", async () => {
    const res = await app.inject({
      method: "POST",
      url: `/api/bookings/${bkLinked}/cancel`,
      headers: { authorization: authForwarder },
      payload: { reason: "test" },
    });
    expect(res.statusCode).not.toBe(200);
    const row = await db
      .select({ status: bookings.status })
      .from(bookings)
      .where(eq(bookings.id, bkLinked));
    expect(row[0].status).toBe("Pending");
  });

  it("drops access once the file link is soft-deleted", async () => {
    await db
      .update(fileLinks)
      .set({ isDeleted: true })
      .where(eq(fileLinks.id, linkId));
    const res = await app.inject({
      method: "GET",
      url: `/api/bookings/${bkLinked}`,
      headers: { authorization: authForwarder },
    });
    expect(res.statusCode).toBe(403);
  });
});
