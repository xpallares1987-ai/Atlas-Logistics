/**
 * @file cold-chain-excursion.engine.ts
 * @description Pure calculation engine for Cold Chain IoT Telemetry, Arrhenius Mean Kinetic Temperature (MKT), GDP stability compliance, and automated insurance claim evaluation.
 * @module @atlas/scm/engines/cold-chain-excursion
 * @see {@link docs/adr/0049-cold-chain-telemetry-iot-and-temperature-excursion-auto-claims-engine.md}
 */

// ============================================================================
// 1. DOMAIN INTERFACES & PROFILE LIMITS
// ============================================================================

export type ColdChainProfileCode =
  | "ULTRA_COLD_MINUS_80"
  | "FROZEN_MINUS_20"
  | "PHARMA_COLD_2_8"
  | "CONTROLLED_ROOM_15_25"
  | "FRESH_PERISHABLE_0_4";

export interface ProfileThermalLimits {
  code: ColdChainProfileCode;
  minTempCelsius: number;
  maxTempCelsius: number;
  targetTempCelsius: number;
  allowedExcursionMinutes: number;
  criticalBreachDelta: number; // e.g. breach > this threshold triggers critical failure immediately
}

export const CANONICAL_THERMAL_PROFILES: Record<
  ColdChainProfileCode,
  ProfileThermalLimits
> = {
  ULTRA_COLD_MINUS_80: {
    code: "ULTRA_COLD_MINUS_80",
    minTempCelsius: -85.0,
    maxTempCelsius: -65.0,
    targetTempCelsius: -75.0,
    allowedExcursionMinutes: 60,
    criticalBreachDelta: 15.0,
  },
  FROZEN_MINUS_20: {
    code: "FROZEN_MINUS_20",
    minTempCelsius: -25.0,
    maxTempCelsius: -15.0,
    targetTempCelsius: -20.0,
    allowedExcursionMinutes: 90,
    criticalBreachDelta: 5.0,
  },
  PHARMA_COLD_2_8: {
    code: "PHARMA_COLD_2_8",
    minTempCelsius: 2.0,
    maxTempCelsius: 8.0,
    targetTempCelsius: 5.0,
    allowedExcursionMinutes: 120,
    criticalBreachDelta: 4.0,
  },
  CONTROLLED_ROOM_15_25: {
    code: "CONTROLLED_ROOM_15_25",
    minTempCelsius: 15.0,
    maxTempCelsius: 25.0,
    targetTempCelsius: 20.0,
    allowedExcursionMinutes: 180,
    criticalBreachDelta: 5.0,
  },
  FRESH_PERISHABLE_0_4: {
    code: "FRESH_PERISHABLE_0_4",
    minTempCelsius: 0.0,
    maxTempCelsius: 4.0,
    targetTempCelsius: 2.0,
    allowedExcursionMinutes: 120,
    criticalBreachDelta: 3.0,
  },
};

export interface DataloggerReading {
  celsius: number;
  recordedAt: string; // ISO 8601
  ambientCelsius?: number;
  relativeHumidityPct?: number;
}

export interface ExcursionAnalysisResult {
  profileCode: ColdChainProfileCode;
  sampleCount: number;
  mktCelsius: number;
  mktKelvin: number;
  minTempCelsius: number;
  maxTempCelsius: number;
  avgTempCelsius: number;
  cumulativeExcursionMinutes: number;
  maxBreachDelta: number;
  isCompliant: boolean;
  excursionStatus: "COMPLIANT" | "MINOR_EXCURSION" | "CRITICAL_EXCURSION";
  gdpVerdict:
    | "RELEASED_FOR_DISTRIBUTION"
    | "QUARANTINE_INVESTIGATION"
    | "REJECTED_DISPOSAL";
  auditNotes: string;
  claimRecommended: boolean;
}

export interface ClaimEvaluationInput {
  shipmentId: string;
  trackingNumber: string;
  batchNumber: string;
  productDescription: string;
  carrierName: string;
  transportMode: "OCEAN" | "AIR" | "ROAD" | "RAIL" | "MULTIMODAL";
  transportDocNumber: string; // B/L, AWB, CMR
  grossWeightKg: number;
  commercialValueEur: number;
  deductibleEur?: number;
  excursion: ExcursionAnalysisResult;
}

export interface AutoClaimDossier {
  shouldFileClaim: boolean;
  claimNumber: string;
  governingConvention: "MONTREAL_1999" | "HAGUE_VISBY" | "CMR" | "CIM_COTIF";
  statutorySdrPerKg: number;
  statutoryLimitEur: number;
  claimedAmountEur: number;
  insurancePayoutAmountEur: number;
  incidentType: "TEMPERATURE_EXCURSION";
  incidentDescription: string;
  surveyorDossier: {
    surveyorName: string;
    reportNumber: string;
    inspectionDate: string;
    assessedDepreciationPct: number;
    causeOfLoss: string;
    thermalMetrics: {
      mktCelsius: number;
      maxTempCelsius: number;
      minTempCelsius: number;
      cumulativeExcursionMinutes: number;
      gdpVerdict: string;
    };
  };
}

// ============================================================================
// 2. ARRHENIUS MKT & EXCURSION CALCULATION ENGINE
// ============================================================================

export class ColdChainExcursionEngine {
  public static readonly DELTA_H_ACTIVATION = 83144.72; // J/mol (USP <1079> standard)
  public static readonly GAS_CONSTANT_R = 8.314472; // J/(mol·K)
  public static readonly KELVIN_OFFSET = 273.15;
  public static readonly SDR_EUR_RATE = 1.25; // 1 SDR approx 1.25 EUR

  /**
   * Computes Mean Kinetic Temperature (MKT) using Arrhenius kinetics.
   */
  public static calculateArrheniusMkt(
    temperaturesCelsius: number[],
    activationEnergy: number = this.DELTA_H_ACTIVATION,
  ): { mktCelsius: number; mktKelvin: number } {
    if (!temperaturesCelsius || temperaturesCelsius.length === 0) {
      return { mktCelsius: 0, mktKelvin: 0 };
    }

    const n = temperaturesCelsius.length;
    const deltaHOverR = activationEnergy / this.GAS_CONSTANT_R;

    let sumExp = 0;
    for (const tempC of temperaturesCelsius) {
      const tempK = tempC + this.KELVIN_OFFSET;
      // Safeguard against absolute zero or below
      const safeTempK = Math.max(tempK, 1.0);
      sumExp += Math.exp(-deltaHOverR / safeTempK);
    }

    const meanExp = sumExp / n;
    const mktKelvin = deltaHOverR / -Math.log(meanExp);
    const mktCelsius = Number((mktKelvin - this.KELVIN_OFFSET).toFixed(2));

    return {
      mktCelsius,
      mktKelvin: Number(mktKelvin.toFixed(2)),
    };
  }

  /**
   * Evaluates a time series of datalogger readings against thermal profile limits.
   */
  public static evaluateDataloggerSeries(
    profileCode: ColdChainProfileCode,
    readings: DataloggerReading[],
    intervalMinutes: number = 15,
  ): ExcursionAnalysisResult {
    const limits =
      CANONICAL_THERMAL_PROFILES[profileCode] ||
      CANONICAL_THERMAL_PROFILES.PHARMA_COLD_2_8;

    if (!readings || readings.length === 0) {
      return {
        profileCode,
        sampleCount: 0,
        mktCelsius: limits.targetTempCelsius,
        mktKelvin: Number(
          (limits.targetTempCelsius + this.KELVIN_OFFSET).toFixed(2),
        ),
        minTempCelsius: limits.targetTempCelsius,
        maxTempCelsius: limits.targetTempCelsius,
        avgTempCelsius: limits.targetTempCelsius,
        cumulativeExcursionMinutes: 0,
        maxBreachDelta: 0,
        isCompliant: true,
        excursionStatus: "COMPLIANT",
        gdpVerdict: "RELEASED_FOR_DISTRIBUTION",
        auditNotes:
          "No temperature telemetry points recorded. Baseline profile applied.",
        claimRecommended: false,
      };
    }

    const temps = readings.map((r) => r.celsius);
    const { mktCelsius, mktKelvin } = this.calculateArrheniusMkt(temps);

    const minTempCelsius = Number(Math.min(...temps).toFixed(2));
    const maxTempCelsius = Number(Math.max(...temps).toFixed(2));
    const avgTempCelsius = Number(
      (temps.reduce((a, b) => a + b, 0) / temps.length).toFixed(2),
    );

    let cumulativeExcursionMinutes = 0;
    let maxBreachDelta = 0;

    for (const t of temps) {
      const isBelow = t < limits.minTempCelsius;
      const isAbove = t > limits.maxTempCelsius;

      if (isBelow || isAbove) {
        cumulativeExcursionMinutes += intervalMinutes;
        const breach = isBelow
          ? limits.minTempCelsius - t
          : t - limits.maxTempCelsius;
        if (breach > maxBreachDelta) {
          maxBreachDelta = breach;
        }
      }
    }

    maxBreachDelta = Number(maxBreachDelta.toFixed(2));

    // Determine status & GDP release verdict
    let excursionStatus:
      "COMPLIANT" | "MINOR_EXCURSION" | "CRITICAL_EXCURSION" = "COMPLIANT";
    let gdpVerdict:
      | "RELEASED_FOR_DISTRIBUTION"
      | "QUARANTINE_INVESTIGATION"
      | "REJECTED_DISPOSAL" = "RELEASED_FOR_DISTRIBUTION";
    let auditNotes = "";
    let claimRecommended = false;

    if (cumulativeExcursionMinutes === 0) {
      excursionStatus = "COMPLIANT";
      gdpVerdict = "RELEASED_FOR_DISTRIBUTION";
      auditNotes = `Cadena de frío 100% compliant. MKT ${mktCelsius}°C within permitted range [${limits.minTempCelsius}°C, ${limits.maxTempCelsius}°C].`;
    } else if (
      cumulativeExcursionMinutes <= limits.allowedExcursionMinutes &&
      maxBreachDelta <= 1.5 &&
      mktCelsius >= limits.minTempCelsius &&
      mktCelsius <= limits.maxTempCelsius
    ) {
      excursionStatus = "MINOR_EXCURSION";
      gdpVerdict = "RELEASED_FOR_DISTRIBUTION";
      auditNotes = `Minor thermal excursion (${cumulativeExcursionMinutes} min, peak breach +${maxBreachDelta}°C). Overall MKT ${mktCelsius}°C remains compliant.`;
    } else {
      excursionStatus = "CRITICAL_EXCURSION";
      const isFatalBreach =
        maxBreachDelta >= limits.criticalBreachDelta ||
        cumulativeExcursionMinutes > limits.allowedExcursionMinutes * 2;

      gdpVerdict = isFatalBreach
        ? "REJECTED_DISPOSAL"
        : "QUARANTINE_INVESTIGATION";
      claimRecommended = true;
      auditNotes = `Critical thermal excursion: ${cumulativeExcursionMinutes} min out of range (max breach: +${maxBreachDelta}°C, MKT: ${mktCelsius}°C). GDP Quarantine/Disposal mandatory.`;
    }

    return {
      profileCode,
      sampleCount: temps.length,
      mktCelsius,
      mktKelvin,
      minTempCelsius,
      maxTempCelsius,
      avgTempCelsius,
      cumulativeExcursionMinutes,
      maxBreachDelta,
      isCompliant: excursionStatus === "COMPLIANT",
      excursionStatus,
      gdpVerdict,
      auditNotes,
      claimRecommended,
    };
  }

  /**
   * Generates automated cargo insurance claim dossier upon critical excursion.
   */
  public static evaluateCargoClaim(
    input: ClaimEvaluationInput,
  ): AutoClaimDossier {
    const isCritical =
      input.excursion.claimRecommended ||
      input.excursion.excursionStatus === "CRITICAL_EXCURSION";

    if (!isCritical) {
      return {
        shouldFileClaim: false,
        claimNumber: "",
        governingConvention: "MONTREAL_1999",
        statutorySdrPerKg: 0,
        statutoryLimitEur: 0,
        claimedAmountEur: 0,
        insurancePayoutAmountEur: 0,
        incidentType: "TEMPERATURE_EXCURSION",
        incidentDescription:
          "No critical excursion detected. Shipment compliant or within minor tolerances.",
        surveyorDossier: {
          surveyorName: "",
          reportNumber: "",
          inspectionDate: new Date().toISOString(),
          assessedDepreciationPct: 0,
          causeOfLoss: "N/A",
          thermalMetrics: {
            mktCelsius: input.excursion.mktCelsius,
            maxTempCelsius: input.excursion.maxTempCelsius,
            minTempCelsius: input.excursion.minTempCelsius,
            cumulativeExcursionMinutes:
              input.excursion.cumulativeExcursionMinutes,
            gdpVerdict: input.excursion.gdpVerdict,
          },
        },
      };
    }

    // Determine governing convention & statutory SDR limit
    let convention: "MONTREAL_1999" | "HAGUE_VISBY" | "CMR" | "CIM_COTIF" =
      "MONTREAL_1999";
    let statutorySdrPerKg = 22.0; // Montreal default for Air

    switch (input.transportMode) {
      case "AIR":
        convention = "MONTREAL_1999";
        statutorySdrPerKg = 22.0; // 22 SDR/kg (MC99 2019 rev)
        break;
      case "OCEAN":
        convention = "HAGUE_VISBY";
        statutorySdrPerKg = 2.0; // 2 SDR/kg or 666.67 SDR/pkg
        break;
      case "ROAD":
        convention = "CMR";
        statutorySdrPerKg = 8.33; // 8.33 SDR/kg
        break;
      case "RAIL":
        convention = "CIM_COTIF";
        statutorySdrPerKg = 17.0; // 17 SDR/kg
        break;
      case "MULTIMODAL":
      default:
        convention = "CMR";
        statutorySdrPerKg = 8.33;
        break;
    }

    const statutoryLimitEur = Number(
      (input.grossWeightKg * statutorySdrPerKg * this.SDR_EUR_RATE).toFixed(2),
    );
    const depreciationPct =
      input.excursion.gdpVerdict === "REJECTED_DISPOSAL" ? 100 : 65;
    const claimedAmountEur = Number(
      ((input.commercialValueEur * depreciationPct) / 100).toFixed(2),
    );
    const deductibleEur = input.deductibleEur ?? 500;
    const insurancePayoutAmountEur = Number(
      Math.max(0, claimedAmountEur - deductibleEur).toFixed(2),
    );

    const claimNumber = `CLM-${new Date().getFullYear()}-${Math.floor(10000 + Math.random() * 90000)}`;

    return {
      shouldFileClaim: true,
      claimNumber,
      governingConvention: convention,
      statutorySdrPerKg,
      statutoryLimitEur,
      claimedAmountEur,
      insurancePayoutAmountEur,
      incidentType: "TEMPERATURE_EXCURSION",
      incidentDescription: `Critical thermal excursion breach under ${input.excursion.profileCode}. Recorded MKT ${input.excursion.mktCelsius}°C, cumulative excursion time ${input.excursion.cumulativeExcursionMinutes} min (peak breach +${input.excursion.maxBreachDelta}°C). Batch ${input.batchNumber} classified as ${input.excursion.gdpVerdict}.`,
      surveyorDossier: {
        surveyorName: "Atlas Autonomous Survey & Telemetry Auditor",
        reportNumber: `SURV-CC-${Date.now()}`,
        inspectionDate: new Date().toISOString(),
        assessedDepreciationPct: depreciationPct,
        causeOfLoss: `Thermal excursion beyond GDP envelope. MKT ${input.excursion.mktCelsius}°C vs profile target. Product ruined by excessive thermal kinetics.`,
        thermalMetrics: {
          mktCelsius: input.excursion.mktCelsius,
          maxTempCelsius: input.excursion.maxTempCelsius,
          minTempCelsius: input.excursion.minTempCelsius,
          cumulativeExcursionMinutes:
            input.excursion.cumulativeExcursionMinutes,
          gdpVerdict: input.excursion.gdpVerdict,
        },
      },
    };
  }
}
