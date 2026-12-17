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
}

/** Ownership result for one segment. */
export interface SegmentOwnershipResult {
  code: SegmentCode;
  /** Null when the effective `arranges` is unknown (no Incoterm rule). */
  ownership: SegmentOwnership | null;
  /** Resolved service scope; always false for SELLER and BUYER. */
  inServiceScope: boolean;
}

// ==== 2. HELPERS ====

/** Segments excluded from the default service scope of a provider. */
const NON_SCOPE_SEGMENTS: readonly SegmentCode[] = [
  "COMMERCIAL_ORDER",
  "PRODUCTION",
];

function isPrincipalRole(role: FileUserRole): role is FilePrincipal {
  return role === "SELLER" || role === "BUYER";
}

function assertSupported(role: FileUserRole): void {
  if (role === "TRADER") throw new Error("ROLE_NOT_YET_SUPPORTED");
}

// ==== 3. PUBLIC API ====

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
 * - Providers: PROVIDER_SCOPE when in service scope and the effective arranges
 *   equals `actingFor`, else OUT_OF_SCOPE. A null `actingFor` (legacy backfill)
 *   yields OUT_OF_SCOPE and never throws.
 * - A segment whose effective arranges is null (unknown Incoterm) has null ownership.
 * @throws Error("ROLE_NOT_YET_SUPPORTED") for the TRADER role.
 */
export function computeOwnership(input: {
  role: FileUserRole;
  actingFor: FilePrincipal | null;
  segments: SegmentInput[];
}): SegmentOwnershipResult[] {
  const { role, actingFor, segments } = input;
  assertSupported(role);

  return segments.map((seg): SegmentOwnershipResult => {
    const effective = seg.overrideArranges ?? seg.arranges;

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
      };
    }

    const inScope =
      seg.inServiceScope ?? defaultServiceScope(seg.code, effective, actingFor);
    const editable = inScope && effective !== null && effective === actingFor;
    return {
      code: seg.code,
      ownership:
        effective === null
          ? null
          : editable
            ? "PROVIDER_SCOPE"
            : "OUT_OF_SCOPE",
      inServiceScope: inScope && actingFor !== null,
    };
  });
}

/**
 * Whether the user may edit a milestone. Segment ownership decides, except for
 * COMMERCIAL_ORDER, which is shared: each principal owns only its own milestones
 * (`ownerSide`), and a provider only its principal's, when the segment is in scope.
 * @throws Error("ROLE_NOT_YET_SUPPORTED") for the TRADER role.
 */
export function canEditMilestone(input: {
  role: FileUserRole;
  actingFor: FilePrincipal | null;
  segmentOwnership: SegmentOwnership | null;
  segmentCode: SegmentCode;
  ownerSide: MilestoneOwnerSide;
}): boolean {
  const { role, actingFor, segmentOwnership, segmentCode, ownerSide } = input;
  assertSupported(role);

  if (segmentCode !== "COMMERCIAL_ORDER") {
    return isEditableOwnership(segmentOwnership);
  }
  if (isPrincipalRole(role)) return ownerSide === role;
  return (
    segmentOwnership === "PROVIDER_SCOPE" &&
    actingFor !== null &&
    ownerSide === actingFor
  );
}
