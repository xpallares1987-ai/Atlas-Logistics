/**
 * @file file-milestone-templates-engine.test.ts
 * @description Unit tests for the pure milestone template builder of the shipment file and its manual-add helpers (allow-list, repeatable codes, default owner side).
 * @module tests/file-milestone-templates-engine
 * @see docs/adr/0091-role-aware-door-to-door-shipment-file.md
 */
import { describe, expect, it } from "vitest";
import {
  MAX_MILESTONE_OCCURRENCE,
  REPEATABLE_MILESTONE_CODES,
  SEGMENT_ALLOWED_CODES,
  buildTemplateMilestones,
  defaultMilestoneShape,
  isMilestoneCodeAllowed,
  isOccurrenceAllowed,
  type TemplateMilestone,
} from "../src/scm/engines/file-milestone-templates.js";
import { splitForRule } from "../src/scm/engines/incoterm-segments.engine.js";
import {
  INCOTERM_RULES,
  SEGMENT_CODES,
  type FilePrimaryMode,
  type IncotermRule,
  type MilestoneCode,
  type SegmentCode,
} from "../src/scm/engines/shipment-file.vocabulary.js";

function build(
  rule: IncotermRule | null,
  mode: FilePrimaryMode = "SEA_FCL",
  extra: {
    fcaOnboardBlRequested?: boolean;
    namedPlaceIsSellerPremises?: boolean | null;
    cargoReadyAt?: Date;
    plannedArrivalAt?: Date;
  } = {},
): TemplateMilestone[] {
  return buildTemplateMilestones({
    rule,
    mode,
    split: splitForRule(rule, {
      namedPlaceIsSellerPremises: extra.namedPlaceIsSellerPremises ?? null,
    }),
    fcaOnboardBlRequested: extra.fcaOnboardBlRequested ?? false,
    namedPlaceIsSellerPremises: extra.namedPlaceIsSellerPremises,
    cargoReadyAt: extra.cargoReadyAt,
    plannedArrivalAt: extra.plannedArrivalAt,
  });
}

function find(list: TemplateMilestone[], code: MilestoneCode) {
  return list.find((m) => m.code === code);
}

describe("buildTemplateMilestones", () => {
  it("falls back to SELLER for segments 1-5 and BUYER for 6-11 when arranges is null", () => {
    const list = build(null);
    expect(find(list, "EXPORT_LODGED")?.ownerSide).toBe("SELLER");
    expect(find(list, "PICKED_UP")?.ownerSide).toBe("SELLER");
    expect(find(list, "BOOKING_CONFIRMED")?.ownerSide).toBe("BUYER");
    expect(find(list, "OUT_FOR_DELIVERY")?.ownerSide).toBe("BUYER");
  });

  it("uses the arranging side of the split", () => {
    const list = build("EXW");
    expect(find(list, "EXPORT_LODGED")?.ownerSide).toBe("BUYER");
    expect(find(build("DDP"), "IMPORT_LODGED")?.ownerSide).toBe("SELLER");
  });

  it("assigns carrier and authority owners to transit and release events", () => {
    const list = build("FOB");
    for (const c of [
      "DEPARTED",
      "ARRIVED",
      "DISCHARGED",
      "SHIPPED_ON_BOARD",
    ] as const) {
      expect(find(list, c)?.ownerSide).toBe("CARRIER");
    }
    expect(find(list, "RELEASED_CUSTOMS")?.ownerSide).toBe("AUTHORITY");
    expect(find(list, "RELEASED_CARRIER")?.ownerSide).toBe("CARRIER");
  });

  it.each([
    ["EXW", null, "ORIGIN_LOADING"],
    ["FCA", true, "ORIGIN_LOADING"],
    ["FCA", null, "ORIGIN_LOADING"],
    ["FCA", false, "PRE_CARRIAGE"],
    ["FAS", null, "PRE_CARRIAGE"],
    ["CPT", null, "PRE_CARRIAGE"],
    ["CIP", null, "PRE_CARRIAGE"],
    ["FOB", null, "MAIN_CARRIAGE"],
    ["CFR", null, "MAIN_CARRIAGE"],
    ["CIF", null, "MAIN_CARRIAGE"],
    ["DAP", null, "ON_CARRIAGE"],
    ["DDP", null, "ON_CARRIAGE"],
    ["DPU", null, "FINAL_UNLOADING"],
  ] as const)(
    "places DELIVERED_PER_INCOTERM once for %s (seller premises=%s) in %s with the arranging side as owner",
    (rule, premises, segment) => {
      const list = build(rule, "SEA_FCL", {
        namedPlaceIsSellerPremises: premises,
      });
      const hits = list.filter((m) => m.code === "DELIVERED_PER_INCOTERM");
      expect(hits).toHaveLength(1);
      expect(hits[0]?.segmentCode).toBe(segment);
      const expected = splitForRule(rule, {
        namedPlaceIsSellerPremises: premises,
      }).find((x) => x.code === segment)?.arranges;
      expect(expected).toBeDefined();
      expect(hits[0]?.ownerSide).toBe(expected);
    },
  );

  it("owns DELIVERED_PER_INCOTERM by the arranging side of its segment", () => {
    const owner = (r: IncotermRule) =>
      find(build(r), "DELIVERED_PER_INCOTERM")?.ownerSide;
    expect(owner("EXW")).toBe("BUYER");
    expect(owner("FOB")).toBe("BUYER");
    expect(owner("CPT")).toBe("SELLER");
    expect(owner("DAP")).toBe("SELLER");
    expect(owner("DPU")).toBe("SELLER");
  });

  it("covers every rule and omits DELIVERED_PER_INCOTERM for a null rule", () => {
    for (const rule of INCOTERM_RULES) {
      expect(
        build(rule).filter((m) => m.code === "DELIVERED_PER_INCOTERM"),
      ).toHaveLength(1);
    }
    expect(find(build(null), "DELIVERED_PER_INCOTERM")).toBeUndefined();
  });

  it("makes SHIPPED_ON_BOARD buyer-owned for FCA with on-board B/L requested", () => {
    expect(
      find(
        build("FCA", "SEA_FCL", { fcaOnboardBlRequested: true }),
        "SHIPPED_ON_BOARD",
      )?.ownerSide,
    ).toBe("BUYER");
    expect(find(build("FCA"), "SHIPPED_ON_BOARD")?.ownerSide).toBe("CARRIER");
    expect(
      find(
        build("FOB", "SEA_FCL", { fcaOnboardBlRequested: true }),
        "SHIPPED_ON_BOARD",
      )?.ownerSide,
    ).toBe("CARRIER");
  });

  it("includes equipment codes only for SEA_FCL and RAIL", () => {
    const equipment: MilestoneCode[] = [
      "EMPTY_RELEASED",
      "EMPTY_PICKED_UP",
      "STUFFED",
      "VGM_SUBMITTED",
      "GATE_IN_FULL",
      "GATE_OUT_FULL",
      "EMPTY_RETURNED",
      "VGM_CUTOFF",
    ];
    for (const mode of ["SEA_FCL", "RAIL"] as const) {
      const codes = build("FOB", mode).map((m) => m.code);
      for (const c of equipment) expect(codes).toContain(c);
    }
    for (const mode of ["SEA_LCL", "AIR", "ROAD", "MULTIMODAL"] as const) {
      const codes = build("FOB", mode).map((m) => m.code);
      for (const c of equipment) expect(codes).not.toContain(c);
    }
  });

  it("marks cutoffs as deadlines and nothing else", () => {
    const list = build("FOB");
    const cutoffs = [
      "CY_CUTOFF",
      "SI_CUTOFF",
      "VGM_CUTOFF",
      "ENS_CUTOFF",
      "DOC_CUTOFF",
    ];
    for (const m of list) expect(m.isDeadline).toBe(cutoffs.includes(m.code));
    expect(list.filter((m) => m.isDeadline)).toHaveLength(5);
  });

  it("excludes manual-only and optional codes", () => {
    const codes = build("FOB").map((m) => m.code);
    for (const c of [
      "TRANSHIPPED",
      "ORDER_CHANGED",
      "INSPECTION_DONE",
      "HEALTH_CLEARED",
      "CIRCUIT_ASSIGNED",
    ]) {
      expect(codes).not.toContain(c);
    }
  });

  it("applies cargoReadyAt and plannedArrivalAt only to their milestones", () => {
    const ready = new Date("2026-01-10T00:00:00Z");
    const arrival = new Date("2026-02-20T00:00:00Z");
    const list = build("FOB", "SEA_FCL", {
      cargoReadyAt: ready,
      plannedArrivalAt: arrival,
    });
    expect(find(list, "CARGO_READY")?.plannedAt).toBe(ready);
    expect(find(list, "ARRIVED")?.plannedAt).toBe(arrival);
    expect(list.filter((m) => m.plannedAt !== null)).toHaveLength(2);
    expect(find(build("FOB"), "CARGO_READY")?.plannedAt).toBeNull();
    expect(list.every((m) => m.occurrence === 0)).toBe(true);
  });

  it("orders output by segment order, then table order within a segment", () => {
    const list = build("FOB");
    const idx = (s: SegmentCode) => SEGMENT_CODES.indexOf(s);
    for (let i = 1; i < list.length; i++) {
      expect(idx(list[i]!.segmentCode)).toBeGreaterThanOrEqual(
        idx(list[i - 1]!.segmentCode),
      );
    }
    const main = list
      .filter((m) => m.segmentCode === "MAIN_CARRIAGE")
      .map((m) => m.code);
    expect(main.slice(0, 2)).toEqual(["BOOKING_CONFIRMED", "SI_SUBMITTED"]);
    expect(main.indexOf("DEPARTED")).toBeLessThan(main.indexOf("ARRIVED"));
    expect(main.indexOf("ARRIVED")).toBeLessThan(main.indexOf("DISCHARGED"));
  });
});

describe("manual-add helpers (I2)", () => {
  it("allows every template code in its own segment plus the manual-only codes", () => {
    for (const m of build("FOB")) {
      expect(SEGMENT_ALLOWED_CODES[m.segmentCode]).toContain(m.code);
    }
    expect(SEGMENT_ALLOWED_CODES.COMMERCIAL_ORDER).toContain("ORDER_CHANGED");
    expect(SEGMENT_ALLOWED_CODES.PRODUCTION).toContain("INSPECTION_DONE");
    expect(SEGMENT_ALLOWED_CODES.MAIN_CARRIAGE).toContain("TRANSHIPPED");
    expect(SEGMENT_ALLOWED_CODES.IMPORT_CLEARANCE).toEqual(
      expect.arrayContaining(["CIRCUIT_ASSIGNED", "HEALTH_CLEARED"]),
    );
    expect(SEGMENT_ALLOWED_CODES.PRODUCTION).not.toContain("DEPARTED");
  });

  it("narrows DELIVERED_PER_INCOTERM to the rule's risk transfer point", () => {
    const allowed = (segmentCode: SegmentCode, rule: IncotermRule | null) =>
      isMilestoneCodeAllowed({
        segmentCode,
        code: "DELIVERED_PER_INCOTERM",
        rule,
      });
    expect(allowed("MAIN_CARRIAGE", "FOB")).toBe(true);
    expect(allowed("PRE_CARRIAGE", "FOB")).toBe(false);
    expect(allowed("FINAL_UNLOADING", "DPU")).toBe(true);
    expect(allowed("MAIN_CARRIAGE", null)).toBe(false);
    expect(
      isMilestoneCodeAllowed({
        segmentCode: "PRODUCTION",
        code: "DEPARTED",
        rule: "FOB",
      }),
    ).toBe(false);
  });

  it("repeats only TRANSHIPPED, capped at MAX_MILESTONE_OCCURRENCE", () => {
    expect(REPEATABLE_MILESTONE_CODES).toEqual(["TRANSHIPPED"]);
    expect(isOccurrenceAllowed("DEPARTED", 0)).toBe(true);
    expect(isOccurrenceAllowed("DEPARTED", 1)).toBe(false);
    expect(isOccurrenceAllowed("TRANSHIPPED", MAX_MILESTONE_OCCURRENCE)).toBe(
      true,
    );
    expect(
      isOccurrenceAllowed("TRANSHIPPED", MAX_MILESTONE_OCCURRENCE + 1),
    ).toBe(false);
  });

  it("derives the same owner side and deadline flag as the template", () => {
    const list = build("FCA", "SEA_FCL", { fcaOnboardBlRequested: true });
    const split = splitForRule("FCA", { namedPlaceIsSellerPremises: null });
    for (const m of list) {
      const shape = defaultMilestoneShape({
        segmentCode: m.segmentCode,
        code: m.code,
        arranges: split.find((s) => s.code === m.segmentCode)?.arranges ?? null,
        rule: "FCA",
        fcaOnboardBlRequested: true,
      });
      expect(shape).toEqual({
        ownerSide: m.ownerSide,
        isDeadline: m.isDeadline,
      });
    }
    expect(
      defaultMilestoneShape({
        segmentCode: "COMMERCIAL_ORDER",
        code: "ORDER_CHANGED",
        arranges: "BUYER",
        rule: "FOB",
        fcaOnboardBlRequested: false,
      })?.ownerSide,
    ).toBe("BUYER");
    expect(
      defaultMilestoneShape({
        segmentCode: "PRODUCTION",
        code: "DEPARTED",
        arranges: "SELLER",
        rule: "FOB",
        fcaOnboardBlRequested: false,
      }),
    ).toBeNull();
  });
});
