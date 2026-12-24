/**
 * @file file-legs-engine.test.ts
 * @description Unit tests of the pure transport legs engine: derived primary
 * mode, editing rule, order validation, gaps, carrier type and roll-up target.
 * @module @atlas/tests/file-legs-engine
 * @see docs/adr/0092-file-legs-documents-consolidations.md
 */

import { describe, it, expect } from "vitest";
import {
  derivePrimaryMode,
  canEditTransportItem,
  validateLegOrder,
  detectLegGaps,
  carrierTypeForMode,
  modeAllowsVesselFields,
  rollUpTarget,
  type LegShape,
} from "../src/scm/engines/file-legs.engine.js";

const leg = (
  segmentCode: LegShape["segmentCode"],
  mode: LegShape["mode"],
  loadType: LegShape["loadType"] = null,
): LegShape => ({ segmentCode, mode, loadType });

describe("derivePrimaryMode", () => {
  it("keeps the current mode without legs", () => {
    expect(derivePrimaryMode([], "AIR")).toBe("AIR");
  });
  it("is SEA_FCL for SEA legs with MAIN FCL", () => {
    expect(
      derivePrimaryMode(
        [
          leg("MAIN_CARRIAGE", "SEA", "FCL"),
          leg("MAIN_CARRIAGE", "SEA", "FCL"),
        ],
        "MULTIMODAL",
      ),
    ).toBe("SEA_FCL");
  });
  it("is SEA_LCL when a MAIN leg is LCL", () => {
    expect(
      derivePrimaryMode(
        [
          leg("MAIN_CARRIAGE", "SEA", "LCL"),
          leg("MAIN_CARRIAGE", "SEA", "FCL"),
        ],
        "SEA_FCL",
      ),
    ).toBe("SEA_LCL");
  });
  it("ignores LCL outside MAIN_CARRIAGE", () => {
    expect(
      derivePrimaryMode(
        [leg("PRE_CARRIAGE", "SEA", "LCL"), leg("MAIN_CARRIAGE", "SEA", "FCL")],
        "SEA_LCL",
      ),
    ).toBe("SEA_FCL");
  });
  it("maps all AIR, ROAD and RAIL to themselves", () => {
    expect(derivePrimaryMode([leg("MAIN_CARRIAGE", "AIR")], "SEA_FCL")).toBe(
      "AIR",
    );
    expect(derivePrimaryMode([leg("MAIN_CARRIAGE", "ROAD")], "SEA_FCL")).toBe(
      "ROAD",
    );
    expect(derivePrimaryMode([leg("MAIN_CARRIAGE", "RAIL")], "SEA_FCL")).toBe(
      "RAIL",
    );
  });
  it("is MULTIMODAL for all BARGE", () => {
    expect(derivePrimaryMode([leg("MAIN_CARRIAGE", "BARGE")], "AIR")).toBe(
      "MULTIMODAL",
    );
  });
  it("is MULTIMODAL for mixed modes", () => {
    expect(
      derivePrimaryMode(
        [leg("MAIN_CARRIAGE", "SEA", "FCL"), leg("ON_CARRIAGE", "ROAD")],
        "SEA_FCL",
      ),
    ).toBe("MULTIMODAL");
  });
});

describe("canEditTransportItem", () => {
  it("allows OWN and PROVIDER_SCOPE when not locked", () => {
    expect(
      canEditTransportItem({
        segmentOwnership: "OWN",
        lockedByConsolidation: false,
      }),
    ).toBe(true);
    expect(
      canEditTransportItem({
        segmentOwnership: "PROVIDER_SCOPE",
        lockedByConsolidation: false,
      }),
    ).toBe(true);
  });
  it("refuses COUNTERPARTY, null and locked items", () => {
    expect(
      canEditTransportItem({
        segmentOwnership: "COUNTERPARTY",
        lockedByConsolidation: false,
      }),
    ).toBe(false);
    expect(
      canEditTransportItem({
        segmentOwnership: null,
        lockedByConsolidation: false,
      }),
    ).toBe(false);
    expect(
      canEditTransportItem({
        segmentOwnership: "OWN",
        lockedByConsolidation: true,
      }),
    ).toBe(false);
  });
});

describe("validateLegOrder", () => {
  it("accepts non-decreasing ranks", () => {
    expect(
      validateLegOrder([
        "PRE_CARRIAGE",
        "MAIN_CARRIAGE",
        "MAIN_CARRIAGE",
        "ON_CARRIAGE",
      ]),
    ).toBe(true);
  });
  it("rejects a decreasing rank", () => {
    expect(validateLegOrder(["MAIN_CARRIAGE", "PRE_CARRIAGE"])).toBe(false);
  });
  it("accepts an empty list", () => {
    expect(validateLegOrder([])).toBe(true);
  });
});

describe("detectLegGaps", () => {
  it("finds no gap in a continuous chain", () => {
    expect(
      detectLegGaps([
        { id: "l1", fromAddressId: "A", toAddressId: "B" },
        { id: "l2", fromAddressId: "B", toAddressId: "C" },
      ]),
    ).toEqual([]);
  });
  it("reports a discontinuity", () => {
    expect(
      detectLegGaps([
        { id: "l1", fromAddressId: "A", toAddressId: "B" },
        { id: "l2", fromAddressId: "C", toAddressId: "D" },
      ]),
    ).toEqual([{ afterLegId: "l1", beforeLegId: "l2" }]);
  });
  it("never counts a null end as a gap", () => {
    expect(
      detectLegGaps([
        { id: "l1", fromAddressId: "A", toAddressId: null },
        { id: "l2", fromAddressId: "C", toAddressId: "D" },
      ]),
    ).toEqual([]);
  });
});

describe("carrierTypeForMode / modeAllowsVesselFields", () => {
  it("maps each mode to its carrier address type", () => {
    expect(carrierTypeForMode("SEA")).toBe("OCA");
    expect(carrierTypeForMode("BARGE")).toBe("OCA");
    expect(carrierTypeForMode("AIR")).toBe("ACA");
    expect(carrierTypeForMode("ROAD")).toBe("RCA");
    expect(carrierTypeForMode("RAIL")).toBe("RCA");
  });
  it("allows vessel fields only on SEA and BARGE", () => {
    expect(modeAllowsVesselFields("SEA")).toBe(true);
    expect(modeAllowsVesselFields("BARGE")).toBe(true);
    expect(modeAllowsVesselFields("AIR")).toBe(false);
    expect(modeAllowsVesselFields("ROAD")).toBe(false);
    expect(modeAllowsVesselFields("RAIL")).toBe(false);
  });
});

describe("rollUpTarget", () => {
  const t = (
    segmentCode: LegShape["segmentCode"],
    code: "DEPARTED" | "ARRIVED",
    isFirst: boolean,
    isLast: boolean,
  ) => rollUpTarget({ segmentCode, code, isFirst, isLast });

  it("PRE first DEPARTED fills PICKED_UP", () => {
    expect(t("PRE_CARRIAGE", "DEPARTED", true, false)).toBe("PICKED_UP");
  });
  it("MAIN first DEPARTED fills DEPARTED, not-first fills nothing", () => {
    expect(t("MAIN_CARRIAGE", "DEPARTED", true, false)).toBe("DEPARTED");
    expect(t("MAIN_CARRIAGE", "DEPARTED", false, false)).toBeNull();
  });
  it("MAIN last ARRIVED fills ARRIVED, not-last fills nothing", () => {
    expect(t("MAIN_CARRIAGE", "ARRIVED", false, true)).toBe("ARRIVED");
    expect(t("MAIN_CARRIAGE", "ARRIVED", false, false)).toBeNull();
  });
  it("ON first DEPARTED fills OUT_FOR_DELIVERY", () => {
    expect(t("ON_CARRIAGE", "DEPARTED", true, false)).toBe("OUT_FOR_DELIVERY");
  });
  it("PRE and ON ARRIVED fill nothing", () => {
    expect(t("PRE_CARRIAGE", "ARRIVED", false, true)).toBeNull();
    expect(t("ON_CARRIAGE", "ARRIVED", false, true)).toBeNull();
  });
});
