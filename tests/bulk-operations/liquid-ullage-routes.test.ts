/**
 * @file liquid-ullage-routes.test.ts
 * @description Fastify integration test suite for Liquid Bulk Ullage API (ADR 0069).
 * @module @atlas/modules/bulk-operations/liquid-ullage-routes.test
 * @see {@link docs/adr/0069-autonomous-pipeline-liquid-bulk-ullage-engine.md}
 */

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import Fastify, { FastifyInstance } from "fastify";
import { liquidUllageRoutes } from "../../src/modules/bulk-operations/liquid-ullage.routes.js";

describe("Liquid Ullage API Routes", () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    app = Fastify();
    await app.register(liquidUllageRoutes, {
      prefix: "/api/bulk-operations/liquid-ullage",
    });
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
  });

  it("GET /tanks returns monitored shore tanks and ASTM coefficients", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/api/bulk-operations/liquid-ullage/tanks",
    });

    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.payload);
    expect(Array.isArray(body.tanks)).toBe(true);
    expect(body.tanks.length).toBeGreaterThanOrEqual(2);
    expect(body.commodities.DIESEL_GASOIL).toBeDefined();
  });

  it("POST /calculate-gsv evaluates dip sounding and returns GSV and Mass in Air", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/bulk-operations/liquid-ullage/calculate-gsv",
      payload: {
        reading: {
          tankId: "TK-101",
          soundingDepthMm: 10450,
          referenceHeightMm: 15000,
          freeWaterMm: 45,
          observedTempC: 22.5,
          densityAt15CKgM3: 840.0,
        },
        commodityGroup: "DIESEL_GASOIL",
      },
    });

    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.payload);
    expect(body.gsvM3).toBeGreaterThan(0);
    expect(body.vcf).toBeLessThan(1.0);
    expect(body.massAirMetricTons).toBeGreaterThan(0);
  });

  it("POST /reconcile-batch audits pipeline batch against statutory tolerance", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/bulk-operations/liquid-ullage/reconcile-batch",
      payload: {
        batchId: "CLH-2026-991",
        pipelineSegment: "ZARAGOZA-BARCELONA",
        commodityGroup: "DIESEL_GASOIL",
        manifestedGsvM3: 5000,
        manifestedMetricTons: 4200,
        receivedGsvM3: 4985, // -0.3% loss -> within 0.5%
        receivedMetricTons: 4187.4,
      },
    });

    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.payload);
    expect(body.reconciliationStatus).toBe("WITHIN_TOLERANCE");
    expect(body.variancePercent).toBe(-0.3);
  });
});
