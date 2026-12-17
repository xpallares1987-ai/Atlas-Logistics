/**
 * @file file-ownership-engine.test.ts
 * @description Unit tests for the pure role-aware segment ownership engine.
 * @module tests/file-ownership-engine
 * @see docs/adr/0091-role-aware-door-to-door-shipment-file.md
 */
import { describe, expect, it } from "vitest";
import {
  canEditMilestone,
  computeOwnership,
  defaultServiceScope,
  isEditableOwnership,
  type SegmentInput,
} from "../src/scm/engines/file-ownership.engine.js";
import { splitForRule } from "../src/scm/engines/incoterm-segments.engine.js";
import type { IncotermRule } from "../src/scm/engines/shipment-file.vocabulary.js";

function inputsFor(
  rule: IncotermRule | null,
  patch: Partial<Record<string, Partial<SegmentInput>>> = {},
): SegmentInput[] {
  return splitForRule(rule, { namedPlaceIsSellerPremises: null }).map((s) => ({
    code: s.code,
    arranges: s.arranges,
    overrideArranges: null,
    inServiceScope: null,
    ...patch[s.code],
  }));
}

function byCode(
  result: ReturnType<typeof computeOwnership>,
): Record<string, string | null> {
  return Object.fromEntries(result.map((r) => [r.code, r.ownership]));
}

describe("computeOwnership", () => {
  it("FOB seller owns origin through pre-carriage; main carriage is counterparty", () => {
    const o = byCode(
      computeOwnership({
        role: "SELLER",
        actingFor: null,
        segments: inputsFor("FOB"),
      }),
    );
    expect(o.ORIGIN_LOADING).toBe("OWN");
    expect(o.EXPORT_CLEARANCE).toBe("OWN");
    expect(o.PRE_CARRIAGE).toBe("OWN");
    expect(o.MAIN_CARRIAGE).toBe("COUNTERPARTY");
    expect(o.FINAL_UNLOADING).toBe("COUNTERPARTY");
  });

  it("FOB buyer mirrors the seller", () => {
    const o = byCode(
      computeOwnership({
        role: "BUYER",
        actingFor: null,
        segments: inputsFor("FOB"),
      }),
    );
    expect(o.ORIGIN_LOADING).toBe("COUNTERPARTY");
    expect(o.PRE_CARRIAGE).toBe("COUNTERPARTY");
    expect(o.MAIN_CARRIAGE).toBe("OWN");
    expect(o.FINAL_UNLOADING).toBe("OWN");
  });

  it("FOB forwarder acting for buyer gets provider scope on buyer segments", () => {
    const o = byCode(
      computeOwnership({
        role: "FORWARDER",
        actingFor: "BUYER",
        segments: inputsFor("FOB"),
      }),
    );
    expect(o.MAIN_CARRIAGE).toBe("PROVIDER_SCOPE");
    expect(o.FINAL_UNLOADING).toBe("PROVIDER_SCOPE");
    expect(o.ORIGIN_LOADING).toBe("OUT_OF_SCOPE");
    expect(o.COMMERCIAL_ORDER).toBe("OUT_OF_SCOPE");
    expect(o.PRODUCTION).toBe("OUT_OF_SCOPE");
  });

  it("provider with null actingFor is out of scope everywhere", () => {
    const result = computeOwnership({
      role: "FORWARDER",
      actingFor: null,
      segments: inputsFor("FOB"),
    });
    expect(result).toHaveLength(11);
    expect(result.every((r) => r.ownership === "OUT_OF_SCOPE")).toBe(true);
    expect(result.every((r) => r.inServiceScope === false)).toBe(true);
  });

  it("null rule yields null ownership for undetermined segments", () => {
    const o = byCode(
      computeOwnership({
        role: "SELLER",
        actingFor: null,
        segments: inputsFor(null),
      }),
    );
    expect(o.ORIGIN_LOADING).toBeNull();
    expect(o.FINAL_UNLOADING).toBeNull();
  });

  it("override arranges wins over the matrix", () => {
    const o = byCode(
      computeOwnership({
        role: "SELLER",
        actingFor: null,
        segments: inputsFor("FOB", {
          MAIN_CARRIAGE: { overrideArranges: "SELLER" },
        }),
      }),
    );
    expect(o.MAIN_CARRIAGE).toBe("OWN");
  });

  it("explicit inServiceScope false takes a provider out of scope", () => {
    const o = byCode(
      computeOwnership({
        role: "CUSTOMS_BROKER",
        actingFor: "BUYER",
        segments: inputsFor("FOB", {
          MAIN_CARRIAGE: { inServiceScope: false },
        }),
      }),
    );
    expect(o.MAIN_CARRIAGE).toBe("OUT_OF_SCOPE");
    expect(o.IMPORT_CLEARANCE).toBe("PROVIDER_SCOPE");
  });

  it("reports the resolved service scope for providers", () => {
    const result = computeOwnership({
      role: "FORWARDER",
      actingFor: "BUYER",
      segments: inputsFor("FOB"),
    });
    const main = result.find((r) => r.code === "MAIN_CARRIAGE");
    const origin = result.find((r) => r.code === "ORIGIN_LOADING");
    expect(main?.inServiceScope).toBe(true);
    expect(origin?.inServiceScope).toBe(false);
  });

  it("throws ROLE_NOT_YET_SUPPORTED for TRADER", () => {
    expect(() =>
      computeOwnership({
        role: "TRADER",
        actingFor: null,
        segments: inputsFor("FOB"),
      }),
    ).toThrow("ROLE_NOT_YET_SUPPORTED");
  });
});

describe("defaultServiceScope", () => {
  it("is true when arranges equals actingFor outside order and production", () => {
    expect(defaultServiceScope("MAIN_CARRIAGE", "BUYER", "BUYER")).toBe(true);
    expect(defaultServiceScope("MAIN_CARRIAGE", "SELLER", "BUYER")).toBe(false);
    expect(defaultServiceScope("PRODUCTION", "SELLER", "SELLER")).toBe(false);
    expect(defaultServiceScope("COMMERCIAL_ORDER", "BUYER", "BUYER")).toBe(
      false,
    );
    expect(defaultServiceScope("MAIN_CARRIAGE", null, "BUYER")).toBe(false);
    expect(defaultServiceScope("MAIN_CARRIAGE", "BUYER", null)).toBe(false);
  });
});

describe("isEditableOwnership", () => {
  it("is true only for OWN and PROVIDER_SCOPE", () => {
    expect(isEditableOwnership("OWN")).toBe(true);
    expect(isEditableOwnership("PROVIDER_SCOPE")).toBe(true);
    expect(isEditableOwnership("COUNTERPARTY")).toBe(false);
    expect(isEditableOwnership("OUT_OF_SCOPE")).toBe(false);
    expect(isEditableOwnership(null)).toBe(false);
  });
});

describe("canEditMilestone", () => {
  it("COMMERCIAL_ORDER is checked per milestone owner side", () => {
    const base = {
      role: "BUYER" as const,
      actingFor: null,
      segmentOwnership: "COUNTERPARTY" as const,
      segmentCode: "COMMERCIAL_ORDER" as const,
    };
    expect(canEditMilestone({ ...base, ownerSide: "BUYER" })).toBe(true);
    expect(canEditMilestone({ ...base, ownerSide: "SELLER" })).toBe(false);
  });

  it("other segments follow segment ownership", () => {
    const base = {
      role: "SELLER" as const,
      actingFor: null,
      segmentCode: "ORIGIN_LOADING" as const,
      ownerSide: "SELLER" as const,
    };
    expect(canEditMilestone({ ...base, segmentOwnership: "OWN" })).toBe(true);
    expect(
      canEditMilestone({ ...base, segmentOwnership: "COUNTERPARTY" }),
    ).toBe(false);
    expect(canEditMilestone({ ...base, segmentOwnership: null })).toBe(false);
  });

  it("a provider edits COMMERCIAL_ORDER milestones only for its principal when in scope", () => {
    const base = {
      role: "FORWARDER" as const,
      actingFor: "BUYER" as const,
      segmentCode: "COMMERCIAL_ORDER" as const,
    };
    expect(
      canEditMilestone({
        ...base,
        segmentOwnership: "PROVIDER_SCOPE",
        ownerSide: "BUYER",
      }),
    ).toBe(true);
    expect(
      canEditMilestone({
        ...base,
        segmentOwnership: "PROVIDER_SCOPE",
        ownerSide: "SELLER",
      }),
    ).toBe(false);
    expect(
      canEditMilestone({
        ...base,
        segmentOwnership: "OUT_OF_SCOPE",
        ownerSide: "BUYER",
      }),
    ).toBe(false);
  });
});
