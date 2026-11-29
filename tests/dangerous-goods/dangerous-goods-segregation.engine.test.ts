import { describe, it, expect } from "vitest";
import {
  DangerousGoodsSegregationEngine,
  DangerousGoodsItemInput,
} from "../../src/scm/engines/dangerous-goods-segregation.engine.js";

describe("DangerousGoodsSegregationEngine (Pure SCM Engine)", () => {
  it("should detect prohibited segregation between Class 3 (Flammable) and Class 8 (Corrosive) with X-code in matrix", () => {
    const result = DangerousGoodsSegregationEngine.evaluatePairwiseSegregation(
      "3",
      "8",
    );
    expect(result.code).toBe("X");
    expect(result.severity).toBe("PROHIBITED");
    expect(result.advice).toContain("separate transport units");
  });

  it("should evaluate compatible classes (e.g. Class 3 and Class 6.1 Toxic) without distance restriction", () => {
    const result = DangerousGoodsSegregationEngine.evaluatePairwiseSegregation(
      "3",
      "6.1",
    );
    expect(result.code).toBe("0");
    expect(result.severity).toBe("COMPATIBLE");
  });

  it("should identify Grade 2 segregation between Class 3 and Class 5.1 (Oxidizing)", () => {
    const result = DangerousGoodsSegregationEngine.evaluatePairwiseSegregation(
      "3",
      "5.1",
    );
    expect(result.code).toBe("2");
    expect(result.severity).toBe("DISTANCE_REQUIRED");
  });

  it("should enforce vessel Stowage Category rules (Category B under deck on passenger ship)", () => {
    const validCargo = DangerousGoodsSegregationEngine.validateVesselStowage(
      "item_1",
      "UN 1203",
      "B",
      "CARGO_SHIP",
      "UNDER_DECK",
    );
    expect(validCargo.isPermitted).toBe(true);

    const invalidPax = DangerousGoodsSegregationEngine.validateVesselStowage(
      "item_1",
      "UN 1203",
      "B",
      "PASSENGER_SHIP",
      "UNDER_DECK",
    );
    expect(invalidPax.isPermitted).toBe(false);
    expect(invalidPax.notes).toContain(
      "prohibited UNDER_DECK on passenger vessels",
    );
  });

  it("should calculate ADR 1.1.3.6 1,000 points and determine exemption status", () => {
    const itemsExempt: DangerousGoodsItemInput[] = [
      {
        id: "1",
        unNumber: "UN 1203",
        properShippingName: "GASOLINE",
        primaryHazardClass: "3",
        packingGroup: "PG_II",
        netQuantity: 200, // Cat 2 -> multiplier 3 -> 600 pts
        unitOfMeasure: "LITERS",
        adrTransportCategory: 2,
      },
    ];

    const adrExempt =
      DangerousGoodsSegregationEngine.calculateAdr1000Points(itemsExempt);
    expect(adrExempt.totalPoints).toBe(600);
    expect(adrExempt.is1000PointExempt).toBe(true);
    expect(adrExempt.requiresOrangePlates).toBe(false);

    const itemsNonExempt: DangerousGoodsItemInput[] = [
      {
        id: "1",
        unNumber: "UN 1203",
        properShippingName: "GASOLINE",
        primaryHazardClass: "3",
        packingGroup: "PG_II",
        netQuantity: 400, // Cat 2 -> multiplier 3 -> 1,200 pts (> 1,000)
        unitOfMeasure: "LITERS",
        adrTransportCategory: 2,
      },
    ];

    const adrFull =
      DangerousGoodsSegregationEngine.calculateAdr1000Points(itemsNonExempt);
    expect(adrFull.totalPoints).toBe(1200);
    expect(adrFull.is1000PointExempt).toBe(false);
    expect(adrFull.requiresOrangePlates).toBe(true);
  });

  it("should validate IATA DGR Cargo Aircraft Only (CAO) and lithium battery 30% SoC rules", () => {
    const caoItem: DangerousGoodsItemInput = {
      id: "1",
      unNumber: "UN 1203",
      properShippingName: "GASOLINE",
      primaryHazardClass: "3",
      packingGroup: "PG_II",
      netQuantity: 25, // Pax max 5L, CAO max 60L
      unitOfMeasure: "LITERS",
      iataPassengerAircraftLimitKgOrL: 5,
      iataCargoAircraftOnlyLimitKgOrL: 60,
    };

    const iataCheck =
      DangerousGoodsSegregationEngine.validateIataRestrictions(caoItem);
    expect(iataCheck.allowedOnPassengerAircraft).toBe(false);
    expect(iataCheck.allowedOnCargoAircraftOnly).toBe(true);
    expect(iataCheck.isCaoMandatory).toBe(true);

    const lithiumHighSoc: DangerousGoodsItemInput = {
      id: "2",
      unNumber: "UN 3480",
      properShippingName: "LITHIUM ION BATTERIES",
      primaryHazardClass: "9",
      packingGroup: "PG_II",
      netQuantity: 10,
      unitOfMeasure: "KILOGRAMS",
      isLithiumBattery: true,
      stateOfChargePct: 45, // Exceeds 30% max limit
    };

    const lithiumCheck =
      DangerousGoodsSegregationEngine.validateIataRestrictions(lithiumHighSoc);
    expect(lithiumCheck.isProhibited).toBe(true);
    expect(lithiumCheck.notes).toContain("exceeds IATA 30% maximum threshold");
  });

  it("should audit an entire multimodal consignment and detect incompatible conflicts", () => {
    const items: DangerousGoodsItemInput[] = [
      {
        id: "item_a",
        unNumber: "UN 1203",
        properShippingName: "GASOLINE",
        primaryHazardClass: "3",
        packingGroup: "PG_II",
        netQuantity: 100,
        unitOfMeasure: "LITERS",
        stowageCategory: "E",
      },
      {
        id: "item_b",
        unNumber: "UN 1789",
        properShippingName: "HYDROCHLORIC ACID",
        primaryHazardClass: "8",
        packingGroup: "PG_II",
        netQuantity: 50,
        unitOfMeasure: "LITERS",
        stowageCategory: "C",
      },
    ];

    const audit = DangerousGoodsSegregationEngine.auditConsignment(items, {
      vesselType: "PASSENGER_SHIP",
      stowagePosition: "UNDER_DECK",
    });

    expect(audit.isFullyCompliant).toBe(false);
    expect(audit.overallStatus).toBe("INCOMPATIBLE_VIOLATION");
    expect(audit.segregationConflicts.length).toBeGreaterThan(0);
    expect(audit.segregationConflicts[0].severity).toBe("PROHIBITED");
  });
});
