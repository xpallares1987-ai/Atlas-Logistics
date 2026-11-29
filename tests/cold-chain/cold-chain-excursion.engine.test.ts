import { describe, it, expect } from "vitest";
import {
  ColdChainExcursionEngine,
  CANONICAL_THERMAL_PROFILES,
  DataloggerReading,
} from "../../src/scm/engines/cold-chain-excursion.engine.js";

describe("ColdChainExcursionEngine (Pure SCM Engine)", () => {
  it("should calculate Arrhenius MKT for compliant +2°C to +8°C series", () => {
    // Standard 5°C readings with slight fluctuations
    const temps = [4.8, 5.0, 5.2, 5.1, 4.9, 5.3, 5.0];
    const { mktCelsius, mktKelvin } =
      ColdChainExcursionEngine.calculateArrheniusMkt(temps);

    expect(mktCelsius).toBeGreaterThanOrEqual(4.9);
    expect(mktCelsius).toBeLessThanOrEqual(5.3);
    expect(mktKelvin).toBeCloseTo(mktCelsius + 273.15, 1);
  });

  it("should weight higher temperatures more heavily in MKT calculation (Arrhenius non-linearity)", () => {
    // 5 constant 5°C readings vs 4 5°C readings and one 15°C spike
    const baseline = [5.0, 5.0, 5.0, 5.0, 5.0];
    const withSpike = [5.0, 5.0, 5.0, 5.0, 15.0];

    const arithmeticMean = (5 + 5 + 5 + 5 + 15) / 5; // 7.0°C
    const mkt = ColdChainExcursionEngine.calculateArrheniusMkt(withSpike);

    // MKT is exponential with temperature, so MKT > arithmetic mean
    expect(mkt.mktCelsius).toBeGreaterThan(arithmeticMean);
  });

  it("should evaluate a 100% compliant datalogger series without excursion", () => {
    const readings: DataloggerReading[] = [
      { celsius: 4.5, recordedAt: "2026-11-29T10:00:00Z" },
      { celsius: 5.0, recordedAt: "2026-11-29T10:15:00Z" },
      { celsius: 5.2, recordedAt: "2026-11-29T10:30:00Z" },
      { celsius: 4.9, recordedAt: "2026-11-29T10:45:00Z" },
    ];

    const result = ColdChainExcursionEngine.evaluateDataloggerSeries(
      "PHARMA_COLD_2_8",
      readings,
      15,
    );

    expect(result.isCompliant).toBe(true);
    expect(result.excursionStatus).toBe("COMPLIANT");
    expect(result.gdpVerdict).toBe("RELEASED_FOR_DISTRIBUTION");
    expect(result.cumulativeExcursionMinutes).toBe(0);
    expect(result.claimRecommended).toBe(false);
  });

  it("should classify minor short excursion within safety tolerances", () => {
    const readings: DataloggerReading[] = [
      { celsius: 5.0, recordedAt: "2026-11-29T10:00:00Z" },
      { celsius: 8.5, recordedAt: "2026-11-29T10:15:00Z" }, // +0.5°C breach
      { celsius: 5.0, recordedAt: "2026-11-29T10:30:00Z" },
    ];

    const result = ColdChainExcursionEngine.evaluateDataloggerSeries(
      "PHARMA_COLD_2_8",
      readings,
      15,
    );

    expect(result.excursionStatus).toBe("MINOR_EXCURSION");
    expect(result.gdpVerdict).toBe("RELEASED_FOR_DISTRIBUTION");
    expect(result.cumulativeExcursionMinutes).toBe(15);
    expect(result.maxBreachDelta).toBe(0.5);
    expect(result.claimRecommended).toBe(false);
  });

  it("should trigger CRITICAL_EXCURSION and REJECTED_DISPOSAL when temperature reaches extreme breach", () => {
    const readings: DataloggerReading[] = [
      { celsius: 5.0, recordedAt: "2026-11-29T10:00:00Z" },
      { celsius: 16.5, recordedAt: "2026-11-29T10:15:00Z" }, // +8.5°C breach above 8.0°C limit
      { celsius: 18.0, recordedAt: "2026-11-29T10:30:00Z" },
      { celsius: 19.5, recordedAt: "2026-11-29T10:45:00Z" },
    ];

    const result = ColdChainExcursionEngine.evaluateDataloggerSeries(
      "PHARMA_COLD_2_8",
      readings,
      15,
    );

    expect(result.isCompliant).toBe(false);
    expect(result.excursionStatus).toBe("CRITICAL_EXCURSION");
    expect(result.gdpVerdict).toBe("REJECTED_DISPOSAL");
    expect(result.claimRecommended).toBe(true);
    expect(result.maxBreachDelta).toBe(11.5); // 19.5 - 8.0
  });

  it("should generate automated cargo insurance claim dossier upon critical excursion", () => {
    const readings: DataloggerReading[] = [
      { celsius: 18.0, recordedAt: "2026-11-29T10:00:00Z" },
      { celsius: 21.0, recordedAt: "2026-11-29T10:15:00Z" },
      { celsius: 22.5, recordedAt: "2026-11-29T10:30:00Z" },
    ];

    const excursion = ColdChainExcursionEngine.evaluateDataloggerSeries(
      "PHARMA_COLD_2_8",
      readings,
      15,
    );

    const claimDossier = ColdChainExcursionEngine.evaluateCargoClaim({
      shipmentId: "sh_demo_01",
      trackingNumber: "CC-2026-9901",
      batchNumber: "BATCH-VAX-2026-08A",
      productDescription: "mRNA Vaccines 50,000 Doses",
      carrierName: "Lufthansa Cargo AG",
      transportMode: "AIR",
      transportDocNumber: "020-91827364",
      grossWeightKg: 450,
      commercialValueEur: 250000,
      deductibleEur: 1000,
      excursion,
    });

    expect(claimDossier.shouldFileClaim).toBe(true);
    expect(claimDossier.governingConvention).toBe("MONTREAL_1999");
    expect(claimDossier.statutorySdrPerKg).toBe(22.0);
    // 450 kg * 22 SDR/kg * 1.25 EUR/SDR = 12,375 EUR
    expect(claimDossier.statutoryLimitEur).toBe(12375);
    // 100% depreciation on rejected disposal = 250,000 EUR
    expect(claimDossier.claimedAmountEur).toBe(250000);
    expect(claimDossier.insurancePayoutAmountEur).toBe(249000); // 250,000 - 1,000 deductible
    expect(claimDossier.surveyorDossier.assessedDepreciationPct).toBe(100);
    expect(claimDossier.incidentType).toBe("TEMPERATURE_EXCURSION");
  });

  it("should not file cargo claim if excursion was compliant", () => {
    const readings: DataloggerReading[] = [
      { celsius: 5.0, recordedAt: "2026-11-29T10:00:00Z" },
      { celsius: 5.1, recordedAt: "2026-11-29T10:15:00Z" },
    ];

    const excursion = ColdChainExcursionEngine.evaluateDataloggerSeries(
      "PHARMA_COLD_2_8",
      readings,
      15,
    );
    const claimDossier = ColdChainExcursionEngine.evaluateCargoClaim({
      shipmentId: "sh_demo_01",
      trackingNumber: "CC-2026-9901",
      batchNumber: "BATCH-VAX-2026-08A",
      productDescription: "mRNA Vaccines",
      carrierName: "Air France Cargo",
      transportMode: "AIR",
      transportDocNumber: "057-12345675",
      grossWeightKg: 100,
      commercialValueEur: 50000,
      excursion,
    });

    expect(claimDossier.shouldFileClaim).toBe(false);
    expect(claimDossier.claimedAmountEur).toBe(0);
  });
});
