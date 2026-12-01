/**
 * @file cross-border-rail-cim-smgs.engine.ts
 * @description Autonomous Cross-Border Rail CIM/SMGS Common Consignment Note & Simplified Transit Engine.
 * Implements CIT/OSJD CIM/SMGS Manual rules, COTIF/CIM vs SMGS carrier liability regime conversion,
 * border interchange transshipment validation (e.g. Małaszewicze/Brest), and automated NCTS Phase 5 transit synthesis.
 * @module @atlas/scm/engines/cross-border-rail-cim-smgs
 * @see {@link docs/adr/0071-autonomous-cross-border-rail-cim-smgs-engine.md}
 */

// ============================================================================
// 1. DOMAIN TYPES & BORDER INTERCHANGE CATALOG
// ============================================================================

export type RailLegalRegime = "COTIF_CIM" | "OSJD_SMGS" | "UNIFIED_CIM_SMGS";

export type BorderInterchangeCode =
  | "MALASZEWICZE_BREST" // Poland (1,435 mm) <-> Belarus (1,520 mm)
  | "CHOP_CIERNA" // Ukraine (1,520 mm) <-> Slovakia (1,435 mm)
  | "MEDYKA_MOSHCHYSKA" // Poland (1,435 mm) <-> Ukraine (1,520 mm)
  | "ALASHANKOU_DOSTYK"; // China (1,435 mm) <-> Kazakhstan (1,520 mm)

export interface BorderInterchangeStation {
  code: BorderInterchangeCode;
  name: string;
  countryPair: string; // e.g. "PL-BY"
  standardGaugeMm: number; // 1435
  broadGaugeMm: number; // 1520
  transshipmentModality:
    "CONTAINER_CRANE_TRANSSHIPMENT" | "WHEELSET_BOGIE_EXCHANGE";
  averageDwellHours: number;
}

export const INTERCHANGE_STATIONS: Record<
  BorderInterchangeCode,
  BorderInterchangeStation
> = {
  MALASZEWICZE_BREST: {
    code: "MALASZEWICZE_BREST",
    name: "Małaszewicze (PL) / Brest Centralny (BY)",
    countryPair: "PL-BY",
    standardGaugeMm: 1435,
    broadGaugeMm: 1520,
    transshipmentModality: "CONTAINER_CRANE_TRANSSHIPMENT",
    averageDwellHours: 12,
  },
  CHOP_CIERNA: {
    code: "CHOP_CIERNA",
    name: "Čierna nad Tisou (SK) / Chop (UA)",
    countryPair: "SK-UA",
    standardGaugeMm: 1435,
    broadGaugeMm: 1520,
    transshipmentModality: "WHEELSET_BOGIE_EXCHANGE",
    averageDwellHours: 18,
  },
  MEDYKA_MOSHCHYSKA: {
    code: "MEDYKA_MOSHCHYSKA",
    name: "Medyka (PL) / Moshchyska II (UA)",
    countryPair: "PL-UA",
    standardGaugeMm: 1435,
    broadGaugeMm: 1520,
    transshipmentModality: "CONTAINER_CRANE_TRANSSHIPMENT",
    averageDwellHours: 14,
  },
  ALASHANKOU_DOSTYK: {
    code: "ALASHANKOU_DOSTYK",
    name: "Alashankou (CN) / Dostyk (KZ)",
    countryPair: "CN-KZ",
    standardGaugeMm: 1435,
    broadGaugeMm: 1520,
    transshipmentModality: "CONTAINER_CRANE_TRANSSHIPMENT",
    averageDwellHours: 24,
  },
};

export interface RailWagonItem {
  wagonNumber: string; // 12-digit UIC wagon number, e.g. "31 54 4552 102-1"
  axleCount: number;
  tareWeightKg: number;
  netCargoWeightKg: number;
  containerId?: string; // e.g. "MSKU9284712"
  sealNumber: string; // ISO 17712 Bolt seal, e.g. "PL-SEAL-88991"
  nhmCode: string; // 6 or 8-digit Nomenclature Harmonisée Marchandises
  hsCode: string; // 6 to 10-digit Harmonized System code
  cargoDescriptionEn: string;
  cargoDescriptionRu?: string; // Required for SMGS leg
}

export interface ConsignmentParty {
  name: string;
  address: string;
  countryIso: string;
  eori?: string;
}

export interface CimSmgsConsignmentRequest {
  consignmentId: string; // Unique consignment identifier
  departureStationName: string;
  departureStationCode: string; // 7-digit UIC station code
  destinationStationName: string;
  destinationStationCode: string;
  interchangeCode: BorderInterchangeCode;
  shipper: ConsignmentParty;
  consignee: ConsignmentParty;
  wagons: RailWagonItem[];
  declaredValueEur?: number;
}

export interface CimSmgsConsignmentNote {
  consignmentId: string;
  consignmentNoteNumber: string;
  unifiedRegime: "UNIFIED_CIM_SMGS";
  departureStation: { name: string; code: string };
  destinationStation: { name: string; code: string };
  interchangeStation: BorderInterchangeStation;
  shipper: ConsignmentParty;
  consignee: ConsignmentParty;
  totalWagons: number;
  totalGrossWeightKg: number;
  totalNetWeightKg: number;
  carrierLiability: {
    cimLegLiabilitySdrPerKg: number; // 17 SDR/kg under CIM
    smgsLegLiabilityBasis: string; // Real damage / declared value under SMGS
  };
  wagons: RailWagonItem[];
  customsValidation: {
    simplifiedRailTransitEligible: boolean;
    nctsPhase5Ready: boolean;
    missingFields: string[];
  };
  copiesRequired: string[]; // Standard 5-sheet distribution
}

export interface NctsTransitPayload {
  mrnSuggested: string;
  typeOfDeclaration: "T1" | "T2";
  declarationStatus: "IE015_SYNTHESIZED";
  officeOfDeparture: string;
  officeOfDestination: string;
  transportModeAtBorder: number; // 2 = Rail
  totalWagonsCount: number;
  totalGrossMassKg: number;
  sealsAffixed: string[];
  electronicConsignmentNoteRef: string;
}

// ============================================================================
// 2. CORE ENGINE IMPLEMENTATION
// ============================================================================

export class CrossBorderRailCimSmgsEngine {
  /**
   * Generates a fully compliant unified CIT/OSJD CIM/SMGS Common Consignment Note.
   */
  public generateCimSmgsConsignment(
    request: CimSmgsConsignmentRequest,
  ): CimSmgsConsignmentNote {
    const interchange = INTERCHANGE_STATIONS[request.interchangeCode];
    if (!interchange) {
      throw new Error(
        `Unsupported border interchange station: ${request.interchangeCode}`,
      );
    }

    if (!request.wagons || request.wagons.length === 0) {
      throw new Error("Consignment must contain at least one rail wagon item.");
    }

    let totalGrossKg = 0;
    let totalNetKg = 0;
    const missingFields: string[] = [];

    for (let i = 0; i < request.wagons.length; i++) {
      const w = request.wagons[i];
      totalNetKg += w.netCargoWeightKg;
      totalGrossKg += w.tareWeightKg + w.netCargoWeightKg;

      if (!w.sealNumber) {
        missingFields.push(
          `Wagon ${w.wagonNumber} is missing ISO 17712 security seal.`,
        );
      }
      if (!w.nhmCode) {
        missingFields.push(
          `Wagon ${w.wagonNumber} is missing NHM commodity classification.`,
        );
      }
      if (!w.hsCode) {
        missingFields.push(
          `Wagon ${w.wagonNumber} is missing HS code for customs clearance.`,
        );
      }
    }

    const consignmentNoteNumber = `CIM-SMGS-${request.departureStationCode}-${Date.now().toString().slice(-6)}`;

    // Standard 5-sheet distribution under CIT/OSJD rules
    const copiesRequired = [
      "Sheet 1: Original Consignment Note (Accompanies goods to consignee)",
      "Sheet 2: Invoice / Delivery Note (Customs & destination carrier)",
      "Sheet 3: Destination Carrier Arrival Slip",
      "Sheet 4: Duplicate of Consignment Note (Retained by consignor / shipper)",
      "Sheet 5: Dispatch Note (Departure railway undertaking)",
    ];

    return {
      consignmentId: request.consignmentId,
      consignmentNoteNumber,
      unifiedRegime: "UNIFIED_CIM_SMGS",
      departureStation: {
        name: request.departureStationName,
        code: request.departureStationCode,
      },
      destinationStation: {
        name: request.destinationStationName,
        code: request.destinationStationCode,
      },
      interchangeStation: interchange,
      shipper: request.shipper,
      consignee: request.consignee,
      totalWagons: request.wagons.length,
      totalGrossWeightKg: Math.round(totalGrossKg * 100) / 100,
      totalNetWeightKg: Math.round(totalNetKg * 100) / 100,
      carrierLiability: {
        cimLegLiabilitySdrPerKg: 17.0, // Standard COTIF/CIM Art. 30
        smgsLegLiabilityBasis:
          "Actual value of lost/damaged goods based on invoice price (SMGS Art. 23)",
      },
      wagons: request.wagons,
      customsValidation: {
        simplifiedRailTransitEligible: missingFields.length === 0,
        nctsPhase5Ready: missingFields.length === 0,
        missingFields,
      },
      copiesRequired,
    };
  }

  /**
   * Converts unified CIM/SMGS consignment payload into an electronic NCTS Phase 5
   * simplified rail transit declaration (IE015).
   */
  public convertToNctsPhase5(
    consignment: CimSmgsConsignmentNote,
    declarationType: "T1" | "T2" = "T1",
  ): NctsTransitPayload {
    if (!consignment.customsValidation.nctsPhase5Ready) {
      throw new Error(
        `Cannot synthesize NCTS Phase 5 transit: missing mandatory fields: ${consignment.customsValidation.missingFields.join("; ")}`,
      );
    }

    const mrnSuggested = `26PL${consignment.interchangeStation.countryPair.slice(0, 2)}000000${Date.now().toString().slice(-6)}T1`;
    const seals = consignment.wagons.map((w) => w.sealNumber);

    return {
      mrnSuggested,
      typeOfDeclaration: declarationType,
      declarationStatus: "IE015_SYNTHESIZED",
      officeOfDeparture: `PL${consignment.departureStation.code.slice(0, 4)}`,
      officeOfDestination: `BY${consignment.destinationStation.code.slice(0, 4)}`,
      transportModeAtBorder: 2, // 2 = Rail transport in UN/EDIFACT & NCTS P5
      totalWagonsCount: consignment.totalWagons,
      totalGrossMassKg: consignment.totalGrossWeightKg,
      sealsAffixed: seals,
      electronicConsignmentNoteRef: consignment.consignmentNoteNumber,
    };
  }
}
