/**
 * @file feeder-stowage-lashing-routes.test.ts
 * @description Integration tests for Feeder Vessel Container Stowage & Stack Lashing Force routes.
 * @module @atlas/tests/maritime
 * @see {@link docs/adr/0065-autonomous-feeder-vessel-container-stowage-and-lashing-engine.md}
 */

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import Fastify, { FastifyInstance } from "fastify";
import feederStowageLashingRoutes from "../../src/modules/maritime/feeder-stowage-lashing.routes.js";

describe("Feeder Stowage & Lashing Routes Integration", () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    app = Fastify();
    await app.register(feederStowageLashingRoutes, {
      prefix: "/api/maritime/feeder-stowage",
    });
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
  });

  it("GET /api/maritime/feeder-stowage/vessel-profiles returns benchmark feeder vessels and statutory limits", async () => {
    const response = await app.inject({
      method: "GET",
      url: "/api/maritime/feeder-stowage/vessel-profiles",
    });

    expect(response.statusCode).toBe(200);
    const body = JSON.parse(response.payload);
    expect(body.success).toBe(true);
    expect(body.data.profiles.length).toBeGreaterThan(0);
    expect(body.data.statutoryLimits.maxCornerPostCompressionKn).toBe(840.0);
    expect(body.data.statutoryLimits.minStatutorySafetyFactor).toBe(1.35);
  });

  it("POST /api/maritime/feeder-stowage/audit-stack evaluates stack forces and safety factors", async () => {
    const payload = {
      dynamics: {
        vesselId: "FEEDER-1000",
        vesselName: "Atlas Atlantic Feeder (1,000 TEU)",
        lengthBetweenPerpendicularsMeters: 140.0,
        beamMeters: 23.5,
        serviceSpeedKnots: 16.0,
        metacentricHeightGmMeters: 1.85,
      },
      stack: {
        bayRowId: "BAY_03_ROW_02",
        longitudinalPositionXOverL: 0.45,
        transversePositionYOverB: 0.5,
        lashingPattern: "EXTERNAL_CROSS_LASHING",
        containers: [
          { tierNumber: 82, containerIsoCode: "40HC", grossWeightTons: 28.0 },
          { tierNumber: 84, containerIsoCode: "40HC", grossWeightTons: 20.0 },
          { tierNumber: 86, containerIsoCode: "40HC", grossWeightTons: 14.0 },
        ],
      },
    };

    const response = await app.inject({
      method: "POST",
      url: "/api/maritime/feeder-stowage/audit-stack",
      payload,
    });

    expect(response.statusCode).toBe(200);
    const body = JSON.parse(response.payload);
    expect(body.success).toBe(true);
    expect(body.data.isOverallStackApproved).toBe(true);
    expect(body.data.compressionSafetyFactor).toBeGreaterThanOrEqual(1.35);
    expect(body.data.rackingSafetyFactor).toBeGreaterThanOrEqual(1.35);
  });

  it("POST /api/maritime/feeder-stowage/audit-stack rejects invalid requests with 400", async () => {
    const response = await app.inject({
      method: "POST",
      url: "/api/maritime/feeder-stowage/audit-stack",
      payload: {},
    });

    expect(response.statusCode).toBe(400);
    const body = JSON.parse(response.payload);
    expect(body.success).toBe(false);
    expect(body.error).toContain("Missing required payload");
  });
});
