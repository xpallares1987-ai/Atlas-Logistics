/**
 * @file uld-dispatch-routes.test.ts
 * @description Fastify integration test suite for Air Freight ULD Contour Fit & Deck Dispatcher (ADR 0067).
 * @module @atlas/modules/air-freight/uld-dispatch-routes.test
 * @see {@link docs/adr/0067-autonomous-air-freight-uld-contour-fit-deck-dispatcher.md}
 */

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import Fastify, { FastifyInstance } from "fastify";
import { uldDispatchRoutes } from "../../src/modules/air-freight/uld-dispatch.routes.js";

describe("ULD Dispatch API Routes", () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    app = Fastify();
    await app.register(uldDispatchRoutes, { prefix: "/api/air-freight/uld" });
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
  });

  it("GET /api/air-freight/uld/catalogs returns aircraft configs and ULD specs", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/api/air-freight/uld/catalogs",
    });

    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.payload);
    expect(body.aircraft).toBeDefined();
    expect(body.aircraft.B777F).toBeDefined();
    expect(body.uldSpecs.AKE).toBeDefined();
  });

  it("POST /api/air-freight/uld/validate-fit validates single ULD fit successfully", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/air-freight/uld/validate-fit",
      payload: {
        uld: {
          uldNumber: "AKE55441LH",
          uldType: "AKE",
          cargoNetWeightKg: 1100,
          destinationAirport: "FRA",
        },
        aircraftModel: "B777F",
        positionCode: "FWD-11L",
      },
    });

    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.payload);
    expect(body.fitStatus).toBe("APPROVED");
    expect(body.grossWeightKg).toBe(1182);
    expect(body.locksEngaged).toBe(true);
  });

  it("POST /api/air-freight/uld/generate-lir produces complete certified LIR", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/air-freight/uld/generate-lir",
      payload: {
        flightNumber: "LH8220",
        aircraftModel: "B777F",
        flightDate: "2026-12-01",
        manifest: [
          {
            uldNumber: "PMC11111LH",
            uldType: "PMC",
            cargoNetWeightKg: 4500,
            destinationAirport: "FRA",
            assignedPositionCode: "MD-01",
          },
          {
            uldNumber: "AKE22222LH",
            uldType: "AKE",
            cargoNetWeightKg: 1000,
            destinationAirport: "FRA",
            assignedPositionCode: "FWD-11L",
          },
        ],
      },
    });

    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.payload);
    expect(body.overallStatus).toBe("CERTIFIED_SAFE");
    expect(body.lirEntries.length).toBe(2);
    expect(body.totalPayloadGrossKg).toBeGreaterThan(5000);
  });
});
