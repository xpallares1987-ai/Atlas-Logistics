/**
 * @file shipment-files.helpers.ts
 * @description Shared types and private helpers of the shipment file service:
 * aggregate loading, purchase and contract checks, ownership recomputation and
 * scope resets. Extracted from shipment-files.service.ts to keep it under the
 * 900-line early-warning threshold (ADR 0020).
 * @module @atlas/modules/shipment-files/helpers
 * @see docs/adr/0091-role-aware-door-to-door-shipment-file.md
 */
import { randomUUID } from "node:crypto";
import { and, asc, count, desc, eq, inArray, sql } from "drizzle-orm";
import { db } from "../../db/index.js";
import {
  addresses,
  shipments,
  shipmentFiles,
  filePhaseSegments,
  fileMilestones,
  fileMilestoneCorrections,
  fileLinks,
} from "../../db/schema/index.js";
import { scopeByTenant } from "../../lib/tenancy/tenancy-context.js";
import { postPendingShares } from "../consolidations/allocation.service.js";
import {
  costTransferPoint,
  isCRule,
  riskTransferPoint,
  splitForRule,
} from "../../scm/engines/incoterm-segments.engine.js";
import {
  NON_SCOPE_SEGMENTS,
  defaultServiceScope,
  isInTraderRiskWindow,
  segmentParty,
} from "../../scm/engines/file-ownership.engine.js";
import { deriveOpsStatus } from "../../scm/engines/file-status.engine.js";
import {
  FILE_OPS_STATUSES,
  SEGMENT_CODES,
  type FilePrincipal,
  type FileUserRole,
  type SegmentCode,
  type TraderParty,
  type TransportSegmentCode,
} from "../../scm/engines/shipment-file.vocabulary.js";
import {
  assertLinkTargetsOwned,
  attachLinkLabels,
  type LabeledLink,
} from "./file-link-ownership.js";
import {
  ensureFileSegments,
  ensureFilesForShipments,
  isUniqueViolation,
  nextFileNumber,
  type DbTx,
} from "./file-backfill.service.js";
import {
  loadFileForCaller,
  loadWritableFile,
  milestoneFlags,
  publishFileEvent,
  recomputeFileStatus,
  type FileRow,
  type MilestoneFlags,
  type MilestoneRow,
  type SegmentRow,
} from "./file-milestones.service.js";
import {
  countLegs,
  editableLegSegments,
  listLegsForFile,
  type LegGap,
  type LegView,
} from "./file-legs.service.js";
import {
  listDocumentsForFile,
  type TransportDocumentView,
} from "./transport-documents.service.js";
import {
  FileDomainError,
  type AddLinkBody,
  type CreateFileBody,
  type FileCaller,
  type ListFilesQuery,
  type PatchFileBody,
  type PatchSegmentBody,
} from "./shipment-files.schemas.js";

// ==== 1. TYPES ====

/** A milestone of the read model, with the server-computed UI affordances. */
export type MilestoneView = MilestoneRow &
  MilestoneFlags & {
    /** Number of audit rows in the milestone's corrections history. */
    correctionCount: number;
  };

/** A segment of the read model, with the trader party and risk-window flag. */
export type SegmentView = SegmentRow & {
  /** Who arranges the phase on a TRADER file; null on other roles or when unknown. */
  party: TraderParty | null;
  /** True while the trader bears risk in this phase (bought on buyer's risk, sold on seller's). */
  inTraderRiskWindow: boolean;
};

export interface FileAggregate {
  file: FileRow;
  segments: SegmentView[];
  milestones: MilestoneView[];
  /** Link rows with the display number of each linked record. */
  links: LabeledLink[];
  riskTransferPoint: SegmentCode | null;
  /** Segment where risk passes under the purchase Incoterm; TRADER files only. */
  purchaseRiskTransferPoint: SegmentCode | null;
  costTransferPoint: SegmentCode | null;
  isCRule: boolean;
  /** Transport legs in sequence order, each with its LEG milestones (ADR 0092). */
  legs: LegView[];
  /** Consecutive legs whose arrival and next departure addresses differ. */
  legGaps: LegGap[];
  /** Transport documents, house first (ADR 0092). */
  documents: TransportDocumentView[];
  /** Transport segments where the caller may add and change legs. */
  editableLegSegments: TransportSegmentCode[];
}

export type FileListItem = FileRow & { primaryShipmentId: string | null };

// ==== 2. HELPERS ====

export function isProviderRole(role: FileUserRole): boolean {
  return role !== "SELLER" && role !== "BUYER" && role !== "TRADER";
}

/** The purchase-contract fields a create or patch body may carry. */
export interface PurchaseFields {
  purchaseIncotermRule?: FileRow["purchaseIncotermRule"];
  purchaseIncotermNamedPlace?: string | null;
  purchaseNamedPlaceIsSellerPremises?: boolean | null;
}

/**
 * Refuses a non-null purchase value on a file that is not (or will not be) a
 * TRADER file (422). Explicit nulls pass: the modal may send cleared fields.
 * @param role - The role the file will have after the write.
 * @param body - The create or patch body.
 */
export function assertPurchaseAllowed(
  role: FileUserRole,
  body: PurchaseFields,
): void {
  if (role === "TRADER") return;
  const sent =
    (body.purchaseIncotermRule ?? null) !== null ||
    (body.purchaseIncotermNamedPlace ?? null) !== null ||
    (body.purchaseNamedPlaceIsSellerPremises ?? null) !== null;
  if (sent) throw new FileDomainError("PURCHASE_INCOTERM_TRADER_ONLY", 422);
}

/** One side of the Incoterms payload of `file.incoterms_changed`. */
interface IncotermContract {
  rule: string | null;
  version: string | null;
  namedPlace: string | null;
}

export function contractsOf(file: FileRow): {
  sale: IncotermContract;
  purchase: IncotermContract;
} {
  return {
    sale: {
      rule: file.incotermRule,
      version: file.incotermRule === null ? null : file.incotermVersion,
      namedPlace: file.incotermNamedPlace,
    },
    purchase: {
      rule: file.purchaseIncotermRule,
      version: file.purchaseIncotermVersion,
      namedPlace: file.purchaseIncotermNamedPlace,
    },
  };
}

export function sameContract(
  a: IncotermContract,
  b: IncotermContract,
): boolean {
  return (
    a.rule === b.rule &&
    a.version === b.version &&
    a.namedPlace === b.namedPlace
  );
}

/** The party and place address references a file body may carry. */
interface FileAddressRefs {
  sellerAddressId?: string | null;
  buyerAddressId?: string | null;
  namedPlaceAddressId?: string | null;
  originAddressId?: string | null;
  destinationAddressId?: string | null;
}

/**
 * Refuses unknown address ids with 422 ADDRESS_NOT_FOUND (m3) instead of
 * letting the foreign key fail as a 500. Existence only: `addresses` is the
 * shared partner registry, so a counterparty's address legitimately belongs
 * to another company and is not tenant-filtered here.
 */
export async function assertAddressesExist(
  tx: DbTx,
  refs: FileAddressRefs,
): Promise<void> {
  const ids = [
    ...new Set(
      [
        refs.sellerAddressId,
        refs.buyerAddressId,
        refs.namedPlaceAddressId,
        refs.originAddressId,
        refs.destinationAddressId,
      ].filter((id): id is string => typeof id === "string" && id !== ""),
    ),
  ];
  if (ids.length === 0) return;
  const found = await tx
    .select({ id: addresses.id })
    .from(addresses)
    .where(inArray(addresses.id, ids));
  if (found.length !== ids.length) {
    throw new FileDomainError("ADDRESS_NOT_FOUND", 422);
  }
}

export async function loadAggregate(
  tx: DbTx,
  fileId: string,
  caller: FileCaller,
): Promise<FileAggregate> {
  const [file] = await tx
    .select()
    .from(shipmentFiles)
    .where(eq(shipmentFiles.id, fileId));
  if (!file) throw new FileDomainError("NOT_FOUND", 404);
  const segments = await tx
    .select()
    .from(filePhaseSegments)
    .where(eq(filePhaseSegments.fileId, fileId))
    .orderBy(asc(filePhaseSegments.sequence));
  const rows = await tx
    .select()
    .from(fileMilestones)
    .where(eq(fileMilestones.fileId, fileId));
  const countRows = await tx
    .select({
      milestoneId: fileMilestoneCorrections.milestoneId,
      n: count(),
    })
    .from(fileMilestoneCorrections)
    .where(eq(fileMilestoneCorrections.fileId, fileId))
    .groupBy(fileMilestoneCorrections.milestoneId);
  const correctionCounts = new Map(countRows.map((r) => [r.milestoneId, r.n]));
  const sequenceOf = new Map(segments.map((s) => [s.id, s.sequence]));
  const segmentById = new Map(segments.map((s) => [s.id, s]));
  const milestones = rows
    .sort(
      (a, b) =>
        (sequenceOf.get(a.segmentId ?? "") ?? 99) -
          (sequenceOf.get(b.segmentId ?? "") ?? 99) ||
        a.code.localeCompare(b.code) ||
        a.occurrence - b.occurrence,
    )
    .map((m) => ({
      ...m,
      ...milestoneFlags(
        file,
        m.segmentId ? segmentById.get(m.segmentId) : undefined,
        m.ownerSide,
      ),
      correctionCount: correctionCounts.get(m.id) ?? 0,
    }));
  const links = await tx
    .select()
    .from(fileLinks)
    .where(eq(fileLinks.fileId, fileId))
    .orderBy(asc(fileLinks.createdAt), asc(fileLinks.id));
  const opts = { namedPlaceIsSellerPremises: file.namedPlaceIsSellerPremises };
  const purchaseOpts = {
    namedPlaceIsSellerPremises: file.purchaseNamedPlaceIsSellerPremises,
  };
  const isTrader = file.userRole === "TRADER";
  const purchaseRiskByCode = new Map<SegmentCode, FilePrincipal | null>(
    isTrader
      ? splitForRule(file.purchaseIncotermRule, purchaseOpts).map((s) => [
          s.code,
          s.risk,
        ])
      : [],
  );
  const segmentViews: SegmentView[] = segments.map((seg) => ({
    ...seg,
    party: isTrader
      ? segmentParty(
          seg.segmentCode,
          seg.purchaseArranges,
          seg.overrideArranges ?? seg.arranges,
        )
      : null,
    inTraderRiskWindow:
      isTrader &&
      isInTraderRiskWindow(
        file.purchaseIncotermRule === null
          ? null
          : (purchaseRiskByCode.get(seg.segmentCode) ?? null),
        seg.risk,
      ),
  }));
  const { legs, legGaps } = await listLegsForFile(tx, file, caller);
  return {
    file,
    segments: segmentViews,
    milestones,
    legs,
    legGaps,
    documents: await listDocumentsForFile(tx, file, caller),
    editableLegSegments: editableLegSegments(file, segments),
    links: await attachLinkLabels(
      tx,
      links,
      file.companyId,
      caller.isSuperAdmin,
    ),
    riskTransferPoint: riskTransferPoint(file.incotermRule, opts),
    purchaseRiskTransferPoint: isTrader
      ? riskTransferPoint(file.purchaseIncotermRule, purchaseOpts)
      : null,
    costTransferPoint: costTransferPoint(file.incotermRule, opts),
    isCRule: isCRule(file.incotermRule),
  };
}

export async function ownershipMap(
  tx: DbTx,
  fileId: string,
): Promise<Map<string, SegmentRow["ownership"]>> {
  const rows = await tx
    .select()
    .from(filePhaseSegments)
    .where(eq(filePhaseSegments.fileId, fileId));
  return new Map(rows.map((r) => [r.segmentCode, r.ownership]));
}

/** Emits exactly one `file.ownership_changed` when any segment ownership differs. */
export async function emitOwnershipChange(
  tx: DbTx,
  caller: FileCaller,
  file: FileRow,
  before: Map<string, SegmentRow["ownership"]>,
  reason: string,
): Promise<void> {
  const after = await ownershipMap(tx, file.id);
  const changes = SEGMENT_CODES.flatMap((code) => {
    const from = before.get(code) ?? null;
    const to = after.get(code) ?? null;
    return from === to ? [] : [{ segmentCode: code, from, to }];
  });
  if (changes.length === 0) return;
  await publishFileEvent(tx, caller, "file.ownership_changed", file, {
    reason,
    changes,
  });
}

/**
 * Resets the provider service scope of every segment to the default for the
 * given configuration (used when role or principal change; an Incoterm or
 * override change keeps a manual scope).
 */
export async function resetServiceScopes(
  tx: DbTx,
  file: FileRow,
  next: Pick<
    FileRow,
    "userRole" | "actingFor" | "incotermRule" | "namedPlaceIsSellerPremises"
  >,
): Promise<void> {
  if (!isProviderRole(next.userRole)) return;
  const split = splitForRule(next.incotermRule, {
    namedPlaceIsSellerPremises: next.namedPlaceIsSellerPremises,
  });
  const rows = await tx
    .select()
    .from(filePhaseSegments)
    .where(eq(filePhaseSegments.fileId, file.id));
  for (const row of rows) {
    const base =
      split.find((s) => s.code === row.segmentCode)?.arranges ?? null;
    const effective = row.overrideArranges ?? base;
    await tx
      .update(filePhaseSegments)
      .set({
        inServiceScope: defaultServiceScope(
          row.segmentCode,
          effective,
          next.actingFor,
        ),
      })
      .where(eq(filePhaseSegments.id, row.id));
  }
}
