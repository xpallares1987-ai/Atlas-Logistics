/**
 * @file inland-barge-waterway-dispatch.engine.ts
 * @description Autonomous Inland Waterway Barge Draught & River Gauge Congestion Dispatcher (Rhine/Danube Corridor).
 * Calculates dynamic fairway depth, under-keel clearance (UKC), low-water surcharge (KWZ/Kleinwasserzuschlag) tiers,
 * permissible container payload, and automated rail modal diversion recommendations.
 * Pure domain logic: zero framework dependencies, deterministic arithmetic, zero ReDoS.
 * @module @atlas/scm/engines/inland-barge-waterway-dispatch
 * @see {@link docs/adr/0061-autonomous-inland-waterway-barge-draught-and-gauge-dispatcher.md}
 */

// ============================================================================
// 1. DOMAIN TYPES & ENUMS
// ============================================================================

export type RiverCorridor = "RHINE" | "DANUBE" | "SEINE" | "ELBE";

export type GaugeStationCode =
  | "KAUB" // Middle Rhine critical bottleneck (KM 546)
  | "DUISBURG_RUHRORT" // Lower Rhine industrial gateway (KM 780)
  | "COLOGNE" // Lower Rhine (KM 688)
  | "MANNHEIM" // Upper Rhine (KM 424)
  | "MAXAU" // Upper Rhine Karlsruhe (KM 362)
  | "PFELLING"; // Upper Danube bottleneck (Deggendorf)

export type NavigationStatus =
  | "NORMAL" // Full draught navigation permitted
  | "LOW_WATER_ALERT" // KWZ surcharges apply, partial load restriction
  | "EXTREME_LOW_WATER" // Severe draft restrictions (< 80cm at Kaub)
  | "HOCHWASSER_MARKE_I" // High water: reduced speed, mandatory VHF
  | "HOCHWASSER_MARKE_II"; // Navigation completely suspended (Stopp der Schifffahrt)

export interface RiverGaugeStation {
  code: GaugeStationCode;
  name: string;
  river: RiverCorridor;
  riverKilometer: number;
  currentReadingCm: number; // Official water level reading (Pegelstand in cm)
  equivalentDepthConstantCm: number; // Channel bed depth added to gauge reading (GLeW)
  navigationStatus: NavigationStatus;
  markeICm: number; // High water Mark I threshold
  markeIICm: number; // High water Mark II threshold (Navigation halted)
}

export interface BargeVesselSpecification {
  vesselId: string;
  vesselName: string;
  vesselType:
    | "JOWI_CLASS"
    | "STANDARD_EUROPE_II"
    | "MOTOR_VESSEL_110M"
    | "PUSH_CONVOY_4_BARGES";
  lengthMeters: number;
  beamMeters: number;
  emptyDraughtMeters: number; // Draught when unladen (e.g. 0.85m)
  maxDesignDraughtMeters: number; // Maximum permissible summer draught (e.g. 3.00m)
  maxCapacityTeu: number; // e.g. 208 TEU
  deadweightTonsAtMaxDraught: number; // e.g. 2,600 tons
  tonsPerCentimeterImmersion: number; // e.g. 11.5 tons/cm
}

export interface ContainerCargoManifestItem {
  bookingId: string;
  containerNumber: string;
  sizeType: "20GP" | "40GP" | "40HC" | "REEFER";
  grossWeightTons: number;
  originTerminal: string;
  destinationTerminal: string;
  isPriority: boolean;
}

export interface KwzTier {
  minReadingCm: number;
  maxReadingCm: number;
  surchargeEurPer20Ft: number;
  surchargeEurPer40Ft: number;
}

export interface VoyageDraughtEvaluation {
  vesselId: string;
  corridor: RiverCorridor;
  controllingGauge: GaugeStationCode;
  controllingReadingCm: number;
  effectiveFairwayDepthMeters: number;
  requiredSafetyUkcMeters: number; // Under-keel clearance (standard 0.35m - 0.40m)
  maxPermissibleDraughtMeters: number;
  maxPermissibleDeadweightTons: number;
  payloadCapacityUtilizationPercentage: number;
  maxAllowableTeu: number;
  permissibleManifestItems: ContainerCargoManifestItem[];
  displacedManifestItems: ContainerCargoManifestItem[];
  totalKwzSurchargesEur: number;
  navigationVerdict: "AUTHORIZED" | "CAPACITY_RESTRICTED" | "NAVIGATION_HALTED";
  modalDiversionRecommended: boolean;
  modalDiversionRationale?: string;
}

// ============================================================================
// 2. REFERENCE GAUGES & KWZ STATUTORY TIERS (Rhine Corridor / Kaub)
// ============================================================================

// Standard Kaub Low-Water Surcharge Tiers (CBRB / EBU Conference scale):
export const KAUB_KWZ_TIERS: KwzTier[] = [
  {
    minReadingCm: 151,
    maxReadingCm: 999,
    surchargeEurPer20Ft: 0,
    surchargeEurPer40Ft: 0,
  },
  {
    minReadingCm: 131,
    maxReadingCm: 150,
    surchargeEurPer20Ft: 35,
    surchargeEurPer40Ft: 55,
  },
  {
    minReadingCm: 111,
    maxReadingCm: 130,
    surchargeEurPer20Ft: 65,
    surchargeEurPer40Ft: 95,
  },
  {
    minReadingCm: 91,
    maxReadingCm: 110,
    surchargeEurPer20Ft: 115,
    surchargeEurPer40Ft: 175,
  },
  {
    minReadingCm: 81,
    maxReadingCm: 90,
    surchargeEurPer20Ft: 195,
    surchargeEurPer40Ft: 290,
  },
  {
    minReadingCm: 71,
    maxReadingCm: 80,
    surchargeEurPer20Ft: 295,
    surchargeEurPer40Ft: 430,
  },
  {
    minReadingCm: 61,
    maxReadingCm: 70,
    surchargeEurPer20Ft: 440,
    surchargeEurPer40Ft: 620,
  },
  {
    minReadingCm: 0,
    maxReadingCm: 60,
    surchargeEurPer20Ft: 650,
    surchargeEurPer40Ft: 900,
  },
];

export const DUISBURG_RUHRORT_KWZ_TIERS: KwzTier[] = [
  {
    minReadingCm: 271,
    maxReadingCm: 999,
    surchargeEurPer20Ft: 0,
    surchargeEurPer40Ft: 0,
  },
  {
    minReadingCm: 251,
    maxReadingCm: 270,
    surchargeEurPer20Ft: 25,
    surchargeEurPer40Ft: 40,
  },
  {
    minReadingCm: 221,
    maxReadingCm: 250,
    surchargeEurPer20Ft: 50,
    surchargeEurPer40Ft: 75,
  },
  {
    minReadingCm: 201,
    maxReadingCm: 220,
    surchargeEurPer20Ft: 90,
    surchargeEurPer40Ft: 135,
  },
  {
    minReadingCm: 181,
    maxReadingCm: 200,
    surchargeEurPer20Ft: 150,
    surchargeEurPer40Ft: 220,
  },
  {
    minReadingCm: 0,
    maxReadingCm: 180,
    surchargeEurPer20Ft: 260,
    surchargeEurPer40Ft: 380,
  },
];

export const DEFAULT_RIVER_GAUGES: Record<GaugeStationCode, RiverGaugeStation> =
  {
    KAUB: {
      code: "KAUB",
      name: "Pegel Kaub (Middle Rhine)",
      river: "RHINE",
      riverKilometer: 546.3,
      currentReadingCm: 118, // 118 cm typical late summer dry condition
      equivalentDepthConstantCm: 120, // Channel bed depth equivalent
      navigationStatus: "LOW_WATER_ALERT",
      markeICm: 460,
      markeIICm: 640,
    },
    DUISBURG_RUHRORT: {
      code: "DUISBURG_RUHRORT",
      name: "Pegel Duisburg-Ruhrort (Lower Rhine)",
      river: "RHINE",
      riverKilometer: 780.8,
      currentReadingCm: 245,
      equivalentDepthConstantCm: 180,
      navigationStatus: "LOW_WATER_ALERT",
      markeICm: 730,
      markeIICm: 930,
    },
    COLOGNE: {
      code: "COLOGNE",
      name: "Pegel Köln (Cologne)",
      river: "RHINE",
      riverKilometer: 688.0,
      currentReadingCm: 195,
      equivalentDepthConstantCm: 150,
      navigationStatus: "LOW_WATER_ALERT",
      markeICm: 620,
      markeIICm: 830,
    },
    MANNHEIM: {
      code: "MANNHEIM",
      name: "Pegel Mannheim (Upper Rhine)",
      river: "RHINE",
      riverKilometer: 424.7,
      currentReadingCm: 210,
      equivalentDepthConstantCm: 140,
      navigationStatus: "NORMAL",
      markeICm: 650,
      markeIICm: 850,
    },
    MAXAU: {
      code: "MAXAU",
      name: "Pegel Maxau / Karlsruhe",
      river: "RHINE",
      riverKilometer: 362.3,
      currentReadingCm: 480,
      equivalentDepthConstantCm: 160,
      navigationStatus: "NORMAL",
      markeICm: 620,
      markeIICm: 770,
    },
    PFELLING: {
      code: "PFELLING",
      name: "Pegel Pfelling (Upper Danube)",
      river: "DANUBE",
      riverKilometer: 2305.5,
      currentReadingCm: 260,
      equivalentDepthConstantCm: 110,
      navigationStatus: "LOW_WATER_ALERT",
      markeICm: 480,
      markeIICm: 620,
    },
  };

// ============================================================================
// 3. ENGINE IMPLEMENTATION
// ============================================================================

/**
 * Resolves the applicable Kleinwasserzuschlag (KWZ) surcharge per container.
 */
export function resolveKwzSurcharge(
  gaugeCode: GaugeStationCode,
  waterLevelCm: number,
  sizeType: "20GP" | "40GP" | "40HC" | "REEFER",
): number {
  const tiers =
    gaugeCode === "DUISBURG_RUHRORT"
      ? DUISBURG_RUHRORT_KWZ_TIERS
      : KAUB_KWZ_TIERS;
  const isFortyOrReefer = sizeType !== "20GP";

  for (const tier of tiers) {
    if (
      waterLevelCm >= tier.minReadingCm &&
      waterLevelCm <= tier.maxReadingCm
    ) {
      return isFortyOrReefer
        ? tier.surchargeEurPer40Ft
        : tier.surchargeEurPer20Ft;
    }
  }

  return 0;
}

/**
 * Evaluates an inland barge voyage against controlling river gauges, calculating
 * fairway depth, allowable deadweight, displacement limits, and modal diversion.
 */
export function evaluateBargeVoyage(params: {
  vessel: BargeVesselSpecification;
  controllingGaugeCode: GaugeStationCode;
  manifest: ContainerCargoManifestItem[];
  customGaugeReadingCm?: number;
  safetyUkcMeters?: number; // default 0.35m
}): VoyageDraughtEvaluation {
  const gauge = DEFAULT_RIVER_GAUGES[params.controllingGaugeCode];
  const readingCm = params.customGaugeReadingCm ?? gauge.currentReadingCm;
  const ukcMeters = params.safetyUkcMeters ?? 0.35;

  // Check High-Water Navigation Halts (Hochwassermarke II)
  if (readingCm >= gauge.markeIICm) {
    return {
      vesselId: params.vessel.vesselId,
      corridor: gauge.river,
      controllingGauge: gauge.code,
      controllingReadingCm: readingCm,
      effectiveFairwayDepthMeters: 0,
      requiredSafetyUkcMeters: ukcMeters,
      maxPermissibleDraughtMeters: 0,
      maxPermissibleDeadweightTons: 0,
      payloadCapacityUtilizationPercentage: 0,
      maxAllowableTeu: 0,
      permissibleManifestItems: [],
      displacedManifestItems: params.manifest,
      totalKwzSurchargesEur: 0,
      navigationVerdict: "NAVIGATION_HALTED",
      modalDiversionRecommended: true,
      modalDiversionRationale: `River navigation suspended at ${gauge.name}: Gauge reading ${readingCm} cm exceeds Hochwassermarke II (${gauge.markeIICm} cm). Immediate rail diversion required.`,
    };
  }

  // Calculate effective fairway depth in meters: (Gauge reading + Channel constant) / 100
  const fairwayDepthMeters = Number(
    ((readingCm + gauge.equivalentDepthConstantCm) / 100).toFixed(2),
  );

  // Permissible vessel draught = Fairway Depth - Under-Keel Clearance (UKC)
  // Capped by vessel's maximum structural summer design draught
  const theoreticalDraught = fairwayDepthMeters - ukcMeters;
  const maxPermissibleDraught = Math.min(
    params.vessel.maxDesignDraughtMeters,
    Math.max(params.vessel.emptyDraughtMeters, theoreticalDraught),
  );

  // Immersion height available for cargo in cm = (Max draught - Empty draught) * 100
  const cargoImmersionCm = Math.max(
    0,
    (maxPermissibleDraught - params.vessel.emptyDraughtMeters) * 100,
  );
  const maxAllowableDeadweightTons = Number(
    (cargoImmersionCm * params.vessel.tonsPerCentimeterImmersion).toFixed(1),
  );

  const capacityRatio = Math.min(
    100,
    Number(
      (
        (maxAllowableDeadweightTons /
          params.vessel.deadweightTonsAtMaxDraught) *
        100
      ).toFixed(1),
    ),
  );

  // Manifest packing: prioritize items (e.g. priority flags) up to the allowed deadweight limit
  const sortedManifest = [...params.manifest].sort((a, b) => {
    if (a.isPriority && !b.isPriority) return -1;
    if (!a.isPriority && b.isPriority) return 1;
    return a.grossWeightTons - b.grossWeightTons; // Pack lighter units first for TEU volume
  });

  let currentWeight = 0;
  let currentTeu = 0;
  const permissibleItems: ContainerCargoManifestItem[] = [];
  const displacedItems: ContainerCargoManifestItem[] = [];
  let totalKwz = 0;

  for (const item of sortedManifest) {
    const itemTeu = item.sizeType === "20GP" ? 1 : 2;
    if (
      currentWeight + item.grossWeightTons <= maxAllowableDeadweightTons &&
      currentTeu + itemTeu <= params.vessel.maxCapacityTeu
    ) {
      permissibleItems.push(item);
      currentWeight += item.grossWeightTons;
      currentTeu += itemTeu;
      totalKwz += resolveKwzSurcharge(gauge.code, readingCm, item.sizeType);
    } else {
      displacedItems.push(item);
    }
  }

  const isLowWater = readingCm <= 130; // e.g. at Kaub
  const shouldDivertToRail = capacityRatio < 40 || readingCm <= 70;

  let rationale: string | undefined;
  if (shouldDivertToRail) {
    rationale = `Barge payload capacity dropped to ${capacityRatio}% (${currentTeu} TEU). Extreme low water (${readingCm} cm at ${gauge.code}) renders barge freight economically unviable. Immediate modal split to inland rail corridor advised.`;
  } else if (displacedItems.length > 0) {
    rationale = `Low water restrictions displaced ${displacedItems.length} containers (${params.manifest.length - permissibleItems.length} units short-loaded). Recommend rail shuttle for displaced cargo.`;
  }

  return {
    vesselId: params.vessel.vesselId,
    corridor: gauge.river,
    controllingGauge: gauge.code,
    controllingReadingCm: readingCm,
    effectiveFairwayDepthMeters: fairwayDepthMeters,
    requiredSafetyUkcMeters: ukcMeters,
    maxPermissibleDraughtMeters: Number(maxPermissibleDraught.toFixed(2)),
    maxPermissibleDeadweightTons: maxAllowableDeadweightTons,
    payloadCapacityUtilizationPercentage: capacityRatio,
    maxAllowableTeu: currentTeu,
    permissibleManifestItems: permissibleItems,
    displacedManifestItems: displacedItems,
    totalKwzSurchargesEur: totalKwz,
    navigationVerdict: isLowWater ? "CAPACITY_RESTRICTED" : "AUTHORIZED",
    modalDiversionRecommended: shouldDivertToRail,
    modalDiversionRationale: rationale,
  };
}
