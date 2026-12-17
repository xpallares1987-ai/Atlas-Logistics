/**
 * @file incoterm-segments-engine.test.ts
 * @description Table-driven tests of the pure Incoterms 2020 segment split
 * engine: arranges/pays/risk per segment, transfer points, null-rule behaviour
 * and a cross-check against the seeded `incoterm_rules` reference rows.
 * @module tests/incoterm-segments-engine
 * @see docs/adr/0091-role-aware-door-to-door-shipment-file.md
 */
import { describe, expect, it } from "vitest";
import {
  costTransferPoint,
  isCRule,
  riskTransferPoint,
  splitForRule,
} from "../src/scm/engines/incoterm-segments.engine.js";
import {
  INCOTERM_RULES,
  SEGMENT_CODES,
  type FilePrincipal,
  type IncotermRule,
  type SegmentCode,
} from "../src/scm/engines/shipment-file.vocabulary.js";
import { INCOTERM_RULE_SEED_ROWS } from "../src/db/seeds/incoterms.seed.js";

// ==== 1. EXPECTED MATRIX ====

/** Segments covered by the 9-letter strings: OL EC PC MC INS DU IC OC FU. */
const NINE: SegmentCode[] = SEGMENT_CODES.slice(2) as SegmentCode[];

const side = (c: string): FilePrincipal => (c === "S" ? "SELLER" : "BUYER");

interface Row {
  label: string;
  rule: IncotermRule;
  premises: boolean | null;
  arranges: string;
  risk: string;
  riskPoint: SegmentCode;
  costPoint: SegmentCode;
}

const ROWS: Row[] = [
  {
    label: "EXW",
    rule: "EXW",
    premises: null,
    arranges: "BBBBBBBBB",
    risk: "BBBBBBBBB",
    riskPoint: "ORIGIN_LOADING",
    costPoint: "ORIGIN_LOADING",
  },
  {
    label: "FCA seller premises",
    rule: "FCA",
    premises: true,
    arranges: "SSBBBBBBB",
    risk: "SBBBBBBBB",
    riskPoint: "ORIGIN_LOADING",
    costPoint: "ORIGIN_LOADING",
  },
  {
    label: "FCA null (= premises)",
    rule: "FCA",
    premises: null,
    arranges: "SSBBBBBBB",
    risk: "SBBBBBBBB",
    riskPoint: "ORIGIN_LOADING",
    costPoint: "ORIGIN_LOADING",
  },
  {
    label: "FCA elsewhere",
    rule: "FCA",
    premises: false,
    arranges: "BSSBBBBBB",
    risk: "BSSBBBBBB",
    riskPoint: "PRE_CARRIAGE",
    costPoint: "PRE_CARRIAGE",
  },
  {
    label: "FAS",
    rule: "FAS",
    premises: null,
    arranges: "SSSBBBBBB",
    risk: "SSSBBBBBB",
    riskPoint: "PRE_CARRIAGE",
    costPoint: "PRE_CARRIAGE",
  },
  {
    label: "FOB",
    rule: "FOB",
    premises: null,
    arranges: "SSSBBBBBB",
    risk: "SSSBBBBBB",
    riskPoint: "MAIN_CARRIAGE",
    costPoint: "MAIN_CARRIAGE",
  },
  {
    label: "CFR",
    rule: "CFR",
    premises: null,
    arranges: "SSSSBBBBB",
    risk: "SSSBBBBBB",
    riskPoint: "MAIN_CARRIAGE",
    costPoint: "MAIN_CARRIAGE",
  },
  {
    label: "CIF",
    rule: "CIF",
    premises: null,
    arranges: "SSSSSBBBB",
    risk: "SSSBBBBBB",
    riskPoint: "MAIN_CARRIAGE",
    costPoint: "MAIN_CARRIAGE",
  },
  {
    label: "CPT",
    rule: "CPT",
    premises: null,
    arranges: "SSSSBBBSB",
    risk: "SSBBBBBBB",
    riskPoint: "PRE_CARRIAGE",
    costPoint: "ON_CARRIAGE",
  },
  {
    label: "CIP",
    rule: "CIP",
    premises: null,
    arranges: "SSSSSBBSB",
    risk: "SSBBBBBBB",
    riskPoint: "PRE_CARRIAGE",
    costPoint: "ON_CARRIAGE",
  },
  {
    label: "DAP",
    rule: "DAP",
    premises: null,
    arranges: "SSSSSSBSB",
    risk: "SSSSSSSSB",
    riskPoint: "ON_CARRIAGE",
    costPoint: "ON_CARRIAGE",
  },
  {
    label: "DPU",
    rule: "DPU",
    premises: null,
    arranges: "SSSSSSBSS",
    risk: "SSSSSSSSS",
    riskPoint: "FINAL_UNLOADING",
    costPoint: "FINAL_UNLOADING",
  },
  {
    label: "DDP",
    rule: "DDP",
    premises: null,
    arranges: "SSSSSSSSB",
    risk: "SSSSSSSSB",
    riskPoint: "ON_CARRIAGE",
    costPoint: "ON_CARRIAGE",
  },
];

// ==== 2. MATRIX TESTS ====

describe("splitForRule matrix", () => {
  for (const row of ROWS) {
    describe(row.label, () => {
      const split = splitForRule(row.rule, {
        namedPlaceIsSellerPremises: row.premises,
      });

      it("returns 11 entries in SEGMENT_CODES order", () => {
        expect(split.map((s) => s.code)).toEqual([...SEGMENT_CODES]);
      });

      it("matches arranges, pays and risk for segments 3-11", () => {
        const got = split.slice(2);
        expect(got.map((s) => s.arranges)).toEqual([...row.arranges].map(side));
        expect(got.map((s) => s.risk)).toEqual([...row.risk].map(side));
        got.forEach((s, i) => {
          const exwOrigin = row.rule === "EXW" && NINE[i] === "ORIGIN_LOADING";
          expect(s.pays).toEqual(exwOrigin ? null : s.arranges);
        });
      });

      it("has the expected transfer points", () => {
        const opts = { namedPlaceIsSellerPremises: row.premises };
        expect(riskTransferPoint(row.rule, opts)).toBe(row.riskPoint);
        expect(costTransferPoint(row.rule, opts)).toBe(row.costPoint);
      });

      it("fixes COMMERCIAL_ORDER and PRODUCTION", () => {
        expect(split[0]).toMatchObject({
          code: "COMMERCIAL_ORDER",
          arranges: "BUYER",
          pays: null,
          risk: null,
        });
        expect(split[1]).toMatchObject({
          code: "PRODUCTION",
          arranges: "SELLER",
          pays: "SELLER",
          risk: "SELLER",
        });
      });

      it("flags the insurance obligation only for CIF and CIP", () => {
        const ins = split.find((s) => s.code === "CARGO_INSURANCE");
        expect(ins?.isObligation).toBe(
          row.rule === "CIF" || row.rule === "CIP",
        );
      });
    });
  }

  it("covers every rule", () => {
    expect(new Set(ROWS.map((r) => r.rule))).toEqual(new Set(INCOTERM_RULES));
  });

  it("insurance follows the main-carriage risk bearer unless CIF/CIP", () => {
    for (const rule of INCOTERM_RULES) {
      if (rule === "CIF" || rule === "CIP") continue;
      const s = splitForRule(rule, { namedPlaceIsSellerPremises: true });
      const mc = s.find((x) => x.code === "MAIN_CARRIAGE");
      const ins = s.find((x) => x.code === "CARGO_INSURANCE");
      expect(ins?.arranges).toBe(mc?.risk);
    }
  });
});

describe("null rule", () => {
  const opts = { namedPlaceIsSellerPremises: null };
  it("leaves segments 3-11 fully unassigned", () => {
    const split = splitForRule(null, opts);
    expect(split).toHaveLength(11);
    for (const s of split.slice(2)) {
      expect([s.arranges, s.pays, s.risk]).toEqual([null, null, null]);
    }
  });
  it("has no transfer points", () => {
    expect(riskTransferPoint(null, opts)).toBeNull();
    expect(costTransferPoint(null, opts)).toBeNull();
  });
});

describe("isCRule", () => {
  it("is true only for CFR, CIF, CPT, CIP", () => {
    const c = INCOTERM_RULES.filter((r) => isCRule(r));
    expect(c).toEqual(["CFR", "CIF", "CPT", "CIP"]);
    expect(isCRule(null)).toBe(false);
  });
});

// ==== 3. CROSS-CHECK AGAINST incoterm_rules SEED ====

describe("cross-check with seeded incoterm_rules", () => {
  it("seeds every rule exactly once", () => {
    expect(INCOTERM_RULE_SEED_ROWS.map((r) => r.code).sort()).toEqual(
      [...INCOTERM_RULES].sort(),
    );
  });
  for (const row of INCOTERM_RULE_SEED_ROWS) {
    it(`${row.code}: customs arranges match`, () => {
      const split = splitForRule(row.code as IncotermRule, {
        namedPlaceIsSellerPremises: true,
      });
      const exp = split.find((s) => s.code === "EXPORT_CLEARANCE");
      const imp = split.find((s) => s.code === "IMPORT_CLEARANCE");
      expect(exp?.arranges).toBe(row.customsExportBy.toUpperCase());
      expect(imp?.arranges).toBe(row.customsImportBy.toUpperCase());
    });
  }
});
