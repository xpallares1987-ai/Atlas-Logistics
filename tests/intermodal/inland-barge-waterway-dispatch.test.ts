/**
 * @file inland-barge-waterway-dispatch.test.ts
 * @description Comprehensive unit tests for Autonomous Inland Waterway Barge Draught & Gauge Dispatcher Engine.
 * @module @atlas/tests/intermodal/inland-barge-waterway-dispatch
 * @see {@link docs/adr/0061-autonomous-inland-waterway-barge-draught-and-gauge-dispatcher.md}
 */

import { describe, it, expect } from "vitest";
import {
  resolveKwzSurcharge,
  evaluateBargeVoyage,
  type BargeVesselSpecification,
  type ContainerCargoManifestItem,
} from "../../src/scm/engines/inland-barge-waterway-dispatch.engine.js";

describe("Inland Waterway Barge Draught & Gauge Dispatcher Engine", () => {
  const standardJowiVessel: BargeVesselSpecification = {
    vesselId: "BARGE-JOWI-01",
    vesselName: "M/V Jowi Rhine Express",
    vesselType: "JOWI_CLASS",
    lengthMeters: 135,
    beamMeters: 17.1,
    emptyDraughtMeters: 0.9,
    maxDesignDraughtMeters: 3.2,
    maxCapacityTeu: 268,
    deadweightTonsAtMaxDraught: 3500,
    tonsPerCentimeterImmersion: 15.2,
  };

  const sampleManifest: ContainerCargoManifestItem[] = [
    {
      bookingId: "BK-001",
      containerNumber: "MSKU1001",
      sizeType: "40GP",
      grossWeightTons: 24,
      originTerminal: "Rotterdam ECT",
      destinationTerminal: "Duisburg DeCeTe",
      isPriority: true,
    },
    {
      bookingId: "BK-002",
      containerNumber: "MSKU1002",
      sizeType: "20GP",
      grossWeightTons: 18,
      originTerminal: "Rotterdam ECT",
      destinationTerminal: "Duisburg DeCeTe",
      isPriority: true,
    },
    {
      bookingId: "BK-003",
      containerNumber: "MSKU1003",
      sizeType: "40HC",
      grossWeightTons: 26,
      originTerminal: "Rotterdam ECT",
      destinationTerminal: "Mannheim Contargo",
      isPriority: false,
    },
    {
      bookingId: "BK-004",
      containerNumber: "MSKU1004",
      sizeType: "REEFER",
      grossWeightTons: 28,
      originTerminal: "Rotterdam ECT",
      destinationTerminal: "Basel Birsfelden",
      isPriority: false,
    },
  ];

  describe("resolveKwzSurcharge()", () => {
    it("returns 0 EUR when water level is above 150 cm at Kaub", () => {
      const surcharge = resolveKwzSurcharge("KAUB", 180, "40GP");
      expect(surcharge).toBe(0);
    });

    it("returns correct tiered KWZ surcharge for low water at Kaub (e.g. 118 cm)", () => {
      // Level 111-130 cm: 65 EUR (20ft) / 95 EUR (40ft)
      const surcharge20 = resolveKwzSurcharge("KAUB", 118, "20GP");
      const surcharge40 = resolveKwzSurcharge("KAUB", 118, "40GP");
      expect(surcharge20).toBe(65);
      expect(surcharge40).toBe(95);
    });

    it("returns extreme low-water surcharge at Kaub (e.g. 75 cm)", () => {
      // Level 71-80 cm: 295 EUR (20ft) / 430 EUR (40ft)
      const surcharge40 = resolveKwzSurcharge("KAUB", 75, "40GP");
      expect(surcharge40).toBe(430);
    });
  });

  describe("evaluateBargeVoyage()", () => {
    it("evaluates normal water conditions with full allowable draught and zero KWZ", () => {
      const evaluation = evaluateBargeVoyage({
        vessel: standardJowiVessel,
        controllingGaugeCode: "KAUB",
        manifest: sampleManifest,
        customGaugeReadingCm: 250, // High/normal water
      });

      expect(evaluation.navigationVerdict).toBe("AUTHORIZED");
      expect(evaluation.effectiveFairwayDepthMeters).toBe(3.7); // (250 + 120)/100
      expect(evaluation.maxPermissibleDraughtMeters).toBe(3.2); // Capped by design draught
      expect(evaluation.permissibleManifestItems.length).toBe(4);
      expect(evaluation.displacedManifestItems.length).toBe(0);
      expect(evaluation.totalKwzSurchargesEur).toBe(0);
      expect(evaluation.modalDiversionRecommended).toBe(false);
    });

    it("applies low-water draught restrictions and KWZ surcharges at Kaub (118 cm)", () => {
      const evaluation = evaluateBargeVoyage({
        vessel: standardJowiVessel,
        controllingGaugeCode: "KAUB",
        manifest: sampleManifest,
        customGaugeReadingCm: 118, // 118 cm dry summer
      });

      expect(evaluation.navigationVerdict).toBe("CAPACITY_RESTRICTED");
      // Fairway depth = (118 + 120)/100 = 2.38m; Draught = 2.38 - 0.35 = 2.03m
      expect(evaluation.effectiveFairwayDepthMeters).toBe(2.38);
      expect(evaluation.maxPermissibleDraughtMeters).toBe(2.03);
      expect(evaluation.totalKwzSurchargesEur).toBeGreaterThan(0);
    });

    it("triggers navigation halt when water exceeds Hochwassermarke II (640 cm at Kaub)", () => {
      const evaluation = evaluateBargeVoyage({
        vessel: standardJowiVessel,
        controllingGaugeCode: "KAUB",
        manifest: sampleManifest,
        customGaugeReadingCm: 680, // Flood above Marke II
      });

      expect(evaluation.navigationVerdict).toBe("NAVIGATION_HALTED");
      expect(evaluation.modalDiversionRecommended).toBe(true);
      expect(evaluation.modalDiversionRationale).toContain(
        "Hochwassermarke II",
      );
      expect(evaluation.permissibleManifestItems.length).toBe(0);
      expect(evaluation.displacedManifestItems.length).toBe(4);
    });
  });
});
