/**
 * @file in-bond-cfs-transit.test.ts
 * @description Comprehensive unit tests for Autonomous Bonded CFS In-Bond Transit & Electronic CBP Form 7512 Engine.
 * @module @atlas/tests/customs/in-bond-cfs-transit
 * @see {@link docs/adr/0060-autonomous-bonded-cfs-in-bond-transit-and-form-7512-engine.md}
 */

import { describe, it, expect } from "vitest";
import {
  generateInBondNumber,
  calculateTransitClocks,
  createInBondMovement,
  recordInBondArrival,
  completeInBondMovement,
  evaluateCustodialBondLedger,
  generateElectronicForm7512,
  type InBondCargoItem,
} from "../../src/scm/engines/in-bond-cfs-transit.engine.js";

describe("Bonded CFS In-Bond Transit & Form 7512 Engine", () => {
  const sampleCargo: InBondCargoItem[] = [
    {
      commodityDescription: "Automotive Electric Motors",
      pieces: 40,
      packageType: "PLT",
      grossWeightKg: 12500,
      customsValueUsd: 180000,
      htsSubheading: "8501.32",
      estimatedDutyUsd: 4500,
    },
    {
      commodityDescription: "Aluminum Die-Cast Housing Parts",
      pieces: 60,
      packageType: "CTN",
      grossWeightKg: 4500,
      customsValueUsd: 65000,
      htsSubheading: "7616.99",
      estimatedDutyUsd: 1625,
    },
  ];

  describe("generateInBondNumber() & calculateTransitClocks()", () => {
    it("generates standard 9-character CBP in-bond identifiers", () => {
      const inBond = generateInBondNumber("2704", 1234);
      expect(inBond).toBe("V27041234");
      expect(inBond.length).toBe(9);
    });

    it("calculates 30-day transit clock accurately", () => {
      const depDate = "2026-05-01";
      const refDate = "2026-05-11"; // 10 days passed
      const clock = calculateTransitClocks(
        depDate,
        undefined,
        undefined,
        refDate,
      );

      expect(clock.transitDaysRemaining).toBe(20);
      expect(clock.isTransitOverdue).toBe(false);
    });

    it("flags transit overdue when days exceed 30", () => {
      const depDate = "2026-04-01";
      const refDate = "2026-05-10"; // ~39 days passed
      const clock = calculateTransitClocks(
        depDate,
        undefined,
        undefined,
        refDate,
      );

      expect(clock.transitDaysRemaining).toBeLessThan(0);
      expect(clock.isTransitOverdue).toBe(true);
    });
  });

  describe("createInBondMovement() & lifecycle transitions", () => {
    it("creates an authorized IT 61 in-bond movement", () => {
      const movement = createInBondMovement({
        entryType: "61",
        masterBillOfLading: "MAEU982145123",
        containerNumber: "MSKU8841209",
        portOfOrigin: "2704",
        portOfOriginName: "Los Angeles / Long Beach, CA",
        portOfDestination: "3901",
        portOfDestinationName: "Chicago, IL",
        bondedCarrierIrs: "95-1234567",
        bondedCarrierName: "Atlas Intermodal Express Lines",
        bondedWarehouseFirms: "H812",
        departureAuthorizationDate: "2026-05-01",
        cargo: sampleCargo,
        referenceDate: "2026-05-05",
      });

      expect(movement.entryType).toBe("61");
      expect(movement.status).toBe("AUTHORIZED");
      expect(movement.totalValueUsd).toBe(245000);
      expect(movement.totalDutyLiabilityUsd).toBe(6125);
      expect(movement.totalPieces).toBe(100);
      expect(movement.transitClockDaysRemaining).toBe(26);
    });

    it("records arrival at destination port and activates 15-day export clock", () => {
      const movement = createInBondMovement({
        entryType: "62",
        masterBillOfLading: "OOLU54128912",
        portOfOrigin: "2704",
        portOfOriginName: "Los Angeles, CA",
        portOfDestination: "2304",
        portOfDestinationName: "Laredo, TX",
        bondedCarrierIrs: "95-1234567",
        bondedCarrierName: "Atlas Intermodal Express Lines",
        bondedWarehouseFirms: "L123",
        departureAuthorizationDate: "2026-05-01",
        cargo: sampleCargo,
      });

      const arrived = recordInBondArrival(movement, "2026-05-12", "2026-05-12");
      expect(arrived.status).toBe("ARRIVED");
      expect(arrived.arrivalDate).toBe("2026-05-12");
      expect(arrived.exportClockDaysRemaining).toBe(15);

      const exported = completeInBondMovement(arrived, "2026-05-18", true);
      expect(exported.status).toBe("EXPORTED");
      expect(exported.exportDate).toBe("2026-05-18");
    });
  });

  describe("evaluateCustodialBondLedger()", () => {
    it("calculates custodial bond capacity and utilization percentage", () => {
      const movement = createInBondMovement({
        entryType: "61",
        masterBillOfLading: "MAEU982145123",
        portOfOrigin: "2704",
        portOfOriginName: "Los Angeles, CA",
        portOfDestination: "3901",
        portOfDestinationName: "Chicago, IL",
        bondedCarrierIrs: "95-1234567",
        bondedCarrierName: "Atlas Lines",
        bondedWarehouseFirms: "H812",
        departureAuthorizationDate: "2026-05-01",
        cargo: sampleCargo,
      });

      const ledger = evaluateCustodialBondLedger(
        [movement],
        "BOND-123",
        500000,
      );
      expect(ledger.totalBondLimitUsd).toBe(500000);
      expect(ledger.activeUtilizedLiabilityUsd).toBe(6125);
      expect(ledger.availableCapacityUsd).toBe(493875);
      expect(ledger.utilizationPercentage).toBeCloseTo(1.23, 1);
      expect(ledger.activeMovementsCount).toBe(1);
    });
  });

  describe("generateElectronicForm7512()", () => {
    it("synthesizes CBP Form 7512 and CAMIR EDI payload without errors", () => {
      const movement = createInBondMovement({
        entryType: "61",
        masterBillOfLading: "MAEU982145123",
        portOfOrigin: "2704",
        portOfOriginName: "Los Angeles, CA",
        portOfDestination: "3901",
        portOfDestinationName: "Chicago, IL",
        bondedCarrierIrs: "95-1234567",
        bondedCarrierName: "Atlas Intermodal Express Lines",
        bondedWarehouseFirms: "H812",
        departureAuthorizationDate: "2026-05-01",
        cargo: sampleCargo,
      });

      const form7512 = generateElectronicForm7512(movement);
      expect(form7512.header.cbpEntryType).toContain("IT 61");
      expect(form7512.cargoSummary.packages).toBe("100 PKGS");
      expect(form7512.aceCamirRecords.length).toBeGreaterThanOrEqual(3);
      expect(form7512.aceCamirRecords[0]).toContain("TI");
      expect(form7512.regulatoryComplianceNotice).toContain("19 CFR Part 18");
    });
  });
});
