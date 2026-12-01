/**
 * @file transit-guarantee-routes.test.ts
 * @description Fastify integration test suite for Customs Transit Guarantee API (ADR 0068).
 * @module @atlas/modules/customs/transit-guarantee-routes.test
 * @see {@link docs/adr/0068-autonomous-customs-transit-guarantee-balance-monitor.md}
 */

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import Fastify, { FastifyInstance } from "fastify";
import { transitGuaranteeRoutes } from "../../src/modules/customs/transit-guarantee.routes.js";

describe("Transit Guarantee API Routes", () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    app = Fastify();
    await app.register(transitGuaranteeRoutes, {
      prefix: "/api/customs/transit-guarantee",
    });
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
  });

  it("GET /accounts returns active guarantee accounts with ledger info", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/api/customs/transit-guarantee/accounts",
    });

    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.payload);
    expect(Array.isArray(body.accounts)).toBe(true);
    expect(body.accounts.length).toBeGreaterThanOrEqual(2);
    expect(body.accounts[0].ledger).toBeDefined();
    expect(body.accounts[0].ledger.availableBalanceEur).toBeGreaterThan(0);
  });

  it("POST /calculate-debt evaluates duty, VAT, and excise", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/customs/transit-guarantee/calculate-debt",
      payload: {
        items: [
          {
            hsCode: "870829",
            description: "Automotive Parts",
            cifValueEur: 40000,
            customsDutyRatePercent: 4.5,
            importVatRatePercent: 21,
          },
        ],
      },
    });

    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.payload);
    expect(body.customsDutyEur).toBe(1800);
    expect(body.importVatEur).toBe(8778);
    expect(body.totalPotentialDebtEur).toBe(10578);
  });

  it("POST /reserve and /release manages MRN quota balance atomically", async () => {
    const mrn = "26ES0000088997711T1";
    const grn = "26ES0000012345678";

    // 1. Reserve
    const resReserve = await app.inject({
      method: "POST",
      url: "/api/customs/transit-guarantee/reserve",
      payload: {
        grn,
        mrn,
        potentialDebtEur: 50000,
      },
    });

    expect(resReserve.statusCode).toBe(200);
    const bodyReserve = JSON.parse(resReserve.payload);
    expect(bodyReserve.success).toBe(true);
    expect(bodyReserve.reservation.mrn).toBe(mrn);

    // 2. Release
    const resRelease = await app.inject({
      method: "POST",
      url: "/api/customs/transit-guarantee/release",
      payload: { mrn },
    });

    expect(resRelease.statusCode).toBe(200);
    const bodyRelease = JSON.parse(resRelease.payload);
    expect(bodyRelease.success).toBe(true);
    expect(bodyRelease.releasedDebtEur).toBe(50000);
  });
});
