/**
 * @file reefer-cold-treatment-routes.test.ts
 * @description Integration tests for Reefer Container Cold Treatment routes.
 * @module @atlas/tests/reefer
 * @see {@link docs/adr/0063-autonomous-reefer-container-telemetry-and-cold-treatment-engine.md}
 */

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import Fastify, { FastifyInstance } from "fastify";
import reeferColdTreatmentRoutes from "../../src/modules/reefer/reefer-cold-treatment.routes.js";

describe("Reefer Cold Treatment Routes Integration", () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    app = Fastify();
    await app.register(reeferColdTreatmentRoutes, {
      prefix: "/api/reefer/cold-treatment",
    });
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
  });

  it("GET /api/reefer/cold-treatment/schedules returns statutory schedules", async () => {
    const response = await app.inject({
      method: "GET",
      url: "/api/reefer/cold-treatment/schedules",
    });

    expect(response.statusCode).toBe(200);
    const body = JSON.parse(response.payload);
    expect(body.success).toBe(true);
    expect(body.schedules.USDA_T107_A_1.maxTemperatureCelsius).toBe(1.11);
    expect(body.schedules.USDA_T107_A_1.requiredConsecutiveDays).toBe(14);
  });

  it("POST /api/reefer/cold-treatment/audit audits telemetry and returns progress status", async () => {
    const payload = {
      containerNo: "MSKU9284712",
      commodity: "Valencia Oranges",
      originCountry: "Spain",
      destinationPort: "USMIA",
      scheduleCode: "USDA_T107_A_1",
      treatmentStartDateIso: "2026-06-01T00:00:00Z",
      calibrations: [
        {
          probeId: "USDA_1",
          iceSlurryTestCelsius: 0.1,
          offsetCorrectionCelsius: -0.1,
          isCalibrated: true,
        },
        {
          probeId: "USDA_2",
          iceSlurryTestCelsius: -0.1,
          offsetCorrectionCelsius: 0.1,
          isCalibrated: true,
        },
        {
          probeId: "USDA_3",
          iceSlurryTestCelsius: 0.05,
          offsetCorrectionCelsius: -0.05,
          isCalibrated: true,
        },
      ],
      telemetryLogs: [
        {
          timestampIso: "2026-06-01T01:00:00Z",
          supplyAirTempCelsius: -0.5,
          returnAirTempCelsius: 0.2,
          usdaProbe1Celsius: 0.9,
          usdaProbe2Celsius: 0.7,
          usdaProbe3Celsius: 0.85,
          powerOn: true,
        },
      ],
    };

    const response = await app.inject({
      method: "POST",
      url: "/api/reefer/cold-treatment/audit",
      payload,
    });

    expect(response.statusCode).toBe(200);
    const body = JSON.parse(response.payload);
    expect(body.success).toBe(true);
    expect(body.data.status).toBe("IN_PROGRESS");
    expect(body.data.consecutiveValidHours).toBe(1);
    expect(body.data.calibrationCheckPassed).toBe(true);
  });

  it("POST /api/reefer/cold-treatment/certificate rejects uncompleted treatments with 422", async () => {
    const incompletePayload = {
      containerNo: "MSKU9284712",
      commodity: "Valencia Oranges",
      originCountry: "Spain",
      destinationPort: "USMIA",
      scheduleCode: "USDA_T107_A_1",
      treatmentStartDateIso: "2026-06-01T00:00:00Z",
      calibrations: [
        {
          probeId: "USDA_1",
          iceSlurryTestCelsius: 0.1,
          offsetCorrectionCelsius: -0.1,
          isCalibrated: true,
        },
        {
          probeId: "USDA_2",
          iceSlurryTestCelsius: -0.1,
          offsetCorrectionCelsius: 0.1,
          isCalibrated: true,
        },
        {
          probeId: "USDA_3",
          iceSlurryTestCelsius: 0.05,
          offsetCorrectionCelsius: -0.05,
          isCalibrated: true,
        },
      ],
      telemetryLogs: [
        {
          timestampIso: "2026-06-01T01:00:00Z",
          supplyAirTempCelsius: -0.5,
          returnAirTempCelsius: 0.2,
          usdaProbe1Celsius: 0.9,
          usdaProbe2Celsius: 0.7,
          usdaProbe3Celsius: 0.85,
          powerOn: true,
        },
      ],
    };

    const response = await app.inject({
      method: "POST",
      url: "/api/reefer/cold-treatment/certificate",
      payload: incompletePayload,
    });

    expect(response.statusCode).toBe(422);
    const body = JSON.parse(response.payload);
    expect(body.success).toBe(false);
    expect(body.error).toContain("Cannot issue certificate");
  });
});
