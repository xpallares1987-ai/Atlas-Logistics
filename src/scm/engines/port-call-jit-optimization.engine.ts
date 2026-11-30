/**
 * @file port-call-jit-optimization.engine.ts
 * @description Autonomous Port Call Optimization & Just-In-Time (JIT) Vessel Arrival Engine
 * conforming to DCSA Port Call 2.0 standards and IMO Resolution MEPC.323(74).
 * Calculates cubic bunker propulsion fuel curves, optimal slow steaming speed, anchorage idling
 * elimination, and CO2 / EU ETS carbon savings.
 * @module @atlas/scm/engines/port-call-jit-optimization
 * @see {@link docs/adr/0062-autonomous-port-call-optimization-and-jit-vessel-arrival-engine.md}
 */

// ============================================================================
// 1. CONSTANTS & BENCHMARKS
// ============================================================================

/**
 * Fuel emission factor according to IMO GHG studies & EU MRV:
 * 1 metric ton of VLSFO generates 3.114 metric tons of CO2.
 */
export const CO2_FACTOR_VLSFO = 3.114;

/**
 * Default EU ETS carbon allowance price per ton of CO2 (in EUR / USD equivalent benchmark).
 */
export const DEFAULT_EU_ETS_CARBON_PRICE_EUR = 85.0;

/**
 * Default auxiliary boiler / generator consumption while waiting at anchorage (MT / day).
 */
export const DEFAULT_ANCHORAGE_IDLE_FUEL_MT_PER_DAY = 3.5;

/**
 * Default VLSFO bunker fuel price ($ / MT).
 */
export const DEFAULT_BUNKER_PRICE_USD_PER_MT = 620.0;

/**
 * DCSA Port Call 2.0 nautical milestone definitions in logical sequence.
 */
export const DCSA_PORT_CALL_MILESTONES = [
  "PBP", // Pilot Boarding Place
  "PBG", // Passage of Breakwater / Harbor Entrance
  "BERTH", // Berth Arrival / All Fast
  "START_OPS", // Cargo Operations Commenced
  "END_OPS", // Cargo Operations Completed
  "UNBERTH", // Departure / Lines Cast Off
] as const;

export type DcsalMilestoneType = (typeof DCSA_PORT_CALL_MILESTONES)[number];

export type DcsaTimestampType = "ETA" | "RTA" | "ATA" | "ETD" | "RTD" | "ATD";

// ============================================================================
// 2. INTERFACES & TYPES
// ============================================================================

export interface VesselVoyageProfile {
  vesselId: string;
  vesselName: string;
  vesselImo: string;
  distanceToPbpNm: number; // Nautical Miles remaining to Pilot Boarding Place
  designSpeedKnots: number; // Nominal sea service speed (e.g., 18.5 knots)
  minimumSafeSpeedKnots: number; // Engine minimum continuous maneuvering speed (e.g., 10.0 knots)
  maximumSpeedKnots: number; // Maximum engine speed (e.g., 21.0 knots)
  designFuelRateMtPerDay: number; // Daily fuel consumption at design speed (e.g., 45.0 MT/day)
  fuelPricePerMtUsd?: number; // Bunker cost per MT (defaults to 620 USD)
  euEtsCarbonPriceEur?: number; // EU ETS allowance price (defaults to 85 EUR)
}

export interface TerminalBerthWindow {
  portUnlocode: string; // e.g., "NLRTM", "ESBCN", "SGSIN"
  terminalCode: string; // e.g., "ECT", "APM_TERMINALS", "PSA"
  berthCode: string; // e.g., "BERTH_04"
  requestedBerthTimeIso: string; // RTA Berth: when berth and cranes are guaranteed ready
  pbpToBerthTransitHours?: number; // Transit hours from Pilot Boarding Place to Berth (default: 2.0h)
}

export interface PortCallMilestoneEvent {
  milestone: DcsalMilestoneType;
  timestampType: DcsaTimestampType;
  eventTimeIso: string;
  stationOrPort: string;
  comment?: string;
}

export interface JitOptimizationResult {
  vesselId: string;
  departureTimeIso: string;
  currentPlannedSpeedKnots: number;
  currentPlannedVoyageHours: number;
  currentEstimatedPbpArrivalIso: string;
  currentEstimatedBerthArrivalIso: string;
  berthReadyTimeIso: string;
  anchorageWaitHours: number;

  // JIT Optimized Profile
  jitRecommendedSpeedKnots: number;
  jitRecommendedVoyageHours: number;
  jitRecommendedPbpArrivalIso: string;
  jitRecommendedBerthArrivalIso: string;
  speedReductionKnots: number;
  speedReductionPercent: number;

  // Fuel & Environmental Savings
  unoptimizedVoyageFuelMt: number;
  unoptimizedAnchorageFuelMt: number;
  totalUnoptimizedFuelMt: number;

  jitVoyageFuelMt: number;
  totalJitFuelMt: number;
  fuelSavedMt: number;
  fuelSavedPercent: number;

  monetaryFuelSavingsUsd: number;
  co2ReductionMetricTons: number;
  euEtsSurrenderSavingsEur: number;
  totalFinancialBenefitUsd: number;

  status:
    | "JIT_FEASIBLE"
    | "ALREADY_OPTIMIZED"
    | "BELOW_MINIMUM_SPEED"
    | "CANNOT_ARRIVE_IN_TIME";
  recommendationNarrative: string;
}

// ============================================================================
// 3. PURE DOMAIN CALCULUS FUNCTIONS
// ============================================================================

/**
 * Calculates vessel daily fuel consumption (MT/day) using the Admiralty cubic propulsion law:
 * F_actual = F_design * (V_actual / V_design)^3
 *
 * @param actualSpeedKnots Actual vessel steaming speed in knots
 * @param designSpeedKnots Design vessel speed in knots
 * @param designFuelRateMtPerDay Daily fuel burn rate at design speed in MT/day
 * @returns Daily fuel consumption in Metric Tons per day
 */
export function calculateDailyFuelConsumption(
  actualSpeedKnots: number,
  designSpeedKnots: number,
  designFuelRateMtPerDay: number,
): number {
  if (actualSpeedKnots <= 0 || designSpeedKnots <= 0) {
    return 0;
  }
  const speedRatio = actualSpeedKnots / designSpeedKnots;
  const cubicRatio = Math.pow(speedRatio, 3);
  return Number((designFuelRateMtPerDay * cubicRatio).toFixed(3));
}

/**
 * Calculates total fuel consumed over a voyage leg given distance and speed:
 * Hours = Distance / Speed
 * Total Fuel = (Hours / 24) * Daily Fuel Rate
 *
 * @param distanceNm Distance in Nautical Miles
 * @param speedKnots Speed in knots
 * @param designSpeedKnots Design speed in knots
 * @param designFuelRateMtPerDay Design fuel rate in MT/day
 * @returns Total voyage fuel consumption in Metric Tons
 */
export function calculateVoyageFuelConsumption(
  distanceNm: number,
  speedKnots: number,
  designSpeedKnots: number,
  designFuelRateMtPerDay: number,
): number {
  if (distanceNm <= 0 || speedKnots <= 0) {
    return 0;
  }
  const voyageHours = distanceNm / speedKnots;
  const dailyRate = calculateDailyFuelConsumption(
    speedKnots,
    designSpeedKnots,
    designFuelRateMtPerDay,
  );
  const totalFuel = (voyageHours / 24) * dailyRate;
  return Number(totalFuel.toFixed(3));
}

/**
 * Validates a sequence of DCSA Port Call 2.0 milestone events for chronological and logical integrity.
 * Milestones must advance in order: PBP -> PBG -> BERTH -> START_OPS -> END_OPS -> UNBERTH.
 *
 * @param events Chronological or unsorted list of milestone events
 * @returns Validation report with flags and diagnostic messages
 */
export function validateDcsaMilestoneSequence(
  events: PortCallMilestoneEvent[],
): {
  isValid: boolean;
  chronologicalAnomalies: string[];
  missingMilestones: string[];
} {
  const chronologicalAnomalies: string[] = [];
  const missingMilestones: string[] = [];

  if (events.length === 0) {
    return {
      isValid: false,
      chronologicalAnomalies: ["No milestone events provided."],
      missingMilestones: Array.from(DCSA_PORT_CALL_MILESTONES),
    };
  }

  // Sort events chronologically by eventTimeIso
  const sorted = [...events].sort(
    (a, b) =>
      new Date(a.eventTimeIso).getTime() - new Date(b.eventTimeIso).getTime(),
  );

  // Check sequence ordering based on standard index
  let lastIndex = -1;
  for (const ev of sorted) {
    const currentIndex = DCSA_PORT_CALL_MILESTONES.indexOf(ev.milestone);
    if (currentIndex === -1) {
      chronologicalAnomalies.push(
        `Unknown milestone '${ev.milestone}' encountered.`,
      );
      continue;
    }
    if (currentIndex < lastIndex) {
      chronologicalAnomalies.push(
        `Milestone '${ev.milestone}' at ${ev.eventTimeIso} occurs out of order after '${DCSA_PORT_CALL_MILESTONES[lastIndex]}'.`,
      );
    }
    lastIndex = Math.max(lastIndex, currentIndex);
  }

  // Identify milestones not yet registered
  const recordedMilestones = new Set(events.map((e) => e.milestone));
  for (const m of DCSA_PORT_CALL_MILESTONES) {
    if (!recordedMilestones.has(m)) {
      missingMilestones.push(m);
    }
  }

  return {
    isValid: chronologicalAnomalies.length === 0,
    chronologicalAnomalies,
    missingMilestones,
  };
}

/**
 * Optimizes a voyage for Just-In-Time (JIT) arrival at the destination berth.
 * Eliminates anchorage waiting time by calculating the exact slow-steaming speed required
 * to arrive at the Pilot Boarding Place (PBP) just in time for the guaranteed berth window.
 *
 * @param vessel Profile of the sailing vessel
 * @param berth Terminal berth window and requested arrival time
 * @param departureTimeIso Starting timestamp of the voyage or current position timestamp
 * @param plannedSpeedKnots Current sea cruising speed
 * @returns Complete JIT optimization analysis including fuel and emission savings
 */
export function optimizeVoyageForJit(
  vessel: VesselVoyageProfile,
  berth: TerminalBerthWindow,
  departureTimeIso: string,
  plannedSpeedKnots?: number,
): JitOptimizationResult {
  const currentSpeed = plannedSpeedKnots ?? vessel.designSpeedKnots;
  const transitHours = berth.pbpToBerthTransitHours ?? 2.0;
  const fuelPrice = vessel.fuelPricePerMtUsd ?? DEFAULT_BUNKER_PRICE_USD_PER_MT;
  const carbonPrice =
    vessel.euEtsCarbonPriceEur ?? DEFAULT_EU_ETS_CARBON_PRICE_EUR;

  const depDate = new Date(departureTimeIso);
  const berthRtaDate = new Date(berth.requestedBerthTimeIso);

  // Target PBP arrival time = Berth RTA minus transit hours
  const targetPbpArrivalMs =
    berthRtaDate.getTime() - transitHours * 3600 * 1000;

  // Planned voyage duration at current speed
  const plannedVoyageHours = Number(
    (vessel.distanceToPbpNm / currentSpeed).toFixed(2),
  );
  const plannedPbpArrivalMs =
    depDate.getTime() + plannedVoyageHours * 3600 * 1000;
  const plannedPbpDate = new Date(plannedPbpArrivalMs);
  const plannedBerthDate = new Date(
    plannedPbpArrivalMs + transitHours * 3600 * 1000,
  );

  // Hours available from departure until target PBP arrival
  const availableVoyageHours =
    (targetPbpArrivalMs - depDate.getTime()) / (3600 * 1000);

  // Unoptimized fuel burned steaming at currentSpeed
  const unoptimizedVoyageFuel = calculateVoyageFuelConsumption(
    vessel.distanceToPbpNm,
    currentSpeed,
    vessel.designSpeedKnots,
    vessel.designFuelRateMtPerDay,
  );

  // If arriving early, calculate anchorage idling hours & fuel
  let anchorageWaitHours = 0;
  if (plannedPbpArrivalMs < targetPbpArrivalMs) {
    anchorageWaitHours = Number(
      ((targetPbpArrivalMs - plannedPbpArrivalMs) / (3600 * 1000)).toFixed(2),
    );
  }

  const unoptimizedAnchorageFuel = Number(
    (
      (anchorageWaitHours / 24) *
      DEFAULT_ANCHORAGE_IDLE_FUEL_MT_PER_DAY
    ).toFixed(3),
  );
  const totalUnoptimizedFuel = Number(
    (unoptimizedVoyageFuel + unoptimizedAnchorageFuel).toFixed(3),
  );

  // Determine required JIT speed
  let jitSpeed = currentSpeed;
  let status: JitOptimizationResult["status"] = "JIT_FEASIBLE";
  let recommendationNarrative = "";

  if (availableVoyageHours <= 0 || plannedVoyageHours >= availableVoyageHours) {
    // Vessel cannot make the RTA even at current speed or is already later than target
    if (availableVoyageHours <= 0) {
      status = "CANNOT_ARRIVE_IN_TIME";
      recommendationNarrative = `Berth RTA (${berth.requestedBerthTimeIso}) has already elapsed or is impossible to meet.`;
    } else {
      status = "ALREADY_OPTIMIZED";
      recommendationNarrative =
        "Current planned speed already arrives after or at the exact berth ready window. No slow steaming possible.";
    }
    jitSpeed = currentSpeed;
  } else {
    // Ideal speed to arrive exactly at targetPbpArrivalMs
    const exactRequiredSpeed = vessel.distanceToPbpNm / availableVoyageHours;

    if (exactRequiredSpeed < vessel.minimumSafeSpeedKnots) {
      // Too slow for engine safety
      jitSpeed = vessel.minimumSafeSpeedKnots;
      status = "BELOW_MINIMUM_SPEED";
      recommendationNarrative = `Target JIT speed (${exactRequiredSpeed.toFixed(1)} kts) is below engine minimum safe speed (${vessel.minimumSafeSpeedKnots} kts). Clamped to ${vessel.minimumSafeSpeedKnots} kts. Remaining wait time absorbed at anchorage.`;
    } else if (exactRequiredSpeed > vessel.maximumSpeedKnots) {
      status = "CANNOT_ARRIVE_IN_TIME";
      jitSpeed = vessel.maximumSpeedKnots;
      recommendationNarrative = `Required speed (${exactRequiredSpeed.toFixed(1)} kts) exceeds vessel maximum speed (${vessel.maximumSpeedKnots} kts). Steaming at maximum speed.`;
    } else {
      jitSpeed = Number(exactRequiredSpeed.toFixed(2));
      status = "JIT_FEASIBLE";
      recommendationNarrative = `Optimal JIT slow steaming speed resolved to ${jitSpeed} knots. Eliminates ${anchorageWaitHours.toFixed(1)}h of anchorage idling.`;
    }
  }

  // JIT voyage duration & arrival dates
  const jitVoyageHours = Number((vessel.distanceToPbpNm / jitSpeed).toFixed(2));
  const jitPbpArrivalDate = new Date(
    depDate.getTime() + jitVoyageHours * 3600 * 1000,
  );
  const jitBerthArrivalDate = new Date(
    jitPbpArrivalDate.getTime() + transitHours * 3600 * 1000,
  );

  // Speed reduction deltas
  const speedReductionKnots = Number(
    Math.max(0, currentSpeed - jitSpeed).toFixed(2),
  );
  const speedReductionPercent = Number(
    ((speedReductionKnots / currentSpeed) * 100).toFixed(1),
  );

  // JIT fuel consumed
  const jitVoyageFuel = calculateVoyageFuelConsumption(
    vessel.distanceToPbpNm,
    jitSpeed,
    vessel.designSpeedKnots,
    vessel.designFuelRateMtPerDay,
  );

  // Any remaining wait at anchorage if clamped to min speed
  let remainingAnchorageHours = 0;
  if (jitPbpArrivalDate.getTime() < targetPbpArrivalMs) {
    remainingAnchorageHours =
      (targetPbpArrivalMs - jitPbpArrivalDate.getTime()) / (3600 * 1000);
  }
  const remainingAnchorageFuel = Number(
    (
      (remainingAnchorageHours / 24) *
      DEFAULT_ANCHORAGE_IDLE_FUEL_MT_PER_DAY
    ).toFixed(3),
  );
  const totalJitFuel = Number(
    (jitVoyageFuel + remainingAnchorageFuel).toFixed(3),
  );

  // Fuel saved
  const fuelSavedMt = Number(
    Math.max(0, totalUnoptimizedFuel - totalJitFuel).toFixed(3),
  );
  const fuelSavedPercent =
    totalUnoptimizedFuel > 0
      ? Number(((fuelSavedMt / totalUnoptimizedFuel) * 100).toFixed(1))
      : 0;

  // Financial & Carbon benefits
  const monetaryFuelSavingsUsd = Number((fuelSavedMt * fuelPrice).toFixed(2));
  const co2ReductionMetricTons = Number(
    (fuelSavedMt * CO2_FACTOR_VLSFO).toFixed(3),
  );
  const euEtsSurrenderSavingsEur = Number(
    (co2ReductionMetricTons * carbonPrice).toFixed(2),
  );
  const totalFinancialBenefitUsd = Number(
    (monetaryFuelSavingsUsd + euEtsSurrenderSavingsEur * 1.08).toFixed(2), // 1.08 USD/EUR rate approx
  );

  return {
    vesselId: vessel.vesselId,
    departureTimeIso,
    currentPlannedSpeedKnots: currentSpeed,
    currentPlannedVoyageHours: plannedVoyageHours,
    currentEstimatedPbpArrivalIso: plannedPbpDate.toISOString(),
    currentEstimatedBerthArrivalIso: plannedBerthDate.toISOString(),
    berthReadyTimeIso: berth.requestedBerthTimeIso,
    anchorageWaitHours,

    jitRecommendedSpeedKnots: jitSpeed,
    jitRecommendedVoyageHours: jitVoyageHours,
    jitRecommendedPbpArrivalIso: jitPbpArrivalDate.toISOString(),
    jitRecommendedBerthArrivalIso: jitBerthArrivalDate.toISOString(),
    speedReductionKnots,
    speedReductionPercent,

    unoptimizedVoyageFuelMt: unoptimizedVoyageFuel,
    unoptimizedAnchorageFuelMt: unoptimizedAnchorageFuel,
    totalUnoptimizedFuelMt: totalUnoptimizedFuel,

    jitVoyageFuelMt: jitVoyageFuel,
    totalJitFuelMt: totalJitFuel,
    fuelSavedMt,
    fuelSavedPercent,

    monetaryFuelSavingsUsd,
    co2ReductionMetricTons,
    euEtsSurrenderSavingsEur,
    totalFinancialBenefitUsd,

    status,
    recommendationNarrative,
  };
}
