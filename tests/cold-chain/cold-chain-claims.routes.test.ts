import { describe, it, expect, beforeAll, afterAll } from "vitest";
import Fastify, { FastifyInstance } from "fastify";
import { coldChainRoutes } from "../../src/modules/cold-chain/cold-chain.routes.js";
import { db } from "../../src/db/index.js";
import {
  coldChainProfiles,
  coldChainShipments,
  temperatureReadings,
  cargoClaims,
} from "../../src/db/schema/index.js";
import { eq } from "drizzle-orm";

describe("Cold Chain & Auto-Claims Fastify Routes", () => {
  let app: FastifyInstance;
  const testShipmentId = "test_cc_sh_001";
  const testProfileId = "prof_pharma_cold"; // Uses canonical seeded profile

  beforeAll(async () => {
    app = Fastify();
    await app.register(coldChainRoutes, { prefix: "/api/cold-chain" });
    await app.ready();

    // Ensure canonical profile exists defensively
    await db
      .insert(coldChainProfiles)
      .values({
        id: testProfileId,
        code: "PHARMA_COLD_2_8",
        name: "Test Pharma Cold 2-8 C",
        minTempCelsius: 2.0,
        maxTempCelsius: 8.0,
        targetTempCelsius: 5.0,
        standard: "EU_GDP_2013_C_343",
      })
      .onConflictDoNothing();

    // Insert test cold chain shipment
    await db
      .insert(coldChainShipments)
      .values({
        id: testShipmentId,
        trackingNumber: "CC-TEST-2026-001",
        batchNumber: "TEST-BATCH-99A",
        productDescription: "Test High-Value Biologics",
        pharmaClassification: "BIOLOGICS_VACCINES",
        profileId: testProfileId,
        packagingType: "ACTIVE_REEFER_CONTAINER",
        setpointTempCelsius: 5.0,
        loggerSerialNumber: "LOGGER-TEST-12830",
        originLocation: "Frankfurt Airport FRA",
        destinationLocation: "Madrid Barajas MAD",
        departureTime: "2026-11-29T08:00:00Z",
        estimatedArrivalTime: "2026-11-29T14:00:00Z",
      })
      .onConflictDoNothing();
  });

  afterAll(async () => {
    await db
      .delete(temperatureReadings)
      .where(eq(temperatureReadings.coldChainShipmentId, testShipmentId));
    await db
      .delete(cargoClaims)
      .where(eq(cargoClaims.transportDocNumber, "CC-TEST-2026-001"));
    await db
      .delete(coldChainShipments)
      .where(eq(coldChainShipments.id, testShipmentId));
    await app.close();
  });

  it("POST /api/cold-chain/telemetry/ingest - should ingest datalogger series and recalculate MKT", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/cold-chain/telemetry/ingest",
      payload: {
        coldChainShipmentId: testShipmentId,
        readings: [
          { recordedAt: "2026-11-29T09:00:00Z", celsius: 4.8 },
          { recordedAt: "2026-11-29T09:15:00Z", celsius: 5.2 },
          { recordedAt: "2026-11-29T09:30:00Z", celsius: 5.0 },
        ],
      },
    });

    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body);
    expect(body.success).toBe(true);
    expect(body.ingestedCount).toBe(3);
    expect(body.analysis.isCompliant).toBe(true);
    expect(body.analysis.mktCelsius).toBeCloseTo(5.0, 1);
  });

  it("POST /api/cold-chain/telemetry/ingest - should detect critical excursion when extreme breach is ingested", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/cold-chain/telemetry/ingest",
      payload: {
        coldChainShipmentId: testShipmentId,
        readings: [
          { recordedAt: "2026-11-29T10:00:00Z", celsius: 18.5 },
          { recordedAt: "2026-11-29T10:15:00Z", celsius: 20.0 },
        ],
      },
    });

    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body);
    expect(body.analysis.isCompliant).toBe(false);
    expect(body.analysis.excursionStatus).toBe("CRITICAL_EXCURSION");
    expect(body.analysis.gdpVerdict).toBe("REJECTED_DISPOSAL");
  });

  it("POST /api/cold-chain/shipments/:id/auto-claim - should file automated cargo damage claim on critical breach", async () => {
    const res = await app.inject({
      method: "POST",
      url: `/api/cold-chain/shipments/${testShipmentId}/auto-claim`,
      payload: {
        commercialValueEur: 200000,
        grossWeightKg: 400,
        transportMode: "AIR",
        carrierName: "Lufthansa Cargo AG",
        transportDocNumber: "CC-TEST-2026-001",
        deductibleEur: 1000,
      },
    });

    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body);
    expect(body.claimFiled).toBe(true);
    expect(body.claimNumber).toMatch(/^CLM-\d{4}-\d+/);
    expect(body.dossier.statutoryLimitEur).toBe(11000); // 400 kg * 22 SDR * 1.25 EUR
    expect(body.dossier.claimedAmountEur).toBe(200000);
    expect(body.dossier.insurancePayoutAmountEur).toBe(199000);

    // Verify persisted in SQLite
    const saved = await db
      .select()
      .from(cargoClaims)
      .where(eq(cargoClaims.transportDocNumber, "CC-TEST-2026-001"))
      .get();

    expect(saved).toBeDefined();
    expect(saved?.incidentType).toBe("TEMPERATURE_EXCURSION");
  });
});
