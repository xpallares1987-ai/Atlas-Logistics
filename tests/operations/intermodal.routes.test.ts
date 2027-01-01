/**
 * @file intermodal.routes.test.ts
 * @description Integration tests for Fastify Intermodal Rail & Barge REST API endpoints.
 * @module @atlas/tests/operations
 * @see {@link docs/adr/0046-intermodal-rail-and-barge-corridor-dispatch-engine.md}
 */

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import Fastify, { FastifyInstance } from "fastify";
import { intermodalRoutes } from "../../src/routes/operations/intermodal.routes.js";
import { db } from "../../src/db/index.js";
import {
  intermodalDispatchOrders,
  inlandWaterwayCorridors,
  inlandBarges,
  bargeRotations,
} from "../../src/db/schema/intermodal_barge.js";
import { eq } from "drizzle-orm";

describe("Intermodal Rail & Barge Fastify REST API (ADR 0046)", () => {
  let app: FastifyInstance;
  const testOrderId = `disp_test_${Date.now()}`;

  beforeAll(async () => {
    app = Fastify();
    await app.register(intermodalRoutes, {
      prefix: "/api/operations/intermodal",
    });
    await app.ready();
  });

  afterAll(async () => {
    await db
      .delete(intermodalDispatchOrders)
      .where(
        eq(intermodalDispatchOrders.shipmentReference, "BK-TEST-INTMODAL"),
      );
    await app.close();
  });

  it("GET /api/operations/intermodal/corridors - returns seeded European inland waterways", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/api/operations/intermodal/corridors",
    });

    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.data).toBeInstanceOf(Array);
    expect(body.data.length).toBeGreaterThanOrEqual(1);

    const rhine = body.data.find(
      (c: { code: string }) => c.code === "RHINE_ALPINE_CORRIDOR",
    );
    expect(rhine).toBeDefined();
    expect(rhine.riverName).toBe("Rhine");
  });

  it("GET /api/operations/intermodal/barges - returns inland container barges with ENI numbers", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/api/operations/intermodal/barges",
    });

    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.data).toBeInstanceOf(Array);
    expect(body.data.length).toBeGreaterThanOrEqual(1);

    const barge = body.data[0];
    expect(barge.eniNumber).toMatch(/^[0-9]{8}$/);
    expect(barge.maxTeuCapacity).toBeGreaterThan(0);
  });

  it("POST /api/operations/intermodal/evaluate-routing - compares multimodal alternatives and GLEC emissions", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/operations/intermodal/evaluate-routing",
      payload: {
        origin: "Rotterdam ECT Delta",
        destination: "Duisburg Gateway Terminal",
        cargoGrossWeightTonnes: 24.0,
        teuCount: 1,
        waterGaugeReadingMeters: 2.3,
        corridorDistanceKm: 235.0,
      },
    });

    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.data.options).toBeInstanceOf(Array);
    expect(body.data.options.length).toBe(3);

    const rail = body.data.options.find(
      (o: { corridorType: string }) => o.corridorType === "RAIL_INTERMODAL",
    );
    expect(rail).toBeDefined();
    expect(rail.co2eSavingsPercentVsRoad).toBeGreaterThan(0);
    expect(body.data.recommendedOption).toBeDefined();
  });

  it("POST /api/operations/intermodal/dispatch-order - confirms a multi-leg intermodal dispatch order", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/operations/intermodal/dispatch-order",
      payload: {
        tenantId: "c-1",
        shipmentId: "sh_demo_01",
        shipmentReference: "BK-TEST-INTMODAL",
        selectedCorridorType: "RAIL_INTERMODAL",
        originLocation: "Rotterdam ECT Delta",
        destinationLocation: "Duisburg Gateway Terminal",
        containerNumber: "MSKU9284712",
        totalTeu: 1,
        cargoGrossWeightKg: 24000.0,
        preCarriageDrayageDistanceKm: 35.0,
        mainHaulDistanceKm: 225.0,
        onCarriageDrayageDistanceKm: 40.0,
        totalTransitTimeHours: 12.5,
        totalFreightCostEur: 890.0,
        totalCo2eEmissionsKg: 210.5,
        co2eSavingsPercentVsRoad: 48.5,
      },
    });

    expect(res.statusCode).toBe(201);
    const body = res.json();
    expect(body.data.dispatchOrderNumber).toMatch(/^DISP-\d{4}-[0-9]{4}$/);
    expect(body.data.status).toBe("CONFIRMED");
    expect(body.data.selectedCorridorType).toBe("RAIL_INTERMODAL");
  });

  it("GET /api/operations/intermodal/dispatch-orders - lists recent dispatch orders", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/api/operations/intermodal/dispatch-orders",
    });

    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.data).toBeInstanceOf(Array);
    expect(body.data.length).toBeGreaterThanOrEqual(1);
    expect(
      body.data.some(
        (o: { shipmentReference: string }) =>
          o.shipmentReference === "BK-TEST-INTMODAL",
      ),
    ).toBe(true);
  });
});
