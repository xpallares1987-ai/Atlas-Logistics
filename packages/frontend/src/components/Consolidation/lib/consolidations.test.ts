/**
 * @file consolidations.test.ts
 * @description Unit tests for the consolidation UI helpers: type/mode compatibility, error copy keys and the shared-leg label.
 * @module @atlas/frontend/components/Consolidation/lib/consolidations.test
 * @see docs/adr/0092-file-legs-documents-consolidations.md
 */

import { describe, expect, it } from "vitest";
import type { ConsolidationListItem } from "../types";
import {
  CONSOLIDATION_TYPE_MODES,
  compatibleConsolidations,
  consolidationErrorKey,
  formatSharedLeg,
  nextStatuses,
  toMemberCargo,
} from "./consolidations";

function item(
  id: string,
  type: ConsolidationListItem["type"],
  status: ConsolidationListItem["status"],
  mode: ConsolidationListItem["mode"],
): ConsolidationListItem {
  return {
    id,
    consolidationNumber: `CONS-2026-${id}`,
    type,
    status,
    mode,
    fromLabel: null,
    toLabel: null,
    transportRef: null,
    memberCount: 0,
  };
}

describe("CONSOLIDATION_TYPE_MODES", () => {
  it("mirrors the server engine map", () => {
    expect(CONSOLIDATION_TYPE_MODES).toEqual({
      LCL_CONSOLE: ["SEA", "BARGE"],
      AIR_CONSOLE: ["AIR"],
      ROAD_GROUPAGE: ["ROAD"],
      BUYERS_CONSOLIDATION: "ANY",
    });
  });
});

describe("compatibleConsolidations", () => {
  it("keeps the open consolidations whose type takes the leg mode", () => {
    const lcl = item("1", "LCL_CONSOLE", "OPEN", "SEA");
    const airOpen = item("2", "AIR_CONSOLE", "OPEN", "AIR");
    const airClosed = item("3", "AIR_CONSOLE", "CLOSED", "AIR");
    const buyers = item("4", "BUYERS_CONSOLIDATION", "OPEN", "SEA");
    expect(
      compatibleConsolidations("AIR", [lcl, airOpen, airClosed, buyers]),
    ).toEqual([airOpen, buyers]);
  });
});

describe("consolidationErrorKey", () => {
  it("gives the code's own key for a known code", () => {
    expect(consolidationErrorKey("LEG_LOCKED_BY_CONSOLIDATION")).toBe(
      "consolidations.errors.LEG_LOCKED_BY_CONSOLIDATION",
    );
  });

  it("falls back to the generic key", () => {
    expect(consolidationErrorKey("X")).toBe("consolidations.errors.GENERIC");
  });
});

describe("formatSharedLeg", () => {
  it("joins the known parts and drops the missing ones", () => {
    expect(
      formatSharedLeg({
        fromLabel: "Valencia",
        toLabel: null,
        transportRef: "VOY-1",
      }),
    ).toBe("Valencia · VOY-1");
  });

  it("shows both ends with an arrow", () => {
    expect(
      formatSharedLeg({
        fromLabel: "Valencia",
        toLabel: "Shanghai",
        transportRef: null,
      }),
    ).toBe("Valencia → Shanghai");
  });
});

describe("nextStatuses", () => {
  it("mirrors the engine transitions", () => {
    expect(nextStatuses("OPEN", 0)).toEqual(["CANCELLED"]);
    expect(nextStatuses("OPEN", 2)).toEqual(["CLOSED"]);
    expect(nextStatuses("CLOSED", 2)).toEqual(["OPEN", "COMPLETED"]);
    expect(nextStatuses("COMPLETED", 2)).toEqual([]);
    expect(nextStatuses("CANCELLED", 0)).toEqual([]);
  });
});

describe("toMemberCargo", () => {
  it("returns the cargo when weight and volume are positive numbers", () => {
    expect(
      toMemberCargo({ grossWeightKg: "800", volumeCbm: "2.5", packages: "4" }),
    ).toEqual({ grossWeightKg: 800, volumeCbm: 2.5, packages: 4 });
  });

  it("leaves packages out when the field is empty", () => {
    expect(
      toMemberCargo({ grossWeightKg: "800", volumeCbm: "2.5", packages: "" }),
    ).toEqual({ grossWeightKg: 800, volumeCbm: 2.5 });
  });

  it("returns null while weight or volume is missing or not positive", () => {
    expect(
      toMemberCargo({ grossWeightKg: "", volumeCbm: "2.5", packages: "" }),
    ).toBeNull();
    expect(
      toMemberCargo({ grossWeightKg: "800", volumeCbm: "0", packages: "" }),
    ).toBeNull();
    expect(
      toMemberCargo({ grossWeightKg: "abc", volumeCbm: "2", packages: "" }),
    ).toBeNull();
  });

  it("returns null when packages is given but not a positive whole number", () => {
    expect(
      toMemberCargo({ grossWeightKg: "800", volumeCbm: "2", packages: "1.5" }),
    ).toBeNull();
  });
});
