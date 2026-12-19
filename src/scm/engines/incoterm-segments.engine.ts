/**
 * @file incoterm-segments.engine.ts
 * @description Pure Incoterms 2020 segment split: for each of the 11 door-to-door
 * segments, which principal arranges it, pays for it and bears its risk, plus the
 * risk and cost transfer points. Driven by a static matrix (no per-rule branching).
 * Article references (A2, A3, A4, A9, B9) cite the ICC Incoterms 2020 rules.
 * @module @atlas/scm/engines/incoterm-segments
 * @see docs/adr/0091-role-aware-door-to-door-shipment-file.md
 * @see docs/superpowers/specs/2026-12-17-shipment-file-design.md section 6.3
 */
import {
  SEGMENT_CODES,
  type FilePrincipal,
  type IncotermRule,
  type SegmentCode,
} from "./shipment-file.vocabulary.js";

// ==== 1. TYPES ====

/** One of the two commercial principals. */
export type Side = FilePrincipal;

/** Who arranges, pays and bears risk for one segment under a rule. */
export interface SegmentSplit {
  code: SegmentCode;
  arranges: Side | null;
  pays: Side | null;
  risk: Side | null;
  /** True when the rule obliges the arranging party to perform the segment. */
  isObligation: boolean;
}

/** Options that disambiguate rules whose split depends on the named place. */
export interface SplitOptions {
  /** FCA only: is the named place the seller's premises? Null is treated as true. */
  namedPlaceIsSellerPremises: boolean | null;
}

// ==== 2. STATIC MATRIX ====

/**
 * `arranges` and `risk` are 9 letters (S = SELLER, B = BUYER) for the segments
 * ORIGIN_LOADING, EXPORT_CLEARANCE, PRE_CARRIAGE, MAIN_CARRIAGE, CARGO_INSURANCE,
 * DEST_UNLOADING, IMPORT_CLEARANCE, ON_CARRIAGE, FINAL_UNLOADING.
 */
interface RuleRow {
  arranges: string;
  risk: string;
  riskPoint: SegmentCode;
  costPoint: SegmentCode;
}

type MatrixKey = IncotermRule | "FCA_ELSEWHERE";

const MATRIX: Record<MatrixKey, RuleRow> = {
  // A2/B2: seller has no duty to load; buyer carries everything.
  EXW: {
    arranges: "BBBBBBBBB",
    risk: "BBBBBBBBB",
    riskPoint: "ORIGIN_LOADING",
    costPoint: "ORIGIN_LOADING",
  },
  // A2: seller loads onto the buyer's transport at its own premises.
  FCA: {
    arranges: "SSBBBBBBB",
    risk: "SBBBBBBBB",
    riskPoint: "ORIGIN_LOADING",
    costPoint: "ORIGIN_LOADING",
  },
  // A2, A3, A9: delivered on the seller's transport at another place; buyer unloads.
  FCA_ELSEWHERE: {
    arranges: "BSSBBBBBB",
    risk: "BSSBBBBBB",
    riskPoint: "PRE_CARRIAGE",
    costPoint: "PRE_CARRIAGE",
  },
  // A2, B4, B9: delivery alongside the ship; the buyer loads on board.
  FAS: {
    arranges: "SSSBBBBBB",
    risk: "SSSBBBBBB",
    riskPoint: "PRE_CARRIAGE",
    costPoint: "PRE_CARRIAGE",
  },
  // A2: seller loads on board.
  FOB: {
    arranges: "SSSBBBBBB",
    risk: "SSSBBBBBB",
    riskPoint: "MAIN_CARRIAGE",
    costPoint: "MAIN_CARRIAGE",
  },
  // A9(b), A9/B9: seller pays loading; destination unloading is the buyer's by default.
  CFR: {
    arranges: "SSSSBBBBB",
    risk: "SSSBBBBBB",
    riskPoint: "MAIN_CARRIAGE",
    costPoint: "MAIN_CARRIAGE",
  },
  CIF: {
    arranges: "SSSSSBBBB",
    risk: "SSSBBBBBB",
    riskPoint: "MAIN_CARRIAGE",
    costPoint: "MAIN_CARRIAGE",
  },
  // Risk passes on handover to the first carrier (plan deviation 2); cost runs to the
  // named destination (A4, A9(c)); beyond it the buyer arranges on-carriage.
  CPT: {
    arranges: "SSSSBBBSB",
    risk: "SSBBBBBBB",
    riskPoint: "PRE_CARRIAGE",
    costPoint: "ON_CARRIAGE",
  },
  CIP: {
    arranges: "SSSSSBBSB",
    risk: "SSBBBBBBB",
    riskPoint: "PRE_CARRIAGE",
    costPoint: "ON_CARRIAGE",
  },
  // A2, B9: buyer unloads at destination unless the contract of carriage says otherwise.
  DAP: {
    arranges: "SSSSSSBSB",
    risk: "SSSSSSSSB",
    riskPoint: "ON_CARRIAGE",
    costPoint: "ON_CARRIAGE",
  },
  // Seller always unloads at destination.
  DPU: {
    arranges: "SSSSSSBSS",
    risk: "SSSSSSSSS",
    riskPoint: "FINAL_UNLOADING",
    costPoint: "FINAL_UNLOADING",
  },
  // A7, A9(d): seller clears import; import VAT generally treated as included
  // ("DDP VAT unpaid" is contract practice, not ICC text; use the segment override).
  DDP: {
    arranges: "SSSSSSSSB",
    risk: "SSSSSSSSB",
    riskPoint: "ON_CARRIAGE",
    costPoint: "ON_CARRIAGE",
  },
};

const C_RULES: readonly IncotermRule[] = ["CFR", "CIF", "CPT", "CIP"];
const INSURANCE_OBLIGATION_RULES: readonly IncotermRule[] = ["CIF", "CIP"];

// ==== 3. HELPERS ====

function toSide(letter: string | undefined): Side {
  return letter === "S" ? "SELLER" : "BUYER";
}

function rowFor(rule: IncotermRule, opts: SplitOptions): RuleRow {
  if (rule === "FCA" && opts.namedPlaceIsSellerPremises === false) {
    return MATRIX.FCA_ELSEWHERE;
  }
  return MATRIX[rule];
}

// ==== 4. PUBLIC API ====

/**
 * Computes the 11-segment split for a rule.
 * @param rule - Incoterms 2020 rule, or null when the legacy text is unparseable.
 * @param opts - FCA named-place flag; null counts as the seller's premises.
 * @returns Exactly 11 entries in `SEGMENT_CODES` order. With a null rule, segments
 * 3-11 carry null for arranges, pays and risk.
 */
export function splitForRule(
  rule: IncotermRule | null,
  opts: SplitOptions,
): SegmentSplit[] {
  const row = rule === null ? null : rowFor(rule, opts);
  return SEGMENT_CODES.map((code, index): SegmentSplit => {
    if (code === "COMMERCIAL_ORDER") {
      return {
        code,
        arranges: "BUYER",
        pays: null,
        risk: null,
        isObligation: true,
      };
    }
    if (code === "PRODUCTION") {
      return {
        code,
        arranges: "SELLER",
        pays: "SELLER",
        risk: "SELLER",
        isObligation: true,
      };
    }
    if (rule === null || row === null) {
      return {
        code,
        arranges: null,
        pays: null,
        risk: null,
        isObligation: false,
      };
    }
    const arranges = toSide(row.arranges[index - 2]);
    const exwOrigin = rule === "EXW" && code === "ORIGIN_LOADING";
    return {
      code,
      arranges,
      pays: exwOrigin ? null : arranges,
      risk: toSide(row.risk[index - 2]),
      isObligation:
        code === "CARGO_INSURANCE"
          ? INSURANCE_OBLIGATION_RULES.includes(rule)
          : true,
    };
  });
}

/** Segment at which risk passes from seller to buyer, or null for an unknown rule. */
export function riskTransferPoint(
  rule: IncotermRule | null,
  opts: SplitOptions,
): SegmentCode | null {
  return rule === null ? null : rowFor(rule, opts).riskPoint;
}

/** Segment at which cost responsibility passes to the buyer, or null for an unknown rule. */
export function costTransferPoint(
  rule: IncotermRule | null,
  opts: SplitOptions,
): SegmentCode | null {
  return rule === null ? null : rowFor(rule, opts).costPoint;
}

/** True for the C rules (CFR, CIF, CPT, CIP), where the seller arranges but the buyer bears main-carriage risk. */
export function isCRule(rule: IncotermRule | null): boolean {
  return rule !== null && C_RULES.includes(rule);
}
