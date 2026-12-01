/**
 * @file cim-smgs-routes.test.ts
 * @description Fastify integration test suite for Rail CIM/SMGS API (ADR 0071).
 * @module @atlas/modules/rail/cim-smgs-routes.test
 * @see {@link docs/adr/0071-autonomous-cross-border-rail-cim-smgs-engine.md}
 */

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import Fastify, { FastifyInstance } from "fastify";
import { cimSmgsRoutes } from "../../src/modules/rail/cim-smgs.routes.js";

describe("Rail CIM/SMGS API Routes", () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    app = Fastify();
    await app.register(cimSmgsRoutes, { prefix: "/api/rail/cim-smgs" });
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
  });

  it("GET /interchange-stations returns border points including Malaszewicze", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/api/rail/cim-smgs/interchange-stations",
    });

    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.payload);
    expect(Array.isArray(body.interchanges)).toBe(true);
    expect(
      body.interchanges.some((i: any) => i.code === "MALASZEWICZE_BREST"),
    ).toBe(true);
  });

  it("POST /generate-consignment compiles valid 5-sheet CIM/SMGS consignment note", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/rail/cim-smgs/generate-consignment",
      payload: {
        consignmentId: "TEST-CIM-01",
        departureStationName: "Duisburg DIT",
        departureStationCode: "8012345",
        destinationStationName: "Almaty 1",
        destinationStationCode: "2700012",
        interchangeCode: "MALASZEWICZE_BREST",
        shipper: {
          name: "European Rail Cargo S.A.",
          address: "Rue de la Gare 10, Brussels",
          countryIso: "BE",
        },
        consignee: {
          name: "Central Asia Transit TOO",
          address: "Gogol Str 12, Almaty",
          countryIso: "KZ",
        },
        wagons: [
          {
            wagonNumber: "31 80 4552 001-1",
            axleCount: 4,
            tareWeightKg: 21000,
            netCargoWeightKg: 40000,
            sealNumber: "BE-SEAL-1001",
            nhmCode: "84713000",
            hsCode: "847130",
            cargoDescriptionEn: "Computer equipment",
          },
        ],
      },
    });

    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.payload);
    expect(body.unifiedRegime).toBe("UNIFIED_CIM_SMGS");
    expect(body.totalGrossWeightKg).toBe(61000);
    expect(body.customsValidation.nctsPhase5Ready).toBe(true);
    expect(body.copiesRequired.length).toBe(5);
  });

  it("POST /convert-to-ncts synthesizes electronic IE015 transit message", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/rail/cim-smgs/convert-to-ncts",
      payload: {
        consignmentRequest: {
          consignmentId: "TEST-CIM-02",
          departureStationName: "Duisburg DIT",
          departureStationCode: "8012345",
          destinationStationName: "Almaty 1",
          destinationStationCode: "2700012",
          interchangeCode: "MALASZEWICZE_BREST",
          shipper: {
            name: "Forwarder NV",
            address: "Antwerp Port",
            countryIso: "BE",
          },
          consignee: {
            name: "Almaty Recipient",
            address: "Almaty",
            countryIso: "KZ",
          },
          wagons: [
            {
              wagonNumber: "31 80 4552 002-2",
              axleCount: 4,
              tareWeightKg: 21000,
              netCargoWeightKg: 35000,
              sealNumber: "SEAL-9999",
              nhmCode: "87082900",
              hsCode: "870829",
              cargoDescriptionEn: "Automotive components",
            },
          ],
        },
        declarationType: "T1",
      },
    });

    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.payload);
    expect(body.declarationStatus).toBe("IE015_SYNTHESIZED");
    expect(body.typeOfDeclaration).toBe("T1");
    expect(body.transportModeAtBorder).toBe(2);
    expect(body.sealsAffixed).toContain("SEAL-9999");
  });
});
