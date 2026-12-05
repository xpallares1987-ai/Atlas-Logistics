/**
 * @file types.ts
 * @description Domain types for the Predictive Port Congestion & AIS Berth Delay
 * Early Warning Engine: geofence zones, Iberian port hubs, AIS vessel positions,
 * berth calls, berth collisions, drayage appointments and D&D suspension certificates.
 * @module @atlas/shared/port-congestion/types
 * @see ../port-congestion.ts
 */

export type GeoPoint = [number, number]; // [longitude, latitude]
export type GeoPolygon = GeoPoint[];

export type PortZoneType = "ANCHORAGE" | "CHANNEL" | "BERTH" | "GATE_DRAYAGE";
export type VesselOperationalStatus =
  "AT_BERTH" | "ANCHORED_DWELL" | "UNDERWAY_CHANNEL" | "APPROACHING_OFFSHORE";

export interface PortGeofenceZone {
  id: string;
  name: string;
  portCode: string; // 'ESBCN' | 'ESVLC' | 'ESALG'
  terminalName?: string; // 'BEST' | 'APM' | 'CSP' | 'MSC' | 'TTI'
  type: PortZoneType;
  coordinates: GeoPolygon;
  capacityVessels: number;
  description: string;
}

export interface IberianPortHub {
  portCode: string;
  name: string;
  country: string;
  centroid: GeoPoint;
  terminals: string[];
  zones: PortGeofenceZone[];
  congestionIndex: number; // 0 - 100
  anchorageDwellAvgHours: number;
  vesselsAtAnchorage: number;
  gateTurnTimeMinutesAvg: number;
  landsideFacilities: string[]; // 'BCN_RAIL_HUB', 'BCN_ZAL_HUB', 'VLC_MASSANASSA_HUB'
}

export interface VesselAisPosition {
  mmsi: string;
  imo: string;
  vesselName: string;
  callSign: string;
  flag: string;
  carrier: string; // 'MAERSK' | 'MSC' | 'CMA_CGM' | 'HAPAG_LLOYD' | 'ONE'
  coordinates: GeoPoint;
  sogKnots: number; // Speed Over Ground
  cogDegrees: number; // Course Over Ground
  headingDegrees: number;
  navStatus: string;
  currentZoneId?: string;
  currentZoneType?: PortZoneType;
  operationalStatus: VesselOperationalStatus;
  anchorageEntryTime?: string;
  dwellHours: number;
  destinationPortCode: string;
  eta: string;
  assignedTerminal?: string;
  assignedBerth?: string;
  isDwellWarning: boolean; // dwellHours > 24h
  isDwellCritical: boolean; // dwellHours > 48h
}

export interface ScheduledBerthCall {
  callId: string;
  portCode: string;
  terminalName: string;
  berthId: string;
  vesselName: string;
  imo: string;
  carrier: string;
  etaPlanned: string; // ISO string
  etdPlanned: string; // ISO string
  movesEstimatedTeu: number;
  craneGangs: number;
}

export interface BerthCollision {
  collisionId: string;
  portCode: string;
  terminalName: string;
  berthId: string;
  vesselA: ScheduledBerthCall;
  vesselB: ScheduledBerthCall;
  overlapMinutes: number;
  conflictStart: string;
  conflictEnd: string;
  projectedDelayHours: number;
  resolutionRecommendation: string;
  resolved?: boolean;
}

export interface DrayageAppointment {
  appointmentId: string;
  truckingCompany: string;
  licensePlate: string;
  driverName: string;
  containerNo: string;
  corridorHub: "BCN_RAIL_HUB" | "BCN_ZAL_HUB" | "VLC_MASSANASSA_HUB";
  transportMode: "TREN" | "CAMION_LONA";
  targetPortCode: string;
  terminalName: string;
  vesselName: string;
  originalSlotStart: string;
  originalSlotEnd: string;
  adjustedSlotStart: string;
  adjustedSlotEnd: string;
  status: "SCHEDULED" | "ADJUSTED_WARNING" | "CANCELLED_HOLD";
  terminalGateWaitMinutesEstimate: number;
  intermodalAlertNote?: string;
}

export interface DDSuspensionCertificate {
  certificateId: string;
  timestamp: string;
  portCode: string;
  portName: string;
  terminalName: string;
  vesselName: string;
  containerNo: string;
  reason:
    | "PORT_CONGESTION_ANCHORAGE_DWELL"
    | "BERTH_COLLISION_DELAY"
    | "TERMINAL_GATE_APPOINTMENT_UNAVAILABLE";
  regulatoryBasis:
    "FMC 46 CFR Part 541 / OSRA 2022" | "EU Port Services Regulation 2017/352";
  freeTimeClockStatus: "TOLLED_SUSPENDED";
  dwellOrDelayHours: number;
  issuer:
    "ADMIN (SuperAdmin / Systems Lead)" | "TEST01 (Team Leader Customer01)";
  digitalSignatureHash: string; // SHA-256 hex digest
  qrCodeDigest: string;
  legalNoticeText: string;
}
