/**
 * @file uld-contour-deck-dispatcher.engine.ts
 * @description Autonomous Air Freight Unit Load Device (ULD) Contour Fit & Deck Position Dispatcher.
 * Evaluates IATA ULD Regulations (ULDR), aircraft Weight & Balance Manual (WBM) floor loading (kg/m2),
 * door clearance envelopes, CoG distribution, and generates standardized Loading Instruction Reports (LIR).
 * @module @atlas/scm/engines/uld-contour-deck-dispatcher
 * @see {@link docs/adr/0067-autonomous-air-freight-uld-contour-fit-deck-dispatcher.md}
 */

// ============================================================================
// 1. DOMAIN INTERFACES & CANONICAL CATALOGS
// ============================================================================

export type AircraftModel = "B777F" | "B747-8F" | "A321P2F";

export type DeckLevel =
  "MAIN_DECK" | "LOWER_DECK_FWD" | "LOWER_DECK_AFT" | "BULK";

export type UldType = "AKE" | "DPE" | "ALF" | "AAP" | "PMC" | "PGA";

export type ContourCode =
  | "CONTOUR_A" // Standard Main Deck semi-circular / curved contour (max 96x125 in, 118 in height)
  | "CONTOUR_C" // Lower deck side-by-side chamfered contour (LD3 / AKE)
  | "CONTOUR_D" // Main deck side-by-side or centre contour
  | "RECTANGULAR" // Lower deck centre or bulk rectangular pallet (max 64 in height)
  | "OVERSIZED"; // Exceeds standard contour envelopes

export interface UldSpecification {
  code: UldType;
  iataName: string;
  tareWeightKg: number;
  maxGrossWeightKg: number;
  baseWidthM: number;
  baseLengthM: number;
  maxHeightM: number;
  allowedDeckLevels: DeckLevel[];
  defaultContour: ContourCode;
}

export const ULD_SPECS: Record<UldType, UldSpecification> = {
  AKE: {
    code: "AKE",
    iataName: "LD3 Contoured Container",
    tareWeightKg: 82,
    maxGrossWeightKg: 1588,
    baseWidthM: 1.53,
    baseLengthM: 1.56,
    maxHeightM: 1.63,
    allowedDeckLevels: ["LOWER_DECK_FWD", "LOWER_DECK_AFT"],
    defaultContour: "CONTOUR_C",
  },
  DPE: {
    code: "DPE",
    iataName: "LD2 Contoured Container",
    tareWeightKg: 65,
    maxGrossWeightKg: 1225,
    baseWidthM: 1.19,
    baseLengthM: 1.53,
    maxHeightM: 1.63,
    allowedDeckLevels: ["LOWER_DECK_FWD", "LOWER_DECK_AFT"],
    defaultContour: "CONTOUR_C",
  },
  ALF: {
    code: "ALF",
    iataName: "LD11 Full-Width Contoured Container",
    tareWeightKg: 160,
    maxGrossWeightKg: 3175,
    baseWidthM: 1.53,
    baseLengthM: 3.18,
    maxHeightM: 1.63,
    allowedDeckLevels: ["LOWER_DECK_FWD", "LOWER_DECK_AFT"],
    defaultContour: "CONTOUR_C",
  },
  AAP: {
    code: "AAP",
    iataName: "LD9 Rectangular Enclosed Pallet/Container",
    tareWeightKg: 215,
    maxGrossWeightKg: 6033,
    baseWidthM: 2.24,
    baseLengthM: 3.18,
    maxHeightM: 1.63,
    allowedDeckLevels: ["MAIN_DECK", "LOWER_DECK_FWD", "LOWER_DECK_AFT"],
    defaultContour: "RECTANGULAR",
  },
  PMC: {
    code: "PMC",
    iataName: "96x125 Standard Universal Cargo Pallet",
    tareWeightKg: 120,
    maxGrossWeightKg: 6804,
    baseWidthM: 2.44,
    baseLengthM: 3.18,
    maxHeightM: 3.0,
    allowedDeckLevels: ["MAIN_DECK", "LOWER_DECK_FWD", "LOWER_DECK_AFT"],
    defaultContour: "CONTOUR_A",
  },
  PGA: {
    code: "PGA",
    iataName: "20ft Heavy Duty Main Deck Pallet",
    tareWeightKg: 460,
    maxGrossWeightKg: 13608,
    baseWidthM: 2.44,
    baseLengthM: 6.06,
    maxHeightM: 3.0,
    allowedDeckLevels: ["MAIN_DECK"],
    defaultContour: "CONTOUR_A",
  },
};

export interface AircraftCompartmentPosition {
  positionCode: string; // e.g., "11L", "12R", "31P", "A1"
  deckLevel: DeckLevel;
  maxGrossWeightKg: number;
  maxFloorAreaLoadKgM2: number;
  maxHeightM: number;
  doorClearanceWidthM: number;
  doorClearanceHeightM: number;
  supportedContours: ContourCode[];
}

export interface AircraftWbmConfig {
  model: AircraftModel;
  maxPayloadKg: number;
  mainDeckMaxLoadKg: number;
  lowerDeckFwdMaxLoadKg: number;
  lowerDeckAftMaxLoadKg: number;
  bulkMaxLoadKg: number;
  positions: AircraftCompartmentPosition[];
}

export const AIRCRAFT_CONFIGS: Record<AircraftModel, AircraftWbmConfig> = {
  B777F: {
    model: "B777F",
    maxPayloadKg: 102870,
    mainDeckMaxLoadKg: 78000,
    lowerDeckFwdMaxLoadKg: 24000,
    lowerDeckAftMaxLoadKg: 20000,
    bulkMaxLoadKg: 3000,
    positions: [
      {
        positionCode: "MD-01",
        deckLevel: "MAIN_DECK",
        maxGrossWeightKg: 6804,
        maxFloorAreaLoadKgM2: 1250,
        maxHeightM: 3.05,
        doorClearanceWidthM: 3.72,
        doorClearanceHeightM: 3.05,
        supportedContours: ["CONTOUR_A", "CONTOUR_D", "RECTANGULAR"],
      },
      {
        positionCode: "MD-02",
        deckLevel: "MAIN_DECK",
        maxGrossWeightKg: 13608,
        maxFloorAreaLoadKgM2: 1250,
        maxHeightM: 3.05,
        doorClearanceWidthM: 3.72,
        doorClearanceHeightM: 3.05,
        supportedContours: ["CONTOUR_A", "CONTOUR_D", "RECTANGULAR"],
      },
      {
        positionCode: "FWD-11L",
        deckLevel: "LOWER_DECK_FWD",
        maxGrossWeightKg: 1588,
        maxFloorAreaLoadKgM2: 980,
        maxHeightM: 1.63,
        doorClearanceWidthM: 2.69,
        doorClearanceHeightM: 1.7,
        supportedContours: ["CONTOUR_C"],
      },
      {
        positionCode: "FWD-11R",
        deckLevel: "LOWER_DECK_FWD",
        maxGrossWeightKg: 1588,
        maxFloorAreaLoadKgM2: 980,
        maxHeightM: 1.63,
        doorClearanceWidthM: 2.69,
        doorClearanceHeightM: 1.7,
        supportedContours: ["CONTOUR_C"],
      },
      {
        positionCode: "FWD-12P",
        deckLevel: "LOWER_DECK_FWD",
        maxGrossWeightKg: 5035,
        maxFloorAreaLoadKgM2: 980,
        maxHeightM: 1.63,
        doorClearanceWidthM: 2.69,
        doorClearanceHeightM: 1.7,
        supportedContours: ["RECTANGULAR"],
      },
      {
        positionCode: "AFT-31L",
        deckLevel: "LOWER_DECK_AFT",
        maxGrossWeightKg: 1588,
        maxFloorAreaLoadKgM2: 980,
        maxHeightM: 1.63,
        doorClearanceWidthM: 2.69,
        doorClearanceHeightM: 1.7,
        supportedContours: ["CONTOUR_C"],
      },
      {
        positionCode: "AFT-31R",
        deckLevel: "LOWER_DECK_AFT",
        maxGrossWeightKg: 1588,
        maxFloorAreaLoadKgM2: 980,
        maxHeightM: 1.63,
        doorClearanceWidthM: 2.69,
        doorClearanceHeightM: 1.7,
        supportedContours: ["CONTOUR_C"],
      },
    ],
  },
  "B747-8F": {
    model: "B747-8F",
    maxPayloadKg: 137750,
    mainDeckMaxLoadKg: 104000,
    lowerDeckFwdMaxLoadKg: 30000,
    lowerDeckAftMaxLoadKg: 25000,
    bulkMaxLoadKg: 4000,
    positions: [
      {
        positionCode: "MD-A1",
        deckLevel: "MAIN_DECK",
        maxGrossWeightKg: 13608,
        maxFloorAreaLoadKgM2: 1300,
        maxHeightM: 3.05,
        doorClearanceWidthM: 3.4,
        doorClearanceHeightM: 3.12,
        supportedContours: ["CONTOUR_A", "CONTOUR_D", "RECTANGULAR"],
      },
      {
        positionCode: "MD-A2",
        deckLevel: "MAIN_DECK",
        maxGrossWeightKg: 13608,
        maxFloorAreaLoadKgM2: 1300,
        maxHeightM: 3.05,
        doorClearanceWidthM: 3.4,
        doorClearanceHeightM: 3.12,
        supportedContours: ["CONTOUR_A", "CONTOUR_D", "RECTANGULAR"],
      },
      {
        positionCode: "FWD-11P",
        deckLevel: "LOWER_DECK_FWD",
        maxGrossWeightKg: 5100,
        maxFloorAreaLoadKgM2: 1000,
        maxHeightM: 1.63,
        doorClearanceWidthM: 2.64,
        doorClearanceHeightM: 1.68,
        supportedContours: ["RECTANGULAR", "CONTOUR_C"],
      },
      {
        positionCode: "AFT-41P",
        deckLevel: "LOWER_DECK_AFT",
        maxGrossWeightKg: 5100,
        maxFloorAreaLoadKgM2: 1000,
        maxHeightM: 1.63,
        doorClearanceWidthM: 2.64,
        doorClearanceHeightM: 1.68,
        supportedContours: ["RECTANGULAR", "CONTOUR_C"],
      },
    ],
  },
  A321P2F: {
    model: "A321P2F",
    maxPayloadKg: 27900,
    mainDeckMaxLoadKg: 20000,
    lowerDeckFwdMaxLoadKg: 5000,
    lowerDeckAftMaxLoadKg: 5000,
    bulkMaxLoadKg: 1500,
    positions: [
      {
        positionCode: "MD-01",
        deckLevel: "MAIN_DECK",
        maxGrossWeightKg: 3175,
        maxFloorAreaLoadKgM2: 950,
        maxHeightM: 2.13,
        doorClearanceWidthM: 2.59,
        doorClearanceHeightM: 2.18,
        supportedContours: ["CONTOUR_D", "RECTANGULAR"],
      },
      {
        positionCode: "MD-02",
        deckLevel: "MAIN_DECK",
        maxGrossWeightKg: 3175,
        maxFloorAreaLoadKgM2: 950,
        maxHeightM: 2.13,
        doorClearanceWidthM: 2.59,
        doorClearanceHeightM: 2.18,
        supportedContours: ["CONTOUR_D", "RECTANGULAR"],
      },
      {
        positionCode: "FWD-11",
        deckLevel: "LOWER_DECK_FWD",
        maxGrossWeightKg: 1588,
        maxFloorAreaLoadKgM2: 850,
        maxHeightM: 1.19,
        doorClearanceWidthM: 1.82,
        doorClearanceHeightM: 1.24,
        supportedContours: ["CONTOUR_C"],
      },
      {
        positionCode: "AFT-31",
        deckLevel: "LOWER_DECK_AFT",
        maxGrossWeightKg: 1588,
        maxFloorAreaLoadKgM2: 850,
        maxHeightM: 1.19,
        doorClearanceWidthM: 1.82,
        doorClearanceHeightM: 1.24,
        supportedContours: ["CONTOUR_C"],
      },
    ],
  },
};

// ============================================================================
// 2. INPUT & OUTPUT SCHEMAS
// ============================================================================

export interface UldCargoItem {
  uldNumber: string; // e.g. "AKE12345LH", "PMC99881AF"
  uldType: UldType;
  tareWeightKg?: number;
  cargoNetWeightKg: number;
  actualHeightM?: number;
  actualContour?: ContourCode;
  destinationAirport: string; // IATA e.g., "FRA", "ORD", "HKG"
  specialHandlingCodes?: string[]; // e.g., ["PER", "DGR", "VAL"]
  assignedPositionCode?: string;
  hasShoringSpreaders?: boolean;
}

export interface UldFitEvaluationResult {
  uldNumber: string;
  uldType: UldType;
  grossWeightKg: number;
  positionCode: string;
  deckLevel: DeckLevel;
  baseAreaM2: number;
  calculatedAreaLoadKgM2: number;
  maxAllowedAreaLoadKgM2: number;
  fitStatus:
    | "APPROVED"
    | "WARNING_SHORING_REQUIRED"
    | "OVERLOAD_REJECTED"
    | "CONTOUR_MISMATCH";
  reasons: string[];
  locksEngaged: boolean;
  requiresSpecialTieDown: boolean;
}

export interface LirLineItem {
  positionCode: string;
  deckLevel: DeckLevel;
  uldNumber: string;
  grossWeightKg: number;
  contourCode: ContourCode;
  destinationAirport: string;
  specialHandlingSummary: string;
  locksStatus: "LOCKED_OK" | "UNLOCKED_EMPTY" | "WARNING_RESTRAINT";
  shoringApplied: boolean;
}

export interface FlightLirManifest {
  flightNumber: string;
  aircraftModel: AircraftModel;
  date: string;
  totalPayloadGrossKg: number;
  maxPayloadCapacityKg: number;
  utilizationRatePercent: number;
  deckBreakdown: {
    mainDeckGrossKg: number;
    lowerDeckFwdGrossKg: number;
    lowerDeckAftGrossKg: number;
    bulkGrossKg: number;
  };
  overallStatus:
    "CERTIFIED_SAFE" | "OVERWEIGHT_REJECTED" | "POSITION_DEFECTS_DETECTED";
  lirEntries: LirLineItem[];
  outboxAlertDirectives: string[];
}

// ============================================================================
// 3. CORE ENGINE LOGIC
// ============================================================================

export class UldContourDeckDispatcherEngine {
  /**
   * Evaluates single ULD fit against an assigned aircraft compartment position.
   */
  public evaluateUldFit(
    uld: UldCargoItem,
    aircraftModel: AircraftModel,
    positionCode: string,
  ): UldFitEvaluationResult {
    const aircraft = AIRCRAFT_CONFIGS[aircraftModel];
    if (!aircraft) {
      throw new Error(`Unsupported aircraft model: ${aircraftModel}`);
    }

    const pos = aircraft.positions.find((p) => p.positionCode === positionCode);
    if (!pos) {
      throw new Error(
        `Position ${positionCode} not found on aircraft ${aircraftModel}`,
      );
    }

    const spec = ULD_SPECS[uld.uldType];
    if (!spec) {
      throw new Error(`Unsupported ULD type: ${uld.uldType}`);
    }

    const tare =
      uld.tareWeightKg !== undefined ? uld.tareWeightKg : spec.tareWeightKg;
    const grossWeightKg = Math.round((tare + uld.cargoNetWeightKg) * 100) / 100;
    const baseAreaM2 =
      Math.round(spec.baseWidthM * spec.baseLengthM * 1000) / 1000;
    const calculatedAreaLoadKgM2 =
      Math.round((grossWeightKg / baseAreaM2) * 10) / 10;
    const actualHeightM =
      uld.actualHeightM !== undefined ? uld.actualHeightM : spec.maxHeightM;
    const contour = uld.actualContour || spec.defaultContour;

    const reasons: string[] = [];
    let fitStatus: UldFitEvaluationResult["fitStatus"] = "APPROVED";
    let locksEngaged = true;
    let requiresSpecialTieDown = false;

    // 1. Deck Level Compatibility
    if (!spec.allowedDeckLevels.includes(pos.deckLevel)) {
      fitStatus = "CONTOUR_MISMATCH";
      reasons.push(
        `ULD type ${spec.code} is not certified for deck level ${pos.deckLevel}. Allowed: ${spec.allowedDeckLevels.join(", ")}`,
      );
    }

    // 2. Contour Code Compatibility
    if (!pos.supportedContours.includes(contour)) {
      fitStatus = "CONTOUR_MISMATCH";
      reasons.push(
        `Contour profile ${contour} is not supported at position ${positionCode}. Supported: ${pos.supportedContours.join(", ")}`,
      );
    }

    // 3. Height & Door Clearance
    if (actualHeightM > pos.maxHeightM) {
      fitStatus = "CONTOUR_MISMATCH";
      reasons.push(
        `Actual height ${actualHeightM}m exceeds position max height limit ${pos.maxHeightM}m`,
      );
    }

    if (actualHeightM > pos.doorClearanceHeightM) {
      fitStatus = "CONTOUR_MISMATCH";
      reasons.push(
        `ULD height ${actualHeightM}m exceeds cargo door clearance height ${pos.doorClearanceHeightM}m`,
      );
    }

    // 4. Position Gross Weight Limit
    if (grossWeightKg > pos.maxGrossWeightKg) {
      fitStatus = "OVERLOAD_REJECTED";
      reasons.push(
        `Gross weight ${grossWeightKg} kg exceeds compartment position limit of ${pos.maxGrossWeightKg} kg`,
      );
    }

    // 5. ULD Structural Max Gross Weight Limit
    if (grossWeightKg > spec.maxGrossWeightKg) {
      fitStatus = "OVERLOAD_REJECTED";
      reasons.push(
        `Gross weight ${grossWeightKg} kg exceeds manufacturer ULD certified limit of ${spec.maxGrossWeightKg} kg`,
      );
    }

    // 6. Floor Area Running Load Limit
    if (calculatedAreaLoadKgM2 > pos.maxFloorAreaLoadKgM2) {
      if (uld.hasShoringSpreaders) {
        if (
          fitStatus !== "OVERLOAD_REJECTED" &&
          fitStatus !== "CONTOUR_MISMATCH"
        ) {
          fitStatus = "WARNING_SHORING_REQUIRED";
        }
        reasons.push(
          `Area load (${calculatedAreaLoadKgM2} kg/m2) exceeds nominal floor rating (${pos.maxFloorAreaLoadKgM2} kg/m2). Certified under installed wooden shoring spreaders.`,
        );
        requiresSpecialTieDown = true;
      } else {
        fitStatus = "OVERLOAD_REJECTED";
        reasons.push(
          `Floor area load ${calculatedAreaLoadKgM2} kg/m2 exceeds maximum rating ${pos.maxFloorAreaLoadKgM2} kg/m2. Requires shoring spreaders or cargo de-consolidation.`,
        );
      }
    }

    // 7. Special Handling Tie-Down Rules
    if (uld.specialHandlingCodes && uld.specialHandlingCodes.includes("DGR")) {
      requiresSpecialTieDown = true;
      reasons.push(
        `Contains Dangerous Goods (DGR): Requires mandatory secondary lock latching.`,
      );
    }

    if (fitStatus === "OVERLOAD_REJECTED" || fitStatus === "CONTOUR_MISMATCH") {
      locksEngaged = false;
    }

    return {
      uldNumber: uld.uldNumber,
      uldType: uld.uldType,
      grossWeightKg,
      positionCode,
      deckLevel: pos.deckLevel,
      baseAreaM2,
      calculatedAreaLoadKgM2,
      maxAllowedAreaLoadKgM2: pos.maxFloorAreaLoadKgM2,
      fitStatus,
      reasons,
      locksEngaged,
      requiresSpecialTieDown,
    };
  }

  /**
   * Generates complete Loading Instruction Report (LIR) for a flight manifest.
   */
  public generateFlightLir(
    flightNumber: string,
    aircraftModel: AircraftModel,
    flightDate: string,
    manifest: UldCargoItem[],
  ): FlightLirManifest {
    const aircraft = AIRCRAFT_CONFIGS[aircraftModel];
    if (!aircraft) {
      throw new Error(`Unsupported aircraft model: ${aircraftModel}`);
    }

    const lirEntries: LirLineItem[] = [];
    const outboxAlertDirectives: string[] = [];
    let hasDefects = false;

    let mainDeckGrossKg = 0;
    let lowerDeckFwdGrossKg = 0;
    let lowerDeckAftGrossKg = 0;
    let bulkGrossKg = 0;

    const evaluatedPositions = new Set<string>();

    for (const item of manifest) {
      if (!item.assignedPositionCode) {
        hasDefects = true;
        outboxAlertDirectives.push(
          `ULD ${item.uldNumber} has no assigned deck position code.`,
        );
        continue;
      }

      if (evaluatedPositions.has(item.assignedPositionCode)) {
        hasDefects = true;
        outboxAlertDirectives.push(
          `Collision detected: Multiple ULDs assigned to position ${item.assignedPositionCode}.`,
        );
      }
      evaluatedPositions.add(item.assignedPositionCode);

      const evalResult = this.evaluateUldFit(
        item,
        aircraftModel,
        item.assignedPositionCode,
      );

      if (
        evalResult.fitStatus === "OVERLOAD_REJECTED" ||
        evalResult.fitStatus === "CONTOUR_MISMATCH"
      ) {
        hasDefects = true;
        outboxAlertDirectives.push(
          `REJECTION at pos ${evalResult.positionCode} (${item.uldNumber}): ${evalResult.reasons.join("; ")}`,
        );
      }

      // Aggregate deck load
      switch (evalResult.deckLevel) {
        case "MAIN_DECK":
          mainDeckGrossKg += evalResult.grossWeightKg;
          break;
        case "LOWER_DECK_FWD":
          lowerDeckFwdGrossKg += evalResult.grossWeightKg;
          break;
        case "LOWER_DECK_AFT":
          lowerDeckAftGrossKg += evalResult.grossWeightKg;
          break;
        case "BULK":
          bulkGrossKg += evalResult.grossWeightKg;
          break;
      }

      const handlingSummary =
        (item.specialHandlingCodes || []).join("/") || "GEN";
      const locksStatus: LirLineItem["locksStatus"] =
        evalResult.fitStatus === "APPROVED" ||
        evalResult.fitStatus === "WARNING_SHORING_REQUIRED"
          ? "LOCKED_OK"
          : "WARNING_RESTRAINT";

      lirEntries.push({
        positionCode: evalResult.positionCode,
        deckLevel: evalResult.deckLevel,
        uldNumber: item.uldNumber,
        grossWeightKg: evalResult.grossWeightKg,
        contourCode:
          item.actualContour || ULD_SPECS[item.uldType].defaultContour,
        destinationAirport: item.destinationAirport,
        specialHandlingSummary: handlingSummary,
        locksStatus,
        shoringApplied: Boolean(item.hasShoringSpreaders),
      });
    }

    const totalPayloadGrossKg =
      mainDeckGrossKg + lowerDeckFwdGrossKg + lowerDeckAftGrossKg + bulkGrossKg;

    // Check aircraft cumulative structural limits
    if (totalPayloadGrossKg > aircraft.maxPayloadKg) {
      hasDefects = true;
      outboxAlertDirectives.push(
        `Total payload ${totalPayloadGrossKg} kg exceeds aircraft Maximum Payload limit of ${aircraft.maxPayloadKg} kg`,
      );
    }
    if (mainDeckGrossKg > aircraft.mainDeckMaxLoadKg) {
      hasDefects = true;
      outboxAlertDirectives.push(
        `Main deck total load ${mainDeckGrossKg} kg exceeds structural limit of ${aircraft.mainDeckMaxLoadKg} kg`,
      );
    }
    if (lowerDeckFwdGrossKg > aircraft.lowerDeckFwdMaxLoadKg) {
      hasDefects = true;
      outboxAlertDirectives.push(
        `Lower deck forward load ${lowerDeckFwdGrossKg} kg exceeds limit of ${aircraft.lowerDeckFwdMaxLoadKg} kg`,
      );
    }
    if (lowerDeckAftGrossKg > aircraft.lowerDeckAftMaxLoadKg) {
      hasDefects = true;
      outboxAlertDirectives.push(
        `Lower deck aft load ${lowerDeckAftGrossKg} kg exceeds limit of ${aircraft.lowerDeckAftMaxLoadKg} kg`,
      );
    }

    let overallStatus: FlightLirManifest["overallStatus"] = "CERTIFIED_SAFE";
    if (totalPayloadGrossKg > aircraft.maxPayloadKg) {
      overallStatus = "OVERWEIGHT_REJECTED";
    } else if (hasDefects) {
      overallStatus = "POSITION_DEFECTS_DETECTED";
    }

    const utilizationRatePercent =
      Math.round((totalPayloadGrossKg / aircraft.maxPayloadKg) * 1000) / 10;

    return {
      flightNumber,
      aircraftModel,
      date: flightDate,
      totalPayloadGrossKg,
      maxPayloadCapacityKg: aircraft.maxPayloadKg,
      utilizationRatePercent,
      deckBreakdown: {
        mainDeckGrossKg,
        lowerDeckFwdGrossKg,
        lowerDeckAftGrossKg,
        bulkGrossKg,
      },
      overallStatus,
      lirEntries,
      outboxAlertDirectives,
    };
  }
}
