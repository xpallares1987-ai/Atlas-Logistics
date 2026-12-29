/**
 * @file file-legs.service.ts
 * @description Transport legs of a shipment file (ADR 0092): list, add, patch,
 * delete and reorder legs. Sequences are server-assigned and always `1..n` in
 * segment order; every leg owns a DEPARTED and an ARRIVED LEG-scoped
 * milestone; carriers must match the leg mode; vessel fields exist only on
 * SEA/BARGE legs; and the file's primary mode is derived from its legs.
 * @module @atlas/modules/shipment-files/file-legs
 * @see docs/adr/0092-file-legs-documents-consolidations.md
 * @see docs/superpowers/specs/2026-12-21-shipment-file-legs-documents-consolidations-design.md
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
type LegWithSegment = FileLegRow & { segmentCode: SegmentCode };

/** Temporary sequence base: far below any real sequence (ruling 1). */
const TEMP_SEQUENCE_BASE = -100_000;

const SEGMENT_RANK: Record<TransportSegmentCode, number> = {
  PRE_CARRIAGE: 0,
  MAIN_CARRIAGE: 1,
  ON_CARRIAGE: 2,
};

// ==== 2. HELPERS ====

function isTransportSegmentCode(
  code: SegmentCode | string,
): code is TransportSegmentCode {
  return (TRANSPORT_SEGMENT_CODES as readonly string[]).includes(code);
}

/** The file's legs with their segment code, in sequence order. */
async function loadLegs(tx: DbTx, fileId: string): Promise<LegWithSegment[]> {
  const rows = await tx
    .select({ leg: fileLegs, segmentCode: filePhaseSegments.segmentCode })
    .from(fileLegs)
    .innerJoin(filePhaseSegments, eq(filePhaseSegments.id, fileLegs.segmentId))
    .where(eq(fileLegs.fileId, fileId))
    .orderBy(asc(fileLegs.sequence));
  return rows.map((r) => ({ ...r.leg, segmentCode: r.segmentCode }));
}

async function loadLeg(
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
async function transportSegment(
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
function assertLegUnlocked(leg: Pick<FileLegRow, "consolidationId">): void {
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

function assertSegmentEditable(file: FileRow, segment: SegmentRow): void {
  if (!canEditSegment(file, segment)) {
    throw new FileDomainError("FILE_SEGMENT_NOT_OWNED", 403);
  }
}

/** The leg columns a write resolves, after merging a body over the row. */
interface LegValues {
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

function pick<T>(sent: T | null | undefined, current: T | null): T | null {
  return sent !== undefined ? sent : current;
}

/**
 * Merges a body over the current values (none on add) and applies the vessel
 * field rule (ruling 4): a non-null IMO or load type sent for a mode without
 * vessel fields is 422 LEG_FIELD_NOT_FOR_MODE; an unsent one is cleared.
 */
function resolveValues(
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
function segmentOrder(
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
async function renumber(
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
async function deleteLegMilestones(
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
async function releaseLegFromDocuments(tx: DbTx, legId: string): Promise<void> {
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

// ==== 3. READ ====

interface AddressLabelSource {
  name: string;
  city: string | null;
}

/** Display names of the given addresses, keyed by id. */
export async function loadAddressLabels(
  tx: DbTx,
  addressIds: readonly (string | null)[],
): Promise<Map<string, AddressLabelSource>> {
  const ids = [
    ...new Set(addressIds.filter((id): id is string => id !== null)),
  ];
  if (ids.length === 0) return new Map();
  const rows = await tx
    .select({
      id: addresses.id,
      companyName: addresses.companyName,
      tradeName: addresses.tradeName,
      city: addresses.city,
    })
    .from(addresses)
    .where(inArray(addresses.id, ids));
  return new Map(
    rows.map((r) => [
      r.id,
      { name: r.tradeName?.trim() || r.companyName, city: r.city },
    ]),
  );
}

/** `"<name>, <city>"`; null when unset or the address is gone. */
export function placeLabel(
  labels: Map<string, AddressLabelSource>,
  id: string | null,
): string | null {
  const source = id ? labels.get(id) : undefined;
  if (!source) return null;
  return source.city ? `${source.name}, ${source.city}` : source.name;
}

function carrierLabel(
  labels: Map<string, AddressLabelSource>,
  id: string | null,
): string | null {
  return (id ? labels.get(id)?.name : undefined) ?? null;
}

/**
 * The file's legs in sequence order, with their LEG milestones and edit flags,
 * plus the gaps between consecutive legs whose ends are known and differ.
 */
export async function listLegsForFile(
  tx: DbTx,
  file: FileRow,
  _caller: FileCaller,
): Promise<{ legs: LegView[]; legGaps: LegGap[] }> {
  const legs = await loadLegs(tx, file.id);
  if (legs.length === 0) return { legs: [], legGaps: [] };
  const segments = await tx
    .select()
    .from(filePhaseSegments)
    .where(eq(filePhaseSegments.fileId, file.id));
  const segmentById = new Map(segments.map((s) => [s.id, s]));
  const milestoneRows = await tx
    .select()
    .from(fileMilestones)
    .where(
      and(
        eq(fileMilestones.fileId, file.id),
        eq(fileMilestones.scopeType, "LEG"),
      ),
    );
  const countRows = await tx
    .select({
      milestoneId: fileMilestoneCorrections.milestoneId,
      n: count(),
    })
    .from(fileMilestoneCorrections)
    .where(eq(fileMilestoneCorrections.fileId, file.id))
    .groupBy(fileMilestoneCorrections.milestoneId);
  const correctionCounts = new Map(countRows.map((r) => [r.milestoneId, r.n]));
  const labels = await loadAddressLabels(
    tx,
    legs.flatMap((l) => [
      l.fromAddressId,
      l.toAddressId,
      l.contractingCarrierAddressId,
      l.performingCarrierAddressId,
    ]),
  );
  const codeOrder = (code: string) =>
    (PROPAGATED_LEG_CODES as readonly string[]).indexOf(code);
  const consolidationIds = [
    ...new Set(
      legs.flatMap((l) => (l.consolidationId ? [l.consolidationId] : [])),
    ),
  ];
  const consolidationRows =
    consolidationIds.length === 0
      ? []
      : await tx
          .select({
            id: consolidations.id,
            number: consolidations.consolidationNumber,
            type: consolidations.type,
          })
          .from(consolidations)
          .where(inArray(consolidations.id, consolidationIds));
  const pendingRows =
    consolidationIds.length === 0
      ? []
      : await tx
          .select({
            id: consolidationMasterCosts.consolidationId,
            n: count(),
          })
          .from(consolidationCostAllocations)
          .innerJoin(
            consolidationMasterCosts,
            eq(
              consolidationMasterCosts.id,
              consolidationCostAllocations.masterCostId,
            ),
          )
          .where(
            and(
              eq(consolidationCostAllocations.fileId, file.id),
              eq(consolidationCostAllocations.status, "PENDING_NO_SHIPMENT"),
            ),
          )
          .groupBy(consolidationMasterCosts.consolidationId);
  const pendingOf = new Map(pendingRows.map((r) => [r.id, r.n]));
  const consolidationById = new Map(
    consolidationRows.map((c) => [
      c.id,
      { ...c, pendingShares: pendingOf.get(c.id) ?? 0 },
    ]),
  );

  const views = legs.flatMap((leg): LegView[] => {
    if (!isTransportSegmentCode(leg.segmentCode)) return [];
    const segment = segmentById.get(leg.segmentId);
    const milestones = milestoneRows
      .filter((m) => m.scopeRefId === leg.id)
      .sort(
        (a, b) =>
          codeOrder(a.code) - codeOrder(b.code) || a.occurrence - b.occurrence,
      )
      .map((m) => ({
        ...m,
        ...milestoneFlags(file, segment, m.ownerSide),
        correctionCount: correctionCounts.get(m.id) ?? 0,
      }));
    return [
      {
        ...leg,
        segmentCode: leg.segmentCode,
        canEdit: segment ? canEditLeg(file, segment, leg) : false,
        milestones,
        fromLabel: placeLabel(labels, leg.fromAddressId),
        toLabel: placeLabel(labels, leg.toAddressId),
        contractingCarrierLabel: carrierLabel(
          labels,
          leg.contractingCarrierAddressId,
        ),
        performingCarrierLabel: carrierLabel(
          labels,
          leg.performingCarrierAddressId,
        ),
        consolidation: leg.consolidationId
          ? (consolidationById.get(leg.consolidationId) ?? null)
          : null,
      },
    ];
  });
  return { legs: views, legGaps: detectLegGaps(views) };
}

async function legView(
  tx: DbTx,
  file: FileRow,
  caller: FileCaller,
  legId: string,
): Promise<LegView> {
  const { legs } = await listLegsForFile(tx, file, caller);
  const view = legs.find((l) => l.id === legId);
  if (!view) throw new FileDomainError("NOT_FOUND", 404);
  return view;
}

// ==== 4. WRITES ====

/**
 * Inserts one leg at the end of its segment with its DEPARTED and ARRIVED LEG
 * milestones, then renumbers the file's legs. Does not derive the mode nor
 * publish events: the callers do, once per request.
 * @returns The stored leg row with its final sequence.
 */
export async function insertLegInTx(
  tx: DbTx,
  _caller: FileCaller,
  file: FileRow,
  body: LegBody,
  opts: InsertLegOpts,
): Promise<FileLegRow> {
  const segment = await transportSegment(tx, file.id, body.segmentCode);
  assertSegmentEditable(file, segment);
  const values = resolveValues(body, null);
  await assertLegAddresses(tx, values);

  const legs = await loadLegs(tx, file.id);
  const id = opts.id ?? `fleg_${randomUUID()}`;
  await tx.insert(fileLegs).values({
    id,
    fileId: file.id,
    segmentId: segment.id,
    sequence: TEMP_SEQUENCE_BASE * 2,
    ...values,
    proposedFromLinkId: opts.proposedFromLinkId ?? null,
  });
  // Leg milestones: the carrier reports them; occurrence 0 (ruling 2).
  const plannedFor = (code: string): Date | null =>
    code === "DEPARTED"
      ? (opts.planned?.departure ?? null)
      : code === "ARRIVED"
        ? (opts.planned?.arrival ?? null)
        : null;
  await tx.insert(fileMilestones).values(
    LEG_ALLOWED_CODES.map((code) => {
      const plannedAt = plannedFor(code);
      const source: MilestoneSource =
        plannedAt && opts.plannedSource ? opts.plannedSource : "SYSTEM";
      return {
        id: `fms_${randomUUID()}`,
        fileId: file.id,
        segmentId: segment.id,
        scopeType: "LEG" as const,
        scopeRefId: id,
        code,
        occurrence: 0,
        ownerSide: "CARRIER" as const,
        isDeadline: false,
        plannedAt,
        source,
        sourceTrustRank: trustRankFor({
          source,
          isCorrection: false,
          isOwner: false,
        }),
      };
    }),
  );
  await renumber(
    tx,
    segmentOrder(legs, { id, segmentCode: segment.segmentCode }),
  );
  const [row] = await tx.select().from(fileLegs).where(eq(fileLegs.id, id));
  return row;
}

/** Adds a leg at the end of its segment. */
export async function addLeg(
  caller: FileCaller,
  fileId: string,
  body: LegBody,
): Promise<LegView> {
  return db.transaction(async (tx) => {
    const file = await loadWritableFile(tx, caller, fileId);
    const row = await insertLegInTx(tx, caller, file, body, {});
    await syncDerivedMode(tx, caller, file);
    await publishFileEvent(tx, caller, "file.leg_added", file, {
      legId: row.id,
      sequence: row.sequence,
      segmentCode: body.segmentCode,
      mode: row.mode,
    });
    return legView(tx, file, caller, row.id);
  });
}

/**
 * Patches a leg. A segment change needs both segments editable, moves the leg
 * to the end of the new segment and moves its LEG milestones along (ruling 2).
 * A mode change keeps the carriers only when their type still matches (ruling
 * 5) and clears unsent vessel fields outside SEA/BARGE (ruling 4).
 */
export async function patchLeg(
  caller: FileCaller,
  fileId: string,
  legId: string,
  body: PatchLegBody,
): Promise<LegView> {
  return db.transaction(async (tx) => {
    const file = await loadWritableFile(tx, caller, fileId);
    const leg = await loadLeg(tx, fileId, legId);
    assertLegUnlocked(leg);
    const from = await transportSegment(tx, fileId, leg.segmentCode);
    assertSegmentEditable(file, from);
    const to =
      body.segmentCode && body.segmentCode !== from.segmentCode
        ? await transportSegment(tx, fileId, body.segmentCode)
        : from;
    assertSegmentEditable(file, to);
    const values = resolveValues(body, leg);
    await assertLegAddresses(tx, values);

    const now = new Date();
    await tx
      .update(fileLegs)
      .set({ ...values, segmentId: to.id, updatedAt: now })
      .where(eq(fileLegs.id, legId));
    if (to.id !== from.id) {
      await tx
        .update(fileMilestones)
        .set({ segmentId: to.id, updatedAt: now })
        .where(
          and(
            eq(fileMilestones.fileId, fileId),
            eq(fileMilestones.scopeType, "LEG"),
            eq(fileMilestones.scopeRefId, legId),
          ),
        );
      const legs = await loadLegs(tx, fileId);
      await renumber(
        tx,
        segmentOrder(legs, { id: legId, segmentCode: to.segmentCode }),
      );
    }
    await syncDerivedMode(tx, caller, file);
    const fields = Object.keys(body).filter(
      (k) => body[k as keyof PatchLegBody] !== undefined,
    );
    if (!modeAllowsVesselFields(values.mode)) {
      if (leg.imoNumber !== null) fields.push("imoNumber");
      if (leg.loadType !== null) fields.push("loadType");
    }
    await publishFileEvent(tx, caller, "file.leg_changed", file, {
      legIds: [legId],
      fields: [...new Set(fields)],
    });
    return legView(tx, file, caller, legId);
  });
}

/** Deletes a leg with its LEG milestones and compacts the sequences. */
export async function deleteLeg(
  caller: FileCaller,
  fileId: string,
  legId: string,
): Promise<{ deleted: true }> {
  return db.transaction(async (tx) => {
    const file = await loadWritableFile(tx, caller, fileId);
    const leg = await loadLeg(tx, fileId, legId);
    assertLegUnlocked(leg);
    const segment = await transportSegment(tx, fileId, leg.segmentCode);
    assertSegmentEditable(file, segment);

    await releaseLegFromDocuments(tx, legId);
    await deleteLegMilestones(tx, fileId, [legId]);
    await tx.delete(fileLegs).where(eq(fileLegs.id, legId));
    const rest = await loadLegs(tx, fileId);
    await renumber(tx, segmentOrder(rest));
    await syncDerivedMode(tx, caller, file);
    await publishFileEvent(tx, caller, "file.leg_removed", file, {
      legId,
      sequence: leg.sequence,
      segmentCode: segment.segmentCode,
      mode: leg.mode,
    });
    return { deleted: true as const };
  });
}

/**
 * Sets the order of the file's legs. The list must hold exactly the file's leg
 * ids, once each, in non-decreasing segment order (422 LEG_ORDER_INVALID);
 * every leg that changes place must be in an editable segment (403).
 */
export async function reorderLegs(
  caller: FileCaller,
  fileId: string,
  legIds: string[],
): Promise<{ legs: LegView[] }> {
  return db.transaction(async (tx) => {
    const file = await loadWritableFile(tx, caller, fileId);
    const legs = await loadLegs(tx, fileId);
    const byId = new Map(legs.map((l) => [l.id, l]));
    const valid =
      legIds.length === legs.length &&
      new Set(legIds).size === legIds.length &&
      legIds.every((id) => byId.has(id));
    if (!valid) throw new FileDomainError("LEG_ORDER_INVALID", 422);
    const codes = legIds.map((id) => byId.get(id)?.segmentCode);
    if (
      !codes.every(
        (c): c is TransportSegmentCode =>
          c !== undefined && isTransportSegmentCode(c),
      ) ||
      !validateLegOrder(codes)
    ) {
      throw new FileDomainError("LEG_ORDER_INVALID", 422);
    }

    const moved = legIds.filter((id, k) => legs[k]?.id !== id);
    if (moved.length > 0) {
      const segments = await tx
        .select()
        .from(filePhaseSegments)
        .where(eq(filePhaseSegments.fileId, fileId));
      const segmentById = new Map(segments.map((s) => [s.id, s]));
      for (const id of moved) {
        const segment = segmentById.get(byId.get(id)?.segmentId ?? "");
        if (!segment) throw new FileDomainError("LEG_SEGMENT_INVALID", 422);
        assertSegmentEditable(file, segment);
      }
      await renumber(tx, legIds);
      await publishFileEvent(tx, caller, "file.leg_changed", file, {
        legIds,
        fields: ["sequence"],
      });
    }
    const { legs: views } = await listLegsForFile(tx, file, caller);
    return { legs: views };
  });
}

/** Number of legs of a file; used by the `patchFile` mode refusal. */
export async function countLegs(tx: DbTx, fileId: string): Promise<number> {
  const [row] = await tx
    .select({ n: count() })
    .from(fileLegs)
    .where(eq(fileLegs.fileId, fileId));
  return row?.n ?? 0;
}

/** Reads the legs of a file the caller may see (tenant-scoped). */
export async function getLegs(
  caller: FileCaller,
  fileId: string,
): Promise<{ legs: LegView[]; legGaps: LegGap[] }> {
  const file = await loadFileForCaller(db, caller, fileId);
  return listLegsForFile(db, file, caller);
}
