/**
 * @file dangerous-goods-segregation.engine.ts
 * @description Pure calculation engine for Multimodal Dangerous Goods Segregation (IMO IMDG 7.2.4), Vessel Stowage Categories (A-E), ADR 1.1.3.6 1,000-Point Exemption, and IATA DGR CAO Restrictions.
 * @module @atlas/scm/engines/dangerous-goods-segregation
 * @see {@link docs/adr/0050-dangerous-goods-adr-imdg-iata-segregation-and-auto-stowage-checker.md}
 */

// ============================================================================
// 1. TYPES & MASTER MATRICES
// ============================================================================

export type ImdgSegregationCode = "0" | "1" | "2" | "3" | "4" | "X";
export type StowageCategory = "A" | "B" | "C" | "D" | "E";
export type VesselType = "CARGO_SHIP" | "PASSENGER_SHIP";
export type StowagePosition = "ON_DECK" | "UNDER_DECK";

export interface DangerousGoodsItemInput {
  id: string;
  unNumber: string;
  properShippingName: string;
  primaryHazardClass: string; // e.g. "3", "8", "5.1", "1.1D"
  subsidiaryHazardClasses?: string[];
  packingGroup: "PG_I" | "PG_II" | "PG_III" | "NONE";
  netQuantity: number;
  unitOfMeasure: "LITERS" | "KILOGRAMS";
  flashPointCelsius?: number;
  isMarinePollutant?: boolean;
  adrTransportCategory?: number; // 0, 1, 2, 3, 4
  stowageCategory?: StowageCategory;
  iataPassengerAircraftLimitKgOrL?: number;
  iataCargoAircraftOnlyLimitKgOrL?: number;
  isLithiumBattery?: boolean;
  stateOfChargePct?: number;
}

export interface PairwiseSegregationConflict {
  itemAId: string;
  itemAName: string;
  itemAClass: string;
  itemBId: string;
  itemBName: string;
  itemBClass: string;
  segregationCode: ImdgSegregationCode;
  severity: "COMPATIBLE" | "DISTANCE_REQUIRED" | "PROHIBITED";
  description: string;
  remediationAdvice: string;
}

export interface StowageValidationResult {
  itemId: string;
  unNumber: string;
  stowageCategory: StowageCategory;
  vesselType: VesselType;
  stowagePosition: StowagePosition;
  isPermitted: boolean;
  notes: string;
}

export interface AdrExemptionAssessment {
  totalPoints: number;
  is1000PointExempt: boolean;
  requiresOrangePlates: boolean;
  requiresAdrDriverCert: boolean;
  summary: string;
}

export interface IataDgrAircraftCheck {
  itemId: string;
  unNumber: string;
  allowedOnPassengerAircraft: boolean;
  allowedOnCargoAircraftOnly: boolean;
  isCaoMandatory: boolean;
  isProhibited: boolean;
  notes: string;
}

export interface DangerousGoodsConsignmentAudit {
  isFullyCompliant: boolean;
  overallStatus:
    "COMPLIANT_SEGREGATED" | "INCOMPATIBLE_VIOLATION" | "SEGREGATION_REQUIRED";
  totalItems: number;
  segregationConflicts: PairwiseSegregationConflict[];
  stowageValidations: StowageValidationResult[];
  adrAssessment: AdrExemptionAssessment;
  iataChecks: IataDgrAircraftCheck[];
  auditSummary: string;
}

// Canonical IMDG 7.2.4 general segregation table between hazard classes
// 'X' = Prohibited (Incompatible in same container / hold)
// '1' = Away from (3m)
// '2' = Separated from (6m)
// '3' = Separated by complete compartment
// '4' = Separated longitudinally
// '0' = Compatible
export const IMDG_CLASS_SEGREGATION_MATRIX: Record<
  string,
  Record<string, ImdgSegregationCode>
> = {
  "1": {
    "1": "X",
    "2": "X",
    "3": "X",
    "4": "X",
    "5": "X",
    "6": "X",
    "7": "X",
    "8": "X",
    "9": "X",
  },
  "2.1": {
    "1": "X",
    "2.1": "0",
    "2.2": "0",
    "2.3": "0",
    "3": "2",
    "4.1": "1",
    "4.2": "2",
    "4.3": "0",
    "5.1": "2",
    "5.2": "2",
    "6.1": "0",
    "7": "1",
    "8": "1",
    "9": "0",
  },
  "2.2": {
    "1": "X",
    "2.1": "0",
    "2.2": "0",
    "2.3": "0",
    "3": "1",
    "4.1": "0",
    "4.2": "1",
    "4.3": "0",
    "5.1": "0",
    "5.2": "1",
    "6.1": "0",
    "7": "0",
    "8": "0",
    "9": "0",
  },
  "2.3": {
    "1": "X",
    "2.1": "0",
    "2.2": "0",
    "2.3": "0",
    "3": "2",
    "4.1": "0",
    "4.2": "1",
    "4.3": "0",
    "5.1": "1",
    "5.2": "2",
    "6.1": "0",
    "7": "1",
    "8": "0",
    "9": "0",
  },
  "3": {
    "1": "X",
    "2.1": "2",
    "2.2": "1",
    "2.3": "2",
    "3": "0",
    "4.1": "0",
    "4.2": "2",
    "4.3": "1",
    "5.1": "2",
    "5.2": "2",
    "6.1": "0",
    "7": "1",
    "8": "X",
    "9": "0",
  },
  "4.1": {
    "1": "X",
    "2.1": "1",
    "2.2": "0",
    "2.3": "0",
    "3": "0",
    "4.1": "0",
    "4.2": "1",
    "4.3": "0",
    "5.1": "2",
    "5.2": "2",
    "6.1": "0",
    "7": "1",
    "8": "1",
    "9": "0",
  },
  "4.2": {
    "1": "X",
    "2.1": "2",
    "2.2": "1",
    "2.3": "1",
    "3": "2",
    "4.1": "1",
    "4.2": "0",
    "4.3": "1",
    "5.1": "2",
    "5.2": "2",
    "6.1": "1",
    "7": "1",
    "8": "1",
    "9": "0",
  },
  "4.3": {
    "1": "X",
    "2.1": "0",
    "2.2": "0",
    "2.3": "0",
    "3": "1",
    "4.1": "0",
    "4.2": "1",
    "4.3": "0",
    "5.1": "2",
    "5.2": "2",
    "6.1": "0",
    "7": "1",
    "8": "1",
    "9": "0",
  },
  "5.1": {
    "1": "X",
    "2.1": "2",
    "2.2": "0",
    "2.3": "1",
    "3": "2",
    "4.1": "2",
    "4.2": "2",
    "4.3": "2",
    "5.1": "0",
    "5.2": "2",
    "6.1": "1",
    "7": "1",
    "8": "2",
    "9": "0",
  },
  "5.2": {
    "1": "X",
    "2.1": "2",
    "2.2": "1",
    "2.3": "2",
    "3": "2",
    "4.1": "2",
    "4.2": "2",
    "4.3": "2",
    "5.1": "2",
    "5.2": "0",
    "6.1": "1",
    "7": "2",
    "8": "2",
    "9": "0",
  },
  "6.1": {
    "1": "X",
    "2.1": "0",
    "2.2": "0",
    "2.3": "0",
    "3": "0",
    "4.1": "0",
    "4.2": "1",
    "4.3": "0",
    "5.1": "1",
    "5.2": "1",
    "6.1": "0",
    "7": "1",
    "8": "0",
    "9": "0",
  },
  "7": {
    "1": "X",
    "2.1": "1",
    "2.2": "0",
    "2.3": "1",
    "3": "1",
    "4.1": "1",
    "4.2": "1",
    "4.3": "1",
    "5.1": "1",
    "5.2": "2",
    "6.1": "1",
    "7": "0",
    "8": "1",
    "9": "0",
  },
  "8": {
    "1": "X",
    "2.1": "1",
    "2.2": "0",
    "2.3": "0",
    "3": "X",
    "4.1": "1",
    "4.2": "1",
    "4.3": "1",
    "5.1": "2",
    "5.2": "2",
    "6.1": "0",
    "7": "1",
    "8": "0",
    "9": "0",
  },
  "9": {
    "1": "X",
    "2.1": "0",
    "2.2": "0",
    "2.3": "0",
    "3": "0",
    "4.1": "0",
    "4.2": "0",
    "4.3": "0",
    "5.1": "0",
    "5.2": "0",
    "6.1": "0",
    "7": "0",
    "8": "0",
    "9": "0",
  },
};

// ============================================================================
// 2. CALCULATION ENGINE CLASS
// ============================================================================

export class DangerousGoodsSegregationEngine {
  /**
   * Evaluates pairwise segregation code and severity between two hazard classes under IMDG 7.2.4.
   */
  public static evaluatePairwiseSegregation(
    classA: string,
    classB: string,
  ): {
    code: ImdgSegregationCode;
    severity: "COMPATIBLE" | "DISTANCE_REQUIRED" | "PROHIBITED";
    description: string;
    advice: string;
  } {
    const normA = this.normalizeHazardClass(classA);
    const normB = this.normalizeHazardClass(classB);

    const code =
      IMDG_CLASS_SEGREGATION_MATRIX[normA]?.[normB] ||
      IMDG_CLASS_SEGREGATION_MATRIX[normB]?.[normA] ||
      "0";

    switch (code) {
      case "X":
        return {
          code: "X",
          severity: "PROHIBITED",
          description: `IMDG 7.2.4 Incompatible: Class ${classA} and Class ${classB} are strictly prohibited from co-loading.`,
          advice:
            "Must be segregated into completely separate transport units (containers / vehicles).",
        };
      case "4":
        return {
          code: "4",
          severity: "DISTANCE_REQUIRED",
          description: `IMDG Grado 4: Class ${classA} and ${classB} separated longitudinally by intervening hold.`,
          advice:
            "Prohibited in the same CTU / container. Distinct cargo holds required aboard vessel.",
        };
      case "3":
        return {
          code: "3",
          severity: "DISTANCE_REQUIRED",
          description: `IMDG Grado 3: Class ${classA} and ${classB} separated by complete compartment.`,
          advice:
            "Prohibited in the same container. Requires independent compartments.",
        };
      case "2":
        return {
          code: "2",
          severity: "DISTANCE_REQUIRED",
          description: `IMDG Grado 2: Class ${classA} and ${classB} separated from (min 6 meters).`,
          advice: "Cannot be loaded in the same standard closed container.",
        };
      case "1":
        return {
          code: "1",
          severity: "DISTANCE_REQUIRED",
          description: `IMDG Grado 1: Class ${classA} and ${classB} away from (min 3 meters).`,
          advice:
            "Allowed in same container only with watertight packaging and segregation bulkheads.",
        };
      case "0":
      default:
        return {
          code: "0",
          severity: "COMPATIBLE",
          description: `Compatible: Class ${classA} and Class ${classB} have no general segregation restriction.`,
          advice:
            "Co-loading permitted subject to certified UN packaging and proper lashing.",
        };
    }
  }

  /**
   * Evaluates IMO vessel stowage position (On Deck vs Under Deck) across cargo and passenger vessels.
   */
  public static validateVesselStowage(
    itemId: string,
    unNumber: string,
    category: StowageCategory,
    vesselType: VesselType,
    position: StowagePosition,
  ): StowageValidationResult {
    let isPermitted = true;
    let notes = `Stowage Category ${category} permitted ${position} on ${vesselType}.`;

    switch (category) {
      case "A":
        // Permitted On deck or Under deck on cargo and passenger ships
        isPermitted = true;
        break;
      case "B":
        // Cargo ship: On deck or Under deck. Passenger ship: ONLY On deck.
        if (vesselType === "PASSENGER_SHIP" && position === "UNDER_DECK") {
          isPermitted = false;
          notes =
            "Category B prohibited UNDER_DECK on passenger vessels carrying passengers. Must be stowed ON_DECK.";
        }
        break;
      case "C":
        // On deck only on cargo and passenger ships
        if (position === "UNDER_DECK") {
          isPermitted = false;
          notes =
            "Category C prohibited UNDER_DECK on all vessels. Must be stowed ON_DECK only.";
        }
        break;
      case "D":
        // On deck only on cargo ships; PROHIBITED on passenger ships
        if (vesselType === "PASSENGER_SHIP") {
          isPermitted = false;
          notes = "Category D strictly PROHIBITED on passenger vessels.";
        } else if (position === "UNDER_DECK") {
          isPermitted = false;
          notes =
            "Category D prohibited UNDER_DECK on cargo ships. Must be stowed ON_DECK only.";
        }
        break;
      case "E":
        // On deck or Under deck on cargo ships; PROHIBITED on passenger ships
        if (vesselType === "PASSENGER_SHIP") {
          isPermitted = false;
          notes = "Category E strictly PROHIBITED on passenger vessels.";
        }
        break;
    }

    return {
      itemId,
      unNumber,
      stowageCategory: category,
      vesselType,
      stowagePosition: position,
      isPermitted,
      notes,
    };
  }

  /**
   * Evaluates ADR 1.1.3.6 1,000-point exemption calculation.
   */
  public static calculateAdr1000Points(
    items: DangerousGoodsItemInput[],
  ): AdrExemptionAssessment {
    let totalPoints = 0;

    for (const item of items) {
      const cat = item.adrTransportCategory ?? 2;
      const net = item.netQuantity;

      let multiplier = 1;
      switch (cat) {
        case 0:
          multiplier = 50; // Special high-hazard (points rapidly exceed)
          break;
        case 1:
          multiplier = 50;
          break;
        case 2:
          multiplier = 3;
          break;
        case 3:
          multiplier = 1;
          break;
        case 4:
          multiplier = 0; // Unlimited quantity without points
          break;
        default:
          multiplier = 3;
      }

      totalPoints += net * multiplier;
    }

    totalPoints = Number(totalPoints.toFixed(2));
    const is1000PointExempt = totalPoints <= 1000;

    return {
      totalPoints,
      is1000PointExempt,
      requiresOrangePlates: !is1000PointExempt,
      requiresAdrDriverCert: !is1000PointExempt,
      summary: is1000PointExempt
        ? `ADR 1.1.3.6 Exempt (${totalPoints} / 1000 pts). Orange plates and ADR driver license not mandatory.`
        : `ADR Full Regulation (${totalPoints} pts > 1000 limit). Orange plates, driver certificate, and 8kg fire extinguishers mandatory.`,
    };
  }

  /**
   * Validates IATA DGR air cargo restrictions (Passenger aircraft vs CAO).
   */
  public static validateIataRestrictions(
    item: DangerousGoodsItemInput,
  ): IataDgrAircraftCheck {
    const net = item.netQuantity;
    // Default passenger and cargo limits if not specified
    const paxLimit =
      item.iataPassengerAircraftLimitKgOrL !== undefined
        ? item.iataPassengerAircraftLimitKgOrL
        : 5.0;
    const caoLimit =
      item.iataCargoAircraftOnlyLimitKgOrL !== undefined
        ? item.iataCargoAircraftOnlyLimitKgOrL
        : item.iataPassengerAircraftLimitKgOrL === undefined
          ? 60.0
          : paxLimit;

    // If limits are explicitly 0 or not applicable (e.g. non-air transport mode), mark as permitted
    const allowedOnPax = paxLimit > 0 && net <= paxLimit;
    const allowedOnCao = caoLimit > 0 && net <= caoLimit;
    const isCaoMandatory = !allowedOnPax && allowedOnCao;
    const isProhibited =
      item.iataCargoAircraftOnlyLimitKgOrL !== undefined &&
      !allowedOnPax &&
      !allowedOnCao;

    let notes = "Allowed on Passenger and Cargo Aircraft.";
    if (isProhibited) {
      notes = `Forbidden for air transport: Net quantity ${net} exceeds Cargo Aircraft Only limit (${caoLimit}).`;
    } else if (isCaoMandatory) {
      notes = `Cargo Aircraft Only (CAO) mandatory: Net quantity ${net} exceeds Passenger limit (${paxLimit}), within CAO limit (${caoLimit}).`;
    }

    // Special check for lithium batteries State of Charge (<= 30%)
    if (
      item.isLithiumBattery &&
      item.stateOfChargePct !== undefined &&
      item.stateOfChargePct > 30
    ) {
      return {
        itemId: item.id,
        unNumber: item.unNumber,
        allowedOnPassengerAircraft: false,
        allowedOnCargoAircraftOnly: false,
        isCaoMandatory: false,
        isProhibited: true,
        notes: `Forbidden on aircraft: Lithium battery State of Charge (${item.stateOfChargePct}%) exceeds IATA 30% maximum threshold.`,
      };
    }

    return {
      itemId: item.id,
      unNumber: item.unNumber,
      allowedOnPassengerAircraft: allowedOnPax,
      allowedOnCargoAircraftOnly: allowedOnCao,
      isCaoMandatory,
      isProhibited,
      notes,
    };
  }

  /**
   * Performs an exhaustive multimodal consignment audit across all co-loaded items.
   */
  public static auditConsignment(
    items: DangerousGoodsItemInput[],
    vesselContext?: {
      vesselType: VesselType;
      stowagePosition: StowagePosition;
    },
  ): DangerousGoodsConsignmentAudit {
    const segregationConflicts: PairwiseSegregationConflict[] = [];

    // Pairwise segregation checks
    for (let i = 0; i < items.length; i++) {
      for (let j = i + 1; j < items.length; j++) {
        const itemA = items[i];
        const itemB = items[j];

        const evalResult = this.evaluatePairwiseSegregation(
          itemA.primaryHazardClass,
          itemB.primaryHazardClass,
        );

        if (evalResult.severity !== "COMPATIBLE") {
          segregationConflicts.push({
            itemAId: itemA.id,
            itemAName: `${itemA.unNumber} - ${itemA.properShippingName}`,
            itemAClass: itemA.primaryHazardClass,
            itemBId: itemB.id,
            itemBName: `${itemB.unNumber} - ${itemB.properShippingName}`,
            itemBClass: itemB.primaryHazardClass,
            segregationCode: evalResult.code,
            severity: evalResult.severity,
            description: evalResult.description,
            remediationAdvice: evalResult.advice,
          });
        }
      }
    }

    // Stowage category checks
    const stowageValidations: StowageValidationResult[] = [];
    if (vesselContext) {
      for (const item of items) {
        const cat = item.stowageCategory || "A";
        const val = this.validateVesselStowage(
          item.id,
          item.unNumber,
          cat,
          vesselContext.vesselType,
          vesselContext.stowagePosition,
        );
        stowageValidations.push(val);
      }
    }

    // ADR & IATA calculations
    const adrAssessment = this.calculateAdr1000Points(items);
    const iataChecks = items.map((item) => this.validateIataRestrictions(item));

    const hasProhibitedSegregation = segregationConflicts.some(
      (c) => c.severity === "PROHIBITED",
    );
    const hasStowageViolations = stowageValidations.some((v) => !v.isPermitted);
    const hasIataProhibitions = iataChecks.some((c) => c.isProhibited);

    let overallStatus:
      | "COMPLIANT_SEGREGATED"
      | "INCOMPATIBLE_VIOLATION"
      | "SEGREGATION_REQUIRED" = "COMPLIANT_SEGREGATED";

    if (
      hasProhibitedSegregation ||
      hasStowageViolations ||
      hasIataProhibitions
    ) {
      overallStatus = "INCOMPATIBLE_VIOLATION";
    } else if (segregationConflicts.length > 0) {
      overallStatus = "SEGREGATION_REQUIRED";
    }

    const isFullyCompliant = overallStatus === "COMPLIANT_SEGREGATED";

    let auditSummary =
      "Consignment fully compliant with IMDG, ADR, and IATA regulations.";
    if (hasProhibitedSegregation) {
      auditSummary =
        "CRITICAL INCOMPATIBILITY: Prohibited hazardous substances detected in same consignment.";
    } else if (hasStowageViolations) {
      auditSummary =
        "STOWAGE VIOLATION: Substance prohibited in designated vessel position.";
    } else if (segregationConflicts.length > 0) {
      auditSummary = `SEGREGATION REQUIRED: ${segregationConflicts.length} item pair(s) require physical distance or bulkheads.`;
    }

    return {
      isFullyCompliant,
      overallStatus,
      totalItems: items.length,
      segregationConflicts,
      stowageValidations,
      adrAssessment,
      iataChecks,
      auditSummary,
    };
  }

  private static normalizeHazardClass(hazardClass: string): string {
    const trimmed = hazardClass.trim();
    if (trimmed.startsWith("1.")) return "1";
    if (trimmed.startsWith("2.1")) return "2.1";
    if (trimmed.startsWith("2.2")) return "2.2";
    if (trimmed.startsWith("2.3")) return "2.3";
    if (trimmed.startsWith("3")) return "3";
    if (trimmed.startsWith("4.1")) return "4.1";
    if (trimmed.startsWith("4.2")) return "4.2";
    if (trimmed.startsWith("4.3")) return "4.3";
    if (trimmed.startsWith("5.1")) return "5.1";
    if (trimmed.startsWith("5.2")) return "5.2";
    if (trimmed.startsWith("6.1")) return "6.1";
    if (trimmed.startsWith("7")) return "7";
    if (trimmed.startsWith("8")) return "8";
    if (trimmed.startsWith("9")) return "9";
    return trimmed;
  }
}
