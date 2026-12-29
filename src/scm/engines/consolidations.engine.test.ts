/**
 * @file consolidations.engine.test.ts
 * @description Unit tests of the pure consolidation rules: type to mode map,
 * member and milestone permissions per status, status transitions and
 * milestone occurrences.
 * @module @atlas/scm/engines/consolidations.test
 * @see docs/adr/0092-file-legs-documents-consolidations.md
 */
import { describe, expect, it } from "vitest";
import {
  basisModeFor,
  consolidationUtilisation,
  effectiveCargo,
  exceedsCapacity,
  allowedModesFor,
  canChangeMembers,
  canRecordMilestones,
  canTransition,
  CONSOLIDATION_MAX_MEMBERS,
  isModeAllowed,
  isValidOccurrence,
} from "./consolidations.engine.js";

describe("allowedModesFor", () => {
  it("maps each type to its modes", () => {
    expect(allowedModesFor("LCL_CONSOLE")).toEqual(["SEA", "BARGE"]);
    expect(allowedModesFor("AIR_CONSOLE")).toEqual(["AIR"]);
    expect(allowedModesFor("ROAD_GROUPAGE")).toEqual(["ROAD"]);
    expect(allowedModesFor("BUYERS_CONSOLIDATION")).toBe("ANY");
  });
});

describe("isModeAllowed", () => {
  it("refuses a mode outside the type and accepts any for buyers", () => {
    expect(isModeAllowed("LCL_CONSOLE", "AIR")).toBe(false);
    expect(isModeAllowed("LCL_CONSOLE", "BARGE")).toBe(true);
    expect(isModeAllowed("BUYERS_CONSOLIDATION", "RAIL")).toBe(true);
  });
});

describe("status rules", () => {
  it("changes members only while OPEN", () => {
    expect(canChangeMembers("OPEN")).toBe(true);
    expect(canChangeMembers("CLOSED")).toBe(false);
  });

  it("records milestones while OPEN or CLOSED", () => {
    expect(canRecordMilestones("OPEN")).toBe(true);
    expect(canRecordMilestones("CLOSED")).toBe(true);
    expect(canRecordMilestones("COMPLETED")).toBe(false);
    expect(canRecordMilestones("CANCELLED")).toBe(false);
  });

  it("allows only the documented transitions", () => {
    expect(canTransition("OPEN", "CLOSED", 0)).toBe(false);
    expect(canTransition("OPEN", "CLOSED", 1)).toBe(true);
    expect(canTransition("OPEN", "CANCELLED", 1)).toBe(false);
    expect(canTransition("OPEN", "CANCELLED", 0)).toBe(true);
    expect(canTransition("CLOSED", "OPEN", 3)).toBe(true);
    expect(canTransition("CLOSED", "COMPLETED", 3)).toBe(true);
    expect(canTransition("COMPLETED", "OPEN", 3)).toBe(false);
    expect(canTransition("OPEN", "OPEN", 0)).toBe(false);
  });

  it("caps members at 200", () => {
    expect(CONSOLIDATION_MAX_MEMBERS).toBe(200);
  });
});

describe("isValidOccurrence", () => {
  it("repeats only TRANSHIPPED", () => {
    expect(isValidOccurrence("DEPARTED", 0)).toBe(true);
    expect(isValidOccurrence("DEPARTED", 1)).toBe(false);
    expect(isValidOccurrence("TRANSHIPPED", 1)).toBe(true);
  });
});

// ==== CAPACITY AND COST ALLOCATION (delivery 5) ====

const unit = (maxPayloadKg = 10_000, maxVolumeCbm = 100) => ({
  maxPayloadKg,
  maxVolumeCbm,
});
const cargoOf = (grossWeightKg: number, volumeCbm: number) => ({
  grossWeightKg,
  volumeCbm,
});

describe("consolidationUtilisation", () => {
  it.each([
    [9_000, "ok", 90],
    [9_001, "warning", 90],
    [10_000, "warning", 100],
    [10_000.01, "blocked", 100],
  ] as const)("grades %s kg as %s", (kg, level, percent) => {
    const u = consolidationUtilisation([unit()], [cargoOf(kg, 10)]);
    expect(u?.level).toBe(level);
    expect(u?.percent).toBe(percent);
    expect(u?.weightKg).toBe(kg);
  });

  it("reports the higher of weight and volume and adds units up", () => {
    const u = consolidationUtilisation(
      [unit(), unit()],
      [cargoOf(2_000, 100), cargoOf(2_000, 90)],
    );
    expect(u).toMatchObject({
      maxPayloadKg: 20_000,
      maxVolumeCbm: 200,
      weightPercent: 20,
      volumePercent: 95,
      percent: 95,
      level: "warning",
    });
  });

  it("is null without units and counts missing figures as zero", () => {
    expect(consolidationUtilisation([], [cargoOf(1, 1)])).toBeNull();
    const u = consolidationUtilisation(
      [unit()],
      [{ grossWeightKg: null, volumeCbm: null }],
    );
    expect(u?.percent).toBe(0);
  });
});

describe("exceedsCapacity", () => {
  const at = (percent: number) =>
    consolidationUtilisation([unit(100, 100)], [cargoOf(percent, 0)]);

  it("refuses only a change that ends above 100% and higher", () => {
    expect(exceedsCapacity(at(95), at(105))).toBe(true);
    expect(exceedsCapacity(at(120), at(110))).toBe(false);
    expect(exceedsCapacity(at(120), at(125))).toBe(true);
    expect(exceedsCapacity(at(120), at(120))).toBe(false);
    expect(exceedsCapacity(at(120), null)).toBe(false);
  });
});

describe("effectiveCargo", () => {
  const member = { packages: 1, grossWeightKg: 100, volumeCbm: 2 };
  const house = {
    status: "ISSUED" as const,
    packages: 5,
    grossWeightKg: 300,
    volumeCbm: null,
  };

  it("takes a live document's figures and fills its gaps from the member", () => {
    expect(effectiveCargo(member, house)).toEqual({
      packages: 5,
      grossWeightKg: 300,
      volumeCbm: 2,
      cargoSource: "HOUSE_DOCUMENT",
      cargoIncomplete: false,
    });
  });

  it("ignores a VOID document and a missing one", () => {
    for (const doc of [{ ...house, status: "VOID" as const }, null]) {
      expect(effectiveCargo(member, doc)).toEqual({
        ...member,
        cargoSource: "MEMBER",
        cargoIncomplete: false,
      });
    }
  });

  it("flags cargo without weight or volume", () => {
    expect(
      effectiveCargo(
        { packages: null, grossWeightKg: 1, volumeCbm: null },
        null,
      ).cargoIncomplete,
    ).toBe(true);
  });
});

describe("basisModeFor", () => {
  it("maps the type, or the mode of a buyer's consolidation", () => {
    expect(basisModeFor("LCL_CONSOLE", "BARGE")).toBe("OCEAN_LCL");
    expect(basisModeFor("AIR_CONSOLE", "AIR")).toBe("AIR");
    expect(basisModeFor("ROAD_GROUPAGE", "ROAD")).toBe("ROAD");
    expect(basisModeFor("BUYERS_CONSOLIDATION", "RAIL")).toBe("OCEAN_LCL");
    expect(basisModeFor("BUYERS_CONSOLIDATION", "SEA")).toBe("OCEAN_LCL");
    expect(basisModeFor("BUYERS_CONSOLIDATION", "AIR")).toBe("AIR");
    expect(basisModeFor("BUYERS_CONSOLIDATION", "ROAD")).toBe("ROAD");
  });
});
