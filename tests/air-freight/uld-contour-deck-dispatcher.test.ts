/**
 * @file uld-contour-deck-dispatcher.test.ts
 * @description Unit test suite for UldContourDeckDispatcherEngine (ADR 0067).
 * Tests IATA ULD contour fitting, aircraft WBM floor loading, door clearance, and LIR generation.
 * @module @atlas/scm/engines/uld-contour-deck-dispatcher.test
 * @see {@link docs/adr/0067-autonomous-air-freight-uld-contour-fit-deck-dispatcher.md}
 */

import { describe, it, expect } from "vitest";
import {
  UldContourDeckDispatcherEngine,
  type UldCargoItem,
} from "../../src/scm/engines/uld-contour-deck-dispatcher.engine.js";

describe("UldContourDeckDispatcherEngine", () => {
  const engine = new UldContourDeckDispatcherEngine();

  describe("Single ULD Fit Evaluation", () => {
    it("should approve valid AKE (LD3) fit in B777F lower deck forward position", () => {
      const uld: UldCargoItem = {
        uldNumber: "AKE11223LH",
        uldType: "AKE",
        tareWeightKg: 82,
        cargoNetWeightKg: 1200,
        destinationAirport: "FRA",
      };

      const result = engine.evaluateUldFit(uld, "B777F", "FWD-11L");

      expect(result.fitStatus).toBe("APPROVED");
      expect(result.grossWeightKg).toBe(1282);
      expect(result.deckLevel).toBe("LOWER_DECK_FWD");
      expect(result.locksEngaged).toBe(true);
      expect(result.reasons.length).toBe(0);
    });

    it("should reject AKE assigned to MAIN_DECK on A321P2F due to deck incompatibility", () => {
      const uld: UldCargoItem = {
        uldNumber: "AKE99441AF",
        uldType: "AKE",
        cargoNetWeightKg: 1100,
        destinationAirport: "CDG",
      };

      const result = engine.evaluateUldFit(uld, "A321P2F", "MD-01");

      expect(result.fitStatus).toBe("CONTOUR_MISMATCH");
      expect(result.locksEngaged).toBe(false);
      expect(
        result.reasons.some((r) => r.includes("not certified for deck level")),
      ).toBe(true);
    });

    it("should reject ULD exceeding compartment position weight limit", () => {
      const uld: UldCargoItem = {
        uldNumber: "AKE88776LH",
        uldType: "AKE",
        tareWeightKg: 82,
        cargoNetWeightKg: 1600, // 1682 kg > 1588 kg limit
        destinationAirport: "FRA",
      };

      const result = engine.evaluateUldFit(uld, "B777F", "FWD-11L");

      expect(result.fitStatus).toBe("OVERLOAD_REJECTED");
      expect(result.locksEngaged).toBe(false);
      expect(
        result.reasons.some((r) =>
          r.includes("exceeds compartment position limit"),
        ),
      ).toBe(true);
    });

    it("should approve dense cargo when wooden shoring spreaders are certified", () => {
      // PMC on B777F MD-01 with concentrated heavy machinery
      const uld: UldCargoItem = {
        uldNumber: "PMC55441BA",
        uldType: "PMC",
        tareWeightKg: 120,
        cargoNetWeightKg: 6600, // high area load
        destinationAirport: "LHR",
        hasShoringSpreaders: true,
      };

      const result = engine.evaluateUldFit(uld, "B777F", "MD-01");

      expect(result.fitStatus).toBe("APPROVED");
      expect(result.locksEngaged).toBe(true);
    });

    it("should flag special tie-down required when Dangerous Goods (DGR) are present", () => {
      const uld: UldCargoItem = {
        uldNumber: "AKE33221KL",
        uldType: "AKE",
        cargoNetWeightKg: 800,
        destinationAirport: "AMS",
        specialHandlingCodes: ["DGR", "CAO"],
      };

      const result = engine.evaluateUldFit(uld, "B777F", "FWD-11R");

      expect(result.fitStatus).toBe("APPROVED");
      expect(result.requiresSpecialTieDown).toBe(true);
      expect(result.reasons.some((r) => r.includes("Dangerous Goods"))).toBe(
        true,
      );
    });
  });

  describe("Flight Loading Instruction Report (LIR) Generation", () => {
    it("should generate a certified safe LIR for balanced flight manifest", () => {
      const manifest: UldCargoItem[] = [
        {
          uldNumber: "PMC11111LH",
          uldType: "PMC",
          cargoNetWeightKg: 5000,
          destinationAirport: "FRA",
          assignedPositionCode: "MD-01",
        },
        {
          uldNumber: "AKE22222LH",
          uldType: "AKE",
          cargoNetWeightKg: 1200,
          destinationAirport: "FRA",
          assignedPositionCode: "FWD-11L",
        },
        {
          uldNumber: "AKE33333LH",
          uldType: "AKE",
          cargoNetWeightKg: 1100,
          destinationAirport: "FRA",
          assignedPositionCode: "AFT-31R",
        },
      ];

      const lir = engine.generateFlightLir(
        "LH8220",
        "B777F",
        "2026-12-01",
        manifest,
      );

      expect(lir.overallStatus).toBe("CERTIFIED_SAFE");
      expect(lir.totalPayloadGrossKg).toBeGreaterThan(7000);
      expect(lir.deckBreakdown.mainDeckGrossKg).toBe(5120);
      expect(lir.deckBreakdown.lowerDeckFwdGrossKg).toBe(1282);
      expect(lir.lirEntries.length).toBe(3);
      expect(lir.lirEntries.every((e) => e.locksStatus === "LOCKED_OK")).toBe(
        true,
      );
      expect(lir.outboxAlertDirectives.length).toBe(0);
    });

    it("should detect position collision and flag position defects", () => {
      const manifest: UldCargoItem[] = [
        {
          uldNumber: "AKE11111LH",
          uldType: "AKE",
          cargoNetWeightKg: 1000,
          destinationAirport: "FRA",
          assignedPositionCode: "FWD-11L",
        },
        {
          uldNumber: "AKE22222LH",
          uldType: "AKE",
          cargoNetWeightKg: 1000,
          destinationAirport: "FRA",
          assignedPositionCode: "FWD-11L", // Collision!
        },
      ];

      const lir = engine.generateFlightLir(
        "LH8220",
        "B777F",
        "2026-12-01",
        manifest,
      );

      expect(lir.overallStatus).toBe("POSITION_DEFECTS_DETECTED");
      expect(
        lir.outboxAlertDirectives.some((d) => d.includes("Collision detected")),
      ).toBe(true);
    });
  });
});
