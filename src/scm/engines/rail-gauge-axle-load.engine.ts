/**
 * @file rail-gauge-axle-load.engine.ts
 * @description Autonomous Cross-Border Rail Wheelset Gauge-Changing & Axle Load Dispatch Engine.
 * Evaluates train formation, audits wagon axle loads against EN 15528 line category limits (D4 22.5t/axle, C2 20.0t/axle),
 * resolves Iberian (1,668mm) to UIC (1,435mm) track gauge transitions, and dispatches automated gauge-change (OGI) or crane transshipment.
 * @module @atlas/scm/engines/rail-gauge-axle-load
 * @see {@link docs/adr/0064-autonomous-cross-border-rail-wheelset-gauge-changing-and-axle-load-engine.md}
 */

// ============================================================================
// 1. STATUTORY CONSTANTS & BENCHMARKS (EN 15528)
// ============================================================================

export type RailLineCategory =
  "A" | "B1" | "B2" | "C2" | "C3" | "C4" | "D2" | "D3" | "D4" | "E4" | "E5";

export interface LineCategorySpec {
  category: RailLineCategory;
  maxAxleLoadTons: number;
  maxPayloadPerMeterTons: number;
  description: string;
}

export const EN_15528_LINE_CATEGORIES: Record<
  RailLineCategory,
  LineCategorySpec
> = {
  A: {
    category: "A",
    maxAxleLoadTons: 16.0,
    maxPayloadPerMeterTons: 5.0,
    description: "Light secondary lines",
  },
  B1: {
    category: "B1",
    maxAxleLoadTons: 18.0,
    maxPayloadPerMeterTons: 5.0,
    description: "Secondary freight lines",
  },
  B2: {
    category: "B2",
    maxAxleLoadTons: 18.0,
    maxPayloadPerMeterTons: 6.4,
    description: "Standard regional freight",
  },
  C2: {
    category: "C2",
    maxAxleLoadTons: 20.0,
    maxPayloadPerMeterTons: 6.4,
    description: "Conventional European main lines",
  },
  C3: {
    category: "C3",
    maxAxleLoadTons: 20.0,
    maxPayloadPerMeterTons: 7.2,
    description: "Heavy conventional lines",
  },
  C4: {
    category: "C4",
    maxAxleLoadTons: 20.0,
    maxPayloadPerMeterTons: 8.0,
    description: "High-density standard lines",
  },
  D2: {
    category: "D2",
    maxAxleLoadTons: 22.5,
    maxPayloadPerMeterTons: 6.4,
    description: "Heavy axle regional lines",
  },
  D3: {
    category: "D3",
    maxAxleLoadTons: 22.5,
    maxPayloadPerMeterTons: 7.2,
    description: "Heavy European freight corridor",
  },
  D4: {
    category: "D4",
    maxAxleLoadTons: 22.5,
    maxPayloadPerMeterTons: 8.0,
    description: "TEN-T Core Freight Standard (RFC 4 & 6)",
  },
  E4: {
    category: "E4",
    maxAxleLoadTons: 25.0,
    maxPayloadPerMeterTons: 8.0,
    description: "Heavy industrial rail corridor",
  },
  E5: {
    category: "E5",
    maxAxleLoadTons: 25.0,
    maxPayloadPerMeterTons: 8.8,
    description: "Maximum heavy haul line",
  },
};

export type TrackGaugeType = "IBERIAN_1668MM" | "STANDARD_UIC_1435MM";

export type BorderTransitionFacility = "PORTBOU_CERBERE" | "IRUN_HENDAYE";

export interface BorderFacilityCapability {
  facilityId: BorderTransitionFacility;
  name: string;
  hasAutomatedGaugeChanger: boolean; // OGI / Talgo variable gauge facility
  hasGantryCraneTerminal: boolean; // Intermodal container transshipment
  hasBogieExchangeWorkshop: boolean; // Mechanical bogie swap
  maxTrainLengthMeters: number;
}

export const BORDER_FACILITIES: Record<
  BorderTransitionFacility,
  BorderFacilityCapability
> = {
  PORTBOU_CERBERE: {
    facilityId: "PORTBOU_CERBERE",
    name: "Portbou (ES) / Cerbère (FR) Border Hub",
    hasAutomatedGaugeChanger: true,
    hasGantryCraneTerminal: true,
    hasBogieExchangeWorkshop: true,
    maxTrainLengthMeters: 750,
  },
  IRUN_HENDAYE: {
    facilityId: "IRUN_HENDAYE",
    name: "Irún (ES) / Hendaye (FR) Border Hub",
    hasAutomatedGaugeChanger: true,
    hasGantryCraneTerminal: true,
    hasBogieExchangeWorkshop: false,
    maxTrainLengthMeters: 750,
  },
};

// ============================================================================
// 2. INTERFACES & TYPES
// ============================================================================

export interface WagonItem {
  wagonId: string;
  wagonType:
    | "CONTAINER_FLAT_2AXLE"
    | "CONTAINER_FLAT_4AXLE"
    | "POCKET_WAGON_6AXLE_ARTICULATED";
  tareWeightTons: number; // Empty wagon weight (e.g. 18.0 t)
  lengthOverBuffersMeters: number; // Wagon length in meters
  axleCount: 2 | 4 | 6; // Number of wheelsets
  isVariableGaugeCapable: boolean; // Has OGI or Talgo RD variable gauge wheelsets
  container1GrossWeightTons?: number; // Loaded 20'/40'/45' container
  container2GrossWeightTons?: number; // Second container on 4/6 axle wagon
}

export interface TrainDispatchManifest {
  trainNumber: string;
  corridorName: string; // e.g. "RFC 4 Atlantic Corridor" or "RFC 6 Mediterranean"
  governingLineCategory: RailLineCategory; // Weakest category on route (e.g. "D4")
  departureStation: string;
  originGauge: TrackGaugeType;
  destinationStation: string;
  destinationGauge: TrackGaugeType;
  borderFacility: BorderTransitionFacility;
  wagons: WagonItem[];
}

export interface WagonAxleLoadAudit {
  wagonId: string;
  totalGrossWeightTons: number;
  calculatedAxleLoadTons: number;
  maxPermissibleAxleLoadTons: number;
  payloadPerMeterTons: number;
  isCompliant: boolean;
  excessAxleLoadTons: number;
  asymmetryDetected: boolean;
}

export interface TrainDispatchResult {
  trainNumber: string;
  totalWagonsCount: number;
  totalAxleCount: number;
  totalTrainLengthMeters: number;
  totalTrailingLoadTons: number;
  governingLineCategory: RailLineCategory;
  maxPermissibleAxleLoadTons: number;
  maxRecordedAxleLoadTons: number;
  averageAxleLoadTons: number;
  isFormationCompliant: boolean;
  overloadedWagonsCount: number;
  wagonAudits: WagonAxleLoadAudit[];
  gaugeTransitionRequired: boolean;
  resolvedTransitionMode:
    | "NO_TRANSITION_SAME_GAUGE"
    | "AUTOMATED_VARIABLE_GAUGE"
    | "CRANE_TRANSSHIPMENT"
    | "FORMATION_REJECTED";
  estimatedTransitionHours: number;
  dispatchInstructions: string[];
}

// ============================================================================
// 3. PURE DOMAIN CALCULATION FUNCTIONS
// ============================================================================

/**
 * Calculates the axle load and line compliance for a single wagon.
 * Gross Weight = Tare + Payloads
 * Axle Load = Gross Weight / Axle Count
 */
export function auditWagonAxleLoad(
  wagon: WagonItem,
  lineCategorySpec: LineCategorySpec,
): WagonAxleLoadAudit {
  const c1 = wagon.container1GrossWeightTons ?? 0;
  const c2 = wagon.container2GrossWeightTons ?? 0;
  const totalGrossWeight = Number((wagon.tareWeightTons + c1 + c2).toFixed(2));
  const calculatedAxleLoad = Number(
    (totalGrossWeight / wagon.axleCount).toFixed(2),
  );
  const maxAxle = lineCategorySpec.maxAxleLoadTons;
  const excess = Number(Math.max(0, calculatedAxleLoad - maxAxle).toFixed(2));
  const payloadPerMeter = Number(
    (totalGrossWeight / wagon.lengthOverBuffersMeters).toFixed(2),
  );

  // Check for severe weight imbalance between containers on 4-axle/6-axle wagons
  let asymmetryDetected = false;
  if (wagon.axleCount >= 4 && c1 > 0 && c2 > 0) {
    const diff = Math.abs(c1 - c2);
    // If one container is over 15 tons heavier than the other on the same wagon
    if (diff > 15.0) {
      asymmetryDetected = true;
    }
  }

  const isCompliant =
    excess === 0 && payloadPerMeter <= lineCategorySpec.maxPayloadPerMeterTons;

  return {
    wagonId: wagon.wagonId,
    totalGrossWeightTons: totalGrossWeight,
    calculatedAxleLoadTons: calculatedAxleLoad,
    maxPermissibleAxleLoadTons: maxAxle,
    payloadPerMeterTons: payloadPerMeter,
    isCompliant,
    excessAxleLoadTons: excess,
    asymmetryDetected,
  };
}

/**
 * Evaluates the entire freight train formation, validates axle load compliance against the corridor line category,
 * determines whether the train requires a gauge break transition, and autonomously resolves the border transition mode.
 */
export function dispatchCrossBorderTrain(
  manifest: TrainDispatchManifest,
): TrainDispatchResult {
  const lineSpec =
    EN_15528_LINE_CATEGORIES[manifest.governingLineCategory] ||
    EN_15528_LINE_CATEGORIES["D4"];
  const borderSpec =
    BORDER_FACILITIES[manifest.borderFacility] ||
    BORDER_FACILITIES["PORTBOU_CERBERE"];

  let totalLength = 0;
  let totalAxles = 0;
  let totalTrailingLoad = 0;
  let maxRecordedAxle = 0;
  let sumAxleLoad = 0;
  let allVariableGauge = true;
  const audits: WagonAxleLoadAudit[] = [];
  const dispatchInstructions: string[] = [];

  for (const wagon of manifest.wagons) {
    totalLength += wagon.lengthOverBuffersMeters;
    totalAxles += wagon.axleCount;
    if (!wagon.isVariableGaugeCapable) {
      allVariableGauge = false;
    }

    const audit = auditWagonAxleLoad(wagon, lineSpec);
    audits.push(audit);

    totalTrailingLoad += audit.totalGrossWeightTons;
    maxRecordedAxle = Math.max(maxRecordedAxle, audit.calculatedAxleLoadTons);
    sumAxleLoad += audit.calculatedAxleLoadTons * wagon.axleCount;
  }

  const overloadedCount = audits.filter((a) => !a.isCompliant).length;
  const isFormationCompliant =
    overloadedCount === 0 && totalLength <= borderSpec.maxTrainLengthMeters;
  const averageAxleLoad =
    totalAxles > 0 ? Number((sumAxleLoad / totalAxles).toFixed(2)) : 0;

  // Determine Gauge Transition Mode
  const gaugeTransitionRequired =
    manifest.originGauge !== manifest.destinationGauge;
  let transitionMode: TrainDispatchResult["resolvedTransitionMode"] =
    "NO_TRANSITION_SAME_GAUGE";
  let estimatedHours = 0;

  if (!isFormationCompliant) {
    transitionMode = "FORMATION_REJECTED";
    estimatedHours = 0;
    dispatchInstructions.push(
      `Train formation REJECTED: ${overloadedCount} wagon(s) exceed EN 15528 Category ${manifest.governingLineCategory} limits (${lineSpec.maxAxleLoadTons}t/axle).`,
    );
  } else if (!gaugeTransitionRequired) {
    transitionMode = "NO_TRANSITION_SAME_GAUGE";
    estimatedHours = 0;
    dispatchInstructions.push(
      `Standard passage: Origin and destination both use ${manifest.originGauge}. Zero border gauge transition needed.`,
    );
  } else {
    // Cross-border transition required (Iberian 1668mm -> UIC 1435mm or vice versa)
    if (allVariableGauge && borderSpec.hasAutomatedGaugeChanger) {
      transitionMode = "AUTOMATED_VARIABLE_GAUGE";
      estimatedHours = 0.25; // 15 minutes slow speed passage through changer
      dispatchInstructions.push(
        `Automated OGI/Talgo variable gauge passage authorized at ${borderSpec.name}. All ${manifest.wagons.length} wagons equipped with certified variable-gauge wheelsets. Scheduled slot transit time: 15 minutes.`,
      );
    } else {
      transitionMode = "CRANE_TRANSSHIPMENT";
      // Estimated 2.5 minutes per container lift plus switching
      estimatedHours = Number((1.5 + manifest.wagons.length * 0.1).toFixed(2));
      dispatchInstructions.push(
        `Intermodal gantry crane transshipment dispatched at ${borderSpec.name}. Non-variable gauge wagons detected in formation. Containers will be transshipped to waiting ${manifest.destinationGauge} flat wagons.`,
      );
    }
  }

  return {
    trainNumber: manifest.trainNumber,
    totalWagonsCount: manifest.wagons.length,
    totalAxleCount: totalAxles,
    totalTrainLengthMeters: Number(totalLength.toFixed(1)),
    totalTrailingLoadTons: Number(totalTrailingLoad.toFixed(2)),
    governingLineCategory: manifest.governingLineCategory,
    maxPermissibleAxleLoadTons: lineSpec.maxAxleLoadTons,
    maxRecordedAxleLoadTons: Number(maxRecordedAxle.toFixed(2)),
    averageAxleLoadTons: averageAxleLoad,
    isFormationCompliant,
    overloadedWagonsCount: overloadedCount,
    wagonAudits: audits,
    gaugeTransitionRequired,
    resolvedTransitionMode: transitionMode,
    estimatedTransitionHours: estimatedHours,
    dispatchInstructions,
  };
}
