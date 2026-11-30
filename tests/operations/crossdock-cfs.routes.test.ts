/**
 * @file crossdock-cfs.routes.test.ts
 * @description Fastify integration tests for Cross-Dock CFS Deconsolidation and Drayage Orchestrator routes.
 * @module @atlas/tests/operations
 * @see {@link docs/adr/0056-multimodal-crossdock-cfs-deconsolidation-and-drayage-orchestrator.md}
 */

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import Fastify, { FastifyInstance } from "fastify";
import { crossDockCfsRoutes } from "../../src/routes/operations/crossdock-cfs.routes.js";

describe("Fastify Cross-Dock CFS Routes (/api/operations/crossdock-cfs)", () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    app = Fastify({ logger: false });
    await app.register(crossDockCfsRoutes, {
      prefix: "/api/operations/crossdock-cfs",
    });
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
  });

  it("GET /api/operations/crossdock-cfs/health should return engine readiness", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/api/operations/crossdock-cfs/health",
    });

    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.status).toBe("OPERATIONAL");
    expect(body.engine).toContain(
      "Atlas Multimodal Cross-Dock CFS Deconsolidation",
    );
    expect(body.capabilities.length).toBeGreaterThan(2);
  });

  it("POST /api/operations/crossdock-cfs/plan-deconsolidation should orchestrate door assignments and customs holds", async () => {
    const payload = {
      containerNumber: "MSKU9988123",
      mblNumber: "MSK-2026-0099",
      vesselName: "Maersk Mc-Kinney Moller",
      inboundDockDoor: "DOCK-IN-02",
      manifestItems: [
        {
          hblNumber: "HBL-001",
          shipperName: "Shipper A",
          consigneeName: "Consignee A",
          destinationPostalCode: "90001",
          destinationCity: "Los Angeles",
          destinationCountry: "US",
          manifestedPieceCount: 100,
          manifestedGrossWeightKg: 2000,
          manifestedVolumeCbm: 10,
          commodityDescription: "Electronics",
          customsHold: "NONE",
        },
        {
          hblNumber: "HBL-002",
          shipperName: "Shipper B",
          consigneeName: "Consignee B",
          destinationPostalCode: "60601",
          destinationCity: "Chicago",
          destinationCountry: "US",
          manifestedPieceCount: 50,
          manifestedGrossWeightKg: 1000,
          manifestedVolumeCbm: 5,
          commodityDescription: "Apparel",
          customsHold: "CBP_1H_MANIFEST_HOLD",
        },
      ],
      actualsList: [
        {
          hblNumber: "HBL-001",
          actualPieceCount: 100,
          actualGrossWeightKg: 2000,
          actualVolumeCbm: 10,
          damagedPieceCount: 0,
        },
        {
          hblNumber: "HBL-002",
          actualPieceCount: 50,
          actualGrossWeightKg: 1000,
          actualVolumeCbm: 5,
          damagedPieceCount: 0,
        },
      ],
    };

    const res = await app.inject({
      method: "POST",
      url: "/api/operations/crossdock-cfs/plan-deconsolidation",
      payload,
    });

    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.containerNumber).toBe("MSKU9988123");
    expect(body.cleanHblCount).toBe(1);
    expect(body.heldHblCount).toBe(1);
    expect(body.doorAssignments.length).toBe(2);
    expect(body.doorAssignments[1].outboundDockDoor).toBe("BONDED-CAGE-01");
  });

  it("POST /api/operations/crossdock-cfs/optimize-drayage-mission should plan dual-transaction moves", async () => {
    const payload = {
      containerNumber: "CMAU8899120",
      terminalPortLocode: "USLAX",
      terminalName: "Fenix Marine Services",
      cfsHubName: "Atlas Gateway Long Beach",
      appointmentWindowStart: "2026-11-30T10:00:00Z",
      appointmentWindowEnd: "2026-11-30T12:00:00Z",
      containerType: "40HC",
      chassisType: "OWNED_TRI_AXLE",
      hasEmptyContainerReturn: true,
      emptyContainerNumber: "CMAU1122334",
    };

    const res = await app.inject({
      method: "POST",
      url: "/api/operations/crossdock-cfs/optimize-drayage-mission",
      payload,
    });

    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.isDualMissionRoundTrip).toBe(true);
    expect(body.bobtailKilometersAvoided).toBeGreaterThan(30);
    expect(body.dispatchActionSteps.length).toBe(4);
  });

  it("POST /api/operations/crossdock-cfs/generate-stripping-tally should return XML tally envelope", async () => {
    const payload = {
      containerNumber: "TGHU1122334",
      mblNumber: "ONE-2026-5544",
      vesselName: "ONE Apus",
      inboundDockDoor: "DOCK-IN-01",
      manifestItems: [
        {
          hblNumber: "HBL-991",
          shipperName: "Sony Logistics",
          consigneeName: "Best Buy Americas",
          destinationPostalCode: "92101",
          destinationCity: "San Diego",
          destinationCountry: "US",
          manifestedPieceCount: 200,
          manifestedGrossWeightKg: 5000,
          manifestedVolumeCbm: 20,
          commodityDescription: "PlayStation Consoles",
          customsHold: "NONE",
        },
      ],
      actualsList: [],
    };

    const res = await app.inject({
      method: "POST",
      url: "/api/operations/crossdock-cfs/generate-stripping-tally",
      payload,
    });

    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.containerNumber).toBe("TGHU1122334");
    expect(body.strippingTallyHash).toMatch(/^CFS-[0-9A-F]{8}$/);
    expect(body.xmlPayload).toContain("<CfsStrippingTallyReport");
  });

  it("POST /api/operations/crossdock-cfs/plan-deconsolidation should return 400 for invalid payload", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/operations/crossdock-cfs/plan-deconsolidation",
      payload: { invalid: true },
    });

    expect(res.statusCode).toBe(400);
    const body = res.json();
    expect(body.error).toBe("INVALID_DECONSOLIDATION_REQUEST");
  });
});
