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
  isInTraderRiskWindow,
  segmentParty,
  traderParty,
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
    purchaseArranges: null,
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

  it("a provider follows segment ownership; COMMERCIAL_ORDER is never in scope", () => {
    const base = {
      role: "FORWARDER" as const,
      actingFor: "BUYER" as const,
      segmentCode: "COMMERCIAL_ORDER" as const,
      ownerSide: "BUYER" as const,
    };
    expect(
      canEditMilestone({ ...base, segmentOwnership: "OUT_OF_SCOPE" }),
    ).toBe(false);
    expect(
      canEditMilestone({
        ...base,
        segmentCode: "MAIN_CARRIAGE",
        segmentOwnership: "PROVIDER_SCOPE",
      }),
    ).toBe(true);
  });

  it("TRADER edits exactly the OWN segments, whatever ownerSide", () => {
    const base = {
      role: "TRADER" as const,
      actingFor: null,
      segmentCode: "COMMERCIAL_ORDER" as const,
    };
    for (const ownerSide of ["BUYER", "SELLER"] as const) {
      expect(
        canEditMilestone({ ...base, ownerSide, segmentOwnership: "OWN" }),
      ).toBe(true);
      expect(
        canEditMilestone({
          ...base,
          ownerSide,
          segmentOwnership: "COUNTERPARTY",
        }),
      ).toBe(false);
      expect(
        canEditMilestone({ ...base, ownerSide, segmentOwnership: null }),
      ).toBe(false);
    }
  });
});

// ==== TRADER ====

const NINE = [
  "ORIGIN_LOADING",
  "EXPORT_CLEARANCE",
  "PRE_CARRIAGE",
  "MAIN_CARRIAGE",
  "CARGO_INSURANCE",
  "DEST_UNLOADING",
  "IMPORT_CLEARANCE",
  "ON_CARRIAGE",
  "FINAL_UNLOADING",
] as const;

function traderResult(
  sale: IncotermRule | null,
  purchase: IncotermRule | null,
) {
  const purchaseByCode = new Map(
    splitForRule(purchase, { namedPlaceIsSellerPremises: null }).map((s) => [
      s.code,
      s.arranges,
    ]),
  );
  const segments = splitForRule(sale, {
    namedPlaceIsSellerPremises: null,
  }).map((s): SegmentInput => ({
    code: s.code,
    arranges: s.arranges,
    overrideArranges: null,
    inServiceScope: null,
    purchaseArranges:
      purchase === null ? null : (purchaseByCode.get(s.code) ?? null),
  }));
  return computeOwnership({ role: "TRADER", actingFor: null, segments });
}

function partiesOf(r: ReturnType<typeof computeOwnership>) {
  const m = new Map(r.map((x) => [x.code, x]));
  return NINE.map((c) => m.get(c)?.party);
}

describe("traderParty", () => {
  it("applies the decision-2 table", () => {
    expect(traderParty("SELLER", "SELLER")).toBe("SUPPLIER");
    expect(traderParty("SELLER", "BUYER")).toBe("CONFLICT");
    expect(traderParty("BUYER", "SELLER")).toBe("TRADER");
    expect(traderParty("BUYER", "BUYER")).toBe("CUSTOMER");
    expect(traderParty(null, "SELLER")).toBeNull();
    expect(traderParty("BUYER", null)).toBeNull();
  });

  it("segmentParty: COMMERCIAL_ORDER is always the trader, even with nulls", () => {
    expect(segmentParty("COMMERCIAL_ORDER", null, null)).toBe("TRADER");
    expect(segmentParty("MAIN_CARRIAGE", null, null)).toBeNull();
    expect(segmentParty("MAIN_CARRIAGE", "BUYER", "SELLER")).toBe("TRADER");
  });
});

describe("trader ownership", () => {
  it("FOB purchase -> DAP sale", () => {
    const r = traderResult("DAP", "FOB");
    expect(partiesOf(r)).toEqual([
      "SUPPLIER",
      "SUPPLIER",
      "SUPPLIER",
      "TRADER",
      "TRADER",
      "TRADER",
      "CUSTOMER",
      "TRADER",
      "CUSTOMER",
    ]);
    const m = new Map(r.map((x) => [x.code, x]));
    expect(m.get("COMMERCIAL_ORDER")?.party).toBe("TRADER");
    expect(m.get("COMMERCIAL_ORDER")?.ownership).toBe("OWN");
    expect(m.get("PRODUCTION")?.party).toBe("SUPPLIER");
    expect(m.get("PRODUCTION")?.ownership).toBe("COUNTERPARTY");
    for (const x of r) {
      expect(x.ownership).toBe(x.party === "TRADER" ? "OWN" : "COUNTERPARTY");
    }
  });

  it("EXW purchase -> CIF sale", () => {
    expect(partiesOf(traderResult("CIF", "EXW"))).toEqual([
      ...Array(5).fill("TRADER"),
      ...Array(4).fill("CUSTOMER"),
    ]);
  });

  it("clashing Incoterms (DAP purchase, FOB sale) yield CONFLICT, a counterparty", () => {
    const r = traderResult("FOB", "DAP");
    expect(partiesOf(r)).toEqual([
      "SUPPLIER",
      "SUPPLIER",
      "SUPPLIER",
      "CONFLICT",
      "CONFLICT",
      "CONFLICT",
      "CUSTOMER",
      "CONFLICT",
      "CUSTOMER",
    ]);
    for (const x of r.filter((y) => y.party === "CONFLICT")) {
      expect(x.ownership).toBe("COUNTERPARTY");
    }
  });

  it("without a purchase Incoterm only COMMERCIAL_ORDER is owned", () => {
    for (const x of traderResult("DAP", null)) {
      expect(x.ownership).toBe(x.code === "COMMERCIAL_ORDER" ? "OWN" : null);
    }
  });

  it("the sale override wins on the sale side", () => {
    const base = traderResult("FOB", "FOB");
    const seg = base.find((x) => x.code === "MAIN_CARRIAGE");
    expect(seg?.party).toBe("CUSTOMER");
    const r = computeOwnership({
      role: "TRADER",
      actingFor: null,
      segments: [
        {
          code: "MAIN_CARRIAGE",
          arranges: "BUYER",
          overrideArranges: "SELLER",
          inServiceScope: null,
          purchaseArranges: "BUYER",
        },
      ],
    });
    expect(r[0]?.party).toBe("TRADER");
    expect(r[0]?.ownership).toBe("OWN");
  });
});

describe("isInTraderRiskWindow", () => {
  function windowFor(sale: IncotermRule, purchase: IncotermRule): string[] {
    const s = splitForRule(sale, { namedPlaceIsSellerPremises: null });
    const p = splitForRule(purchase, { namedPlaceIsSellerPremises: null });
    return NINE.filter((c) =>
      isInTraderRiskWindow(
        p.find((x) => x.code === c)?.risk ?? null,
        s.find((x) => x.code === c)?.risk ?? null,
      ),
    );
  }

  it("FCA -> DAP", () => {
    expect(windowFor("DAP", "FCA")).toEqual([
      "EXPORT_CLEARANCE",
      "PRE_CARRIAGE",
      "MAIN_CARRIAGE",
      "CARGO_INSURANCE",
      "DEST_UNLOADING",
      "IMPORT_CLEARANCE",
      "ON_CARRIAGE",
    ]);
  });

  it("FOB -> CIF has no window", () => {
    expect(windowFor("CIF", "FOB")).toEqual([]);
  });

  it("FOB -> DAP", () => {
    expect(windowFor("DAP", "FOB")).toEqual([
      "MAIN_CARRIAGE",
      "CARGO_INSURANCE",
      "DEST_UNLOADING",
      "IMPORT_CLEARANCE",
      "ON_CARRIAGE",
    ]);
  });
});

describe("provider scope table", () => {
  const run = (
    code: SegmentInput["code"],
    patch: Partial<SegmentInput>,
    actingFor: "BUYER" | null = "BUYER",
  ) =>
    computeOwnership({
      role: "FORWARDER",
      actingFor,
      segments: [
        {
          code,
          arranges: "BUYER",
          overrideArranges: null,
          inServiceScope: null,
          purchaseArranges: null,
          ...patch,
        },
      ],
    })[0];

  it("a seller-arranged phase in scope is PROVIDER_SCOPE", () => {
    expect(
      run("EXPORT_CLEARANCE", { arranges: "SELLER", inServiceScope: true })
        ?.ownership,
    ).toBe("PROVIDER_SCOPE");
  });
  it("scope false is OUT_OF_SCOPE", () => {
    expect(run("MAIN_CARRIAGE", { inServiceScope: false })?.ownership).toBe(
      "OUT_OF_SCOPE",
    );
  });
  it("PRODUCTION and COMMERCIAL_ORDER are always OUT_OF_SCOPE", () => {
    expect(run("PRODUCTION", { inServiceScope: true })?.ownership).toBe(
      "OUT_OF_SCOPE",
    );
    expect(run("COMMERCIAL_ORDER", { inServiceScope: true })?.ownership).toBe(
      "OUT_OF_SCOPE",
    );
  });
  it("null arranges gives null ownership", () => {
    expect(
      run("MAIN_CARRIAGE", { arranges: null, inServiceScope: true })?.ownership,
    ).toBeNull();
  });
  it("a manual scope counts when actingFor is null", () => {
    expect(
      run("MAIN_CARRIAGE", { inServiceScope: true }, null)?.ownership,
    ).toBe("PROVIDER_SCOPE");
  });
});
