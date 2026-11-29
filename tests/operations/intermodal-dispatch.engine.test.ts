/**
 * @file intermodal-dispatch.engine.test.ts
 * @description Unit tests for pure domain Intermodal Dispatch Engine, GLEC carbon emissions,
 * and Rhine Kaub low-water draught adjustments.
 * @module @atlas/tests/operations
 * @see {@link docs/adr/0046-intermodal-rail-and-barge-corridor-dispatch-engine.md}
 */

import { describe, it, expect } from "vitest";
import {
  calculateGlecEmissions,
  calculateLowWaterDraughtPenalty,
  calculateParetoScore,
  evaluateMultimodalRoutes,
} from "../../src/scm/engines/intermodal-dispatch.engine.js";

describe("Intermodal Dispatch Pure Engine (ADR 0046)", () => {
  it("computes GLEC Framework Scope 3 emissions accurately across modes", () => {
    const cargoTonnes = 20.0;
    const distanceKm = 500.0; // 10,000 tonne-km

    // Road: 10,000 * 62.0g = 620,000g = 620.0 kg CO2e
    const roadCo2 = calculateGlecEmissions(cargoTonnes, distanceKm, "ROAD");
    expect(roadCo2).toBe(620.0);

    // Rail: 10,000 * 18.0g = 180,000g = 180.0 kg CO2e (71% reduction)
    const railCo2 = calculateGlecEmissions(cargoTonnes, distanceKm, "RAIL");
    expect(railCo2).toBe(180.0);

    // Barge: 10,000 * 22.0g = 220,000g = 220.0 kg CO2e (64.5% reduction)
    const bargeCo2 = calculateGlecEmissions(
      cargoTonnes,
      distanceKm,
      "INLAND_WATERWAY",
    );
    expect(bargeCo2).toBe(220.0);

    // Handles zero values gracefully
    expect(calculateGlecEmissions(0, 500, "ROAD")).toBe(0.0);
    expect(calculateGlecEmissions(20, 0, "RAIL")).toBe(0.0);
  });

  it("calculates Rhine Kaub low-water draught penalties and KWZ surcharges", () => {
    // Normal water condition (>= 2.5m)
    const normalAudit = calculateLowWaterDraughtPenalty(2.6, 2.5);
    expect(normalAudit.isRestricted).toBe(false);
    expect(normalAudit.payloadCapacityRatio).toBe(1.0);
    expect(normalAudit.kwzSurchargeEurPerTeu).toBe(0.0);

    // Moderate low water (1.8m -> 0.7m deficit)
    const moderateAudit = calculateLowWaterDraughtPenalty(1.8, 2.5);
    expect(moderateAudit.isRestricted).toBe(true);
    expect(moderateAudit.payloadCapacityRatio).toBe(0.7);
    expect(moderateAudit.kwzSurchargeEurPerTeu).toBe(95.0);

    // Severe low water (1.4m -> 1.1m deficit, Kaub Stufe 3)
    const severeAudit = calculateLowWaterDraughtPenalty(1.4, 2.5);
    expect(severeAudit.isRestricted).toBe(true);
    expect(severeAudit.payloadCapacityRatio).toBe(0.5);
    expect(severeAudit.kwzSurchargeEurPerTeu).toBe(185.0);
  });

  it("computes balanced Pareto trade-off scores for decarbonization and velocity", () => {
    const baselineRoad = {
      costEur: 1000.0,
      transitHours: 10.0,
      co2eKg: 600.0,
    };

    // An intermodal rail move with lower cost, slower speed, but much lower carbon
    const railScore = calculateParetoScore(850.0, 14.0, 180.0, baselineRoad);
    expect(railScore).toBeGreaterThan(50.0);
    expect(railScore).toBeLessThanOrEqual(99.0);

    // Extreme baseline cases
    expect(
      calculateParetoScore(0, 0, 0, { costEur: 0, transitHours: 0, co2eKg: 0 }),
    ).toBe(50.0);
  });

  it("evaluates multimodal route alternatives comparing Road vs Rail vs Barge", () => {
    const result = evaluateMultimodalRoutes({
      origin: "Rotterdam ECT Delta",
      destination: "Duisburg Gateway Terminal",
      cargoGrossWeightTonnes: 22.0,
      teuCount: 1,
      waterGaugeReadingMeters: 2.1,
      corridorDistanceKm: 230.0,
    });

    expect(result.options.length).toBe(3);

    const road = result.options.find((o) => o.corridorType === "PURE_ROAD")!;
    const rail = result.options.find(
      (o) => o.corridorType === "RAIL_INTERMODAL",
    )!;
    const barge = result.options.find(
      (o) => o.corridorType === "BARGE_INTERMODAL",
    )!;

    expect(road).toBeDefined();
    expect(rail).toBeDefined();
    expect(barge).toBeDefined();

    // Verify Rail achieves >40% CO2 savings vs Road on short-haul corridor (230km with 75km road drayage)
    expect(rail.co2eSavingsPercentVsRoad).toBeGreaterThan(40.0);
    expect(rail.legs.length).toBe(3); // Pre-drayage, Trunk, On-drayage

    // Verify Barge achieves CO2 savings vs Road
    expect(barge.co2eSavingsPercentVsRoad).toBeGreaterThan(35.0);

    // On long-haul corridor (600km), rail achieves >60% savings
    const longHaul = evaluateMultimodalRoutes({
      origin: "Rotterdam ECT Delta",
      destination: "Basel Dry Port",
      cargoGrossWeightTonnes: 22.0,
      teuCount: 1,
      corridorDistanceKm: 650.0,
    });
    const longRail = longHaul.options.find(
      (o) => o.corridorType === "RAIL_INTERMODAL",
    )!;
    expect(longRail.co2eSavingsPercentVsRoad).toBeGreaterThan(60.0);

    // Recommended option is selected
    expect(result.recommendedOption).toBeDefined();
    expect(["RAIL_INTERMODAL", "BARGE_INTERMODAL"]).toContain(
      result.recommendedOption.corridorType,
    );
  });
});
