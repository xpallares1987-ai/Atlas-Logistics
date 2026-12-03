/**
 * @file rail-freight.types.ts
 * @description Domain types and status literals for the Intermodal Rail Freight & TEN-T Corridors module.
 * @module @atlas/frontend/types/rail-freight
 * @see {@link docs/adr/0020-modular-file-size-guardrails.md}
 */

export type RailFreightTab =
  | "CONSIGNMENTS"
  | "TRAIN_CONSIST"
  | "AXLE_AUDIT"
  | "TERMINAL_SLOTS"
  | "INTERMODAL_DISPATCH"
  | "INLAND_BARGE"
  | "GAUGE_AXLE_DISPATCH"
  | "CIM_SMGS_CONSIGNMENT"
  | "DRY_PORT_SLOTS";

export interface RailTerminalSlot {
  id: string;
  slotReference: string;
  terminalId: string;
  trainConsistId?: string | null;
  transportMode: string;
  direction: string;
  slotTime: string;
  status:
    | "RESERVED"
    | "CONFIRMED"
    | "GATE_IN"
    | "LOADING_UNLOADING"
    | "GATE_OUT"
    | "CANCELLED";
  containerIsoCode: string;
  bookingReference: string;
  drayageHaulier?: string | null;
  tractorPlate?: string | null;
  trailerPlate?: string | null;
  driverName?: string | null;
  driverLicense?: string | null;
  assignedTrackOrLane?: string | null;
  grossMassKg: number;
  sealNumber?: string | null;
  actualGateInTime?: string | null;
  actualGateOutTime?: string | null;
  remarks?: string | null;
  createdAt: string;
  updatedAt?: string | null;
}

export type RailLineCategory = "A" | "B" | "C" | "D";

export type RailConsignmentStatus =
  "PLANNED" | "TRAIN_FORMED" | "IN_TRANSIT" | "GAUGE_TRANSFERRED" | "DELIVERED";

export interface RailCorridor {
  id: string;
  name: string;
  code?: string;
}

export interface RailTerminal {
  id: string;
  name: string;
  countryCode?: string;
}

export interface RailWagon {
  id: string;
  uicWagonNumber: string;
  wagonSeries: string;
  tareWeightTonnes: number;
  numberOfAxles: number;
  maxPayloadCategoryD: number;
  isP400Certified?: boolean;
}

export interface RailTrainConsist {
  id: string;
  trainRunNumber: string;
  status: string;
  locomotiveSeries: string;
  tractionOperator: string;
  totalTrainLengthMeters: number;
  totalGrossMassTonnes: number;
  calculatedBrakePercentage: number;
}

export interface RailAllocation {
  id: string;
  positionInTrain?: number;
  utiType?: string;
  utiIdentification?: string;
  wagonTareWeightTonnes?: number;
  grossMassWagonTonnes?: number;
  axleLoadTonnes?: number;
  securitySealNumber?: string;
  payloadMassTonnes?: number;
  grossWagonMassTonnes?: number;
  calculatedAxleLoadTonnes?: number;
  sealNumber?: string;
  [key: string]: unknown;
}

export interface RailConsignment {
  id: string;
  cimNumber: string;
  status: RailConsignmentStatus;
  senderName: string;
  consigneeName: string;
  railwayUndertakingRu: string;
  totalGrossMassTonnes: number;
  totalTeu: number;
  nhmCommodityCode: string;
  declaredGoodsDescription?: string;
  ridHazardousClass?: string | null;
  unNumber?: string | null;
  customsStatus?: string;
  originTerminalId: string;
  destinationTerminalId: string;
  gaugeTransferTerminalId?: string;
  departureDate?: string;
  estimatedArrivalDate?: string;
  remarks?: string;
  responsibleRailwayOfficer?: string;
  allocations?: RailAllocation[];
}

export interface TrainPhysicsResult {
  totalTrainLengthMeters: number;
  totalGrossMassTonnes: number;
  calculatedBrakePercentage: number;
  isLengthCompliant: boolean;
  isBrakeCompliant: boolean;
  notes: string;
}

export interface AxleLoadResult {
  grossWagonMassTonnes: number;
  calculatedAxleLoadTonnes: number;
  maxAllowedAxleLoadTonnes: number;
  isCompliant: boolean;
  notes: string;
}
