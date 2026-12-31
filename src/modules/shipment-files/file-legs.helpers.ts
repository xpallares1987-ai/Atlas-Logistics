/**
 * @file file-legs.helpers.ts
 * @description Types, constants and private helpers of the leg service: leg
 * loading, edit-permission rules, value resolution, renumbering and document release.
 * Extracted from file-legs.service.ts to keep it under the 900-line early-warning
 * threshold (ADR 0020).
 * @module @atlas/modules/shipment-files/legs-helpers
 */
import { randomUUID } from "node:crypto";
import { and, asc, count, eq, inArray, or } from "drizzle-orm";
import { db } from "../../db/index.js";
import {
  addresses,
  consolidationCostAllocations,
  consolidationMasterCosts,
  consolidations,
  fileLegs,
  fileMilestoneCorrections,
  fileMilestoneEstimates,
  fileMilestones,
  filePhaseSegments,
  shipmentFiles,
  transportDocuments,
} from "../../db/schema/index.js";
import type { FileLegRow } from "../../db/schema/index.js";
import {
  canEditTransportItem,
  carrierTypeForMode,
  derivePrimaryMode,
  detectLegGaps,
  modeAllowsVesselFields,
  validateLegOrder,
} from "../../scm/engines/file-legs.engine.js";
import {
  LEG_ALLOWED_CODES,
  PROPAGATED_LEG_CODES,
} from "../../scm/engines/file-milestone-templates.js";
import { trustRankFor } from "../../scm/engines/file-status.engine.js";
import {
  TRANSPORT_SEGMENT_CODES,
  type ConsolidationType,
  type LegMode,
  type MilestoneSource,
  type SegmentCode,
  type TransportSegmentCode,
} from "../../scm/engines/shipment-file.vocabulary.js";
import { ensureFileSegments, type DbTx } from "./file-backfill.service.js";
import {
  loadFileForCaller,
  loadWritableFile,
  milestoneFlags,
  publishFileEvent,
  type FileRow,
  type SegmentRow,
} from "./file-milestones.service.js";
import type { MilestoneView } from "./shipment-files.service.js";
import {
  FileDomainError,
  type FileCaller,
  type LegBody,
  type PatchLegBody,
} from "./shipment-files.schemas.js";

// ==== 1. TYPES ====

/**
 * A leg of the read model, with its segment, edit flag, LEG milestones and
 * display labels of its addresses (server-computed, like `FileLink.label`, so
 * callers without the operator address book still see names).
 */
export type LegView = FileLegRow & {
  segmentCode: TransportSegmentCode;
  canEdit: boolean;
  milestones: MilestoneView[];
  /** `"<name>, <city>"`; null when unset or the address is gone. */
  fromLabel: string | null;
  toLabel: string | null;
  /** Carrier name; null when unset or the address is gone. */
  contractingCarrierLabel: string | null;
  performingCarrierLabel: string | null;
  /** The consolidation that locks this leg (ADR 0092 D7); null when free. */
  consolidation: {
    id: string;
    number: string;
    type: ConsolidationType;
    /** This file's cost shares still waiting for a primary shipment. */
    pendingShares: number;
  } | null;
};

/** Two consecutive legs whose end and next start differ. */
export interface LegGap {
  afterLegId: string;
  beforeLegId: string;
}

/** Options of {@link insertLegInTx}. */
export interface InsertLegOpts {
  /** Fixed leg id for deterministic seeds; a random `fleg_` id otherwise. */
  id?: string;
  /** Provenance of a proposed leg; display only. */
  proposedFromLinkId?: string | null;
  /** Planned dates copied into the leg's DEPARTED and ARRIVED milestones. */
  planned?: { departure?: Date | null; arrival?: Date | null };
  /**
   * Source of the milestones that receive a planned date; the others stay
   * SYSTEM. A saved proposal passes IMPORT (spec: proposed planned dates are
   * saved with `source = IMPORT`).
   */
  plannedSource?: "IMPORT";
}

/** A leg row plus the code of its segment. */
export type LegWithSegment = FileLegRow & { segmentCode: SegmentCode };

/** Temporary sequence base: far below any real sequence (ruling 1). */
export const TEMP_SEQUENCE_BASE = -100_000;

export const SEGMENT_RANK: Record<TransportSegmentCode, number> = {
  PRE_CARRIAGE: 0,
  MAIN_CARRIAGE: 1,
  ON_CARRIAGE: 2,
};

// ==== 2. HELPERS ====

export function isTransportSegmentCode(
  code: SegmentCode | string,
): code is TransportSegmentCode {
  return (TRANSPORT_SEGMENT_CODES as readonly string[]).includes(code);
}

/** The file's legs with their segment code, in sequence order. */
export async function loadLegs(
  tx: DbTx,
  fileId: string,
): Promise<LegWithSegment[]> {
  const rows = await tx
    .select({ leg: fileLegs, segmentCode: filePhaseSegments.segmentCode })
    .from(fileLegs)
    .innerJoin(filePhaseSegments, eq(filePhaseSegments.id, fileLegs.segmentId))
    .where(eq(fileLegs.fileId, fileId))
    .orderBy(asc(fileLegs.sequence));
  return rows.map((r) => ({ ...r.leg, segmentCode: r.segmentCode }));
}

export async function loadLeg(
  tx: DbTx,
  fileId: string,
  legId: string,
): Promise<LegWithSegment> {
  const leg = (await loadLegs(tx, fileId)).find((l) => l.id === legId);
  if (!leg) throw new FileDomainError("NOT_FOUND", 404);
  return leg;
}

/**
 * The segment row of a transport segment code; 422 LEG_SEGMENT_INVALID for a
 * code that cannot hold legs (the Zod enum already refuses it on the routes).
 */
export async function transportSegment(
  tx: DbTx,
  fileId: string,
  segmentCode: string,
): Promise<SegmentRow & { segmentCode: TransportSegmentCode }> {
  if (!isTransportSegmentCode(segmentCode)) {
    throw new FileDomainError("LEG_SEGMENT_INVALID", 422);
  }
  const [segment] = await tx
    .select()
    .from(filePhaseSegments)
    .where(
      and(
        eq(filePhaseSegments.fileId, fileId),
        eq(filePhaseSegments.segmentCode, segmentCode),
      ),
    );
  if (!segment) throw new FileDomainError("LEG_SEGMENT_INVALID", 422);
  return { ...segment, segmentCode };
}

/** The editing rule of a transport item in this segment (legs and documents). */
export function canEditSegment(file: FileRow, segment: SegmentRow): boolean {
  return (
    !file.cancelledAt &&
    canEditTransportItem({
      segmentOwnership: segment.ownership,
      lockedByConsolidation: false,
    })
  );
}

/**
 * The editing rule of one leg: its segment's rule, and no consolidation lock
 * (D7). Reordering ignores the lock; the other leg writes honour it.
 */
export function canEditLeg(
  file: FileRow,
  segment: SegmentRow,
  leg: Pick<FileLegRow, "consolidationId">,
): boolean {
  return (
    !file.cancelledAt &&
    canEditTransportItem({
      segmentOwnership: segment.ownership,
      lockedByConsolidation: leg.consolidationId !== null,
    })
  );
}

/** Refuses a write on a leg a consolidation owns (409, D7). */
export function assertLegUnlocked(
  leg: Pick<FileLegRow, "consolidationId">,
): void {
  if (leg.consolidationId !== null) {
    throw new FileDomainError("LEG_LOCKED_BY_CONSOLIDATION", 409);
  }
}

/**
 * The transport segments of the file where the caller may add, move, edit and
 * delete legs, in chain order. The UI shows its add and propose actions only
 * when this is not empty.
 */
export function editableLegSegments(
  file: FileRow,
  segments: readonly SegmentRow[],
): TransportSegmentCode[] {
  return TRANSPORT_SEGMENT_CODES.filter((code) => {
    const segment = segments.find((s) => s.segmentCode === code);
    return segment !== undefined && canEditSegment(file, segment);
  });
}

export function assertSegmentEditable(
  file: FileRow,
  segment: SegmentRow,
): void {
  if (!canEditSegment(file, segment)) {
    throw new FileDomainError("FILE_SEGMENT_NOT_OWNED", 403);
  }
}

/** The leg columns a write resolves, after merging a body over the row. */
export interface LegValues {
  mode: LegMode;
  fromAddressId: string | null;
  toAddressId: string | null;
  contractingCarrierAddressId: string | null;
  performingCarrierAddressId: string | null;
  transportMeansName: string | null;
  transportRef: string | null;
  imoNumber: string | null;
  loadType: FileLegRow["loadType"];
}

export function pick<T>(
  sent: T | null | undefined,
  current: T | null,
): T | null {
  return sent !== undefined ? sent : current;
}

/**
 * Merges a body over the current values (none on add) and applies the vessel
 * field rule (ruling 4): a non-null IMO or load type sent for a mode without
 * vessel fields is 422 LEG_FIELD_NOT_FOR_MODE; an unsent one is cleared.
 */
export function resolveValues(
  body: PatchLegBody,
  current: FileLegRow | null,
): LegValues {
  const mode = body.mode ?? current?.mode;
  if (!mode) throw new FileDomainError("LEG_SEGMENT_INVALID", 422);
  const vessel = modeAllowsVesselFields(mode);
  if (!vessel && (body.imoNumber != null || body.loadType != null)) {
    throw new FileDomainError("LEG_FIELD_NOT_FOR_MODE", 422);
  }
  return {
    mode,
    fromAddressId: pick(body.fromAddressId, current?.fromAddressId ?? null),
    toAddressId: pick(body.toAddressId, current?.toAddressId ?? null),
    contractingCarrierAddressId: pick(
      body.contractingCarrierAddressId,
      current?.contractingCarrierAddressId ?? null,
    ),
    performingCarrierAddressId: pick(
      body.performingCarrierAddressId,
      current?.performingCarrierAddressId ?? null,
    ),
    transportMeansName: pick(
      body.transportMeansName,
      current?.transportMeansName ?? null,
    ),
    transportRef: pick(body.transportRef, current?.transportRef ?? null),
    imoNumber: vessel ? pick(body.imoNumber, current?.imoNumber ?? null) : null,
    loadType: vessel ? pick(body.loadType, current?.loadType ?? null) : null,
  };
}

/**
 * Checks that every referenced address exists (422 ADDRESS_NOT_FOUND) and that
 * both carriers have the address type of the mode (422
 * LEG_CARRIER_TYPE_MISMATCH, ruling 5). Existence only: `addresses` is the
 * shared partner registry, so it is not tenant-filtered.
 */
export async function assertLegAddresses(
  tx: DbTx,
  v: Omit<LegValues, "loadType">,
): Promise<void> {
  const ids = [
    ...new Set(
      [
        v.fromAddressId,
        v.toAddressId,
        v.contractingCarrierAddressId,
        v.performingCarrierAddressId,
      ].filter((id): id is string => typeof id === "string" && id !== ""),
    ),
  ];
  if (ids.length === 0) return;
  const found = await tx
    .select({ id: addresses.id, addressType: addresses.addressType })
    .from(addresses)
    .where(inArray(addresses.id, ids));
  if (found.length !== ids.length) {
    throw new FileDomainError("ADDRESS_NOT_FOUND", 422);
  }
  const typeOf = new Map(found.map((a) => [a.id, a.addressType]));
  const expected = carrierTypeForMode(v.mode);
  for (const carrier of [
    v.contractingCarrierAddressId,
    v.performingCarrierAddressId,
  ]) {
    if (carrier && typeOf.get(carrier) !== expected) {
      throw new FileDomainError("LEG_CARRIER_TYPE_MISMATCH", 422);
    }
  }
}

/**
 * Orders the legs by segment rank, keeping the current order inside each
 * segment; `last`, when given, goes to the end of its segment.
 */
export function segmentOrder(
  legs: readonly LegWithSegment[],
  last?: { id: string; segmentCode: TransportSegmentCode },
): string[] {
  const rank = (l: { id: string; segmentCode: SegmentCode }) =>
    isTransportSegmentCode(l.segmentCode) ? SEGMENT_RANK[l.segmentCode] : 99;
  const others = legs.filter((l) => l.id !== last?.id);
  const ordered = others
    .map((l, index) => ({ id: l.id, rank: rank(l), index }))
    .sort((a, b) => a.rank - b.rank || a.index - b.index);
  if (last) {
    const lastRank = SEGMENT_RANK[last.segmentCode];
    const at = ordered.findIndex((o) => o.rank > lastRank);
    const entry = { id: last.id, rank: lastRank, index: Infinity };
    if (at === -1) ordered.push(entry);
    else ordered.splice(at, 0, entry);
  }
  return ordered.map((o) => o.id);
}

/**
 * Writes the sequences `1..n` in the given order (ruling 1). Temporary
 * negative values first, so the unique `(file_id, sequence)` index never trips
 * mid-transaction.
 */
export async function renumber(
  tx: DbTx,
  orderedIds: readonly string[],
): Promise<void> {
  const now = new Date();
  for (const [k, id] of orderedIds.entries()) {
    await tx
      .update(fileLegs)
      .set({ sequence: TEMP_SEQUENCE_BASE - k })
      .where(eq(fileLegs.id, id));
  }
  for (const [k, id] of orderedIds.entries()) {
    await tx
      .update(fileLegs)
      .set({ sequence: k + 1, updatedAt: now })
      .where(eq(fileLegs.id, id));
  }
}

/**
 * Stores the primary mode derived from the legs when it differs, then
 * re-ensures the segment template (a new mode may add equipment milestones).
 * With no legs the stored mode is kept.
 */
export async function syncDerivedMode(
  tx: DbTx,
  _caller: FileCaller,
  file: FileRow,
): Promise<void> {
  const [current] = await tx
    .select({ primaryMode: shipmentFiles.primaryMode })
    .from(shipmentFiles)
    .where(eq(shipmentFiles.id, file.id));
  if (!current) throw new FileDomainError("NOT_FOUND", 404);
  const legs = (await loadLegs(tx, file.id)).flatMap((l) =>
    isTransportSegmentCode(l.segmentCode)
      ? [{ segmentCode: l.segmentCode, mode: l.mode, loadType: l.loadType }]
      : [],
  );
  const next = derivePrimaryMode(legs, current.primaryMode);
  if (next === current.primaryMode) return;
  await tx
    .update(shipmentFiles)
    .set({ primaryMode: next, updatedAt: new Date() })
    .where(eq(shipmentFiles.id, file.id));
  await ensureFileSegments(file.id, tx);
}

/** Deletes the LEG milestones of the given legs with their history rows. */
export async function deleteLegMilestones(
  tx: DbTx,
  fileId: string,
  legIds: readonly string[],
): Promise<void> {
  if (legIds.length === 0) return;
  const ids = (
    await tx
      .select({ id: fileMilestones.id })
      .from(fileMilestones)
      .where(
        and(
          eq(fileMilestones.fileId, fileId),
          eq(fileMilestones.scopeType, "LEG"),
          inArray(fileMilestones.scopeRefId, [...legIds]),
        ),
      )
  ).map((m) => m.id);
  if (ids.length === 0) return;
  await tx
    .delete(fileMilestoneEstimates)
    .where(inArray(fileMilestoneEstimates.milestoneId, ids));
  await tx
    .delete(fileMilestoneCorrections)
    .where(inArray(fileMilestoneCorrections.milestoneId, ids));
  await tx.delete(fileMilestones).where(inArray(fileMilestones.id, ids));
}

/**
 * Refuses a leg that a non-void document starts or ends on (409
 * LEG_IN_USE_BY_DOCUMENT). Void documents that used it lose their whole range,
 * so the foreign keys let the leg go and no half range remains.
 */
export async function releaseLegFromDocuments(
  tx: DbTx,
  legId: string,
): Promise<void> {
  const usesLeg = or(
    eq(transportDocuments.fromLegId, legId),
    eq(transportDocuments.toLegId, legId),
  );
  const users = await tx
    .select({ status: transportDocuments.status })
    .from(transportDocuments)
    .where(usesLeg);
  if (users.some((d) => d.status !== "VOID")) {
    throw new FileDomainError("LEG_IN_USE_BY_DOCUMENT", 409);
  }
  if (users.length === 0) return;
  await tx
    .update(transportDocuments)
    .set({ fromLegId: null, toLegId: null, updatedAt: new Date() })
    .where(usesLeg);
}
