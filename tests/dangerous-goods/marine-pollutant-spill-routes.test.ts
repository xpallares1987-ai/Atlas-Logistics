/**
 * @file marine-pollutant-spill-routes.test.ts
 * @description Integration tests for Dangerous Goods Marine Pollutant Spill Response routes.
 * @module @atlas/tests/dangerous-goods
 * @see {@link docs/adr/0066-autonomous-dangerous-goods-marine-pollutant-spill-engine.md}
 */

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import Fastify, { FastifyInstance } from "fastify";
import marinePollutantSpillRoutes from "../../src/modules/dangerous-goods/marine-pollutant-spill.routes.js";

describe("Marine Pollutant Spill Response Routes Integration", () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    app = Fastify();
    await app.register(marinePollutantSpillRoutes, {
      prefix: "/api/dangerous-goods/spill-response",
    });
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
  });

  it("GET /api/dangerous-goods/spill-response/catalog returns UN substances and PSSA zones", async () => {
    const response = await app.inject({
      method: "GET",
      url: "/api/dangerous-goods/spill-response/catalog",
    });

    expect(response.statusCode).toBe(200);
    const body = JSON.parse(response.payload);
    expect(body.success).toBe(true);
    expect(body.data.substances.UN1203.properShippingName).toContain(
      "GASOLINE",
    );
    expect(body.data.pssaZones.length).toBeGreaterThan(0);
  });

  it("POST /api/dangerous-goods/spill-response/triage triages incident and returns EmS checklist", async () => {
    const payload = {
      incidentId: "INC-2026-TEST",
      vesselImo: "IMO9482914",
      vesselName: "Atlas Mediterranean",
      incidentTimestampIso: "2026-06-01T12:00:00Z",
      vesselLatitude: 28.1,
      vesselLongitude: -15.4,
      windSpeedKnots: 20,
      seaStateDouglasScale: 4,
      containerId: "MSKU8472910",
      unNumber: "UN3082",
      packageType: "IBC",
      estimatedQuantitySpilledKgOrLiters: 1000,
      leakState: "CONTAINED_ON_DECK",
      fireActive: false,
    };

    const response = await app.inject({
      method: "POST",
      url: "/api/dangerous-goods/spill-response/triage",
      payload,
    });

    expect(response.statusCode).toBe(200);
    const body = JSON.parse(response.payload);
    expect(body.success).toBe(true);
    expect(body.data.emsSpillCode).toBe("S-F");
    expect(body.data.isInsidePssaZone).toBe(true);
    expect(body.data.recommendedExclusionRadiusMeters).toBeGreaterThan(0);
  });

  it("POST /api/dangerous-goods/spill-response/dispatch-polrep generates signed IMO POLREP packet", async () => {
    const payload = {
      incidentId: "INC-2026-TEST-POLREP",
      vesselImo: "IMO9482914",
      vesselName: "Atlas Mediterranean",
      incidentTimestampIso: "2026-06-01T12:00:00Z",
      vesselLatitude: 54.0,
      vesselLongitude: 7.5,
      windSpeedKnots: 15,
      seaStateDouglasScale: 3,
      containerId: "TGHU4928104",
      unNumber: "UN1203",
      packageType: "Drums",
      estimatedQuantitySpilledKgOrLiters: 500,
      leakState: "UNCONTAINED_OVERBOARD",
      fireActive: false,
    };

    const response = await app.inject({
      method: "POST",
      url: "/api/dangerous-goods/spill-response/dispatch-polrep",
      payload,
    });

    expect(response.statusCode).toBe(200);
    const body = JSON.parse(response.payload);
    expect(body.success).toBe(true);
    expect(body.polrep.cryptographicSealSha256).toContain("SHA256-EMERGENCY-");
    expect(body.polrep.transmissionTarget).toContain("MRCC Bremen");
  });
});
