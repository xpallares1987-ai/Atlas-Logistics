/**
 * @file carbon-insetting-glec.routes.test.ts
 * @description Integration tests for Fastify GLEC v3.0 multimodal carbon insetting routes.
 * @module @atlas/tests/carbon
 * @see {@link docs/adr/0055-autonomous-multimodal-carbon-insetting-glec-engine.md}
 */

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import Fastify, { FastifyInstance } from "fastify";
import { carbonInsettingGlecRoutes } from "../../src/modules/carbon/carbon-insetting-glec.routes.js";

describe("Fastify GLEC Carbon Insetting Routes (/api/carbon/insetting)", () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    app = Fastify({ logger: false });
    await app.register(carbonInsettingGlecRoutes, {
      prefix: "/api/carbon/insetting",
    });
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
  });

  it("GET /api/carbon/insetting/health should return engine readiness", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/api/carbon/insetting/health",
    });

    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.status).toBe("OPERATIONAL");
    expect(body.standards).toContain(
      "ISO 14083:2023 (GHG quantification and reporting of transport chains)",
    );
  });

  it("POST /api/carbon/insetting/calculate-journey should compute multimodal WTW/WTT/TTW emissions", async () => {
    const payload = {
      journeyReference: "JRN-TEST-ROUTE-01",
      legs: [
        {
          legId: "LEG-01",
          originName: "Rotterdam",
          destinationName: "Antwerp",
          mode: "ROAD_HEAVY_DUTY",
          distanceKm: 100,
          cargoWeightTonnes: 20,
        },
      ],
    };

    const res = await app.inject({
      method: "POST",
      url: "/api/carbon/insetting/calculate-journey",
      payload,
    });

    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.journeyReference).toBe("JRN-TEST-ROUTE-01");
    expect(body.totalDistanceKm).toBe(100);
    expect(body.totalTonneKilometers).toBe(2000);
    expect(body.aggregateBaselineEmissionsKgCo2e.wtwKgCo2e).toBeGreaterThan(0);
  });

  it("POST /api/carbon/insetting/evaluate-insetting should evaluate biofuel volumetric requirements", async () => {
    const payload = {
      journeyReference: "JRN-TEST-INSETTING-01",
      legs: [
        {
          legId: "LEG-01",
          originName: "Lyon",
          destinationName: "Marseille",
          mode: "ROAD_HEAVY_DUTY",
          distanceKm: 320,
          cargoWeightTonnes: 18,
        },
      ],
      alternativeFuel: "HVO100_BIODIESEL",
      insettingBlendPercentage: 100,
    };

    const res = await app.inject({
      method: "POST",
      url: "/api/carbon/insetting/evaluate-insetting",
      payload,
    });

    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.alternativeFuel).toBe("HVO100_BIODIESEL");
    expect(body.ghgReductionPercentage).toBeGreaterThan(85);
    expect(body.requiredBiofuelVolumeLiters).toBeGreaterThan(50);
  });

  it("POST /api/carbon/insetting/retire-certificate should issue a signed Scope 3 certificate", async () => {
    const payload = {
      beneficiaryCompany: "Siemens Mobility AG",
      shipmentOrHblReference: "HBL-2026-SIEMENS-102",
      journeyReference: "JRN-TEST-CERT-01",
      legs: [
        {
          legId: "LEG-01",
          originName: "Munich",
          destinationName: "Nuremberg",
          mode: "ROAD_HEAVY_DUTY",
          distanceKm: 170,
          cargoWeightTonnes: 15,
        },
      ],
      alternativeFuel: "HVO100_BIODIESEL",
      insettingBlendPercentage: 100,
      proofOfSustainabilityNumber: "ISCC-EU-POS-123456",
      feedstockType: "Used Cooking Oil",
      originCountry: "DE",
    };

    const res = await app.inject({
      method: "POST",
      url: "/api/carbon/insetting/retire-certificate",
      payload,
    });

    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.certificateId).toMatch(/^SFC-CERT-\d{4}-\d{6}$/);
    expect(body.beneficiaryCompany).toBe("Siemens Mobility AG");
    expect(body.sha256AuditSeal).toMatch(/^INSET-[0-9A-F]{8}$/);
    expect(body.xmlAttestationEnvelope).toContain(
      "<Scope3CarbonInsettingCertificate",
    );
  });

  it("POST /api/carbon/insetting/calculate-journey should return 400 for invalid payload", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/carbon/insetting/calculate-journey",
      payload: { invalid: true },
    });

    expect(res.statusCode).toBe(400);
    const body = res.json();
    expect(body.error).toBe("INVALID_JOURNEY_PAYLOAD");
  });
});
