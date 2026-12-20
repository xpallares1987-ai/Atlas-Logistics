/**
 * @file file-ownership.engine.ts
 * @description Pure role-aware segment ownership: combines the Incoterm segment
 * split with the tenant's role on the file to decide which segments the tenant
 * owns (editable) and which it only sees. Also decides per-milestone editability,
 * which differs from segment ownership for the shared COMMERCIAL_ORDER segment.
 * @module @atlas/scm/engines/file-ownership
 * @see docs/adr/0091-role-aware-door-to-door-shipment-file.md
 * @see docs/superpowers/specs/2026-12-17-shipment-file-design.md section 6.4
 */
import type { Side } from "./incoterm-segments.engine.js";
import type {
  FilePrincipal,
  FileUserRole,
  MilestoneOwnerSide,
  SegmentCode,
  SegmentOwnership,
  TraderParty,
} from "./shipment-file.vocabulary.js";

// ==== 1. TYPES ====

/** Per-segment input: the matrix result plus the file's per-segment settings. */
export interface SegmentInput {
  code: SegmentCode;
  /** Matrix `arranges` from the Incoterm split; null when the rule is unknown. */
  arranges: Side | null;
  /** Contract deviation; wins over the matrix when set. */
  overrideArranges: Side | null;
  /** Provider roles only: is the segment contracted? Null falls back to the default scope. */
  inServiceScope: boolean | null;
  /** TRADER files only: who arranges the segment under the purchase Incoterm. */
  purchaseArranges: FilePrincipal | null;
}

/** Ownership result for one segment. */
export interface SegmentOwnershipResult {
  code: SegmentCode;
  /** Null when the effective `arranges` is unknown (no Incoterm rule). */
  ownership: SegmentOwnership | null;
  /** Resolved service scope; always false for SELLER and BUYER. */
  inServiceScope: boolean;
  /** Who arranges the phase on a TRADER file; null on other roles or when unknown. */
  party: TraderParty | null;
}

// ==== 2. HELPERS ====

/** Segments excluded from the default service scope of a provider. */
export const NON_SCOPE_SEGMENTS: readonly SegmentCode[] = [
  "COMMERCIAL_ORDER",
  "PRODUCTION",
];

function isPrincipalRole(role: FileUserRole): role is FilePrincipal {
  return role === "SELLER" || role === "BUYER";
}

// ==== 3. TRADER RULES ====

/**
 * Party arranging a phase on a TRADER file (spec decision 2).
 * Purchase SELLER -> SUPPLIER; purchase BUYER + sale SELLER -> TRADER;
 * both BUYER -> CUSTOMER; purchase SELLER + sale BUYER -> CONFLICT.
 * Either input null -> null.
 */
export function traderParty(
  purchaseArranges: FilePrincipal | null,
  saleArranges: FilePrincipal | null,
): TraderParty | null {
  if (purchaseArranges === null || saleArranges === null) return null;
  if (purchaseArranges === "SELLER") {
    return saleArranges === "SELLER" ? "SUPPLIER" : "CONFLICT";
  }
  return saleArranges === "SELLER" ? "TRADER" : "CUSTOMER";
}

/**
 * Party of one segment on a TRADER file. COMMERCIAL_ORDER is always the trader's,
 * even when an Incoterm is missing.
 */
export function segmentParty(
  code: SegmentCode,
  purchaseArranges: FilePrincipal | null,
  saleArranges: FilePrincipal | null,
): TraderParty | null {
  if (code === "COMMERCIAL_ORDER") return "TRADER";
  return traderParty(purchaseArranges, saleArranges);
}

/** True while the trader bears risk: bought on the buyer's risk, sold on the seller's. */
export function isInTraderRiskWindow(
  purchaseRisk: FilePrincipal | null,
  saleRisk: FilePrincipal | null,
): boolean {
  return purchaseRisk === "BUYER" && saleRisk === "SELLER";
}

// ==== 4. PUBLIC API ====

/**
 * Default contracted scope of a provider: every segment the principal arranges,
 * except COMMERCIAL_ORDER and PRODUCTION.
 * @param code - Segment code.
 * @param arranges - Effective arranging party of the segment.
 * @param actingFor - The principal the provider works for.
 */
export function defaultServiceScope(
  code: SegmentCode,
  arranges: Side | null,
  actingFor: FilePrincipal | null,
): boolean {
  if (NON_SCOPE_SEGMENTS.includes(code)) return false;
  return arranges !== null && actingFor !== null && arranges === actingFor;
}

/** True when the ownership allows editing (OWN or PROVIDER_SCOPE). */
export function isEditableOwnership(o: SegmentOwnership | null): boolean {
  return o === "OWN" || o === "PROVIDER_SCOPE";
}

/**
 * Computes the ownership of every segment for the user's role.
 * - SELLER/BUYER: OWN when the effective arranges equals the role, else COUNTERPARTY.
 * - TRADER: OWN on phases whose party is TRADER, else COUNTERPARTY; the sale side
 *   is the effective `overrideArranges ?? arranges`. COMMERCIAL_ORDER is always OWN.
 * - Providers: COMMERCIAL_ORDER and PRODUCTION are always OUT_OF_SCOPE; otherwise
 *   PROVIDER_SCOPE when in scope (explicit flag, else the default scope), else
 *   OUT_OF_SCOPE. A manual scope counts even when `actingFor` is null.
 * - A segment whose effective arranges is null (unknown Incoterm) has null ownership.
 */
export function computeOwnership(input: {
  role: FileUserRole;
  actingFor: FilePrincipal | null;
  segments: SegmentInput[];
}): SegmentOwnershipResult[] {
  const { role, actingFor, segments } = input;

  return segments.map((seg): SegmentOwnershipResult => {
    const effective = seg.overrideArranges ?? seg.arranges;

    if (role === "TRADER") {
      const party = segmentParty(seg.code, seg.purchaseArranges, effective);
      return {
        code: seg.code,
        ownership:
          party === null ? null : party === "TRADER" ? "OWN" : "COUNTERPARTY",
        inServiceScope: false,
        party,
      };
    }

    if (isPrincipalRole(role)) {
      return {
        code: seg.code,
        ownership:
          effective === null
            ? null
            : effective === role
              ? "OWN"
              : "COUNTERPARTY",
        inServiceScope: false,
        party: null,
      };
    }

    if (NON_SCOPE_SEGMENTS.includes(seg.code)) {
      return {
        code: seg.code,
        ownership: "OUT_OF_SCOPE",
        inServiceScope: false,
        party: null,
      };
    }
    if (effective === null) {
      return {
        code: seg.code,
        ownership: null,
        inServiceScope: false,
        party: null,
      };
    }
    const inScope =
      seg.inServiceScope ?? defaultServiceScope(seg.code, effective, actingFor);
    return {
      code: seg.code,
      ownership: inScope ? "PROVIDER_SCOPE" : "OUT_OF_SCOPE",
      inServiceScope: inScope,
      party: null,
    };
  });
}

/**
 * Whether the user may edit a milestone. TRADER: segment ownership decides.
 * Principals: COMMERCIAL_ORDER is shared, so each owns only its own milestones
 * (`ownerSide`). Providers and every other segment follow segment ownership.
 */
export function canEditMilestone(input: {
  role: FileUserRole;
  /** Accepted for caller compatibility; no longer used by the rules. */
  actingFor?: FilePrincipal | null;
  segmentOwnership: SegmentOwnership | null;
  segmentCode: SegmentCode;
  ownerSide: MilestoneOwnerSide;
}): boolean {
  const { role, segmentOwnership, segmentCode, ownerSide } = input;

  if (role === "TRADER") return segmentOwnership === "OWN";
  if (segmentCode === "COMMERCIAL_ORDER" && isPrincipalRole(role)) {
    return ownerSide === role;
  }
  return isEditableOwnership(segmentOwnership);
}
