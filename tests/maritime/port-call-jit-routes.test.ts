/**
 * @file port-call-jit-routes.test.ts
 * @description Integration tests for Port Call Optimization & Just-In-Time (JIT) Vessel Arrival routes.
 * @module @atlas/tests/maritime
 * @see {@link docs/adr/0062-autonomous-port-call-optimization-and-jit-vessel-arrival-engine.md}
 */

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import Fastify, { FastifyInstance } from "fastify";
import portCallJitRoutes from "../../src/modules/maritime/port-call-jit.routes.js";

describe("Port Call JIT Routes Integration", () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    app = Fastify();
    await app.register(portCallJitRoutes, { prefix: "/api/maritime/jit" });
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
  });

  it("GET /api/maritime/jit/benchmarks returns standard IMO and DCSA constants", async () => {
    const response = await app.inject({
      method: "GET",
      url: "/api/maritime/jit/benchmarks",
    });

    expect(response.statusCode).toBe(200);
    const body = JSON.parse(response.payload);
    expect(body.success).toBe(true);
    expect(body.benchmarks.co2FactorVlsfo).toBe(3.114);
    expect(body.benchmarks.dcsaMilestones).toContain("PBP");
    expect(body.benchmarks.dcsaMilestones).toContain("BERTH");
  });

  it("POST /api/maritime/jit/optimize-voyage returns calculated JIT slow steaming speed and fuel savings", async () => {
    const payload = {
      vessel: {
        vesselId: "ves_panamax_01",
        vesselName: "Atlas Mediterranean",
        vesselImo: "IMO9482914",
        distanceToPbpNm: 720,
        designSpeedKnots: 18.0,
        minimumSafeSpeedKnots: 11.0,
        maximumSpeedKnots: 21.0,
        designFuelRateMtPerDay: 48.0,
        fuelPricePerMtUsd: 600.0,
        euEtsCarbonPriceEur: 80.0,
      },
      berth: {
        portUnlocode: "ESVLC",
        terminalCode: "NOATUM_VLC",
        berthCode: "BERTH_02",
        requestedBerthTimeIso: "2026-06-03T08:00:00.000Z",
        pbpToBerthTransitHours: 2.0,
      },
      departureTimeIso: "2026-06-01T00:00:00.000Z",
      plannedSpeedKnots: 18.0,
    };

    const response = await app.inject({
      method: "POST",
      url: "/api/maritime/jit/optimize-voyage",
      payload,
    });

    expect(response.statusCode).toBe(200);
    const body = JSON.parse(response.payload);
    expect(body.success).toBe(true);
    expect(body.data.status).toBe("JIT_FEASIBLE");
    expect(body.data.jitRecommendedSpeedKnots).toBeCloseTo(13.33, 1);
    expect(body.data.fuelSavedMt).toBeGreaterThan(30);
    expect(body.data.monetaryFuelSavingsUsd).toBeGreaterThan(15000);
    expect(body.data.co2ReductionMetricTons).toBeGreaterThan(90);
  });

  it("POST /api/maritime/jit/optimize-voyage rejects invalid payloads with 400", async () => {
    const response = await app.inject({
      method: "POST",
      url: "/api/maritime/jit/optimize-voyage",
      payload: {},
    });

    expect(response.statusCode).toBe(400);
    const body = JSON.parse(response.payload);
    expect(body.success).toBe(false);
    expect(body.error).toContain("Missing required payload");
  });

  it("POST /api/maritime/jit/milestones validates DCSA nautical milestone integrity", async () => {
    const validPayload = {
      events: [
        {
          milestone: "PBP",
          timestampType: "ATA",
          eventTimeIso: "2026-06-02T10:00:00Z",
          stationOrPort: "ESVLC",
        },
        {
          milestone: "BERTH",
          timestampType: "ATA",
          eventTimeIso: "2026-06-02T12:00:00Z",
          stationOrPort: "ESVLC",
        },
      ],
    };

    const response = await app.inject({
      method: "POST",
      url: "/api/maritime/jit/milestones",
      payload: validPayload,
    });

    expect(response.statusCode).toBe(200);
    const body = JSON.parse(response.payload);
    expect(body.success).toBe(true);
    expect(body.data.isValid).toBe(true);
    expect(body.data.missingMilestones).toContain("PBG");
  });
});
