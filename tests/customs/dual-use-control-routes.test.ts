/**
 * @file dual-use-control-routes.test.ts
 * @description Fastify integration test suite for Dual-Use Goods & Export Control API (ADR 0070).
 * @module @atlas/modules/customs/dual-use-control-routes.test
 * @see {@link docs/adr/0070-autonomous-dual-use-goods-export-control-engine.md}
 */

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import Fastify, { FastifyInstance } from "fastify";
import { dualUseControlRoutes } from "../../src/modules/customs/dual-use-control.routes.js";

describe("Dual-Use Export Control API Routes", () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    app = Fastify();
    await app.register(dualUseControlRoutes, {
      prefix: "/api/customs/dual-use",
    });
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
  });

  it("GET /catalogs returns control items, UGEA countries, and embargoed destinations", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/api/customs/dual-use/catalogs",
    });

    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.payload);
    expect(body.controlledItems).toBeDefined();
    expect(body.controlledItems["5A002"]).toBeDefined();
    expect(body.ugeaEu001Destinations).toContain("US");
    expect(body.armsEmbargoedDestinations).toContain("RU");
  });

  it("POST /evaluate-item checks single item against destination controls", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/customs/dual-use/evaluate-item",
      payload: {
        item: {
          itemSku: "ROUTER-CRYPTO-01",
          description: "VPN Router",
          hsCode: "85176200",
          eccnCode: "5A002",
          valueEur: 5000,
          quantity: 1,
        },
        endUser: {
          consigneeName: "Tokyo Data Corp",
          destinationCountryIso: "JP",
          isMilitaryOrDefenseEndUser: false,
          statedEndUse: "Commercial telecommunications",
        },
      },
    });

    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.payload);
    expect(body.isControlledDualUse).toBe(true);
    expect(body.licenseRequirement).toBe("UGEA_GENERAL_AUTHORISATION");
    expect(body.clearanceStatus).toBe("CLEARED");
  });

  it("POST /audit-consignment audits multi-item consignment gate status", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/customs/dual-use/audit-consignment",
      payload: {
        consignmentId: "EXP-2026-887",
        items: [
          {
            itemSku: "CHIP-01",
            description: "High performance processor",
            hsCode: "85423190",
            eccnCode: "3A001",
            valueEur: 25000,
            quantity: 100,
          },
        ],
        endUser: {
          consigneeName: "Defense Research Depot",
          destinationCountryIso: "IN",
          isMilitaryOrDefenseEndUser: true,
          statedEndUse: "Military radar electronics",
        },
      },
    });

    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.payload);
    expect(body.overallGateStatus).toBe("HOLD_LICENSE_REQUIRED");
    expect(body.controlledItemsCount).toBe(1);
    expect(body.complianceDirectives.length).toBeGreaterThan(0);
  });
});
