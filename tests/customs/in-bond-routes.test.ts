/**
 * @file in-bond-routes.test.ts
 * @description Integration tests for Fastify Customs In-Bond Transit & CBP Form 7512 routes.
 * @module @atlas/tests/customs/in-bond-routes
 * @see {@link docs/adr/0060-autonomous-bonded-cfs-in-bond-transit-and-form-7512-engine.md}
 */

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import Fastify, { FastifyInstance } from "fastify";
import { inBondRoutes } from "../../src/modules/customs/in-bond.routes.js";

describe("Customs In-Bond Transit Fastify Routes", () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    app = Fastify();
    await app.register(inBondRoutes, { prefix: "/api/customs/in-bond" });
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
  });

  const testPayload = {
    inBondNumber: "V27049876",
    entryType: "61",
    masterBillOfLading: "MSKU77123490",
    containerNumber: "MSKU9981245",
    portOfOrigin: "2704",
    portOfOriginName: "Los Angeles / Long Beach, CA",
    portOfDestination: "3901",
    portOfDestinationName: "Chicago, IL",
    bondedCarrierIrs: "95-1234567",
    bondedCarrierName: "Atlas Intermodal Express Lines",
    bondedWarehouseFirms: "H812",
    departureAuthorizationDate: new Date().toISOString().split("T")[0],
    cargo: [
      {
        commodityDescription: "Electric Motors",
        pieces: 40,
        packageType: "PLT",
        grossWeightKg: 12000,
        customsValueUsd: 150000,
        htsSubheading: "8501.32",
        estimatedDutyUsd: 3750,
      },
    ],
  };

  it("POST /api/customs/in-bond/create creates movement and returns Form 7512 manifest", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/customs/in-bond/create",
      payload: testPayload,
    });

    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.payload);
    expect(body.success).toBe(true);
    expect(body.movement.inBondNumber).toBe("V27049876");
    expect(body.movement.entryType).toBe("61");
    expect(body.movement.status).toBe("AUTHORIZED");
    expect(body.form7512.header.formTitle).toContain("CBP FORM 7512");
  });

  it("POST /api/customs/in-bond/arrive records arrival at destination", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/customs/in-bond/arrive",
      payload: {
        inBondNumber: "V27049876",
        arrivalDate: "2026-05-10",
      },
    });

    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.payload);
    expect(body.success).toBe(true);
    expect(body.movement.status).toBe("ARRIVED");
    expect(body.movement.transitClockDaysRemaining).toBe(0);
  });

  it("POST /api/customs/in-bond/export completes movement and releases liability", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/customs/in-bond/export",
      payload: {
        inBondNumber: "V27049876",
        completionDate: "2026-05-15",
        isExport: false,
      },
    });

    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.payload);
    expect(body.success).toBe(true);
    expect(body.movement.status).toBe("CONVERTED_ENTRY");
  });

  it("GET /api/customs/in-bond/ledger returns bond ledger and movements", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/api/customs/in-bond/ledger",
    });

    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.payload);
    expect(body.success).toBe(true);
    expect(body.ledger.totalBondLimitUsd).toBe(500000);
    expect(body.movements.length).toBeGreaterThan(0);
  });
});
