/**
 * @file dry-port-allocator-routes.test.ts
 * @description Fastify integration test suite for Dry Port Intermodal Slot Allocator API (ADR 0072).
 * @module @atlas/tests/intermodal/dry-port-allocator-routes.test
 * @see {@link docs/adr/0072-autonomous-dry-port-intermodal-slot-allocator.md}
 */

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import Fastify, { FastifyInstance } from "fastify";
import { dryPortAllocatorRoutes } from "../../src/modules/intermodal/dry-port-allocator.routes.js";

describe("Dry Port Intermodal Slot Allocator API Routes", () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    app = Fastify();
    await app.register(dryPortAllocatorRoutes, {
      prefix: "/api/intermodal/dry-port",
    });
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
  });

  it("GET /hubs returns recognized inland dry ports including Coslada and tmZ", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/api/intermodal/dry-port/hubs",
    });

    if (res.statusCode !== 200) {
      console.log("PAYLOAD ERROR:", res.payload);
    }
    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.payload);
    expect(Array.isArray(body.hubs)).toBe(true);
    expect(body.hubs.some((h: any) => h.code === "COSLADA_MADRID")).toBe(true);
    expect(body.hubs.some((h: any) => h.code === "TMZ_ZARAGOZA")).toBe(true);
    expect(body.hubs.some((h: any) => h.code === "DUISBURG_DIT")).toBe(true);
  });

  it("POST /allocate-slots successfully computes slot allocation and cut-off feasibility", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/intermodal/dry-port/allocate-slots",
      payload: {
        shuttleService: {
          serviceId: "SH-MAD-VLC-01",
          dryPortOrigin: "COSLADA_MADRID",
          seaportDestination: "ESVLC",
          scheduledDepartureTime: "2026-06-01T20:00:00Z",
          railTransitHours: 6.0,
          maxTeuCapacity: 60,
          maxGrossWeightTonnes: 1200,
          railwayUndertaking: "RENFE Mercancias",
        },
        candidates: [
          {
            containerNumber: "MSKU1234567",
            sizeTeu: 2,
            grossWeightKg: 26500,
            vesselName: "Maersk Mc-Kinney Moller",
            vesselClosingTime: "2026-06-02T12:00:00Z", // 10h buffer -> SCHEDULED_SAFE
            destinationPort: "ESVLC",
            customsStatus: "ADT_CLEARED",
            bookingRef: "BKG-001",
          },
          {
            containerNumber: "MSKU7654321",
            sizeTeu: 1,
            grossWeightKg: 18200,
            vesselName: "Maersk Mc-Kinney Moller",
            vesselClosingTime: "2026-06-02T03:30:00Z", // 1.5h buffer -> CUT_OFF_BREACH
            destinationPort: "ESVLC",
            customsStatus: "ADT_CLEARED",
            bookingRef: "BKG-002",
          },
        ],
      },
    });

    if (res.statusCode !== 200) {
      console.log("PAYLOAD ERROR:", res.payload);
    }
    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.payload);
    expect(body.serviceId).toBe("SH-MAD-VLC-01");
    expect(body.totalTeuAllocated).toBe(2);
    expect(body.allocatedContainers).toHaveLength(1);
    expect(body.allocatedContainers[0].containerNumber).toBe("MSKU1234567");
    expect(body.allocatedContainers[0].windowStatus).toBe("SCHEDULED_SAFE");

    expect(body.rejectedContainers).toHaveLength(1);
    expect(body.rejectedContainers[0].containerNumber).toBe("MSKU7654321");
    expect(body.rejectedContainers[0].rejectionReason).toContain(
      "Cut-off breach",
    );
  });

  it("POST /allocate-slots rejects malformed shuttle payload with 400", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/intermodal/dry-port/allocate-slots",
      payload: {
        shuttle: {
          shuttleId: "INVALID",
        },
        candidates: [],
      },
    });

    expect(res.statusCode).toBe(400);
  });
});
