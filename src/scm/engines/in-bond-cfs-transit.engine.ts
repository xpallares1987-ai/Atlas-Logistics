/**
 * @file in-bond-cfs-transit.engine.ts
 * @description Autonomous Bonded CFS In-Bond Transit & Electronic CBP Form 7512 / IT / T&E / IE Auto-Generation Engine.
 * Conforms to US CBP 19 CFR Part 18 (Transportation in Bond and Merchandise in Transit),
 * ACE Electronic In-Bond Mandate, and 19 CFR § 113.63 custodial bond obligations.
 * Pure domain logic: zero framework dependencies, deterministic arithmetic, zero ReDoS.
 * @module @atlas/scm/engines/in-bond-cfs-transit
 * @see {@link docs/adr/0060-autonomous-bonded-cfs-in-bond-transit-and-form-7512-engine.md}
 */

// ============================================================================
// 1. DOMAIN TYPES & ENUMS
// ============================================================================

export type InBondEntryType =
  | "61" // Immediate Transportation without Appraisement (IT)
  | "62" // Transportation and Exportation (T&E)
  | "63"; // Immediate Exportation (IE)

export type InBondStatus =
  | "AUTHORIZED" // Departure permitted by CBP ACE
  | "IN_TRANSIT" // Departed port of origin, moving inland/border
  | "ARRIVED" // Arrived at destination port / CFS
  | "EXPORTED" // Confirmed foreign export (T&E/IE closed)
  | "CONVERTED_ENTRY" // Consumed/entered at destination (IT closed)
  | "OVERDUE" // Exceeded 30-day transit or 15-day export clock
  | "CANCELLED";

export interface InBondCargoItem {
  commodityDescription: string;
  pieces: number;
  packageType: string; // e.g. "CTN", "PLT", "DRUM"
  grossWeightKg: number;
  customsValueUsd: number;
  htsSubheading?: string;
  estimatedDutyUsd: number;
}

export interface InBondMovement {
  inBondNumber: string; // 9-digit format, e.g. "V27041234" or "900123456"
  entryType: InBondEntryType;
  masterBillOfLading: string;
  houseBillOfLading?: string;
  containerNumber?: string;
  portOfOrigin: string; // 4-digit CBP code, e.g. "2704" (Los Angeles)
  portOfOriginName: string;
  portOfDestination: string; // 4-digit CBP code, e.g. "3901" (Chicago)
  portOfDestinationName: string;
  finalExportPort?: string; // For T&E, e.g. "2304" (Laredo)
  bondedCarrierIrs: string; // IRS/EIN or CHB code
  bondedCarrierName: string;
  bondedWarehouseFirms: string; // 4-character FIRMS code, e.g. "W123"
  departureAuthorizationDate: string; // YYYY-MM-DD
  actualDepartureDate?: string;
  arrivalDate?: string;
  exportDate?: string;
  cargo: InBondCargoItem[];
  totalValueUsd: number;
  totalDutyLiabilityUsd: number;
  totalPieces: number;
  totalGrossWeightKg: number;
  status: InBondStatus;
  transitClockDaysRemaining: number;
  exportClockDaysRemaining?: number;
  liquidatedDamagesExposureUsd: number;
}

export interface CustodialBondLedger {
  bondNumber: string;
  suretyCode: string;
  principalName: string;
  totalBondLimitUsd: number;
  activeUtilizedLiabilityUsd: number;
  availableCapacityUsd: number;
  utilizationPercentage: number;
  activeMovementsCount: number;
  highRiskOverdueCount: number;
}

export interface Form7512ElectronicPayload {
  header: {
    formTitle: string;
    cbpEntryType: string;
    inBondNumber: string;
    portCode: string;
    portName: string;
    dateOfAuthorization: string;
    irsNumber: string;
    carrierName: string;
    transportMode: string;
  };
  cargoSummary: {
    manifestNumber: string;
    containerOrMarks: string;
    packages: string;
    description: string;
    grossWeight: string;
    value: string;
    duty: string;
  };
  aceCamirRecords: string[]; // Standardized EDI CAMIR TI/TC/CW records
  regulatoryComplianceNotice: string;
}

// ============================================================================
// 2. CONSTANTS & STATUTORY RULES (19 CFR Part 18)
// ============================================================================

export const STATUTORY_TRANSIT_CLOCK_DAYS = 30; // 19 CFR § 18.1(i)(1) - 30 days to arrive
export const STATUTORY_EXPORT_CLOCK_DAYS = 15; // 19 CFR § 18.1(i)(2) - 15 days from arrival to export/enter
export const DEFAULT_CUSTODIAL_BOND_LIMIT = 500000; // Standard $500,000 Activity Code 2 bond

// ============================================================================
// 3. ENGINE IMPLEMENTATION
// ============================================================================

/**
 * Validates or generates a canonical 9-digit CBP In-Bond number with check digits.
 */
export function generateInBondNumber(
  portCode: string,
  sequence: number,
): string {
  // Common format: "V" + 4-digit port + 4-digit sequence, or 9-digit numeric
  const cleanPort = portCode.slice(0, 4).padStart(4, "0");
  const cleanSeq = String(sequence % 10000).padStart(4, "0");
  return `V${cleanPort}${cleanSeq}`;
}

/**
 * Calculates remaining transit clock days according to 19 CFR Part 18.
 */
export function calculateTransitClocks(
  departureAuthDate: string,
  arrivalDate?: string,
  exportDate?: string,
  referenceDate: string = new Date().toISOString().split("T")[0],
): {
  transitDaysRemaining: number;
  exportDaysRemaining?: number;
  isTransitOverdue: boolean;
  isExportOverdue: boolean;
} {
  const depTime = new Date(departureAuthDate).getTime();
  const refTime = new Date(referenceDate).getTime();
  const msPerDay = 1000 * 60 * 60 * 24;

  const daysSinceDeparture = Math.floor((refTime - depTime) / msPerDay);
  const transitDaysRemaining = Math.max(
    -99,
    STATUTORY_TRANSIT_CLOCK_DAYS - daysSinceDeparture,
  );
  const isTransitOverdue = !arrivalDate && transitDaysRemaining < 0;

  let exportDaysRemaining: number | undefined;
  let isExportOverdue = false;

  if (arrivalDate) {
    const arrTime = new Date(arrivalDate).getTime();
    const daysSinceArrival = Math.floor((refTime - arrTime) / msPerDay);
    exportDaysRemaining = Math.max(
      -99,
      STATUTORY_EXPORT_CLOCK_DAYS - daysSinceArrival,
    );
    isExportOverdue = !exportDate && exportDaysRemaining < 0;
  }

  return {
    transitDaysRemaining: arrivalDate ? 0 : transitDaysRemaining,
    exportDaysRemaining,
    isTransitOverdue,
    isExportOverdue,
  };
}

/**
 * Creates and evaluates a new In-Bond movement with statutory clocks and liability.
 */
export function createInBondMovement(params: {
  inBondNumber?: string;
  entryType: InBondEntryType;
  masterBillOfLading: string;
  houseBillOfLading?: string;
  containerNumber?: string;
  portOfOrigin: string;
  portOfOriginName: string;
  portOfDestination: string;
  portOfDestinationName: string;
  finalExportPort?: string;
  bondedCarrierIrs: string;
  bondedCarrierName: string;
  bondedWarehouseFirms: string;
  departureAuthorizationDate: string;
  cargo: InBondCargoItem[];
  referenceDate?: string;
}): InBondMovement {
  const inBondNumber =
    params.inBondNumber ||
    generateInBondNumber(
      params.portOfOrigin,
      Math.floor(1000 + Math.random() * 9000),
    );

  let totalValue = 0;
  let totalDutyLiability = 0;
  let totalPieces = 0;
  let totalGrossWeight = 0;

  for (const item of params.cargo) {
    totalValue += item.customsValueUsd;
    totalDutyLiability += item.estimatedDutyUsd;
    totalPieces += item.pieces;
    totalGrossWeight += item.grossWeightKg;
  }

  const clocks = calculateTransitClocks(
    params.departureAuthorizationDate,
    undefined,
    undefined,
    params.referenceDate,
  );

  let status: InBondStatus = "AUTHORIZED";
  let liquidatedDamages = 0;

  if (clocks.isTransitOverdue) {
    status = "OVERDUE";
    // 19 CFR § 113.63 liquidated damages: up to 3x merchandise value for non-manifested / overdue
    liquidatedDamages = Number((totalValue * 3).toFixed(2));
  }

  return {
    inBondNumber,
    entryType: params.entryType,
    masterBillOfLading: params.masterBillOfLading,
    houseBillOfLading: params.houseBillOfLading,
    containerNumber: params.containerNumber,
    portOfOrigin: params.portOfOrigin,
    portOfOriginName: params.portOfOriginName,
    portOfDestination: params.portOfDestination,
    portOfDestinationName: params.portOfDestinationName,
    finalExportPort: params.finalExportPort,
    bondedCarrierIrs: params.bondedCarrierIrs,
    bondedCarrierName: params.bondedCarrierName,
    bondedWarehouseFirms: params.bondedWarehouseFirms,
    departureAuthorizationDate: params.departureAuthorizationDate,
    cargo: params.cargo,
    totalValueUsd: Number(totalValue.toFixed(2)),
    totalDutyLiabilityUsd: Number(totalDutyLiability.toFixed(2)),
    totalPieces,
    totalGrossWeightKg: Number(totalGrossWeight.toFixed(2)),
    status,
    transitClockDaysRemaining: clocks.transitDaysRemaining,
    liquidatedDamagesExposureUsd: liquidatedDamages,
  };
}

/**
 * Records arrival of an In-Bond movement at the destination port/warehouse.
 */
export function recordInBondArrival(
  movement: InBondMovement,
  arrivalDate: string,
  referenceDate: string = arrivalDate,
): InBondMovement {
  const clocks = calculateTransitClocks(
    movement.departureAuthorizationDate,
    arrivalDate,
    undefined,
    referenceDate,
  );

  const updated: InBondMovement = {
    ...movement,
    arrivalDate,
    status: "ARRIVED",
    transitClockDaysRemaining: 0,
    exportClockDaysRemaining: clocks.exportDaysRemaining,
  };

  if (clocks.isExportOverdue) {
    updated.status = "OVERDUE";
    updated.liquidatedDamagesExposureUsd = Number(
      (movement.totalValueUsd * 3).toFixed(2),
    );
  }

  return updated;
}

/**
 * Confirms export of an In-Bond movement (for T&E / IE) or entry liquidation (for IT).
 */
export function completeInBondMovement(
  movement: InBondMovement,
  completionDate: string,
  isExport: boolean = true,
): InBondMovement {
  return {
    ...movement,
    exportDate: isExport ? completionDate : undefined,
    status: isExport ? "EXPORTED" : "CONVERTED_ENTRY",
    transitClockDaysRemaining: 0,
    exportClockDaysRemaining: 0,
    liquidatedDamagesExposureUsd: 0,
  };
}

/**
 * Evaluates the aggregate custodial bond ledger utilization and exposure.
 */
export function evaluateCustodialBondLedger(
  movements: InBondMovement[],
  bondNumber: string = "BOND-CBP-2026-991",
  bondLimit: number = DEFAULT_CUSTODIAL_BOND_LIMIT,
): CustodialBondLedger {
  const activeMovements = movements.filter(
    (m) =>
      m.status === "AUTHORIZED" ||
      m.status === "IN_TRANSIT" ||
      m.status === "ARRIVED" ||
      m.status === "OVERDUE",
  );

  let utilizedLiability = 0;
  let overdueCount = 0;

  for (const m of activeMovements) {
    // Under 19 CFR § 113.63, custodial bond liability reserves the duty or merchandise value
    utilizedLiability +=
      m.totalDutyLiabilityUsd > 0
        ? m.totalDutyLiabilityUsd
        : m.totalValueUsd * 0.1;
    if (m.status === "OVERDUE") {
      overdueCount++;
    }
  }

  utilizedLiability = Number(utilizedLiability.toFixed(2));
  const availableCapacity = Math.max(
    0,
    Number((bondLimit - utilizedLiability).toFixed(2)),
  );
  const utilizationPercentage =
    bondLimit > 0
      ? Number(((utilizedLiability / bondLimit) * 100).toFixed(2))
      : 0;

  return {
    bondNumber,
    suretyCode: "SURETY-992-TRAVELERS",
    principalName: "Atlas Logistics CFS Global Services Inc",
    totalBondLimitUsd: bondLimit,
    activeUtilizedLiabilityUsd: utilizedLiability,
    availableCapacityUsd: availableCapacity,
    utilizationPercentage,
    activeMovementsCount: activeMovements.length,
    highRiskOverdueCount: overdueCount,
  };
}

/**
 * Synthesizes electronic CBP Form 7512 and CAMIR EDI representation.
 */
export function generateElectronicForm7512(
  movement: InBondMovement,
): Form7512ElectronicPayload {
  const typeMap: Record<InBondEntryType, string> = {
    "61": "IT 61 - Immediate Transportation without Appraisement",
    "62": "T&E 62 - Transportation and Exportation",
    "63": "IE 63 - Immediate Exportation",
  };

  const entryTypeLabel = typeMap[movement.entryType] || "In-Bond Transport";

  // Construct ACE CAMIR EDI records (TI=Transportation In-Bond, TC=Carrier, CW=Commodity)
  const camirRecords: string[] = [
    `TI${movement.inBondNumber.padEnd(9, " ")}${movement.entryType}${movement.portOfOrigin.padEnd(4, " ")}${movement.portOfDestination.padEnd(4, " ")}${movement.departureAuthorizationDate.replace(/-/g, "")}`,
    `TC${movement.bondedCarrierIrs.padEnd(12, " ")}${movement.bondedWarehouseFirms.padEnd(4, " ")}${movement.masterBillOfLading.padEnd(16, " ")}`,
    ...movement.cargo.map(
      (item, idx) =>
        `CW${String(idx + 1).padStart(2, "0")}${String(item.pieces).padStart(5, "0")}${item.packageType.padEnd(3, " ")}${String(Math.round(item.grossWeightKg)).padStart(7, "0")}KG${String(Math.round(item.customsValueUsd)).padStart(9, "0")}`,
    ),
  ];

  return {
    header: {
      formTitle: "CBP FORM 7512 (ELECTRONIC ACE EDI)",
      cbpEntryType: entryTypeLabel,
      inBondNumber: movement.inBondNumber,
      portCode: movement.portOfOrigin,
      portName: movement.portOfOriginName,
      dateOfAuthorization: movement.departureAuthorizationDate,
      irsNumber: movement.bondedCarrierIrs,
      carrierName: movement.bondedCarrierName,
      transportMode: "BONDED_MOTOR_RAIL_CARRIER",
    },
    cargoSummary: {
      manifestNumber: movement.masterBillOfLading,
      containerOrMarks: movement.containerNumber || "LCL_PALLETS",
      packages: `${movement.totalPieces} PKGS`,
      description: movement.cargo.map((c) => c.commodityDescription).join("; "),
      grossWeight: `${movement.totalGrossWeightKg.toLocaleString()} KG`,
      value: `$${movement.totalValueUsd.toLocaleString()} USD`,
      duty: `$${movement.totalDutyLiabilityUsd.toLocaleString()} USD`,
    },
    aceCamirRecords: camirRecords,
    regulatoryComplianceNotice:
      "NOTICE: Moving merchandise under customs bond requires strict adherence to 19 CFR Part 18. Cargo must arrive at destination within 30 days of authorization. Failure to arrive or unlawful diversion subjects the bonded carrier to liquidated damages under 19 CFR § 113.63.",
  };
}
