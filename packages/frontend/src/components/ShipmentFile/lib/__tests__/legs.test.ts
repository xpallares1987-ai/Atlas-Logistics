/**
 * @file legs.test.ts
 * @description Unit tests for the pure transport-leg helpers.
 * @module @atlas/frontend/components/ShipmentFile/lib/__tests__/legs
 * @see docs/adr/0092-file-legs-documents-consolidations.md
 */

import { describe, expect, it } from "vitest";
import {
  carrierTypeForLegMode,
  groupLegsBySegment,
  isGapAfter,
  legErrorKey,
  legVehicleLabel,
  moveLegOrder,
} from "../legs";
import type { FileLeg, LegMode, TransportSegmentCode } from "../../types/index";

// ==== 1. FIXTURES ====

function leg(
  id: string,
  segmentCode: TransportSegmentCode,
  sequence: number,
  extra: Partial<FileLeg> = {},
): FileLeg {
  return {
    id,
    fileId: "test_f1",
    segmentId: `test_seg_${segmentCode}`,
    segmentCode,
    sequence,
    mode: "SEA",
    fromAddressId: null,
    toAddressId: null,
    contractingCarrierAddressId: null,
    performingCarrierAddressId: null,
    transportMeansName: null,
    transportRef: null,
    imoNumber: null,
    loadType: null,
    proposedFromLinkId: null,
    canEdit: true,
    milestones: [],
    fromLabel: null,
    toLabel: null,
    contractingCarrierLabel: null,
    performingCarrierLabel: null,
    consolidation: null,
    createdAt: null,
    updatedAt: null,
    ...extra,
  };
}

// ==== 2. VEHICLE LABEL ====

describe("legVehicleLabel", () => {
  it("joins vessel name and voyage for SEA", () => {
    expect(
      legVehicleLabel(
        leg("test_l1", "MAIN_CARRIAGE", 1, {
          transportMeansName: "MSC ANNA",
          transportRef: "245W",
        }),
      ),
    ).toBe("MSC ANNA / 245W");
  });

  it("shows the name alone when a BARGE leg has no reference", () => {
    expect(
      legVehicleLabel(
        leg("test_l1", "MAIN_CARRIAGE", 1, {
          mode: "BARGE",
          transportMeansName: "RHINE 7",
        }),
      ),
    ).toBe("RHINE 7");
  });

  it("shows only the flight number for AIR", () => {
    expect(
      legVehicleLabel(
        leg("test_l1", "MAIN_CARRIAGE", 1, {
          mode: "AIR",
          transportMeansName: "ignored",
          transportRef: "IB6251",
        }),
      ),
    ).toBe("IB6251");
  });

  it("shows only the plate or train number for ROAD and RAIL", () => {
    for (const mode of ["ROAD", "RAIL"] as const) {
      expect(
        legVehicleLabel(
          leg("test_l1", "ON_CARRIAGE", 1, { mode, transportRef: "1234-ABC" }),
        ),
      ).toBe("1234-ABC");
    }
  });

  it("shows a dash when nothing is known", () => {
    expect(legVehicleLabel(leg("test_l1", "MAIN_CARRIAGE", 1))).toBe("—");
    expect(
      legVehicleLabel(
        leg("test_l1", "MAIN_CARRIAGE", 1, {
          mode: "AIR",
          transportRef: "  ",
        }),
      ),
    ).toBe("—");
  });
});

// ==== 3. CARRIER TYPE ====

describe("carrierTypeForLegMode", () => {
  it.each<[LegMode, string]>([
    ["SEA", "OCA"],
    ["BARGE", "OCA"],
    ["AIR", "ACA"],
    ["ROAD", "RCA"],
    ["RAIL", "RCA"],
  ])("maps %s to %s", (mode, type) => {
    expect(carrierTypeForLegMode(mode)).toBe(type);
  });
});

// ==== 4. GROUPING AND GAPS ====

describe("groupLegsBySegment", () => {
  it("returns every transport segment, empty when it has no legs", () => {
    expect(groupLegsBySegment([])).toEqual({
      PRE_CARRIAGE: [],
      MAIN_CARRIAGE: [],
      ON_CARRIAGE: [],
    });
  });

  it("keeps the sequence order inside each group", () => {
    const grouped = groupLegsBySegment([
      leg("test_l3", "MAIN_CARRIAGE", 3),
      leg("test_l4", "ON_CARRIAGE", 4),
      leg("test_l1", "PRE_CARRIAGE", 1),
      leg("test_l2", "MAIN_CARRIAGE", 2),
    ]);
    expect(grouped.PRE_CARRIAGE.map((l) => l.id)).toEqual(["test_l1"]);
    expect(grouped.MAIN_CARRIAGE.map((l) => l.id)).toEqual([
      "test_l2",
      "test_l3",
    ]);
    expect(grouped.ON_CARRIAGE.map((l) => l.id)).toEqual(["test_l4"]);
  });
});

describe("isGapAfter", () => {
  const gaps = [{ afterLegId: "test_l1", beforeLegId: "test_l2" }];

  it("is true only for the leg the gap follows", () => {
    expect(isGapAfter("test_l1", gaps)).toBe(true);
    expect(isGapAfter("test_l2", gaps)).toBe(false);
    expect(isGapAfter("test_l1", [])).toBe(false);
  });
});

// ==== 5. ERROR KEYS ====

describe("legErrorKey", () => {
  it("maps a known leg code to its copy key", () => {
    expect(legErrorKey("LEG_ORDER_INVALID")).toBe(
      "shipmentFile.legs.errors.LEG_ORDER_INVALID",
    );
  });

  it("maps a leg locked by a consolidation to its copy key", () => {
    expect(legErrorKey("LEG_LOCKED_BY_CONSOLIDATION")).toBe(
      "shipmentFile.legs.errors.LEG_LOCKED_BY_CONSOLIDATION",
    );
  });

  it("maps a leg used by a document to the document copy", () => {
    expect(legErrorKey("LEG_IN_USE_BY_DOCUMENT")).toBe(
      "shipmentFile.documents.errors.LEG_IN_USE_BY_DOCUMENT",
    );
  });

  it("falls back to the generic key", () => {
    expect(legErrorKey("boom")).toBe("shipmentFile.legs.errors.generic");
    expect(legErrorKey(undefined)).toBe("shipmentFile.legs.errors.generic");
  });
});

// ==== 6. MOVE ====

describe("moveLegOrder", () => {
  const legs = [
    leg("test_on", "ON_CARRIAGE", 4),
    leg("test_m1", "MAIN_CARRIAGE", 2),
    leg("test_pre", "PRE_CARRIAGE", 1),
    leg("test_m2", "MAIN_CARRIAGE", 3),
  ];

  it("swaps a leg with its neighbour in the same segment", () => {
    expect(moveLegOrder(legs, "test_m2", -1)).toEqual([
      "test_pre",
      "test_m2",
      "test_m1",
      "test_on",
    ]);
    expect(moveLegOrder(legs, "test_m1", 1)).toEqual([
      "test_pre",
      "test_m2",
      "test_m1",
      "test_on",
    ]);
  });

  it("refuses to cross a segment boundary or an unknown leg", () => {
    expect(moveLegOrder(legs, "test_m1", -1)).toBeNull();
    expect(moveLegOrder(legs, "test_m2", 1)).toBeNull();
    expect(moveLegOrder(legs, "test_missing", 1)).toBeNull();
  });
});
