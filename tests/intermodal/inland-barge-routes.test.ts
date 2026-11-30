/**
 * @file inland-barge-routes.test.ts
 * @description Integration tests for Fastify Inland Waterway Barge Draught & Gauge Dispatcher routes.
 * @module @atlas/tests/intermodal/inland-barge-routes
 * @see {@link docs/adr/0061-autonomous-inland-waterway-barge-draught-and-gauge-dispatcher.md}
 */

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import Fastify, { FastifyInstance } from "fastify";
import { inlandBargeRoutes } from "../../src/modules/intermodal/inland-barge.routes.js";

describe("Inland Barge Waterway Dispatch Fastify Routes", () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    app = Fastify();
    await app.register(inlandBargeRoutes, { prefix: "/api/intermodal/barge" });
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
  });

  const sampleVessel = {
    vesselId: "BARGE-JOWI-01",
    vesselName: "M/V Jowi Rhine Express",
    vesselType: "JOWI_CLASS",
    lengthMeters: 135,
    beamMeters: 17.1,
    emptyDraughtMeters: 0.9,
    maxDesignDraughtMeters: 3.2,
    maxCapacityTeu: 268,
    deadweightTonsAtMaxDraught: 3500,
    tonsPerCentimeterImmersion: 15.2,
  };

  const sampleManifest = [
    {
      bookingId: "BK-001",
      containerNumber: "MSKU1001",
      sizeType: "40GP",
      grossWeightTons: 24,
      originTerminal: "Rotterdam ECT",
      destinationTerminal: "Duisburg DeCeTe",
      isPriority: true,
    },
  ];

  it("POST /api/intermodal/barge/evaluate-voyage calculates voyage draught and KWZ", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/intermodal/barge/evaluate-voyage",
      payload: {
        vessel: sampleVessel,
        controllingGaugeCode: "KAUB",
        manifest: sampleManifest,
        customGaugeReadingCm: 118,
      },
    });

    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.payload);
    expect(body.success).toBe(true);
    expect(body.evaluation.controllingGauge).toBe("KAUB");
    expect(body.evaluation.effectiveFairwayDepthMeters).toBe(2.38);
    expect(body.evaluation.totalKwzSurchargesEur).toBe(95);
  });

  it("POST /api/intermodal/barge/kwz-tariff resolves specific surcharge tier", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/intermodal/barge/kwz-tariff",
      payload: {
        gaugeCode: "KAUB",
        waterLevelCm: 85,
        sizeType: "40HC",
      },
    });

    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.payload);
    expect(body.success).toBe(true);
    // Level 81-90 cm at Kaub = 290 EUR for 40ft
    expect(body.surchargeEur).toBe(290);
  });

  it("GET /api/intermodal/barge/gauges returns monitored river stations", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/api/intermodal/barge/gauges",
    });

    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.payload);
    expect(body.success).toBe(true);
    expect(body.stationsCount).toBeGreaterThanOrEqual(6);
  });
});
