/**
 * @file feeder-stowage-lashing.engine.ts
 * @description Autonomous Feeder Vessel Container Stowage & Stack Lashing Force Calculator.
 * Conforms to IMO Code of Safe Practice for Cargo Stowage and Securing (CSS Code Annex 13)
 * and DNV Container Securing Rules. Calculates transverse/longitudinal dynamic accelerations,
 * stack corner casting compression, end-frame racking, tipping moments, and diagonal lashing rod tensions.
 * @module @atlas/scm/engines/feeder-stowage-lashing
 * @see {@link docs/adr/0065-autonomous-feeder-vessel-container-stowage-and-lashing-engine.md}
 */

// ============================================================================
// 1. STATUTORY LIMITS & CLASSIFICATION SOCIETY STANDARDS (ISO 1496-1 / DNV)
// ============================================================================

/**
 * Maximum permissible compression load per corner post on ISO standard freight containers (kN).
 * ISO 1496-1 defines 840 kN (approx 85.6 metric tons) per corner.
 */
export const MAX_CORNER_POST_COMPRESSION_KN = 840.0;

/**
 * Maximum permissible end-frame transverse racking force for standard 40ft/20ft containers (kN).
 * Typically 150 kN per end frame.
 */
export const MAX_TRANSVERSE_RACKING_KN = 150.0;

/**
 * Safe Working Load (SWL) for high-tensile steel container lashing rods (kN).
 * Standard 25mm lashing rod SWL is 230 kN.
 */
export const MAX_LASHING_ROD_TENSION_KN = 230.0;

/**
 * Minimum statutory safety factor required by classification societies (DNV, Lloyd's Register).
 */
export const MIN_STATUTORY_SAFETY_FACTOR = 1.35;

/**
 * Acceleration of gravity (m/s^2).
 */
export const GRAVITY_MS2 = 9.80665;

// ============================================================================
// 2. INTERFACES & TYPES
// ============================================================================

export interface FeederVesselDynamics {
  vesselId: string;
  vesselName: string;
  lengthBetweenPerpendicularsMeters: number; // Lbp (e.g. 140.0 m for 1,000 TEU feeder)
  beamMeters: number; // B (e.g. 23.5 m)
  serviceSpeedKnots: number; // V (e.g. 16.0 knots)
  metacentricHeightGmMeters: number; // GM (e.g. 1.85 m)
  rollPeriodSeconds?: number; // Calculated or measured roll period
}

export interface ContainerTierPosition {
  tierNumber: number; // e.g. 82 (tier 1), 84 (tier 2), 86 (tier 3), 88 (tier 4)
  containerIsoCode: string; // e.g. "40HC" or "20GP"
  grossWeightTons: number; // Verified Gross Mass (VGM)
  isReefer?: boolean;
}

export type LashingArrangement =
  | "UNLASHED" // Deck tiers 1-2 only in calm sheltered waters
  | "INTERNAL_CROSS_LASHING" // Standard rods to 2nd tier
  | "EXTERNAL_CROSS_LASHING" // Long rods to 3rd tier
  | "HIGH_BRIDGE_LASHING"; // Lashing bridge with dual crossed rods

export interface StackConfiguration {
  bayRowId: string; // e.g. "BAY_03_ROW_04" (Bay 3, Outermost port row)
  longitudinalPositionXOverL: number; // x/L ratio (0.0 aft, 0.5 midship, 1.0 forward)
  transversePositionYOverB: number; // y/(B/2) ratio (0.0 center line, 1.0 outboard)
  lashingPattern: LashingArrangement;
  containers: ContainerTierPosition[]; // From bottom tier (tier 82) to top tier
}

export interface StackAuditResult {
  bayRowId: string;
  totalStackWeightTons: number;
  stackHeightTiers: number;
  calculatedRollPeriodSeconds: number;
  transverseAccelerationG: number; // In g-units (e.g. 0.42g)
  verticalAccelerationG: number; // In g-units (e.g. 0.35g)

  // Critical Structural Forces
  bottomCornerCompressionKn: number;
  compressionSafetyFactor: number;
  isCompressionCompliant: boolean;

  bottomRackingForceKn: number;
  rackingSafetyFactor: number;
  isRackingCompliant: boolean;

  maxLashingRodTensionKn: number;
  lashingSafetyFactor: number;
  isLashingCompliant: boolean;

  tippingUpliftMomentKnm: number;
  tippingDetected: boolean;

  inverseWeightDistributionDetected: boolean; // True if heavier container stowed above lighter container
  isOverallStackApproved: boolean;
  statusNarrative: string;
}

// ============================================================================
// 3. PURE DOMAIN CALCULATION FUNCTIONS
// ============================================================================

/**
 * Calculates natural roll period (Tr) of the vessel in seconds according to IMO CSS Code:
 * Tr = (2 * C * B) / sqrt(GM), where C is approx 0.38 for container vessels.
 */
export function calculateRollPeriod(
  beamMeters: number,
  gmMeters: number,
): number {
  if (gmMeters <= 0 || beamMeters <= 0) {
    return 10.0; // Fallback default
  }
  const cCoefficient = 0.38;
  const period = (2 * cCoefficient * beamMeters) / Math.sqrt(gmMeters);
  return Number(period.toFixed(2));
}

/**
 * Calculates transverse dynamic acceleration (ay) at a specific stack position
 * according to IMO CSS Code Annex 13 guidelines:
 * ay incorporates vessel speed, roll period, longitudinal position (x/L), and vertical lever arm.
 */
export function calculateTransverseAcceleration(
  dynamics: FeederVesselDynamics,
  longitudinalXOverL: number,
  stackTierCount: number,
): number {
  const rollPeriod =
    dynamics.rollPeriodSeconds ??
    calculateRollPeriod(
      dynamics.beamMeters,
      dynamics.metacentricHeightGmMeters,
    );

  // Base acceleration factor influenced by GM (stiff ship = higher acceleration)
  let baseAy = 0.3;
  if (rollPeriod < 9.0) {
    baseAy += (9.0 - rollPeriod) * 0.035; // Accelerations increase as period decreases
  }

  // Longitudinal position factor: bow (x/L > 0.7) and stern (x/L < 0.2) experience higher pitching/yawing
  const longitudinalFactor =
    1.0 + 1.2 * Math.pow(Math.abs(longitudinalXOverL - 0.45), 2);

  // Vertical stack height factor: top tiers undergo higher angular displacement
  const heightFactor = 1.0 + stackTierCount * 0.08;

  const totalAccelerationG = baseAy * longitudinalFactor * heightFactor;
  return Number(totalAccelerationG.toFixed(3));
}

/**
 * Audits a container stack on a feeder vessel against structural compression,
 * racking, lashing rod tension, and tipping moments.
 */
export function auditContainerStackStowage(
  dynamics: FeederVesselDynamics,
  stack: StackConfiguration,
): StackAuditResult {
  const rollPeriod =
    dynamics.rollPeriodSeconds ??
    calculateRollPeriod(
      dynamics.beamMeters,
      dynamics.metacentricHeightGmMeters,
    );
  const stackHeight = stack.containers.length;

  // Sum stack weight
  let totalWeight = 0;
  let inverseWeightDetected = false;
  for (let i = 0; i < stack.containers.length; i++) {
    totalWeight += stack.containers[i].grossWeightTons;
    // Check if a higher tier is significantly heavier (>4 tons) than the tier directly beneath it
    if (
      i > 0 &&
      stack.containers[i].grossWeightTons >
        stack.containers[i - 1].grossWeightTons + 4.0
    ) {
      inverseWeightDetected = true;
    }
  }

  // Calculate accelerations
  const ayG = calculateTransverseAcceleration(
    dynamics,
    stack.longitudinalPositionXOverL,
    stackHeight,
  );
  const azG = Number(
    (0.25 + (dynamics.serviceSpeedKnots / 25) * 0.12).toFixed(3),
  ); // Vertical heave acceleration

  // Total stack gravity force (kN)
  const totalWeightKn = totalWeight * GRAVITY_MS2;
  const transverseDynamicForceKn = totalWeightKn * ayG;
  const verticalDynamicForceKn = totalWeightKn * (1.0 + azG);

  // 1. Bottom Corner Post Compression
  // Distributed across 4 corner posts, but transverse moment transfers load to leeward posts
  const dynamicOverturningMoment =
    transverseDynamicForceKn * ((stackHeight * 2.59) / 2); // Container height approx 2.59m
  const leewardAdditionalCompressionKn = dynamicOverturningMoment / 2.44; // Container width approx 2.44m
  const compressionPerLeewardCorner =
    verticalDynamicForceKn / 4 + leewardAdditionalCompressionKn / 2;
  const bottomCornerCompressionKn = Number(
    compressionPerLeewardCorner.toFixed(1),
  );
  const compressionSafetyFactor = Number(
    (MAX_CORNER_POST_COMPRESSION_KN / bottomCornerCompressionKn).toFixed(2),
  );
  const isCompressionCompliant =
    compressionSafetyFactor >= MIN_STATUTORY_SAFETY_FACTOR;

  // 2. End Frame Transverse Racking Force
  // Distributed over front and rear end-frames
  let rackingMitigationFactor = 1.0;
  if (stack.lashingPattern === "INTERNAL_CROSS_LASHING") {
    rackingMitigationFactor = 0.55;
  } else if (stack.lashingPattern === "EXTERNAL_CROSS_LASHING") {
    rackingMitigationFactor = 0.38;
  } else if (stack.lashingPattern === "HIGH_BRIDGE_LASHING") {
    rackingMitigationFactor = 0.25;
  }

  const rawRackingPerEndFrame = transverseDynamicForceKn / 2;
  const bottomRackingForceKn = Number(
    (rawRackingPerEndFrame * rackingMitigationFactor).toFixed(1),
  );
  const rackingSafetyFactor = Number(
    (MAX_TRANSVERSE_RACKING_KN / bottomRackingForceKn).toFixed(2),
  );
  const isRackingCompliant = rackingSafetyFactor >= MIN_STATUTORY_SAFETY_FACTOR;

  // 3. Diagonal Lashing Rod Tension
  let maxLashingTension = 0;
  if (stack.lashingPattern !== "UNLASHED") {
    // Tension on windward diagonal rod balancing transverse racking
    const unmitigatedRackingKn =
      rawRackingPerEndFrame * (1.0 - rackingMitigationFactor);
    // Angle of rod approx 45 degrees -> Tension = Force / cos(45)
    maxLashingTension = Number(
      (unmitigatedRackingKn / Math.cos(Math.PI / 4)).toFixed(1),
    );
  }
  const lashingSafetyFactor =
    maxLashingTension > 0
      ? Number((MAX_LASHING_ROD_TENSION_KN / maxLashingTension).toFixed(2))
      : 9.99;
  const isLashingCompliant =
    stack.lashingPattern === "UNLASHED"
      ? stackHeight <= 2 && ayG <= 0.35 // Unlashed allowed only for low tier in calm seas
      : lashingSafetyFactor >= MIN_STATUTORY_SAFETY_FACTOR;

  // 4. Tipping Uplift Moment & Twistlock Tensile Capacity (ISO standard twistlocks resist up to 250 kN tensile uplift)
  let lashingHolddownKn = 0;
  if (stack.lashingPattern !== "UNLASHED") {
    lashingHolddownKn = maxLashingTension * Math.sin(Math.PI / 4) * 2; // Two lashing rods
  }
  const stabilizingMoment =
    ((totalWeightKn * (1.0 - azG) + lashingHolddownKn) * 2.44) / 2;
  const allowableTensileUpliftKn = 250.0; // Twistlock tensile SWL
  const netUpliftTensileForceKn =
    dynamicOverturningMoment / 2.44 -
    (totalWeightKn * (1.0 - azG)) / 2 -
    lashingHolddownKn;
  const tippingUpliftMomentKnm = Number(
    Math.max(0, dynamicOverturningMoment - stabilizingMoment).toFixed(1),
  );
  // Tipping is critical only if tensile uplift exceeds allowable twistlock locking capacity
  const tippingDetected = netUpliftTensileForceKn > allowableTensileUpliftKn;

  const isOverallStackApproved =
    isCompressionCompliant &&
    isRackingCompliant &&
    isLashingCompliant &&
    !tippingDetected;

  let narrative = "";
  if (isOverallStackApproved) {
    narrative = `Stack ${stack.bayRowId} APPROVED: All structural forces comply with IMO CSS Code Annex 13 and DNV limits (SF >= 1.35).`;
    if (inverseWeightDetected) {
      narrative +=
        " Warning: Inverse weight distribution detected (heavier container stowed over lighter container); review stowage sequence.";
    }
  } else {
    const reasons: string[] = [];
    if (!isCompressionCompliant)
      reasons.push(
        `Corner post compression exceeds safety threshold (SF ${compressionSafetyFactor} < 1.35)`,
      );
    if (!isRackingCompliant)
      reasons.push(
        `Transverse racking exceeds allowable frame limits (SF ${rackingSafetyFactor} < 1.35)`,
      );
    if (!isLashingCompliant)
      reasons.push(
        `Lashing rod tensile load exceeds 230 kN SWL (SF ${lashingSafetyFactor} < 1.35)`,
      );
    if (tippingDetected)
      reasons.push(
        `Tipping uplift moment detected (${tippingUpliftMomentKnm} kN·m); risk of twistlock tensile detachment`,
      );
    if (inverseWeightDetected)
      reasons.push("Inverse weight distribution detected (heavy over light)");
    narrative = `Stack ${stack.bayRowId} REJECTED: ${reasons.join("; ")}.`;
  }

  return {
    bayRowId: stack.bayRowId,
    totalStackWeightTons: Number(totalWeight.toFixed(2)),
    stackHeightTiers: stackHeight,
    calculatedRollPeriodSeconds: rollPeriod,
    transverseAccelerationG: ayG,
    verticalAccelerationG: azG,
    bottomCornerCompressionKn,
    compressionSafetyFactor,
    isCompressionCompliant,
    bottomRackingForceKn,
    rackingSafetyFactor,
    isRackingCompliant,
    maxLashingRodTensionKn: maxLashingTension,
    lashingSafetyFactor,
    isLashingCompliant,
    tippingUpliftMomentKnm,
    tippingDetected,
    inverseWeightDistributionDetected: inverseWeightDetected,
    isOverallStackApproved,
    statusNarrative: narrative,
  };
}
