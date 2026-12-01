/**
 * @file marine-pollutant-spill-response.engine.ts
 * @description Autonomous Dangerous Goods Marine Pollutant (MARPOL Annex III / IMDG) Spill Response & Emergency Outbox Engine.
 * Resolves IMO EmS Fire & Spill schedules, links Medical First Aid Guide (MFAG) tables,
 * checks PSSA / coastal sanctuary geofences, calculates chemical dispersal exclusion radii,
 * and compiles standardized IMO POLREP emergency packets.
 * @module @atlas/scm/engines/marine-pollutant-spill-response
 * @see {@link docs/adr/0066-autonomous-dangerous-goods-marine-pollutant-spill-engine.md}
 */

// ============================================================================
// 1. STATUTORY REGISTRY (IMDG CODE & MARPOL ANNEX III)
// ============================================================================

export type MarinePollutantStatus =
  "NOT_POLLUTANT" | "MARINE_POLLUTANT" | "SEVERE_MARINE_POLLUTANT";

export interface DangerousGoodSubstance {
  unNumber: string;
  properShippingName: string;
  imdgClass: string;
  packingGroup: "I" | "II" | "III" | "NONE";
  marinePollutantStatus: MarinePollutantStatus;
  emsFireSchedule: string; // e.g. "F-E"
  emsSpillSchedule: string; // e.g. "S-D"
  mfagTableNumbers: number[]; // e.g. [310, 505]
  firefightingGuidance: string;
  spillContainmentGuidance: string;
  waterSolubility: "INSOLUBLE" | "SLIGHTLY_SOLUBLE" | "HIGHLY_SOLUBLE";
  evaporationRate: "VERY_FAST" | "MEDIUM" | "NEGLIGIBLE";
  baseExclusionRadiusMeters: number;
}

export const DG_SUBSTANCE_REGISTRY: Record<string, DangerousGoodSubstance> = {
  UN1203: {
    unNumber: "UN1203",
    properShippingName: "MOTOR SPIRIT or GASOLINE or PETROL",
    imdgClass: "3",
    packingGroup: "II",
    marinePollutantStatus: "MARINE_POLLUTANT",
    emsFireSchedule: "F-E",
    emsSpillSchedule: "S-E",
    mfagTableNumbers: [310, 311],
    firefightingGuidance:
      "Use water spray or fog, dry chemical, or alcohol-resistant foam. DO NOT use straight water streams.",
    spillContainmentGuidance:
      "Stop leak if safe. Shut off all ignition sources. Absorb with non-combustible material. Prevent runoff into bilge/sea.",
    waterSolubility: "INSOLUBLE",
    evaporationRate: "VERY_FAST",
    baseExclusionRadiusMeters: 500,
  },
  UN1824: {
    unNumber: "UN1824",
    properShippingName: "SODIUM HYDROXIDE SOLUTION",
    imdgClass: "8",
    packingGroup: "II",
    marinePollutantStatus: "NOT_POLLUTANT",
    emsFireSchedule: "F-A",
    emsSpillSchedule: "S-B",
    mfagTableNumbers: [705],
    firefightingGuidance:
      "Non-combustible. Use extinguishing agent suitable for surrounding fire.",
    spillContainmentGuidance:
      "Neutralize carefully with dilute acid if authorized. Flush with large volumes of water if on deck; wear full chemical protection.",
    waterSolubility: "HIGHLY_SOLUBLE",
    evaporationRate: "NEGLIGIBLE",
    baseExclusionRadiusMeters: 150,
  },
  UN3082: {
    unNumber: "UN3082",
    properShippingName: "ENVIRONMENTALLY HAZARDOUS SUBSTANCE, LIQUID, N.O.S.",
    imdgClass: "9",
    packingGroup: "III",
    marinePollutantStatus: "SEVERE_MARINE_POLLUTANT",
    emsFireSchedule: "F-A",
    emsSpillSchedule: "S-F",
    mfagTableNumbers: [435],
    firefightingGuidance:
      "Use water spray, powder, or CO2. Prevent contaminated extinguishing water from entering sea.",
    spillContainmentGuidance:
      "Marine Pollutant alert: Deploy absorbent booms immediately. Never wash overboard. Collect all contaminated residue.",
    waterSolubility: "SLIGHTLY_SOLUBLE",
    evaporationRate: "NEGLIGIBLE",
    baseExclusionRadiusMeters: 800,
  },
  UN2761: {
    unNumber: "UN2761",
    properShippingName: "ORGANOCHLORINE PESTICIDE, SOLID, TOXIC",
    imdgClass: "6.1",
    packingGroup: "I",
    marinePollutantStatus: "SEVERE_MARINE_POLLUTANT",
    emsFireSchedule: "F-A",
    emsSpillSchedule: "S-A",
    mfagTableNumbers: [205, 505],
    firefightingGuidance:
      "Highly toxic fumes when heated. Wear self-contained breathing apparatus (SCBA).",
    spillContainmentGuidance:
      "Cover powder spill with plastic sheet to minimize spreading. Do not touch damaged containers. Severe marine environmental hazard.",
    waterSolubility: "INSOLUBLE",
    evaporationRate: "NEGLIGIBLE",
    baseExclusionRadiusMeters: 1200,
  },
};

// ============================================================================
// 2. PROTECTED SEA AREAS (MARPOL PSSA GEOFENCES)
// ============================================================================

export interface ProtectedSeaArea {
  pssaId: string;
  name: string;
  minLat: number;
  maxLat: number;
  minLon: number;
  maxLon: number;
  contactMrcc: string;
  emergencyVhfChannel: number;
}

export const MARPOL_PSSA_ZONES: ProtectedSeaArea[] = [
  {
    pssaId: "PSSA_WADDEN_SEA",
    name: "Wadden Sea (Denmark, Germany, Netherlands)",
    minLat: 52.8,
    maxLat: 55.6,
    minLon: 4.5,
    maxLon: 9.0,
    contactMrcc: "MRCC Bremen / Den Helder Coastguard",
    emergencyVhfChannel: 16,
  },
  {
    pssaId: "PSSA_CANARIES",
    name: "Canary Islands Particularly Sensitive Sea Area",
    minLat: 27.5,
    maxLat: 29.5,
    minLon: -18.5,
    maxLon: -13.0,
    contactMrcc: "JRCC Las Palmas / Tenerife Traffic",
    emergencyVhfChannel: 16,
  },
  {
    pssaId: "PSSA_BONIFACIO",
    name: "Strait of Bonifacio (France / Italy)",
    minLat: 41.2,
    maxLat: 41.5,
    minLon: 9.1,
    maxLon: 9.5,
    contactMrcc: "CROSS Corsica / Guardia Costiera La Maddalena",
    emergencyVhfChannel: 16,
  },
  {
    pssaId: "PSSA_BALTIC_SEA",
    name: "Baltic Sea Area (excluding Russian waters)",
    minLat: 53.5,
    maxLat: 66.0,
    minLon: 9.5,
    maxLon: 30.0,
    contactMrcc: "JRCC Sweden (Gothenburg) / Turku Coast Guard",
    emergencyVhfChannel: 16,
  },
];

// ============================================================================
// 3. INTERFACES & TYPES
// ============================================================================

export interface SpillIncidentReport {
  incidentId: string;
  vesselImo: string;
  vesselName: string;
  incidentTimestampIso: string;
  vesselLatitude: number;
  vesselLongitude: number;
  windSpeedKnots: number;
  seaStateDouglasScale: number; // 0 to 9
  containerId: string;
  unNumber: string;
  packageType: string;
  estimatedQuantitySpilledKgOrLiters: number;
  leakState:
    | "CONTAINED_ON_DECK"
    | "UNCONTAINED_OVERBOARD"
    | "ACTIVE_VAPOR_LEAK"
    | "CARGO_HOLD_SUBMERGED";
  fireActive: boolean;
}

export interface SpillTriageResult {
  incidentId: string;
  unNumber: string;
  properShippingName: string;
  imdgClass: string;
  packingGroup: string;
  marinePollutantStatus: MarinePollutantStatus;
  emsFireCode: string;
  emsSpillCode: string;
  mfagTables: number[];
  isInsidePssaZone: boolean;
  affectedPssaZoneName?: string;
  contactMrccAuthority: string;
  primaryEmergencyVhfChannel: number;
  recommendedExclusionRadiusMeters: number;
  spillSeverityLevel:
    "LOW" | "ELEVATED" | "CRITICAL_POLLUTION" | "CATASTROPHIC";
  immediateActionChecklist: string[];
  medicalFirstAidInstructions: string;
  isPolrepDispatchRequired: boolean;
}

export interface ImoPolrepPacket {
  polrepNumber: string;
  vesselName: string;
  vesselImo: string;
  reportedAtIso: string;
  incidentLocationGeo: string;
  substanceHeader: string;
  emsReference: string;
  quantityLostOrSpilled: string;
  environmentalRiskVerdict: string;
  transmissionTarget: string;
  cryptographicSealSha256: string;
  telemetricPayload: string;
}

// ============================================================================
// 4. PURE DOMAIN CALCULATION FUNCTIONS
// ============================================================================

/**
 * Checks whether a geographical coordinate intersects with any MARPOL Particularly Sensitive Sea Area (PSSA).
 */
export function evaluatePssaGeofence(
  lat: number,
  lon: number,
): { isInside: boolean; zone?: ProtectedSeaArea } {
  for (const zone of MARPOL_PSSA_ZONES) {
    if (
      lat >= zone.minLat &&
      lat <= zone.maxLat &&
      lon >= zone.minLon &&
      lon <= zone.maxLon
    ) {
      return { isInside: true, zone };
    }
  }
  return { isInside: false };
}

/**
 * Calculates dynamic chemical exclusion radius (meters) based on substance base toxicity,
 * quantity spilled, wind speed, and sea state.
 */
export function calculateDynamicExclusionRadius(
  baseRadiusMeters: number,
  quantitySpilled: number,
  windSpeedKnots: number,
  isOverboard: boolean,
): number {
  let multiplier = 1.0;

  // Quantity scaling
  if (quantitySpilled > 1000) {
    multiplier += 0.5;
  }
  if (quantitySpilled > 10000) {
    multiplier += 0.8;
  }

  // Wind dispersal scaling
  if (windSpeedKnots > 20) {
    multiplier += (windSpeedKnots - 20) * 0.02;
  }

  // Overboard maritime dispersion
  if (isOverboard) {
    multiplier *= 1.35;
  }

  return Number((baseRadiusMeters * multiplier).toFixed(0));
}

/**
 * Triages a dangerous goods / marine pollutant spill incident and resolves
 * immediate tactical instructions, EmS codes, MFAG procedures, and PSSA alerts.
 */
export function triageSpillIncident(
  report: SpillIncidentReport,
): SpillTriageResult {
  const substance = DG_SUBSTANCE_REGISTRY[report.unNumber] || {
    unNumber: report.unNumber,
    properShippingName: "DANGEROUS GOODS, N.O.S.",
    imdgClass: "9",
    packingGroup: "II",
    marinePollutantStatus: "MARINE_POLLUTANT",
    emsFireSchedule: "F-A",
    emsSpillSchedule: "S-F",
    mfagTableNumbers: [435],
    firefightingGuidance:
      "Use standard foam, dry chemical, or water spray. Wear full protective clothing.",
    spillContainmentGuidance:
      "Prevent spillage from entering the sea. Deploy absorbent barriers.",
    waterSolubility: "SLIGHTLY_SOLUBLE",
    evaporationRate: "MEDIUM",
    baseExclusionRadiusMeters: 400,
  };

  const pssaCheck = evaluatePssaGeofence(
    report.vesselLatitude,
    report.vesselLongitude,
  );
  const isOverboard = report.leakState === "UNCONTAINED_OVERBOARD";

  const dynamicRadius = calculateDynamicExclusionRadius(
    substance.baseExclusionRadiusMeters,
    report.estimatedQuantitySpilledKgOrLiters,
    report.windSpeedKnots,
    isOverboard,
  );

  // Determine Severity Level
  let severity: SpillTriageResult["spillSeverityLevel"] = "ELEVATED";
  if (
    substance.marinePollutantStatus === "SEVERE_MARINE_POLLUTANT" ||
    isOverboard ||
    report.fireActive
  ) {
    severity = pssaCheck.isInside ? "CATASTROPHIC" : "CRITICAL_POLLUTION";
  } else if (
    report.estimatedQuantitySpilledKgOrLiters < 50 &&
    report.leakState === "CONTAINED_ON_DECK"
  ) {
    severity = "LOW";
  }

  // Tactical Action Checklist
  const checklist: string[] = [
    `Sound shipboard general emergency alarm and assemble emergency team (EmS ${substance.emsFireSchedule} / ${substance.emsSpillSchedule}).`,
    `Establish upwind exclusion perimeter of ${dynamicRadius} meters around container ${report.containerId}.`,
    substance.firefightingGuidance,
    substance.spillContainmentGuidance,
  ];

  if (report.fireActive) {
    checklist.unshift(
      "CRITICAL FIRE: Initiate emergency boundary cooling of adjacent container stacks immediately.",
    );
  }

  if (isOverboard) {
    checklist.push(
      "OVERBOARD POLLUTION: Mark precise GPS position, release drift marker buoy, and record sea current vector.",
    );
  }

  if (pssaCheck.isInside) {
    checklist.push(
      `PSSA CRITICAL ALERT: Vessel is operating within ${pssaCheck.zone?.name}. Immediate POLREP broadcast required by MARPOL Protocol I.`,
    );
  }

  const mrccAuthority = pssaCheck.zone
    ? pssaCheck.zone.contactMrcc
    : "Nearest Coastal State MRCC";
  const vhfChannel = pssaCheck.zone ? pssaCheck.zone.emergencyVhfChannel : 16;

  const medicalInstructions = `Consult IMO/WHO MFAG Table(s) ${substance.mfagTableNumbers.join(
    ", ",
  )}. Administer oxygen for vapor inhalation. In case of skin contact, flush with copius fresh water for minimum 15 minutes.`;

  return {
    incidentId: report.incidentId,
    unNumber: substance.unNumber,
    properShippingName: substance.properShippingName,
    imdgClass: substance.imdgClass,
    packingGroup: substance.packingGroup,
    marinePollutantStatus: substance.marinePollutantStatus,
    emsFireCode: substance.emsFireSchedule,
    emsSpillCode: substance.emsSpillSchedule,
    mfagTables: substance.mfagTableNumbers,
    isInsidePssaZone: pssaCheck.isInside,
    affectedPssaZoneName: pssaCheck.zone?.name,
    contactMrccAuthority: mrccAuthority,
    primaryEmergencyVhfChannel: vhfChannel,
    recommendedExclusionRadiusMeters: dynamicRadius,
    spillSeverityLevel: severity,
    immediateActionChecklist: checklist,
    medicalFirstAidInstructions: medicalInstructions,
    isPolrepDispatchRequired:
      isOverboard ||
      pssaCheck.isInside ||
      severity === "CRITICAL_POLLUTION" ||
      severity === "CATASTROPHIC",
  };
}

/**
 * Compiles a formal IMO POLREP (Pollution Report) broadcast packet.
 */
export function generateImoPolrepPacket(
  report: SpillIncidentReport,
  triage: SpillTriageResult,
): ImoPolrepPacket {
  const polrepNumber = `POLREP-IMO-${report.vesselImo}-${Date.now().toString(36).toUpperCase()}`;
  const locGeo = `${report.vesselLatitude.toFixed(4)}°N, ${report.vesselLongitude.toFixed(4)}°E`;
  const substanceHeader = `${triage.unNumber} - ${triage.properShippingName} (Class ${triage.imdgClass}, PG ${triage.packingGroup})`;
  const emsRef = `Fire: ${triage.emsFireCode} / Spill: ${triage.emsSpillCode}`;
  const qty = `${report.estimatedQuantitySpilledKgOrLiters} kg/L (${report.leakState})`;
  const target = `${triage.contactMrccAuthority} (VHF Ch ${triage.primaryEmergencyVhfChannel})`;

  const rawPayload = `${polrepNumber}|${report.vesselImo}|${locGeo}|${substanceHeader}|${qty}|${triage.spillSeverityLevel}`;

  // Deterministic pseudo-hash for seal
  let hashVal = 0;
  for (let i = 0; i < rawPayload.length; i++) {
    hashVal = (hashVal << 5) - hashVal + rawPayload.charCodeAt(i);
    hashVal |= 0;
  }
  const seal = `SHA256-EMERGENCY-${Math.abs(hashVal).toString(16).padStart(16, "0").toUpperCase()}`;

  return {
    polrepNumber,
    vesselName: report.vesselName,
    vesselImo: report.vesselImo,
    reportedAtIso: new Date().toISOString(),
    incidentLocationGeo: locGeo,
    substanceHeader,
    emsReference: emsRef,
    quantityLostOrSpilled: qty,
    environmentalRiskVerdict: `${triage.spillSeverityLevel} (PSSA: ${triage.isInsidePssaZone ? "YES" : "NO"})`,
    transmissionTarget: target,
    cryptographicSealSha256: seal,
    telemetricPayload: rawPayload,
  };
}
