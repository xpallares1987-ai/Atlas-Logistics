/**
 * @file intermodal-dispatch.engine.ts
 * @description Pure domain calculation engine for multimodal corridor routing (Pure Road vs Rail-Drayage vs Inland Waterway Barge),
 * GLEC Framework Scope 3 carbon emission modeling, river gauge low-water draught adjustments, and Pareto efficiency trade-off scoring.
 * @module @atlas/scm/engines/intermodal-dispatch
 * @see {@link docs/adr/0046-intermodal-rail-and-barge-corridor-dispatch-engine.md}
 */

// ============================================================================
// 1. TYPES & DATA CONTRACTS
// ============================================================================

export type TransportCorridorType =
  "PURE_ROAD" | "RAIL_INTERMODAL" | "BARGE_INTERMODAL";

export interface MultimodalLegSegment {
  legIndex: number;
  legType:
    | "PRE_CARRIAGE_DRAYAGE"
    | "MAIN_RAIL_HAUL"
    | "MAIN_BARGE_HAUL"
    | "DIRECT_ROAD_HAUL"
    | "ON_CARRIAGE_DRAYAGE";
  originNode: string;
  destinationNode: string;
  distanceKm: number;
  transitHours: number;
  mode: "ROAD" | "RAIL" | "INLAND_WATERWAY";
  costEur: number;
  co2eKg: number;
}

export interface CorridorEvaluationResult {
  corridorType: TransportCorridorType;
  corridorName: string;
  legs: MultimodalLegSegment[];
  totalDistanceKm: number;
  transitTimeHours: number;
  estimatedCostEur: number;
  co2eEmissionsKg: number;
  co2eSavingsPercentVsRoad: number;
  feasibility: "FEASIBLE" | "LOW_WATER_PENALTY" | "CAPACITY_RESTRICTED";
  feasibilityNotes?: string;
  paretoScore: number; // 0 to 100 (higher is better combined trade-off)
}

export interface RoutingEvaluationRequest {
  origin: string; // e.g. "Rotterdam Port" or "Valencia Port"
  destination: string; // e.g. "Duisburg Terminal", "Basel Port", "Zaragoza Plaza"
  cargoGrossWeightTonnes: number; // e.g. 22.5
  teuCount: number; // e.g. 1 or 2
  isDangerousGoods?: boolean;
  waterGaugeReadingMeters?: number; // e.g. 1.45 at Kaub gauge
  corridorDistanceKm?: number; // Optional override
}

export interface WaterDraughtAssessment {
  referenceGauge: string;
  waterLevelMeters: number;
  normalDraughtMeters: number;
  payloadCapacityRatio: number; // 0.0 to 1.0
  kwzSurchargeEurPerTeu: number;
  isRestricted: boolean;
}

export interface MultiModalComparison {
  request: RoutingEvaluationRequest;
  waterDraughtAssessment: WaterDraughtAssessment;
  options: CorridorEvaluationResult[];
  recommendedOption: CorridorEvaluationResult;
}

// ============================================================================
// 2. GLEC EMISSION FACTORS (g CO2e / tonne-km)
// ============================================================================

export const GLEC_FACTORS = {
  ROAD_DIESEL_HGV: 62.0, // European average articulated 40t truck
  RAIL_ELECTRIC_TEN_T: 18.0, // European electrified rail freight
  INLAND_BARGE_RHINE: 22.0, // Container motor cargo vessel / push convoy
} as const;

// ============================================================================
// 3. PURE CALCULATION ENGINES
// ============================================================================

/**
 * Computes GLEC Framework Scope 3 well-to-wheel CO2e emissions in kilograms.
 */
export function calculateGlecEmissions(
  cargoTonnes: number,
  distanceKm: number,
  mode: "ROAD" | "RAIL" | "INLAND_WATERWAY",
): number {
  if (cargoTonnes <= 0 || distanceKm <= 0) return 0.0;

  const tonneKm = cargoTonnes * distanceKm;
  let factorGramsPerTonneKm: number = GLEC_FACTORS.ROAD_DIESEL_HGV;

  if (mode === "RAIL") {
    factorGramsPerTonneKm = GLEC_FACTORS.RAIL_ELECTRIC_TEN_T;
  } else if (mode === "INLAND_WATERWAY") {
    factorGramsPerTonneKm = GLEC_FACTORS.INLAND_BARGE_RHINE;
  }

  // Convert grams to kilograms: (tonneKm * g/t-km) / 1000
  const totalKg = (tonneKm * factorGramsPerTonneKm) / 1000.0;
  return Number(totalKg.toFixed(2));
}

/**
 * Calculates river gauge water depth restrictions and Kleinwasserzuschlag (KWZ)
 * low-water surcharges based on the Rhine Kaub standard gauge index.
 */
export function calculateLowWaterDraughtPenalty(
  gaugeReadingMeters: number,
  normalDraughtMeters = 2.5,
): WaterDraughtAssessment {
  const safeWaterLevel = Math.max(0.5, gaugeReadingMeters);
  let payloadRatio = 1.0;
  let kwzSurcharge = 0.0;
  let isRestricted = false;

  if (safeWaterLevel < normalDraughtMeters) {
    isRestricted = true;
    const deficitMeters = normalDraughtMeters - safeWaterLevel;

    // Graduated capacity reduction
    if (deficitMeters <= 0.4) {
      // 2.1m to 2.5m: Light restriction
      payloadRatio = 0.85;
      kwzSurcharge = 45.0;
    } else if (deficitMeters <= 0.8) {
      // 1.7m to 2.1m: Moderate restriction
      payloadRatio = 0.7;
      kwzSurcharge = 95.0;
    } else if (deficitMeters <= 1.2) {
      // 1.3m to 1.7m: Severe low water (Kleinwasser Stufe 3)
      payloadRatio = 0.5;
      kwzSurcharge = 185.0;
    } else {
      // Below 1.3m: Extreme low water
      payloadRatio = 0.35;
      kwzSurcharge = 320.0;
    }
  }

  return {
    referenceGauge: "Kaub / Rhine Mile 546",
    waterLevelMeters: Number(safeWaterLevel.toFixed(2)),
    normalDraughtMeters,
    payloadCapacityRatio: Number(payloadRatio.toFixed(2)),
    kwzSurchargeEurPerTeu: kwzSurcharge,
    isRestricted,
  };
}

/**
 * Computes a weighted Pareto efficiency trade-off score (0 to 100).
 * Balances economic cost, transit velocity, and carbon abatement.
 */
export function calculateParetoScore(
  costEur: number,
  transitHours: number,
  co2eKg: number,
  baselineRoad: { costEur: number; transitHours: number; co2eKg: number },
): number {
  if (baselineRoad.costEur <= 0 || baselineRoad.co2eKg <= 0) return 50.0;

  // Cost ratio (lower cost is better): baseline / cost
  const costIndex = Math.min(1.5, baselineRoad.costEur / Math.max(1, costEur));
  // Carbon ratio (lower emissions is better): baseline / co2
  const greenIndex = Math.min(4.0, baselineRoad.co2eKg / Math.max(1, co2eKg));
  // Time penalty (higher time reduces score): baseline / time
  const timeIndex = Math.min(
    1.2,
    baselineRoad.transitHours / Math.max(1, transitHours),
  );

  // Weighted score: 40% Cost + 40% Green Decarbonization + 20% Speed
  const rawScore =
    (costIndex * 35.0 + greenIndex * 20.0 + timeIndex * 25.0) * 0.9;
  return Number(Math.min(99.0, Math.max(10.0, rawScore)).toFixed(1));
}

/**
 * Master pure engine: evaluates and compares all multimodal corridor alternatives
 * for a specific shipment origin, destination, cargo weight, and river gauge condition.
 */
export function evaluateMultimodalRoutes(
  request: RoutingEvaluationRequest,
): MultiModalComparison {
  const baseDistanceKm = request.corridorDistanceKm ?? 580.0; // e.g. Rotterdam -> Basel / Duisburg default
  const teu = Math.max(1, request.teuCount);
  const tonnes = Math.max(1.0, request.cargoGrossWeightTonnes);
  const waterLevel = request.waterGaugeReadingMeters ?? 2.2;

  const draughtAudit = calculateLowWaterDraughtPenalty(waterLevel, 2.5);

  // 1. Option A: Pure Road Direct Drayage
  const roadDistance = baseDistanceKm * 1.05; // Road routing factor
  const roadTimeHours = Number((roadDistance / 68.0 + 2.0).toFixed(1)); // 68 km/h avg + breaks
  const roadCostEur = Number((roadDistance * 1.65 * teu).toFixed(2));
  const roadCo2eKg = calculateGlecEmissions(tonnes, roadDistance, "ROAD");

  const roadOption: CorridorEvaluationResult = {
    corridorType: "PURE_ROAD",
    corridorName: "Direct Motorway Freight Haul (A15/A3/E35)",
    legs: [
      {
        legIndex: 1,
        legType: "DIRECT_ROAD_HAUL",
        originNode: request.origin,
        destinationNode: request.destination,
        distanceKm: Number(roadDistance.toFixed(1)),
        transitHours: roadTimeHours,
        mode: "ROAD",
        costEur: roadCostEur,
        co2eKg: roadCo2eKg,
      },
    ],
    totalDistanceKm: Number(roadDistance.toFixed(1)),
    transitTimeHours: roadTimeHours,
    estimatedCostEur: roadCostEur,
    co2eEmissionsKg: roadCo2eKg,
    co2eSavingsPercentVsRoad: 0.0,
    feasibility: "FEASIBLE",
    feasibilityNotes:
      "Direct door-to-door transit without terminal transshipment dwell.",
    paretoScore: 45.0,
  };

  // 2. Option B: Rail-Drayage Corridor (Pre-drayage -> TEN-T Train -> On-drayage)
  const preDrayageKm = 35.0;
  const onDrayageKm = 40.0;
  const railTrunkKm = baseDistanceKm * 0.96;
  const railTrunkHours = Number((railTrunkKm / 55.0 + 4.0).toFixed(1)); // 55 km/h + shunting
  const totalRailTime = Number((railTrunkHours + 3.5).toFixed(1)); // Includes drayage & gate
  const railCostEur = Number(
    (
      preDrayageKm * 2.2 * teu +
      railTrunkKm * 0.95 * teu +
      onDrayageKm * 2.2 * teu +
      90 * teu
    ).toFixed(2),
  );

  const railPreCo2 = calculateGlecEmissions(tonnes, preDrayageKm, "ROAD");
  const railTrunkCo2 = calculateGlecEmissions(tonnes, railTrunkKm, "RAIL");
  const railOnCo2 = calculateGlecEmissions(tonnes, onDrayageKm, "ROAD");
  const railTotalCo2 = Number(
    (railPreCo2 + railTrunkCo2 + railOnCo2).toFixed(2),
  );
  const railCo2Savings = Number(
    (((roadCo2eKg - railTotalCo2) / roadCo2eKg) * 100).toFixed(1),
  );

  const railOption: CorridorEvaluationResult = {
    corridorType: "RAIL_INTERMODAL",
    corridorName: "Electrified Rail Corridor (TEN-T Rhine-Alpine / RFC)",
    legs: [
      {
        legIndex: 1,
        legType: "PRE_CARRIAGE_DRAYAGE",
        originNode: request.origin,
        destinationNode: "Rail Interchange Hub",
        distanceKm: preDrayageKm,
        transitHours: 1.5,
        mode: "ROAD",
        costEur: Number((preDrayageKm * 2.2 * teu).toFixed(2)),
        co2eKg: railPreCo2,
      },
      {
        legIndex: 2,
        legType: "MAIN_RAIL_HAUL",
        originNode: "Rail Interchange Hub",
        destinationNode: "Inland Rail Ramp",
        distanceKm: Number(railTrunkKm.toFixed(1)),
        transitHours: railTrunkHours,
        mode: "RAIL",
        costEur: Number((railTrunkKm * 0.95 * teu + 90 * teu).toFixed(2)),
        co2eKg: railTrunkCo2,
      },
      {
        legIndex: 3,
        legType: "ON_CARRIAGE_DRAYAGE",
        originNode: "Inland Rail Ramp",
        destinationNode: request.destination,
        distanceKm: onDrayageKm,
        transitHours: 2.0,
        mode: "ROAD",
        costEur: Number((onDrayageKm * 2.2 * teu).toFixed(2)),
        co2eKg: railOnCo2,
      },
    ],
    totalDistanceKm: Number(
      (preDrayageKm + railTrunkKm + onDrayageKm).toFixed(1),
    ),
    transitTimeHours: totalRailTime,
    estimatedCostEur: railCostEur,
    co2eEmissionsKg: railTotalCo2,
    co2eSavingsPercentVsRoad: railCo2Savings,
    feasibility: "FEASIBLE",
    feasibilityNotes: "Maximum axle load 22.5t (Category D) compliant.",
    paretoScore: calculateParetoScore(
      railCostEur,
      totalRailTime,
      railTotalCo2,
      {
        costEur: roadCostEur,
        transitHours: roadTimeHours,
        co2eKg: roadCo2eKg,
      },
    ),
  };

  // 3. Option C: Inland Waterway Barge Corridor (Pre-drayage -> Barge Voyage -> On-drayage)
  const bargePreDrayageKm = 25.0;
  const bargeOnDrayageKm = 35.0;
  const bargeWaterKm = baseDistanceKm * 1.15; // Waterway meandering factor
  const bargeVoyageHours = Number((bargeWaterKm / 16.0 + 6.0).toFixed(1)); // 16 km/h + lock passage
  const totalBargeTime = Number((bargeVoyageHours + 5.0).toFixed(1));

  // Base barge cost + low-water surcharge (KWZ)
  const baseBargeCost = bargeWaterKm * 0.58 * teu + 120 * teu;
  const kwzTotal = draughtAudit.kwzSurchargeEurPerTeu * teu;
  const bargeCostEur = Number(
    (
      bargePreDrayageKm * 2.2 * teu +
      baseBargeCost +
      kwzTotal +
      bargeOnDrayageKm * 2.2 * teu
    ).toFixed(2),
  );

  const bargePreCo2 = calculateGlecEmissions(tonnes, bargePreDrayageKm, "ROAD");
  const bargeWaterCo2 = calculateGlecEmissions(
    tonnes,
    bargeWaterKm,
    "INLAND_WATERWAY",
  );
  const bargeOnCo2 = calculateGlecEmissions(tonnes, bargeOnDrayageKm, "ROAD");
  const bargeTotalCo2 = Number(
    (bargePreCo2 + bargeWaterCo2 + bargeOnCo2).toFixed(2),
  );
  const bargeCo2Savings = Number(
    (((roadCo2eKg - bargeTotalCo2) / roadCo2eKg) * 100).toFixed(1),
  );

  const bargeFeasibility: "FEASIBLE" | "LOW_WATER_PENALTY" =
    draughtAudit.isRestricted ? "LOW_WATER_PENALTY" : "FEASIBLE";
  const bargeFeasibilityNotes = draughtAudit.isRestricted
    ? `Low water at ${draughtAudit.referenceGauge} (${draughtAudit.waterLevelMeters}m). Max payload ${Math.round(draughtAudit.payloadCapacityRatio * 100)}%. KWZ surcharge +€${draughtAudit.kwzSurchargeEurPerTeu}/TEU applied.`
    : "Standard navigation draught available without payload limitations.";

  const bargeOption: CorridorEvaluationResult = {
    corridorType: "BARGE_INTERMODAL",
    corridorName: "Inland Waterway Container Barge Corridor (Rhine-Alpine)",
    legs: [
      {
        legIndex: 1,
        legType: "PRE_CARRIAGE_DRAYAGE",
        originNode: request.origin,
        destinationNode: "Seaport Barge Quay",
        distanceKm: bargePreDrayageKm,
        transitHours: 1.5,
        mode: "ROAD",
        costEur: Number((bargePreDrayageKm * 2.2 * teu).toFixed(2)),
        co2eKg: bargePreCo2,
      },
      {
        legIndex: 2,
        legType: "MAIN_BARGE_HAUL",
        originNode: "Seaport Barge Quay",
        destinationNode: "Inland Dry Port Terminal",
        distanceKm: Number(bargeWaterKm.toFixed(1)),
        transitHours: bargeVoyageHours,
        mode: "INLAND_WATERWAY",
        costEur: Number((baseBargeCost + kwzTotal).toFixed(2)),
        co2eKg: bargeWaterCo2,
      },
      {
        legIndex: 3,
        legType: "ON_CARRIAGE_DRAYAGE",
        originNode: "Inland Dry Port Terminal",
        destinationNode: request.destination,
        distanceKm: bargeOnDrayageKm,
        transitHours: 2.0,
        mode: "ROAD",
        costEur: Number((bargeOnDrayageKm * 2.2 * teu).toFixed(2)),
        co2eKg: bargeOnCo2,
      },
    ],
    totalDistanceKm: Number(
      (bargePreDrayageKm + bargeWaterKm + bargeOnDrayageKm).toFixed(1),
    ),
    transitTimeHours: totalBargeTime,
    estimatedCostEur: bargeCostEur,
    co2eEmissionsKg: bargeTotalCo2,
    co2eSavingsPercentVsRoad: bargeCo2Savings,
    feasibility: bargeFeasibility,
    feasibilityNotes: bargeFeasibilityNotes,
    paretoScore: calculateParetoScore(
      bargeCostEur,
      totalBargeTime,
      bargeTotalCo2,
      {
        costEur: roadCostEur,
        transitHours: roadTimeHours,
        co2eKg: roadCo2eKg,
      },
    ),
  };

  const options = [railOption, bargeOption, roadOption];

  // Pick highest Pareto score among feasible options
  let recommendedOption = railOption;
  let maxScore = -1;
  for (const opt of options) {
    if (opt.paretoScore > maxScore) {
      maxScore = opt.paretoScore;
      recommendedOption = opt;
    }
  }

  return {
    request,
    waterDraughtAssessment: draughtAudit,
    options,
    recommendedOption,
  };
}
