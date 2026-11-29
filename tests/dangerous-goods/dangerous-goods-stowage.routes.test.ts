import { describe, it, expect, beforeAll, afterAll } from "vitest";
import Fastify, { FastifyInstance } from "fastify";
import { dangerousGoodsRoutes } from "../../src/modules/dangerous-goods/dangerous-goods.routes.js";
import { db } from "../../src/db/index.js";
import * as schema from "../../src/db/schema/index.js";
import { eq } from "drizzle-orm";

describe("Dangerous Goods Stowage & Segregation Fastify Routes", () => {
  let app: FastifyInstance;
  const testShipmentId = "test_dg_ship_001";
  const testItemId = "test_dg_item_001";

  beforeAll(async () => {
    app = Fastify();
    await app.register(dangerousGoodsRoutes, {
      prefix: "/api/dangerous-goods",
    });
    await app.ready();

    // Insert test DG shipment
    await db
      .insert(schema.dgShipments)
      .values({
        id: testShipmentId,
        shipmentReference: "DGD-TEST-2026-001",
        transportMode: "MARITIME_OCEAN",
        carrierName: "Hapag-Lloyd AG",
        vesselOrFlightOrVehiclePlate: "MV Berlin Express",
        originPortOrLocation: "Valencia ESVLC",
        destinationPortOrLocation: "Singapore SGSIN",
        shipperName: "Test Chemical Co",
        shipperAddress: "Calle Industria 10, Valencia",
        consigneeName: "Asia Polymers Ltd",
        consigneeAddress: "Jurong Island, Singapore",
        emergencyContactName: "CHEMTREC",
        emergencyContactPhone: "+1-800-424-9300",
      })
      .onConflictDoNothing();

    // Insert test DG item
    await db
      .insert(schema.dgConsignmentItems)
      .values({
        id: testItemId,
        dgShipmentId: testShipmentId,
        unNumber: "UN 1203",
        properShippingName: "GASOLINE",
        primaryHazardClass: "3",
        packingGroup: "PG_II",
        packageTypeDescription: "Steel Drums (1A1)",
        packageUnCode: "1A1",
        netQuantityPerPackage: 200,
        unitOfMeasure: "LITERS",
        totalNetQuantity: 200,
        totalGrossMassKg: 240,
        adrTransportCategory: 2,
      })
      .onConflictDoNothing();
  });

  afterAll(async () => {
    await db
      .delete(schema.dgConsignmentItems)
      .where(eq(schema.dgConsignmentItems.dgShipmentId, testShipmentId));
    await db
      .delete(schema.dgShipments)
      .where(eq(schema.dgShipments.id, testShipmentId));
    await app.close();
  });

  it("POST /api/dangerous-goods/audit-stowage-segregation - should audit multimodal items and report IMDG / ADR / IATA results", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/dangerous-goods/audit-stowage-segregation",
      payload: {
        items: [
          {
            id: "1",
            unNumber: "UN 1203",
            properShippingName: "GASOLINE",
            primaryHazardClass: "3",
            packingGroup: "PG_II",
            netQuantity: 200,
            unitOfMeasure: "LITERS",
            adrTransportCategory: 2,
            stowageCategory: "B",
          },
          {
            id: "2",
            unNumber: "UN 1789",
            properShippingName: "HYDROCHLORIC ACID",
            primaryHazardClass: "8",
            packingGroup: "PG_II",
            netQuantity: 100,
            unitOfMeasure: "LITERS",
            adrTransportCategory: 2,
            stowageCategory: "C",
          },
        ],
        vesselContext: {
          vesselType: "CARGO_SHIP",
          stowagePosition: "ON_DECK",
        },
      },
    });

    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body);
    expect(body.success).toBe(true);
    expect(body.audit.isFullyCompliant).toBe(false);
    expect(body.audit.overallStatus).toBe("INCOMPATIBLE_VIOLATION");
    expect(body.audit.segregationConflicts.length).toBeGreaterThan(0);
    expect(body.audit.segregationConflicts[0].segregationCode).toBe("X");
  });

  it("POST /api/dangerous-goods/shipments/:id/verify-compliance - should audit persisted shipment items and update SQLite status", async () => {
    const res = await app.inject({
      method: "POST",
      url: `/api/dangerous-goods/shipments/${testShipmentId}/verify-compliance`,
      payload: {
        vesselType: "CARGO_SHIP",
        stowagePosition: "ON_DECK",
      },
    });

    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body);
    expect(body.success).toBe(true);
    expect(body.audit.isFullyCompliant).toBe(true);
    expect(body.audit.overallStatus).toBe("COMPLIANT_SEGREGATED");

    // Verify persisted in SQLite
    const [updated] = await db
      .select()
      .from(schema.dgShipments)
      .where(eq(schema.dgShipments.id, testShipmentId));

    expect(updated).toBeDefined();
    expect(updated.segregationStatus).toBe("COMPLIANT_SEGREGATED");
    expect(updated.status).toBe("SEGREGATION_VERIFIED");
  });
});
