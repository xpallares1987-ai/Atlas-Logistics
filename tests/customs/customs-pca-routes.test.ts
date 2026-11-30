/**
 * @file customs-pca-routes.test.ts
 * @description Integration tests for Fastify Customs Post-Clearance Audit (PCA) & Statutory Penalty Mitigation routes.
 * @module @atlas/tests/customs/customs-pca-routes
 * @see {@link docs/adr/0059-autonomous-customs-post-clearance-audit-and-penalty-mitigation-engine.md}
 */

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import Fastify, { FastifyInstance } from "fastify";
import { customsPcaRoutes } from "../../src/modules/customs/customs-pca.routes.js";

describe("Customs PCA Fastify Routes", () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    app = Fastify();
    await app.register(customsPcaRoutes, { prefix: "/api/customs/pca" });
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
  });

  const testEntries = [
    {
      entryId: "ENTRY-2025-001",
      entryDate: "2025-05-10",
      importerOfRecord: "Atlas Global Logistics LLC",
      declarant: "Atlas Brokerage Dept",
      declaredHtsCode: "8504.40.95",
      auditHtsCode: "8504.40.85",
      enteredCustomsValue: 100000,
      declaredDutyRate: 0.0,
      auditDutyRate: 0.035,
      declaredOriginCountry: "VN",
      preferentialOriginClaimed: false,
    },
    {
      entryId: "ENTRY-2025-002",
      entryDate: "2025-07-15",
      importerOfRecord: "Atlas Global Logistics LLC",
      declarant: "Atlas Brokerage Dept",
      declaredHtsCode: "8708.29.50",
      enteredCustomsValue: 50000,
      declaredDutyRate: 0.025,
      assistsOrRoyaltiesOmitted: 10000,
      declaredOriginCountry: "MX",
      preferentialOriginClaimed: true,
      preferentialOriginValid: true,
    },
  ];

  it("POST /api/customs/pca/audit executes audit and returns 200 with report", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/customs/pca/audit",
      payload: {
        entries: testEntries,
        jurisdiction: "US_CBP",
        annualInterestRate: 0.08,
      },
    });

    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.payload);
    expect(body.success).toBe(true);
    expect(body.report.totalEntriesAudited).toBe(2);
    expect(body.report.totalDutyShortfall).toBe(3750); // 3500 + 250
    expect(
      body.report.penaltyCalculations.baselineNonDisclosed.negligencePenalty,
    ).toBe(7500);
    expect(body.report.reasonableCare.score).toBeDefined();
  });

  it("POST /api/customs/pca/prior-disclosure generates disclosure package and savings", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/customs/pca/prior-disclosure",
      payload: {
        entries: testEntries,
        jurisdiction: "US_CBP",
        importerName: "Atlas Test Importer LLC",
      },
    });

    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.payload);
    expect(body.success).toBe(true);
    expect(body.priorDisclosurePackage.importerOfRecord).toBe(
      "Atlas Test Importer LLC",
    );
    expect(body.priorDisclosurePackage.formalDisclosureLetter).toContain(
      "19 U.S.C. § 1592(c)(4)",
    );
    expect(body.priorDisclosurePackage.correctiveJournals.length).toBe(2);
  });

  it("GET /api/customs/pca/rules returns statutory standards", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/api/customs/pca/rules",
    });

    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.payload);
    expect(body.statutoryFrameworks.length).toBe(2);
    expect(body.statutoryFrameworks[0].jurisdiction).toBe("US_CBP");
  });

  it("POST /api/customs/pca/audit returns 400 on invalid payload", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/customs/pca/audit",
      payload: {
        entries: [],
      },
    });

    expect(res.statusCode).toBe(400);
  });
});
