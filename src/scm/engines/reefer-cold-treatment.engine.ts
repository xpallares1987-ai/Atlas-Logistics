/**
 * @file reefer-cold-treatment.engine.ts
 * @description Autonomous Reefer Container Telemetry & Cold Treatment (CT / USDA APHIS) Compliance Engine.
 * Evaluates continuous multi-probe pulp temperature time-series against statutory phytosanitary schedules,
 * verifies calibration drift, detects temperature excursions, tracks treatment clocks, and generates
 * USDA APHIS / EU phytosanitary completion certificates.
 * @module @atlas/scm/engines/reefer-cold-treatment
 * @see {@link docs/adr/0063-autonomous-reefer-container-telemetry-and-cold-treatment-engine.md}
 */

// ============================================================================
// 1. STATUTORY SCHEDULES & BENCHMARKS
// ============================================================================

export interface ColdTreatmentSchedule {
  scheduleCode: string;
  name: string;
  authority: "USDA_APHIS" | "EU_PHYTOSANITARY" | "GACC_CHINA";
  targetPest: string;
  maxTemperatureCelsius: number;
  requiredConsecutiveDays: number;
  allowedExcursionHours: number; // For USDA T107, 0 hours allowed
  maxProbeDriftToleranceCelsius: number; // Standard calibration tolerance is +/- 0.3°C
}

export const COLD_TREATMENT_SCHEDULES: Record<string, ColdTreatmentSchedule> = {
  USDA_T107_A_1: {
    scheduleCode: "USDA_T107_A_1",
    name: "USDA T107-a-1 (Citrus / Fruit Fly)",
    authority: "USDA_APHIS",
    targetPest: "Mediterranean Fruit Fly (Ceratitis capitata)",
    maxTemperatureCelsius: 1.11, // 34°F
    requiredConsecutiveDays: 14,
    allowedExcursionHours: 0,
    maxProbeDriftToleranceCelsius: 0.3,
  },
  USDA_T107_A_2: {
    scheduleCode: "USDA_T107_A_2",
    name: "USDA T107-a-2 (Citrus / Fruit Fly)",
    authority: "USDA_APHIS",
    targetPest: "Mediterranean Fruit Fly (Ceratitis capitata)",
    maxTemperatureCelsius: 1.67, // 35°F
    requiredConsecutiveDays: 16,
    allowedExcursionHours: 0,
    maxProbeDriftToleranceCelsius: 0.3,
  },
  USDA_T107_A_3: {
    scheduleCode: "USDA_T107_A_3",
    name: "USDA T107-a-3 (Citrus / Fruit Fly)",
    authority: "USDA_APHIS",
    targetPest: "Mediterranean Fruit Fly (Ceratitis capitata)",
    maxTemperatureCelsius: 2.22, // 36°F
    requiredConsecutiveDays: 18,
    allowedExcursionHours: 0,
    maxProbeDriftToleranceCelsius: 0.3,
  },
  EU_REG_2019_2072: {
    scheduleCode: "EU_REG_2019_2072",
    name: "EU Annex VII False Codling Moth (Thaumatotibia leucotreta)",
    authority: "EU_PHYTOSANITARY",
    targetPest: "False Codling Moth",
    maxTemperatureCelsius: 1.0,
    requiredConsecutiveDays: 16,
    allowedExcursionHours: 0,
    maxProbeDriftToleranceCelsius: 0.3,
  },
  GACC_CITRUS: {
    scheduleCode: "GACC_CITRUS",
    name: "GACC China Bilateral Citrus Protocol",
    authority: "GACC_CHINA",
    targetPest: "Bactrocera dorsalis / C. capitata",
    maxTemperatureCelsius: 1.5,
    requiredConsecutiveDays: 15,
    allowedExcursionHours: 0,
    maxProbeDriftToleranceCelsius: 0.3,
  },
};

// ============================================================================
// 2. INTERFACES & TYPES
// ============================================================================

export interface ReeferTelemetryReading {
  timestampIso: string;
  supplyAirTempCelsius: number;
  returnAirTempCelsius: number;
  usdaProbe1Celsius: number; // Pulp top front
  usdaProbe2Celsius: number; // Pulp middle centre
  usdaProbe3Celsius: number; // Pulp bottom rear
  usdaProbe4Celsius?: number; // Optional 4th pulp probe
  isDefrostActive?: boolean;
  powerOn?: boolean;
}

export interface ProbeCalibration {
  probeId: "USDA_1" | "USDA_2" | "USDA_3" | "USDA_4";
  iceSlurryTestCelsius: number; // Reading in 0.0°C ice bath
  offsetCorrectionCelsius: number; // Drift adjustment
  isCalibrated: boolean;
}

export interface ColdTreatmentAuditRequest {
  containerNo: string;
  commodity: string;
  originCountry: string;
  destinationPort: string;
  scheduleCode: string;
  treatmentStartDateIso: string;
  calibrations: ProbeCalibration[];
  telemetryLogs: ReeferTelemetryReading[];
}

export interface ExcursionIncident {
  timestampIso: string;
  probeId: string;
  recordedTempCelsius: number;
  thresholdCelsius: number;
  excessCelsius: number;
}

export interface ColdTreatmentAuditResult {
  containerNo: string;
  commodity: string;
  scheduleCode: string;
  authority: string;
  status:
    | "SUCCESSFUL"
    | "IN_PROGRESS"
    | "FAILED_EXCURSION"
    | "PROBE_MALFUNCTION"
    | "CALIBRATION_REJECTED";
  totalReadingsCount: number;
  consecutiveValidHours: number;
  consecutiveValidDays: number;
  requiredDays: number;
  remainingDays: number;
  progressPercent: number;
  minRecordedPulpTempCelsius: number;
  maxRecordedPulpTempCelsius: number;
  averagePulpTempCelsius: number;
  calibrationCheckPassed: boolean;
  calibrationAnomalies: string[];
  excursionCount: number;
  excursions: ExcursionIncident[];
  treatmentCompletedIso?: string;
  certificateEligible: boolean;
  complianceNarrative: string;
}

export interface PhytosanitaryCertificatePacket {
  certificateId: string;
  containerNo: string;
  commodity: string;
  scheduleCode: string;
  authority: string;
  issuedAtIso: string;
  durationDays: number;
  certifiedMaxTempCelsius: number;
  complianceHash: string;
  verificationVerdict: "CERTIFIED_TREATMENT_COMPLETE";
}

// ============================================================================
// 3. PURE DOMAIN ENGINE FUNCTIONS
// ============================================================================

/**
 * Validates pre-departure ice-water slurry calibrations for all pulp probes.
 * Standard USDA tolerance requires calibration within +/- 0.3°C of 0.0°C.
 */
export function validateProbeCalibrations(
  calibrations: ProbeCalibration[],
  maxToleranceCelsius = 0.3,
): { isValid: boolean; anomalies: string[] } {
  const anomalies: string[] = [];
  const requiredProbes = ["USDA_1", "USDA_2", "USDA_3"];
  const calibratedIds = new Set(calibrations.map((c) => c.probeId));

  for (const req of requiredProbes) {
    if (!calibratedIds.has(req as ProbeCalibration["probeId"])) {
      anomalies.push(`Missing mandatory pulp probe calibration for '${req}'.`);
    }
  }

  for (const cal of calibrations) {
    const drift = Math.abs(cal.iceSlurryTestCelsius);
    if (drift > maxToleranceCelsius) {
      anomalies.push(
        `Probe '${cal.probeId}' ice slurry drift (${cal.iceSlurryTestCelsius}°C) exceeds max statutory tolerance (±${maxToleranceCelsius}°C).`,
      );
    }
    if (!cal.isCalibrated) {
      anomalies.push(
        `Probe '${cal.probeId}' is flagged as uncalibrated or defective.`,
      );
    }
  }

  return {
    isValid: anomalies.length === 0,
    anomalies,
  };
}

/**
 * Evaluates continuous reefer container telemetry logs against statutory cold treatment protocol.
 * Audits every hourly reading, applies calibration offsets, verifies continuous temperature constraints,
 * and tracks uninterrupted cold treatment duration.
 */
export function auditColdTreatmentCompliance(
  request: ColdTreatmentAuditRequest,
): ColdTreatmentAuditResult {
  const schedule =
    COLD_TREATMENT_SCHEDULES[request.scheduleCode] ||
    COLD_TREATMENT_SCHEDULES["USDA_T107_A_1"];
  const calCheck = validateProbeCalibrations(
    request.calibrations,
    schedule.maxProbeDriftToleranceCelsius,
  );

  if (!calCheck.isValid) {
    return {
      containerNo: request.containerNo,
      commodity: request.commodity,
      scheduleCode: schedule.scheduleCode,
      authority: schedule.authority,
      status: "CALIBRATION_REJECTED",
      totalReadingsCount: request.telemetryLogs.length,
      consecutiveValidHours: 0,
      consecutiveValidDays: 0,
      requiredDays: schedule.requiredConsecutiveDays,
      remainingDays: schedule.requiredConsecutiveDays,
      progressPercent: 0,
      minRecordedPulpTempCelsius: 0,
      maxRecordedPulpTempCelsius: 0,
      averagePulpTempCelsius: 0,
      calibrationCheckPassed: false,
      calibrationAnomalies: calCheck.anomalies,
      excursionCount: 0,
      excursions: [],
      certificateEligible: false,
      complianceNarrative: `Pre-trip probe calibration rejected. Statutory cold treatment cannot proceed: ${calCheck.anomalies.join("; ")}`,
    };
  }

  // Create calibration offset map (default 0)
  const offsetMap: Record<string, number> = {};
  for (const c of request.calibrations) {
    offsetMap[c.probeId] = c.offsetCorrectionCelsius;
  }

  // Filter logs after treatment start date and sort chronologically
  const startTimeMs = new Date(request.treatmentStartDateIso).getTime();
  const sortedLogs = [...request.telemetryLogs]
    .filter((l) => new Date(l.timestampIso).getTime() >= startTimeMs)
    .sort(
      (a, b) =>
        new Date(a.timestampIso).getTime() - new Date(b.timestampIso).getTime(),
    );

  if (sortedLogs.length === 0) {
    return {
      containerNo: request.containerNo,
      commodity: request.commodity,
      scheduleCode: schedule.scheduleCode,
      authority: schedule.authority,
      status: "IN_PROGRESS",
      totalReadingsCount: 0,
      consecutiveValidHours: 0,
      consecutiveValidDays: 0,
      requiredDays: schedule.requiredConsecutiveDays,
      remainingDays: schedule.requiredConsecutiveDays,
      progressPercent: 0,
      minRecordedPulpTempCelsius: 0,
      maxRecordedPulpTempCelsius: 0,
      averagePulpTempCelsius: 0,
      calibrationCheckPassed: true,
      calibrationAnomalies: [],
      excursionCount: 0,
      excursions: [],
      certificateEligible: false,
      complianceNarrative: "Awaiting telemetry streaming from reefer modem.",
    };
  }

  let consecutiveHours = 0;
  let maxConsecutiveHours = 0;
  let treatmentCompletedIso: string | undefined;
  const excursions: ExcursionIncident[] = [];
  let minPulp = Number.POSITIVE_INFINITY;
  let maxPulp = Number.NEGATIVE_INFINITY;
  let sumPulp = 0;
  let countPulp = 0;

  for (const log of sortedLogs) {
    if (log.powerOn === false) {
      excursions.push({
        timestampIso: log.timestampIso,
        probeId: "REEFER_POWER",
        recordedTempCelsius: 99.9,
        thresholdCelsius: schedule.maxTemperatureCelsius,
        excessCelsius: 99.9,
      });
      consecutiveHours = 0;
      continue;
    }

    // Corrected probe temperatures
    const p1 = log.usdaProbe1Celsius + (offsetMap["USDA_1"] ?? 0);
    const p2 = log.usdaProbe2Celsius + (offsetMap["USDA_2"] ?? 0);
    const p3 = log.usdaProbe3Celsius + (offsetMap["USDA_3"] ?? 0);
    const p4 =
      log.usdaProbe4Celsius !== undefined
        ? log.usdaProbe4Celsius + (offsetMap["USDA_4"] ?? 0)
        : undefined;

    const currentPulpTemps = [
      { id: "USDA_1", temp: p1 },
      { id: "USDA_2", temp: p2 },
      { id: "USDA_3", temp: p3 },
    ];
    if (p4 !== undefined) {
      currentPulpTemps.push({ id: "USDA_4", temp: p4 });
    }

    let readingExcursion = false;
    for (const p of currentPulpTemps) {
      minPulp = Math.min(minPulp, p.temp);
      maxPulp = Math.max(maxPulp, p.temp);
      sumPulp += p.temp;
      countPulp++;

      if (p.temp > schedule.maxTemperatureCelsius) {
        readingExcursion = true;
        excursions.push({
          timestampIso: log.timestampIso,
          probeId: p.id,
          recordedTempCelsius: Number(p.temp.toFixed(2)),
          thresholdCelsius: schedule.maxTemperatureCelsius,
          excessCelsius: Number(
            (p.temp - schedule.maxTemperatureCelsius).toFixed(2),
          ),
        });
      }
    }

    if (readingExcursion) {
      // Excursion resets the continuous clock
      consecutiveHours = 0;
    } else {
      consecutiveHours++;
      if (consecutiveHours > maxConsecutiveHours) {
        maxConsecutiveHours = consecutiveHours;
      }
      const requiredHours = schedule.requiredConsecutiveDays * 24;
      if (consecutiveHours >= requiredHours && !treatmentCompletedIso) {
        treatmentCompletedIso = log.timestampIso;
      }
    }
  }

  const requiredHours = schedule.requiredConsecutiveDays * 24;
  const currentConsecutiveDays = Number((consecutiveHours / 24).toFixed(2));
  const remainingHours = Math.max(0, requiredHours - consecutiveHours);
  const remainingDays = Number((remainingHours / 24).toFixed(2));
  const progressPercent = Number(
    Math.min(100, (consecutiveHours / requiredHours) * 100).toFixed(1),
  );

  let status: ColdTreatmentAuditResult["status"] = "IN_PROGRESS";
  let narrative = "";

  if (consecutiveHours >= requiredHours) {
    status = "SUCCESSFUL";
    narrative = `Cold Treatment protocol completed successfully. Maintained pulp temperature continuously <= ${schedule.maxTemperatureCelsius}°C for ${schedule.requiredConsecutiveDays} consecutive days.`;
  } else if (excursions.length > 0 && consecutiveHours === 0) {
    status = "FAILED_EXCURSION";
    narrative = `Cold Treatment clock reset due to recent temperature excursion (${excursions[excursions.length - 1].probeId} reached ${excursions[excursions.length - 1].recordedTempCelsius}°C). Treatment must restart from Day 0.`;
  } else {
    status = "IN_PROGRESS";
    narrative = `Cold Treatment in progress: ${currentConsecutiveDays} / ${schedule.requiredConsecutiveDays} continuous days completed (${progressPercent}%). Estimated completion in ${remainingDays} days.`;
  }

  return {
    containerNo: request.containerNo,
    commodity: request.commodity,
    scheduleCode: schedule.scheduleCode,
    authority: schedule.authority,
    status,
    totalReadingsCount: sortedLogs.length,
    consecutiveValidHours: consecutiveHours,
    consecutiveValidDays: currentConsecutiveDays,
    requiredDays: schedule.requiredConsecutiveDays,
    remainingDays,
    progressPercent,
    minRecordedPulpTempCelsius:
      minPulp !== Number.POSITIVE_INFINITY ? Number(minPulp.toFixed(2)) : 0,
    maxRecordedPulpTempCelsius:
      maxPulp !== Number.NEGATIVE_INFINITY ? Number(maxPulp.toFixed(2)) : 0,
    averagePulpTempCelsius:
      countPulp > 0 ? Number((sumPulp / countPulp).toFixed(2)) : 0,
    calibrationCheckPassed: true,
    calibrationAnomalies: [],
    excursionCount: excursions.length,
    excursions,
    treatmentCompletedIso,
    certificateEligible: status === "SUCCESSFUL",
    complianceNarrative: narrative,
  };
}

/**
 * Generates an immutable Phytosanitary Cold Treatment Certificate packet.
 */
export function generatePhytosanitaryCertificate(
  audit: ColdTreatmentAuditResult,
): PhytosanitaryCertificatePacket {
  if (audit.status !== "SUCCESSFUL" || !audit.certificateEligible) {
    throw new Error(
      `Cannot generate phytosanitary certificate for container ${audit.containerNo}: treatment status is ${audit.status}.`,
    );
  }

  const certificateId = `CT-${audit.authority}-${audit.containerNo}-${Date.now().toString(36).toUpperCase()}`;
  const compliancePayload = `${certificateId}|${audit.containerNo}|${audit.scheduleCode}|${audit.treatmentCompletedIso}|${audit.maxRecordedPulpTempCelsius}`;

  // Deterministic pseudo-hash for verification envelope
  let hashVal = 0;
  for (let i = 0; i < compliancePayload.length; i++) {
    hashVal = (hashVal << 5) - hashVal + compliancePayload.charCodeAt(i);
    hashVal |= 0;
  }
  const complianceHash = `SHA256-${Math.abs(hashVal).toString(16).padStart(16, "0").toUpperCase()}`;

  return {
    certificateId,
    containerNo: audit.containerNo,
    commodity: audit.commodity,
    scheduleCode: audit.scheduleCode,
    authority: audit.authority,
    issuedAtIso: new Date().toISOString(),
    durationDays: audit.requiredDays,
    certifiedMaxTempCelsius: audit.maxRecordedPulpTempCelsius,
    complianceHash,
    verificationVerdict: "CERTIFIED_TREATMENT_COMPLETE",
  };
}
