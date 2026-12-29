/**
 * @file consolidations.service.ts
 * @description Consolidations of file legs (ADR 0092, delivery 4): create with
 * a CONSOLIDATION series number, list, read the aggregate, and patch the
 * shared leg or the status. A shared-leg patch is copied onto every member leg
 * in the same transaction, and each member file re-derives its primary mode.
 * @module @atlas/modules/consolidations/service
 * @see docs/adr/0092-file-legs-documents-consolidations.md
 */
import { randomUUID } from "node:crypto";
import { and, asc, count, desc, eq, inArray, like, ne } from "drizzle-orm";
import { db } from "../../db/index.js";
import {
  consolidations,
  type ConsolidationRow,
} from "../../db/schema/consolidations.js";
import {
  consolidationMembers,
  consolidationMilestones,
  type ConsolidationMilestoneRow,
} from "../../db/schema/consolidation-members.js";
import {
  consolidationCapacityUnits,
  consolidationMasterCosts,
  type ConsolidationCapacityUnitRow,
  type ConsolidationMasterCostRow,
} from "../../db/schema/consolidation-costing.js";
import { shipmentContainers } from "../../db/schema/operations.js";
import {
  fileLegs,
  fileLinks,
  shipmentFiles,
} from "../../db/schema/shipment-files.js";
import {
  transportDocuments,
  type TransportDocumentRow,
} from "../../db/schema/shipment-file-transport.js";
import {
  canChangeMembers,
  basisModeFor,
  canTransition,
  consolidationUtilisation,
  isModeAllowed,
  type CargoSource,
  type Utilisation,
} from "../../scm/engines/consolidations.engine.js";
import { modeAllowsVesselFields } from "../../scm/engines/file-legs.engine.js";
import type {
  ConsolidationStatus,
  ConsolidationType,
  LegMode,
} from "../../scm/engines/shipment-file.vocabulary.js";
import type { DbTx } from "../shipment-files/file-backfill.service.js";
import {
  peekNextNumber,
  takeNumber,
} from "../shipment-files/document-number-series.service.js";
import {
  assertLegAddresses,
  loadAddressLabels,
  placeLabel,
  syncDerivedMode,
} from "../shipment-files/file-legs.service.js";
import { publishFileEvent } from "../shipment-files/file-milestones.service.js";
import {
  FileDomainError,
  type FileCaller,
} from "../shipment-files/shipment-files.schemas.js";
import { listAllocations, type AllocationView } from "./allocation.service.js";
import {
  assertConsolidationAccess,
  isConsolidationWritable,
  loadConsolidationForCaller,
  publishConsolidationEvent,
} from "./consolidation-access.js";
import type {
  CreateConsolidationBody,
  ListConsolidationsQuery,
  PatchConsolidationBody,
} from "./consolidations.schemas.js";
import {
  loadMemberCargo,
  settleConsolidation,
  type MemberCargoRow,
} from "./settlement.service.js";

// ==== 1. VIEWS ====

export type ConsolidationView = ConsolidationRow;

export interface ConsolidationListItem {
  id: string;
  consolidationNumber: string;
  type: ConsolidationType;
  status: ConsolidationStatus;
  mode: LegMode;
  fromLabel: string | null;
  toLabel: string | null;
  transportRef: string | null;
  memberCount: number;
}

/** The leg every member shares, with display labels. */
export interface SharedLegView {
  mode: LegMode;
  fromAddressId: string | null;
  fromLabel: string | null;
  toAddressId: string | null;
  toLabel: string | null;
  contractingCarrierAddressId: string | null;
  contractingCarrierLabel: string | null;
  performingCarrierAddressId: string | null;
  performingCarrierLabel: string | null;
  transportMeansName: string | null;
  transportRef: string | null;
  imoNumber: string | null;
}

export interface MemberView {
  id: string;
  fileId: string;
  fileNumber: string;
  legId: string;
  houseDocumentId: string | null;
  houseDocumentNumber: string | null;
  packages: number | null;
  grossWeightKg: number | null;
  volumeCbm: number | null;
  /** Where the three figures above come from (D1). */
  cargoSource: CargoSource;
  cargoIncomplete: boolean;
  joinedAt: Date;
}

/** A shipment container a unit may be linked to (member primary shipments). */
export interface StowageContainerView {
  id: string;
  containerNumber: string;
  fileNumber: string;
}

export interface CapacityView {
  units: ConsolidationCapacityUnitRow[];
  utilisation: Utilisation | null;
  override: { reason: string; userId: string | null; at: Date | null } | null;
  shipmentContainers: StowageContainerView[];
}

export type MasterCostView = ConsolidationMasterCostRow & {
  vendorLabel: string | null;
};

export interface ConsolidationAggregate {
  consolidation: ConsolidationRow;
  sharedLeg: SharedLegView;
  members: MemberView[];
  masterDocument: TransportDocumentRow | null;
  milestones: ConsolidationMilestoneRow[];
  capacity: CapacityView;
  masterCosts: MasterCostView[];
  /** Active shares per line and member. */
  allocations: AllocationView[];
  canEdit: boolean;
  canChangeMembers: boolean;
}

/** The shared-leg columns, copied from the header onto every member leg. */
export type SharedLegValues = Pick<
  ConsolidationRow,
  | "mode"
  | "fromAddressId"
  | "toAddressId"
  | "contractingCarrierAddressId"
  | "performingCarrierAddressId"
  | "transportMeansName"
  | "transportRef"
  | "imoNumber"
>;

const NUMBER_ATTEMPTS = 3;

/** The shared leg of a consolidation header, as copied onto member legs. */
export function sharedLegOf(cons: ConsolidationRow): SharedLegValues {
  return {
    mode: cons.mode,
    fromAddressId: cons.fromAddressId,
    toAddressId: cons.toAddressId,
    contractingCarrierAddressId: cons.contractingCarrierAddressId,
    performingCarrierAddressId: cons.performingCarrierAddressId,
    transportMeansName: cons.transportMeansName,
    transportRef: cons.transportRef,
    imoNumber: cons.imoNumber,
  };
}

// ==== 2. VALIDATION ====

function pick<T>(sent: T | null | undefined, current: T | null): T | null {
  return sent !== undefined ? sent : current;
}

/**
 * Merges a body over the current shared leg (none on create). A non-null IMO
 * for a mode without vessel fields is 422 LEG_FIELD_NOT_FOR_MODE; an unsent
 * one is cleared when the mode changes away from SEA or BARGE.
 */
function resolveSharedLeg(
  type: ConsolidationType,
  body: Partial<CreateConsolidationBody>,
  current: SharedLegValues | null,
): SharedLegValues {
  const mode = body.mode ?? current?.mode;
  if (!mode) throw new FileDomainError("CONSOLIDATION_MODE_MISMATCH", 422);
  if (!isModeAllowed(type, mode)) {
    throw new FileDomainError("CONSOLIDATION_MODE_MISMATCH", 422);
  }
  const vessel = modeAllowsVesselFields(mode);
  if (!vessel && body.imoNumber != null) {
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
  };
}

/**
 * The parent must be another consolidation of the same company, and `selfId`
 * must not be among its ancestors (422 CONSOLIDATION_PARENT_INVALID).
 */
async function assertParent(
  tx: DbTx,
  caller: FileCaller,
  companyId: string,
  parentId: string,
  selfId: string | null,
): Promise<void> {
  const invalid = () =>
    new FileDomainError("CONSOLIDATION_PARENT_INVALID", 422);
  let cursor: string | null = parentId;
  const seen = new Set<string>();
  while (cursor) {
    if (cursor === selfId || seen.has(cursor)) throw invalid();
    seen.add(cursor);
    const [row] = await tx
      .select({
        companyId: consolidations.companyId,
        parentId: consolidations.parentConsolidationId,
      })
      .from(consolidations)
      .where(eq(consolidations.id, cursor));
    if (!row || row.companyId !== companyId) throw invalid();
    if (cursor === parentId) {
      try {
        assertConsolidationAccess(row.companyId, caller);
      } catch {
        throw invalid();
      }
    }
    cursor = row.parentId;
  }
}

// ==== 3. NUMBERING ====

/** Takes the next CONSOLIDATION number; 409 after three lost races. */
async function takeConsolidationNumber(
  tx: DbTx,
  companyId: string,
): Promise<string> {
  const year = new Date().getUTCFullYear();
  for (let attempt = 0; attempt < NUMBER_ATTEMPTS; attempt++) {
    const { seq } = await peekNextNumber(tx, companyId, "CONSOLIDATION", year);
    const number = await takeNumber(tx, companyId, "CONSOLIDATION", year, seq);
    if (number) return number;
  }
  throw new FileDomainError("DOCUMENT_NUMBER_CONFLICT", 409);
}

// ==== 4. READ ====

async function loadMasterCosts(
  tx: DbTx,
  consolidationId: string,
): Promise<MasterCostView[]> {
  const lines = await tx
    .select()
    .from(consolidationMasterCosts)
    .where(eq(consolidationMasterCosts.consolidationId, consolidationId))
    .orderBy(
      asc(consolidationMasterCosts.createdAt),
      asc(consolidationMasterCosts.id),
    );
  const labels = await loadAddressLabels(
    tx,
    lines.map((l) => l.vendorAddressId),
  );
  return lines.map((line) => ({
    ...line,
    vendorLabel: placeLabel(labels, line.vendorAddressId),
  }));
}

/** The wire view of one member with its effective cargo. */
export function memberViewOf(row: MemberCargoRow): MemberView {
  const { member, cargo } = row;
  return {
    id: member.id,
    fileId: member.fileId,
    fileNumber: row.fileNumber,
    legId: member.legId,
    houseDocumentId: member.houseDocumentId,
    houseDocumentNumber: row.houseDocumentNumber,
    packages: cargo.packages,
    grossWeightKg: cargo.grossWeightKg,
    volumeCbm: cargo.volumeCbm,
    cargoSource: cargo.cargoSource,
    cargoIncomplete: cargo.cargoIncomplete,
    joinedAt: member.joinedAt,
  };
}

/** The containers of the member files' primary shipments. */
export async function loadStowageContainers(
  tx: DbTx,
  consolidationId: string,
): Promise<StowageContainerView[]> {
  return tx
    .select({
      id: shipmentContainers.id,
      containerNumber: shipmentContainers.containerNumber,
      fileNumber: shipmentFiles.fileNumber,
    })
    .from(consolidationMembers)
    .innerJoin(shipmentFiles, eq(shipmentFiles.id, consolidationMembers.fileId))
    .innerJoin(
      fileLinks,
      and(
        eq(fileLinks.fileId, consolidationMembers.fileId),
        eq(fileLinks.linkRole, "PRIMARY_SHIPMENT"),
      ),
    )
    .innerJoin(
      shipmentContainers,
      eq(shipmentContainers.shipmentId, fileLinks.shipmentId),
    )
    .where(eq(consolidationMembers.consolidationId, consolidationId))
    .orderBy(asc(shipmentFiles.fileNumber), asc(shipmentContainers.id));
}

async function loadCapacity(
  tx: DbTx,
  cons: ConsolidationRow,
  members: MemberCargoRow[],
): Promise<CapacityView> {
  const units = await tx
    .select()
    .from(consolidationCapacityUnits)
    .where(eq(consolidationCapacityUnits.consolidationId, cons.id))
    .orderBy(
      asc(consolidationCapacityUnits.createdAt),
      asc(consolidationCapacityUnits.id),
    );
  return {
    units,
    utilisation: consolidationUtilisation(
      units,
      members.map((m) => m.cargo),
    ),
    override:
      cons.capacityOverrideReason === null
        ? null
        : {
            reason: cons.capacityOverrideReason,
            userId: cons.capacityOverrideBy,
            at: cons.capacityOverrideAt,
          },
    shipmentContainers: await loadStowageContainers(tx, cons.id),
  };
}

async function memberCount(tx: DbTx, id: string): Promise<number> {
  const [row] = await tx
    .select({ n: count() })
    .from(consolidationMembers)
    .where(eq(consolidationMembers.consolidationId, id));
  return row?.n ?? 0;
}

async function loadAggregate(
  tx: DbTx,
  cons: ConsolidationRow,
): Promise<ConsolidationAggregate> {
  const labels = await loadAddressLabels(tx, [
    cons.fromAddressId,
    cons.toAddressId,
    cons.contractingCarrierAddressId,
    cons.performingCarrierAddressId,
  ]);
  const nameOf = (id: string | null) =>
    (id ? labels.get(id)?.name : undefined) ?? null;

  const members = await loadMemberCargo(tx, cons.id);

  const [masterDocument] = await tx
    .select()
    .from(transportDocuments)
    .where(
      and(
        eq(transportDocuments.consolidationId, cons.id),
        ne(transportDocuments.status, "VOID"),
      ),
    )
    .orderBy(desc(transportDocuments.createdAt))
    .limit(1);

  const milestones = await tx
    .select()
    .from(consolidationMilestones)
    .where(eq(consolidationMilestones.consolidationId, cons.id))
    .orderBy(
      asc(consolidationMilestones.code),
      asc(consolidationMilestones.occurrence),
    );

  return {
    consolidation: cons,
    sharedLeg: {
      mode: cons.mode,
      fromAddressId: cons.fromAddressId,
      fromLabel: placeLabel(labels, cons.fromAddressId),
      toAddressId: cons.toAddressId,
      toLabel: placeLabel(labels, cons.toAddressId),
      contractingCarrierAddressId: cons.contractingCarrierAddressId,
      contractingCarrierLabel: nameOf(cons.contractingCarrierAddressId),
      performingCarrierAddressId: cons.performingCarrierAddressId,
      performingCarrierLabel: nameOf(cons.performingCarrierAddressId),
      transportMeansName: cons.transportMeansName,
      transportRef: cons.transportRef,
      imoNumber: cons.imoNumber,
    },
    members: members.map(memberViewOf),
    masterDocument: masterDocument ?? null,
    milestones,
    capacity: await loadCapacity(tx, cons, members),
    masterCosts: await loadMasterCosts(tx, cons.id),
    allocations: await listAllocations(tx, cons.id),
    canEdit: isConsolidationWritable(cons),
    canChangeMembers: canChangeMembers(cons.status),
  };
}

/** The aggregate of one consolidation, re-read inside the transaction. */
export async function readConsolidationAggregate(
  tx: DbTx,
  caller: FileCaller,
  id: string,
): Promise<ConsolidationAggregate> {
  return loadAggregate(tx, await loadConsolidationForCaller(tx, caller, id));
}

export async function getConsolidation(
  caller: FileCaller,
  id: string,
): Promise<ConsolidationAggregate> {
  return db.transaction((tx) => readConsolidationAggregate(tx, caller, id));
}

/** The caller's consolidations, newest first, filtered by type, status, number. */
export async function listConsolidations(
  caller: FileCaller,
  query: ListConsolidationsQuery,
): Promise<ConsolidationListItem[]> {
  return db.transaction(async (tx) => {
    const filters = [eq(consolidations.companyId, caller.companyId)];
    if (query.type) filters.push(eq(consolidations.type, query.type));
    if (query.status) filters.push(eq(consolidations.status, query.status));
    if (query.q) {
      filters.push(like(consolidations.consolidationNumber, `%${query.q}%`));
    }
    const rows = await tx
      .select()
      .from(consolidations)
      .where(and(...filters))
      .orderBy(desc(consolidations.createdAt), desc(consolidations.id));
    if (rows.length === 0) return [];

    const counts = await tx
      .select({ id: consolidationMembers.consolidationId, n: count() })
      .from(consolidationMembers)
      .where(
        inArray(
          consolidationMembers.consolidationId,
          rows.map((r) => r.id),
        ),
      )
      .groupBy(consolidationMembers.consolidationId);
    const countOf = new Map(counts.map((c) => [c.id, c.n]));
    const labels = await loadAddressLabels(
      tx,
      rows.flatMap((r) => [r.fromAddressId, r.toAddressId]),
    );
    return rows.map((r) => ({
      id: r.id,
      consolidationNumber: r.consolidationNumber,
      type: r.type,
      status: r.status,
      mode: r.mode,
      fromLabel: placeLabel(labels, r.fromAddressId),
      toLabel: placeLabel(labels, r.toAddressId),
      transportRef: r.transportRef,
      memberCount: countOf.get(r.id) ?? 0,
    }));
  });
}

// ==== 5. WRITE ====

export async function createConsolidation(
  caller: FileCaller,
  body: CreateConsolidationBody,
): Promise<ConsolidationView> {
  return db.transaction(async (tx) => {
    const shared = resolveSharedLeg(body.type, body, null);
    await assertLegAddresses(tx, shared);
    const parentId = body.parentConsolidationId ?? null;
    if (parentId) {
      await assertParent(tx, caller, caller.companyId, parentId, null);
    }
    const id = `cons_${randomUUID()}`;
    const consolidationNumber = await takeConsolidationNumber(
      tx,
      caller.companyId,
    );
    const [row] = await tx
      .insert(consolidations)
      .values({
        ...shared,
        id,
        companyId: caller.companyId,
        consolidationNumber,
        type: body.type,
        status: "OPEN",
        parentConsolidationId: parentId,
      })
      .returning();
    if (!row) throw new FileDomainError("NOT_FOUND", 404);
    await publishConsolidationEvent(tx, caller, "consolidation.created", row, {
      consolidationNumber,
      type: row.type,
      mode: row.mode,
    });
    return row;
  });
}

/** True when the body sends any shared-leg field or the parent. */
function sendsSharedFields(body: PatchConsolidationBody): boolean {
  return Object.entries(body).some(
    ([key, value]) => key !== "status" && value !== undefined,
  );
}

/**
 * Copies the shared leg onto every member leg, re-derives each member file's
 * primary mode and publishes `file.leg_changed` per member file.
 */
async function propagateSharedLeg(
  tx: DbTx,
  caller: FileCaller,
  consolidationId: string,
  shared: SharedLegValues,
): Promise<void> {
  const legs = await tx
    .select({ id: fileLegs.id, fileId: fileLegs.fileId })
    .from(fileLegs)
    .where(eq(fileLegs.consolidationId, consolidationId));
  if (legs.length === 0) return;
  await tx
    .update(fileLegs)
    .set({
      ...shared,
      ...(modeAllowsVesselFields(shared.mode) ? {} : { loadType: null }),
      updatedAt: new Date(),
    })
    .where(eq(fileLegs.consolidationId, consolidationId));
  const files = await tx
    .select()
    .from(shipmentFiles)
    .where(
      inArray(
        shipmentFiles.id,
        legs.map((l) => l.fileId),
      ),
    );
  for (const file of files) {
    await syncDerivedMode(tx, caller, file);
    const legIds = legs.filter((l) => l.fileId === file.id).map((l) => l.id);
    await publishFileEvent(tx, caller, "file.leg_changed", file, {
      legIds,
      consolidationId,
    });
  }
}

/**
 * Patches the shared leg (copied onto the member legs) and/or the status.
 * Shared fields need a writable consolidation; the status follows the engine.
 */
export async function patchConsolidation(
  caller: FileCaller,
  id: string,
  body: PatchConsolidationBody,
): Promise<ConsolidationAggregate> {
  return db.transaction(async (tx) => {
    let cons = await loadConsolidationForCaller(tx, caller, id);
    const changes: Record<string, unknown> = {};

    if (sendsSharedFields(body)) {
      if (!isConsolidationWritable(cons)) {
        throw new FileDomainError("CONSOLIDATION_READ_ONLY", 409);
      }
      const shared = resolveSharedLeg(cons.type, body, cons);
      await assertLegAddresses(tx, shared);
      const parentId = pick(
        body.parentConsolidationId,
        cons.parentConsolidationId,
      );
      if (parentId && parentId !== cons.parentConsolidationId) {
        await assertParent(tx, caller, cons.companyId, parentId, cons.id);
      }
      await tx
        .update(consolidations)
        .set({
          ...shared,
          parentConsolidationId: parentId,
          updatedAt: new Date(),
        })
        .where(eq(consolidations.id, cons.id));
      await propagateSharedLeg(tx, caller, cons.id, shared);
      // A mode that changes the chargeable weight moves the shares (D6).
      if (
        basisModeFor(cons.type, shared.mode) !==
        basisModeFor(cons.type, cons.mode)
      ) {
        await settleConsolidation(tx, caller, cons.id, {
          before: null,
          checkCapacity: false,
          reallocate: true,
        });
      }
      Object.assign(changes, shared, { parentConsolidationId: parentId });
    }

    if (body.status !== undefined && body.status !== cons.status) {
      const members = await memberCount(tx, cons.id);
      if (!canTransition(cons.status, body.status, members)) {
        const blockedByMembers =
          members > 0 && canTransition(cons.status, body.status, 0);
        throw new FileDomainError(
          blockedByMembers
            ? "CONSOLIDATION_HAS_MEMBERS"
            : "CONSOLIDATION_STATUS_INVALID",
          409,
        );
      }
      await tx
        .update(consolidations)
        .set({ status: body.status, updatedAt: new Date() })
        .where(eq(consolidations.id, cons.id));
      changes.status = body.status;
      changes.previousStatus = cons.status;
    }

    cons = await loadConsolidationForCaller(tx, caller, id);
    if (Object.keys(changes).length > 0) {
      await publishConsolidationEvent(
        tx,
        caller,
        "consolidation.changed",
        cons,
        { changes },
      );
    }
    return loadAggregate(tx, cons);
  });
}
