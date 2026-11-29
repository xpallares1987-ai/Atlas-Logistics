import { describe, it, expect, beforeAll, afterAll } from "vitest";
import Fastify, { FastifyInstance } from "fastify";
import { nctsRoutes } from "../../src/routes/customs/ncts.routes.js";
import { db } from "../../src/db/index.js";
import {
  nctsTransitOperations,
  nctsMessageTransmissions,
} from "../../src/db/schema/ncts_transit.js";
import { shipments } from "../../src/db/schema/operations.js";
import { customsGuarantees } from "../../src/db/schema/customs_warehouse.js";
import { eq } from "drizzle-orm";

describe("NCTS Phase 5 Fastify REST API & Transit Lifecycle", () => {
  let app: FastifyInstance;
  const testShipmentId = `shp_ncts_test_${Date.now()}`;
  const testGuaranteeId = `grn_ncts_test_${Date.now()}`;

  beforeAll(async () => {
    app = Fastify();
    await app.register(nctsRoutes, { prefix: "/api/customs/ncts" });
    await app.ready();

    // 1. Insert seed shipment
    await db.insert(shipments).values({
      id: testShipmentId,
      companyId: "c-1",
      trackingNumber: `TRK-NCTS-${Date.now()}`,
      status: "IN_TRANSIT",
      origin: "ESBCN",
      destination: "FRCDG",
    });

    // 2. Insert seed guarantee
    await db.insert(customsGuarantees).values({
      id: testGuaranteeId,
      guaranteeReferenceNumber: `GRN-TEST-${Date.now()}`,
      customsOfficeCode: "ES000801",
      guarantorFinancialInstitution: "Banco Santander S.A.",
      totalGuaranteeAmountEur: 100000,
      committedSuspendedDebtEur: 10000,
      availableCreditEur: 90000,
      validFromDate: "2026-01-01",
      expiryDate: "2027-12-31",
      status: "ACTIVE",
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
  });

  afterAll(async () => {
    await db
      .delete(nctsMessageTransmissions)
      .where(eq(nctsMessageTransmissions.tenantId, "tenant-default"));
    await db
      .delete(nctsTransitOperations)
      .where(eq(nctsTransitOperations.shipmentId, testShipmentId));
    await db
      .delete(customsGuarantees)
      .where(eq(customsGuarantees.id, testGuaranteeId));
    await db.delete(shipments).where(eq(shipments.id, testShipmentId));
    await app.close();
  });

  it("POST /api/customs/ncts/operations - creates a draft transit operation and reserves guarantee", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/customs/ncts/operations",
      payload: {
        shipmentId: testShipmentId,
        declarationType: "T1",
        customsOfficeOfDeparture: "ES000801",
        customsOfficeOfDestination: "FR000240",
        holderOfTransitEori: "ESA12345678",
        holderOfTransitName: "Atlas Forwarding Iberia SL",
        consigneeEori: "FR98765432100",
        consigneeName: "Parisian Distribution Logistics",
        guaranteeReferenceNumber: testGuaranteeId,
        guaranteeAmountEur: 25000,
        totalGrossMassKg: 19500,
        totalNetMassKg: 18200,
        numberOfPackages: 30,
        containerNumber: "MSKU9284712",
        sealNumber: "SEAL-2026-9912",
        securityLevel: "SAFETY_SECURITY_ENS",
        notes: "Test multimodal transit container",
      },
    });

    expect(res.statusCode).toBe(201);
    const body = res.json();
    expect(body.data).toBeDefined();
    expect(body.data.transitStatus).toBe("DRAFT");
    expect(body.data.lrn).toMatch(/^LRN-2026-ES00-\d+$/);
    expect(body.data.guaranteeAmountEur).toBe(25000);

    // Verify guarantee reservation
    const [guarantee] = await db
      .select()
      .from(customsGuarantees)
      .where(eq(customsGuarantees.id, testGuaranteeId));
    expect(guarantee.committedSuspendedDebtEur).toBe(35000); // 10000 + 25000
    expect(guarantee.availableCreditEur).toBe(65000); // 100000 - 35000
  });

  it("POST /api/customs/ncts/operations/:id/submit-departure - submits CC015C and releases for transit with MRN", async () => {
    // 1. Fetch created operation
    const listRes = await app.inject({
      method: "GET",
      url: "/api/customs/ncts/operations",
    });
    expect(listRes.statusCode).toBe(200);
    const op = listRes.json().data[0];

    // 2. Submit departure
    const submitRes = await app.inject({
      method: "POST",
      url: `/api/customs/ncts/operations/${op.id}/submit-departure`,
    });

    expect(submitRes.statusCode).toBe(200);
    const result = submitRes.json();
    expect(result.data.operation.transitStatus).toBe("RELEASED_FOR_TRANSIT");
    expect(result.data.operation.mrn).toBeDefined();
    expect(result.data.operation.mrn).toHaveLength(18);

    // Verify transmission logs
    const opDetails = await app.inject({
      method: "GET",
      url: `/api/customs/ncts/operations/${op.id}`,
    });
    expect(opDetails.statusCode).toBe(200);
    const opData = opDetails.json().data;
    expect(opData.transmissions.length).toBeGreaterThanOrEqual(2);
    expect(
      opData.transmissions.some(
        (t: { messageType: string }) => t.messageType === "CC015C_DECLARATION",
      ),
    ).toBe(true);
    expect(
      opData.transmissions.some(
        (t: { messageType: string }) => t.messageType === "CC029C_RELEASE",
      ),
    ).toBe(true);
  });

  it("POST /api/customs/ncts/operations/:id/notify-arrival - submits CC007A and discharges transit, liberating guarantee", async () => {
    const listRes = await app.inject({
      method: "GET",
      url: "/api/customs/ncts/operations",
    });
    const op = listRes.json().data[0];

    // Notify arrival
    const arrivalRes = await app.inject({
      method: "POST",
      url: `/api/customs/ncts/operations/${op.id}/notify-arrival`,
      payload: {
        sealsIntact: true,
      },
    });

    expect(arrivalRes.statusCode).toBe(200);
    const arrivalData = arrivalRes.json().data;
    expect(arrivalData.operation.transitStatus).toBe("DISCHARGED_COMPLETED");
    expect(arrivalData.operation.dischargeDate).toBeDefined();

    // Verify guarantee liberation
    const [guarantee] = await db
      .select()
      .from(customsGuarantees)
      .where(eq(customsGuarantees.id, testGuaranteeId));
    expect(guarantee.committedSuspendedDebtEur).toBe(10000); // 35000 - 25000 = 10000 restored!
    expect(guarantee.availableCreditEur).toBe(90000); // 65000 + 25000 = 90000 restored!
  });
});
