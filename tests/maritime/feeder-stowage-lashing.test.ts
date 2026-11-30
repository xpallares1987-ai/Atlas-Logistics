/**
 * @file feeder-stowage-lashing.test.ts
 * @description Unit tests for Autonomous Feeder Vessel Container Stowage & Stack Lashing Force Calculator.
 * Verifies roll period dynamics, transverse accelerations, corner post compression,
 * transverse racking mitigation, rod lashing tension, and tipping moments.
 * @module @atlas/tests/maritime
 * @see {@link docs/adr/0065-autonomous-feeder-vessel-container-stowage-and-lashing-engine.md}
 */

import { describe, it, expect } from "vitest";
import {
  calculateRollPeriod,
  calculateTransverseAcceleration,
  auditContainerStackStowage,
  FeederVesselDynamics,
  StackConfiguration,
} from "../../src/scm/engines/feeder-stowage-lashing.engine.js";

describe("Feeder Vessel Stowage & Lashing Force Engine", () => {
  const sampleFeeder: FeederVesselDynamics = {
    vesselId: "ves_feeder_01",
    vesselName: "Atlas Atlantic Feeder",
    lengthBetweenPerpendicularsMeters: 140.0,
    beamMeters: 23.5,
    serviceSpeedKnots: 16.0,
    metacentricHeightGmMeters: 1.85,
  };

  it("calculates vessel roll period accurately from beam and GM", () => {
    // Tr = (2 * 0.38 * 23.5) / sqrt(1.85) = 17.86 / 1.3601 ≈ 13.13 seconds
    const period = calculateRollPeriod(23.5, 1.85);
    expect(period).toBeCloseTo(13.13, 1);

    // Stiff vessel with excessive GM (3.5m) should have shorter, more violent roll period
    const stiffPeriod = calculateRollPeriod(23.5, 3.5);
    expect(stiffPeriod).toBeLessThan(period);
  });

  it("calculates transverse acceleration incorporating longitudinal and height lever arms", () => {
    // Midship (x/L = 0.45) should have lower acceleration than bow (x/L = 0.85)
    const midshipAy = calculateTransverseAcceleration(sampleFeeder, 0.45, 3);
    const bowAy = calculateTransverseAcceleration(sampleFeeder, 0.85, 3);

    expect(bowAy).toBeGreaterThan(midshipAy);
    expect(midshipAy).toBeGreaterThan(0.2);
  });

  it("approves well-secured compliant 3-tier container stack with cross lashing", () => {
    const compliantStack: StackConfiguration = {
      bayRowId: "BAY_03_ROW_02",
      longitudinalPositionXOverL: 0.45, // Midship
      transversePositionYOverB: 0.5,
      lashingPattern: "EXTERNAL_CROSS_LASHING",
      containers: [
        { tierNumber: 82, containerIsoCode: "40HC", grossWeightTons: 28.0 },
        { tierNumber: 84, containerIsoCode: "40HC", grossWeightTons: 20.0 },
        { tierNumber: 86, containerIsoCode: "40HC", grossWeightTons: 14.0 },
      ],
    };

    const audit = auditContainerStackStowage(sampleFeeder, compliantStack);
    expect(audit.isOverallStackApproved).toBe(true);
    expect(audit.isCompressionCompliant).toBe(true);
    expect(audit.isRackingCompliant).toBe(true);
    expect(audit.isLashingCompliant).toBe(true);
    expect(audit.tippingDetected).toBe(false);
    expect(audit.inverseWeightDistributionDetected).toBe(false);
    expect(audit.compressionSafetyFactor).toBeGreaterThanOrEqual(1.35);
  });

  it("detects inverse weight distribution when heavy container is stowed on top", () => {
    const inverseStack: StackConfiguration = {
      bayRowId: "BAY_05_ROW_04",
      longitudinalPositionXOverL: 0.5,
      transversePositionYOverB: 0.8,
      lashingPattern: "INTERNAL_CROSS_LASHING",
      containers: [
        { tierNumber: 82, containerIsoCode: "40HC", grossWeightTons: 12.0 }, // Light
        { tierNumber: 84, containerIsoCode: "40HC", grossWeightTons: 30.0 }, // Heavy (exceeds bottom by 18t)
      ],
    };

    const audit = auditContainerStackStowage(sampleFeeder, inverseStack);
    expect(audit.inverseWeightDistributionDetected).toBe(true);
    expect(audit.statusNarrative).toContain(
      "Inverse weight distribution detected",
    );
  });

  it("rejects overloaded high stack with inadequate unlashed arrangement", () => {
    // 4-tier unlashed stack in bow position
    const dangerousStack: StackConfiguration = {
      bayRowId: "BAY_01_ROW_06",
      longitudinalPositionXOverL: 0.85, // Bow
      transversePositionYOverB: 1.0, // Outboard edge
      lashingPattern: "UNLASHED",
      containers: [
        { tierNumber: 82, containerIsoCode: "40HC", grossWeightTons: 32.0 },
        { tierNumber: 84, containerIsoCode: "40HC", grossWeightTons: 30.0 },
        { tierNumber: 86, containerIsoCode: "40HC", grossWeightTons: 28.0 },
        { tierNumber: 88, containerIsoCode: "40HC", grossWeightTons: 26.0 },
      ],
    };

    const audit = auditContainerStackStowage(sampleFeeder, dangerousStack);
    expect(audit.isOverallStackApproved).toBe(false);
    expect(audit.statusNarrative).toContain("REJECTED");
  });
});
