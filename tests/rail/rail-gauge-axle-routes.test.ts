/**
 * @file rail-gauge-axle-routes.test.ts
 * @description Integration tests for Cross-Border Rail Wheelset Gauge-Changing & Axle Load Dispatch routes.
 * @module @atlas/tests/rail
 * @see {@link docs/adr/0064-autonomous-cross-border-rail-wheelset-gauge-changing-and-axle-load-engine.md}
 */

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import Fastify, { FastifyInstance } from "fastify";
import railGaugeAxleRoutes from "../../src/modules/rail/rail-gauge-axle.routes.js";

describe("Rail Gauge & Axle Load Routes Integration", () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    app = Fastify();
    await app.register(railGaugeAxleRoutes, { prefix: "/api/rail/gauge-axle" });
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
  });

  it("GET /api/rail/gauge-axle/corridors returns EN 15528 line categories and border facilities", async () => {
    const response = await app.inject({
      method: "GET",
      url: "/api/rail/gauge-axle/corridors",
    });

    expect(response.statusCode).toBe(200);
    const body = JSON.parse(response.payload);
    expect(body.success).toBe(true);
    expect(body.data.lineCategories.D4.maxAxleLoadTons).toBe(22.5);
    expect(
      body.data.borderFacilities.PORTBOU_CERBERE.hasAutomatedGaugeChanger,
    ).toBe(true);
  });

  it("POST /api/rail/gauge-axle/dispatch-train computes axle loads and resolves automated gauge change", async () => {
    const payload = {
      trainNumber: "TR-58201",
      corridorName: "RFC 4 Atlantic Corridor",
      governingLineCategory: "D4",
      departureStation: "Valencia-Fuente San Luis",
      originGauge: "IBERIAN_1668MM",
      destinationStation: "Paris-Valenton",
      destinationGauge: "STANDARD_UIC_1435MM",
      borderFacility: "IRUN_HENDAYE",
      wagons: [
        {
          wagonId: "WAG-OGI-01",
          wagonType: "CONTAINER_FLAT_4AXLE",
          tareWeightTons: 22.0,
          lengthOverBuffersMeters: 19.9,
          axleCount: 4,
          isVariableGaugeCapable: true,
          container1GrossWeightTons: 28.0,
          container2GrossWeightTons: 26.0,
        },
      ],
    };

    const response = await app.inject({
      method: "POST",
      url: "/api/rail/gauge-axle/dispatch-train",
      payload,
    });

    expect(response.statusCode).toBe(200);
    const body = JSON.parse(response.payload);
    expect(body.success).toBe(true);
    expect(body.data.isFormationCompliant).toBe(true);
    expect(body.data.resolvedTransitionMode).toBe("AUTOMATED_VARIABLE_GAUGE");
    expect(body.data.totalTrailingLoadTons).toBe(76.0);
  });

  it("POST /api/rail/gauge-axle/dispatch-train rejects invalid payloads with 400", async () => {
    const response = await app.inject({
      method: "POST",
      url: "/api/rail/gauge-axle/dispatch-train",
      payload: {},
    });

    expect(response.statusCode).toBe(400);
    const body = JSON.parse(response.payload);
    expect(body.success).toBe(false);
    expect(body.error).toContain("Missing mandatory fields");
  });
});
