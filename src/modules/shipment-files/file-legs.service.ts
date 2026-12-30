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
import { and, count, eq, inArray, or } from "drizzle-orm";
import { db } from "../../db/index.js";
import {
  addresses,
  consolidationCostAllocations,
  consolidationMasterCosts,
  consolidations,
  fileLegs,
  fileMilestoneCorrections,
  fileMilestones,
  filePhaseSegments,
} from "../../db/schema/index.js";
import type { FileLegRow } from "../../db/schema/index.js";
import {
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
  type MilestoneSource,
  type TransportSegmentCode,
} from "../../scm/engines/shipment-file.vocabulary.js";
import { type DbTx } from "./file-backfill.service.js";
import {
  loadFileForCaller,
  loadWritableFile,
  milestoneFlags,
  publishFileEvent,
  type FileRow,
} from "./file-milestones.service.js";
import {
  FileDomainError,
  type FileCaller,
  type LegBody,
  type PatchLegBody,
} from "./shipment-files.schemas.js";

import {
  canEditLeg,
  assertLegAddresses,
  syncDerivedMode,
  TEMP_SEQUENCE_BASE,
  isTransportSegmentCode,
  loadLegs,
  loadLeg,
  transportSegment,
  assertLegUnlocked,
  assertSegmentEditable,
  resolveValues,
  segmentOrder,
  renumber,
  deleteLegMilestones,
  releaseLegFromDocuments,
} from "./file-legs.helpers.js";
import type { LegView, LegGap, InsertLegOpts } from "./file-legs.helpers.js";

export {
  canEditSegment,
  canEditLeg,
  editableLegSegments,
  assertLegAddresses,
  syncDerivedMode,
} from "./file-legs.helpers.js";

export type {
  LegView,
  LegGap,
  InsertLegOpts,
  LegWithSegment,
  LegValues,
} from "./file-legs.helpers.js";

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
