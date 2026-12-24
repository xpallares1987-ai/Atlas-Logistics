/**
 * @file document-number-series.test.ts
 * @description Tests for the per-company number series of the documents Atlas
 * issues: defaults, peek and take, prefix and padding changes, tenancy and the
 * ADMIN-only route. Uses `test_dns_*` companies that no other file shares and
 * deletes only their rows.
 * @module @atlas/tests/document-number-series
 * @see docs/adr/0092-file-legs-documents-consolidations.md
 * @see docs/superpowers/plans/2026-12-24-shipment-file-documents-delivery-2.md Task 3
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";

// The real `requireRole` stays in place; only authentication is replaced.
vi.mock("../src/middleware/auth.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/middleware/auth.js")>()),
  authMiddleware: vi.fn(
    async (req: { user?: unknown; headers: Record<string, unknown> }) => {
      req.user = {
        id: "test_dns_route_user",
        role: String(req.headers["x-test-role"]),
        companyId: String(req.headers["x-test-company"]),
      };
    },
  ),
}));

import app from "../src/app.js";
import { db } from "../src/db/index.js";
import { companies, documentNumberSeries } from "../src/db/schema/index.js";
import type { TransportDocumentType } from "../src/scm/engines/shipment-file.vocabulary.js";
import {
  patchSeries,
  peekNextNumber,
  takeNumber,
} from "../src/modules/shipment-files/document-number-series.service.js";
import {
  FileDomainError,
  PatchSeriesBodySchema,
  type FileCaller,
} from "../src/modules/shipment-files/shipment-files.schemas.js";

// ==== 1. FIXTURES ====

const suffix = randomUUID().slice(0, 8);
const companyIds: string[] = [];

/** A company of its own, so every test starts from untouched series. */
async function makeCompany(groupCode: string | null = null): Promise<string> {
  const id = `test_dns_co_${suffix}_${companyIds.length}`;
  await db.insert(companies).values({ id, name: id, groupCode });
  companyIds.push(id);
  return id;
}

const callerFor = (companyId: string): FileCaller => ({
  userId: `test_dns_user_${suffix}`,
  companyId,
  role: "OPERATOR",
  isSuperAdmin: false,
});

const peek = (co: string, type: TransportDocumentType, year = 2026) =>
  db.transaction((tx) => peekNextNumber(tx, co, type, year));

const take = (
  co: string,
  type: TransportDocumentType,
  expectedSeq: number,
  year = 2026,
) => db.transaction((tx) => takeNumber(tx, co, type, year, expectedSeq));

const seriesOf = (co: string) =>
  db
    .select()
    .from(documentNumberSeries)
    .where(eq(documentNumberSeries.companyId, co));

/** Takes the first HBL number of a new company and returns its series. */
async function startedSeries() {
  const co = await makeCompany();
  await take(co, "HBL", 1);
  const [series] = await seriesOf(co);
  return { co, series };
}

// ==== 2. SERVICE ====

describe("Document number series", () => {
  beforeAll(async () => {
    await app.ready();
  }, 60_000);

  afterAll(async () => {
    await db
      .delete(documentNumberSeries)
      .where(inArray(documentNumberSeries.companyId, companyIds));
    await db.delete(companies).where(inArray(companies.id, companyIds));
    await app.close();
  });

  it("first number of the year is <TYPE>-<YYYY>-00001", async () => {
    const co = await makeCompany();
    const first = await peek(co, "HBL");
    expect(first).toEqual({ number: "HBL-2026-00001", seq: 1 });
    expect(await take(co, "HBL", first.seq)).toBe("HBL-2026-00001");
    expect(await peek(co, "HBL")).toEqual({
      number: "HBL-2026-00002",
      seq: 2,
    });
    expect(await take(co, "HBL", 2)).toBe("HBL-2026-00002");
  });

  it("series are per company, type and year", async () => {
    const co = await makeCompany();
    const other = await makeCompany();
    expect(await take(co, "HBL", 1)).toBe("HBL-2026-00001");
    expect(await take(co, "HBL", 1, 2027)).toBe("HBL-2027-00001");
    expect(await take(co, "MBL", 1)).toBe("MBL-2026-00001");
    expect(await take(other, "HBL", 1)).toBe("HBL-2026-00001");
    expect(await seriesOf(co)).toHaveLength(3);
    expect(await seriesOf(other)).toHaveLength(1);
  });

  it("HAWB default prefix carries the company code", async () => {
    const coded = await makeCompany("ab-c 1");
    expect((await peek(coded, "HAWB")).number).toBe("HAWB-ABC1-2026-00001");
    expect(await take(coded, "HAWB", 1)).toBe("HAWB-ABC1-2026-00001");
    // Without a group code, the start of the company id stands in.
    const uncoded = await makeCompany();
    expect(await take(uncoded, "HAWB", 1)).toBe("HAWB-TESTDN-2026-00001");
  });

  it("take with a stale expectedSeq returns null and does not move the series", async () => {
    const co = await makeCompany();
    await take(co, "HBL", 1);
    expect(await take(co, "HBL", 1)).toBeNull();
    expect(await peek(co, "HBL")).toEqual({
      number: "HBL-2026-00002",
      seq: 2,
    });
  });

  it("peek writes nothing", async () => {
    const co = await makeCompany();
    await peek(co, "CMR");
    expect(await seriesOf(co)).toEqual([]);
  });

  it("patchSeries changes prefix and padding for future numbers only", async () => {
    const { co, series } = await startedSeries();
    const patched = await patchSeries(callerFor(co), series.id, {
      prefix: "BL/",
      padding: 3,
    });
    // The counter is kept, so the number already taken is never reissued.
    expect(patched).toMatchObject({
      id: series.id,
      prefix: "BL/",
      padding: 3,
      nextNumber: 2,
    });
    expect(patched.updatedAt).toBeInstanceOf(Date);
    expect(await take(co, "HBL", 2)).toBe("BL/002");
  });

  it("patchSeries on another company's series is NOT_FOUND", async () => {
    const { series } = await startedSeries();
    const intruder = await makeCompany();
    for (const id of [series.id, `dns_missing_${suffix}`]) {
      const err = await patchSeries(callerFor(intruder), id, {
        prefix: "X-",
      }).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(FileDomainError);
      expect(err).toMatchObject({ code: "NOT_FOUND", status: 404 });
    }
    const [row] = await db
      .select()
      .from(documentNumberSeries)
      .where(
        and(
          eq(documentNumberSeries.id, series.id),
          eq(documentNumberSeries.prefix, "HBL-2026-"),
        ),
      );
    expect(row).toBeDefined();
  });

  it("PatchSeriesBodySchema trims the prefix and bounds both fields", () => {
    expect(PatchSeriesBodySchema.parse({ prefix: "  A-  " })).toEqual({
      prefix: "A-",
    });
    for (const body of [
      {},
      { nextNumber: 9 },
      { prefix: "   " },
      { prefix: "x".repeat(21) },
      { padding: 0 },
      { padding: 11 },
      { padding: 2.5 },
    ]) {
      expect(PatchSeriesBodySchema.safeParse(body).success).toBe(false);
    }
  });

  // ==== 3. ROUTE ====

  const patchOverHttp = (co: string, id: string, role: string) =>
    app.inject({
      method: "PATCH",
      url: `/api/document-number-series/${id}`,
      headers: { "x-test-role": role, "x-test-company": co },
      payload: { prefix: "R-" },
    });

  it("PATCH /api/document-number-series/:id refuses a non-ADMIN with 403", async () => {
    const { co, series } = await startedSeries();
    const res = await patchOverHttp(co, series.id, "OPERATOR");
    expect(res.statusCode).toBe(403);
    expect(res.json().code).toBe("INSUFFICIENT_ROLE");
    expect((await seriesOf(co))[0].prefix).toBe("HBL-2026-");
  });

  it("PATCH /api/document-number-series/:id lets an ADMIN change the series", async () => {
    const { co, series } = await startedSeries();
    const res = await patchOverHttp(co, series.id, "ADMIN");
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ id: series.id, prefix: "R-" });
    expect((await seriesOf(co))[0].prefix).toBe("R-");
  });
});
