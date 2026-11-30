/**
 * @file reefer-cold-treatment.test.ts
 * @description Unit tests for Autonomous Reefer Container Telemetry & Cold Treatment (CT / USDA APHIS) Compliance Engine.
 * Verifies probe calibration checks, continuous temperature clock advancement, excursion detection,
 * clock reset rules, and phytosanitary certificate generation.
 * @module @atlas/tests/reefer
 * @see {@link docs/adr/0063-autonomous-reefer-container-telemetry-and-cold-treatment-engine.md}
 */

import { describe, it, expect } from "vitest";
import {
  validateProbeCalibrations,
  auditColdTreatmentCompliance,
  generatePhytosanitaryCertificate,
  ColdTreatmentAuditRequest,
  ProbeCalibration,
  ReeferTelemetryReading,
} from "../../src/scm/engines/reefer-cold-treatment.engine.js";

describe("Reefer Cold Treatment Engine", () => {
  const validCalibrations: ProbeCalibration[] = [
    {
      probeId: "USDA_1",
      iceSlurryTestCelsius: 0.1,
      offsetCorrectionCelsius: -0.1,
      isCalibrated: true,
    },
    {
      probeId: "USDA_2",
      iceSlurryTestCelsius: -0.15,
      offsetCorrectionCelsius: 0.15,
      isCalibrated: true,
    },
    {
      probeId: "USDA_3",
      iceSlurryTestCelsius: 0.05,
      offsetCorrectionCelsius: -0.05,
      isCalibrated: true,
    },
  ];

  it("validates compliant probe calibrations within statutory tolerance (<= 0.3°C)", () => {
    const check = validateProbeCalibrations(validCalibrations, 0.3);
    expect(check.isValid).toBe(true);
    expect(check.anomalies).toHaveLength(0);
  });

  it("rejects probe calibrations when drift exceeds +/- 0.3°C", () => {
    const driftedCalibrations: ProbeCalibration[] = [
      {
        probeId: "USDA_1",
        iceSlurryTestCelsius: 0.45,
        offsetCorrectionCelsius: -0.45,
        isCalibrated: true,
      }, // drift 0.45 > 0.3
      {
        probeId: "USDA_2",
        iceSlurryTestCelsius: 0.1,
        offsetCorrectionCelsius: -0.1,
        isCalibrated: true,
      },
      {
        probeId: "USDA_3",
        iceSlurryTestCelsius: 0.0,
        offsetCorrectionCelsius: 0.0,
        isCalibrated: true,
      },
    ];

    const check = validateProbeCalibrations(driftedCalibrations, 0.3);
    expect(check.isValid).toBe(false);
    expect(check.anomalies.length).toBeGreaterThan(0);
    expect(check.anomalies[0]).toContain("exceeds max statutory tolerance");
  });

  it("fails audit immediately if probe calibration check fails", () => {
    const invalidRequest: ColdTreatmentAuditRequest = {
      containerNo: "MSKU9284712",
      commodity: "Valencia Oranges",
      originCountry: "Spain",
      destinationPort: "USMIA",
      scheduleCode: "USDA_T107_A_1",
      treatmentStartDateIso: "2026-06-01T00:00:00Z",
      calibrations: [
        {
          probeId: "USDA_1",
          iceSlurryTestCelsius: 0.8,
          offsetCorrectionCelsius: -0.8,
          isCalibrated: true,
        }, // Invalid
        {
          probeId: "USDA_2",
          iceSlurryTestCelsius: 0.1,
          offsetCorrectionCelsius: -0.1,
          isCalibrated: true,
        },
        {
          probeId: "USDA_3",
          iceSlurryTestCelsius: 0.0,
          offsetCorrectionCelsius: 0.0,
          isCalibrated: true,
        },
      ],
      telemetryLogs: [],
    };

    const result = auditColdTreatmentCompliance(invalidRequest);
    expect(result.status).toBe("CALIBRATION_REJECTED");
    expect(result.calibrationCheckPassed).toBe(false);
    expect(result.certificateEligible).toBe(false);
  });

  it("advances treatment clock during compliant continuous cooling", () => {
    // Generate 7 days (168 hours) of hourly compliant readings (e.g. 0.8°C <= 1.11°C)
    const startDate = new Date("2026-06-01T00:00:00Z");
    const telemetryLogs: ReeferTelemetryReading[] = [];

    for (let h = 0; h < 168; h++) {
      const timeIso = new Date(
        startDate.getTime() + h * 3600 * 1000,
      ).toISOString();
      telemetryLogs.push({
        timestampIso: timeIso,
        supplyAirTempCelsius: -0.5,
        returnAirTempCelsius: 0.2,
        usdaProbe1Celsius: 0.9, // with -0.1 offset = 0.8°C
        usdaProbe2Celsius: 0.65, // with +0.15 offset = 0.8°C
        usdaProbe3Celsius: 0.85, // with -0.05 offset = 0.8°C
        powerOn: true,
      });
    }

    const request: ColdTreatmentAuditRequest = {
      containerNo: "MSKU9284712",
      commodity: "Valencia Oranges",
      originCountry: "Spain",
      destinationPort: "USMIA",
      scheduleCode: "USDA_T107_A_1", // 14 days required
      treatmentStartDateIso: "2026-06-01T00:00:00Z",
      calibrations: validCalibrations,
      telemetryLogs,
    };

    const result = auditColdTreatmentCompliance(request);
    expect(result.status).toBe("IN_PROGRESS");
    expect(result.consecutiveValidHours).toBe(168);
    expect(result.consecutiveValidDays).toBe(7.0);
    expect(result.progressPercent).toBe(50.0);
    expect(result.remainingDays).toBe(7.0);
    expect(result.excursionCount).toBe(0);
  });

  it("resets continuous treatment clock when a single probe suffers temperature excursion", () => {
    // 5 days compliant, then an excursion at hour 121
    const startDate = new Date("2026-06-01T00:00:00Z");
    const telemetryLogs: ReeferTelemetryReading[] = [];

    for (let h = 0; h < 120; h++) {
      const timeIso = new Date(
        startDate.getTime() + h * 3600 * 1000,
      ).toISOString();
      telemetryLogs.push({
        timestampIso: timeIso,
        supplyAirTempCelsius: -0.5,
        returnAirTempCelsius: 0.2,
        usdaProbe1Celsius: 0.8,
        usdaProbe2Celsius: 0.7,
        usdaProbe3Celsius: 0.8,
        powerOn: true,
      });
    }

    // Excursion at hour 121 (Probe 1 jumps to 1.8°C > 1.11°C)
    const excursionTimeIso = new Date(
      startDate.getTime() + 120 * 3600 * 1000,
    ).toISOString();
    telemetryLogs.push({
      timestampIso: excursionTimeIso,
      supplyAirTempCelsius: 2.0,
      returnAirTempCelsius: 2.5,
      usdaProbe1Celsius: 1.9, // offset -0.1 = 1.8°C
      usdaProbe2Celsius: 0.8,
      usdaProbe3Celsius: 0.8,
      powerOn: true,
    });

    const request: ColdTreatmentAuditRequest = {
      containerNo: "MSKU9284712",
      commodity: "Valencia Oranges",
      originCountry: "Spain",
      destinationPort: "USMIA",
      scheduleCode: "USDA_T107_A_1",
      treatmentStartDateIso: "2026-06-01T00:00:00Z",
      calibrations: validCalibrations,
      telemetryLogs,
    };

    const result = auditColdTreatmentCompliance(request);
    expect(result.status).toBe("FAILED_EXCURSION");
    expect(result.consecutiveValidHours).toBe(0); // Reset to 0
    expect(result.excursionCount).toBe(1);
    expect(result.excursions[0].probeId).toBe("USDA_1");
    expect(result.excursions[0].recordedTempCelsius).toBe(1.8);
    expect(result.certificateEligible).toBe(false);
  });

  it("completes protocol and generates verifiable phytosanitary certificate after 14 continuous days", () => {
    // 14 full days (336 hours) without excursion
    const startDate = new Date("2026-06-01T00:00:00Z");
    const telemetryLogs: ReeferTelemetryReading[] = [];

    for (let h = 0; h < 336; h++) {
      const timeIso = new Date(
        startDate.getTime() + h * 3600 * 1000,
      ).toISOString();
      telemetryLogs.push({
        timestampIso: timeIso,
        supplyAirTempCelsius: -0.8,
        returnAirTempCelsius: 0.1,
        usdaProbe1Celsius: 0.9,
        usdaProbe2Celsius: 0.65,
        usdaProbe3Celsius: 0.85,
        powerOn: true,
      });
    }

    const request: ColdTreatmentAuditRequest = {
      containerNo: "MSKU9284712",
      commodity: "Valencia Oranges",
      originCountry: "Spain",
      destinationPort: "USMIA",
      scheduleCode: "USDA_T107_A_1",
      treatmentStartDateIso: "2026-06-01T00:00:00Z",
      calibrations: validCalibrations,
      telemetryLogs,
    };

    const result = auditColdTreatmentCompliance(request);
    expect(result.status).toBe("SUCCESSFUL");
    expect(result.consecutiveValidHours).toBe(336);
    expect(result.consecutiveValidDays).toBe(14.0);
    expect(result.progressPercent).toBe(100.0);
    expect(result.certificateEligible).toBe(true);

    // Issue certificate
    const cert = generatePhytosanitaryCertificate(result);
    expect(cert.verificationVerdict).toBe("CERTIFIED_TREATMENT_COMPLETE");
    expect(cert.complianceHash).toContain("SHA256-");
    expect(cert.durationDays).toBe(14);
  });
});
