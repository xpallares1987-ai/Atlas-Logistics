/**
 * @file shipment-files.service.ts
 * @description Shipment file (expediente) service: create, read, list, patch,
 * segment overrides, links and cancel, with tenant scoping and transactional
 * outbox events (ADR 0091). Every mutation runs in one transaction that also
 * recomputes segment ownership and publishes its events.
 * @module @atlas/modules/shipment-files/service
 * @see docs/adr/0091-role-aware-door-to-door-shipment-file.md
 * @see docs/superpowers/specs/2026-12-17-shipment-file-design.md section 6.7
 * @see docs/superpowers/specs/2026-12-19-shipment-file-phase-2-design.md section 6.3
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
import {
  isProviderRole,
  assertPurchaseAllowed,
  contractsOf,
  sameContract,
  assertAddressesExist,
  loadAggregate,
  ownershipMap,
  emitOwnershipChange,
  resetServiceScopes,
} from "./shipment-files.helpers.js";
import type {
  MilestoneView,
  SegmentView,
  FileAggregate,
  PurchaseFields,
  FileListItem,
} from "./shipment-files.helpers.js";

export type {
  MilestoneView,
  SegmentView,
  FileAggregate,
  PurchaseFields,
  FileListItem,
} from "./shipment-files.helpers.js";

// ==== 3. CREATE / READ / LIST ====

/**
 * The four purchase columns for a file of the given role: the body's values on
 * a TRADER file (version "2020" whenever a rule is set), all null otherwise.
 */
function purchaseColumns(role: FileUserRole, body: PurchaseFields) {
  const rule = role === "TRADER" ? (body.purchaseIncotermRule ?? null) : null;
  return {
    purchaseIncotermRule: rule,
    purchaseIncotermVersion: rule === null ? null : "2020",
    purchaseIncotermNamedPlace:
      role === "TRADER" ? (body.purchaseIncotermNamedPlace ?? null) : null,
    purchaseNamedPlaceIsSellerPremises:
      role === "TRADER"
        ? (body.purchaseNamedPlaceIsSellerPremises ?? null)
        : null,
  };
}

/** Creates a file with its 11 segments and template milestones in one transaction. */
export async function createFile(
  caller: FileCaller,
  body: CreateFileBody,
): Promise<FileAggregate> {
  assertPurchaseAllowed(body.role, body);
  if (isProviderRole(body.role) && !body.actingFor) {
    throw new FileDomainError("ACTING_FOR_REQUIRED", 422);
  }

  return db.transaction(async (tx) => {
    await assertAddressesExist(tx, body);
    if (body.primaryShipmentId) {
      const [shipment] = await tx
        .select({ companyId: shipments.companyId })
        .from(shipments)
        .where(eq(shipments.id, body.primaryShipmentId));
      if (!shipment || shipment.companyId !== caller.companyId) {
        throw new FileDomainError("NOT_FOUND", 404);
      }
    }

    const fileId = `file_${randomUUID()}`;
    const year = new Date().getFullYear();
    for (let attempt = 0; ; attempt += 1) {
      try {
        await tx.insert(shipmentFiles).values({
          id: fileId,
          companyId: caller.companyId,
          fileNumber: await nextFileNumber(tx, caller.companyId, year),
          title: body.title ?? null,
          userRole: body.role,
          actingFor: isProviderRole(body.role)
            ? (body.actingFor ?? null)
            : null,
          primaryMode: body.primaryMode ?? "MULTIMODAL",
          incotermRule: body.incotermRule ?? null,
          incotermNamedPlace: body.incotermNamedPlace ?? null,
          namedPlaceIsSellerPremises: body.namedPlaceIsSellerPremises ?? null,
          fcaOnboardBlRequested: body.fcaOnboardBlRequested ?? false,
          ...purchaseColumns(body.role, body),
          sellerAddressId: body.sellerAddressId ?? null,
          buyerAddressId: body.buyerAddressId ?? null,
          namedPlaceAddressId: body.namedPlaceAddressId ?? null,
          originAddressId: body.originAddressId ?? null,
          destinationAddressId: body.destinationAddressId ?? null,
        });
        break;
      } catch (err) {
        // The retry is only reachable on a file-number collision (fresh UUID id).
        if (attempt < 2 && isUniqueViolation(err)) continue;
        throw err;
      }
    }

    if (body.primaryShipmentId) {
      try {
        await tx.insert(fileLinks).values({
          id: `flink_${randomUUID()}`,
          fileId,
          companyId: caller.companyId,
          linkRole: "PRIMARY_SHIPMENT",
          shipmentId: body.primaryShipmentId,
        });
      } catch (err) {
        if (isUniqueViolation(err)) {
          throw new FileDomainError("SHIPMENT_ALREADY_PRIMARY", 409);
        }
        throw err;
      }
    }

    await ensureFileSegments(fileId, tx);
    const file = await loadFileForCaller(tx, caller, fileId);
    await publishFileEvent(tx, caller, "file.created", file, {
      fileNumber: file.fileNumber,
      role: file.userRole,
      actingFor: file.actingFor,
      incotermRule: file.incotermRule,
      purchaseIncotermRule: file.purchaseIncotermRule,
      purchaseIncotermNamedPlace: file.purchaseIncotermNamedPlace,
    });
    return loadAggregate(tx, fileId, caller);
  });
}

/** Reads a file aggregate. A null `acting_for` on a provider file is tolerated. */
export async function getFile(
  caller: FileCaller,
  id: string,
): Promise<FileAggregate> {
  const file = await loadFileForCaller(db, caller, id);
  return loadAggregate(db, file.id, caller);
}

/**
 * Lists the caller's files (every company for a super admin). Runs the lazy,
 * tenant-scoped ensure first so shipments created at runtime get their file
 * (spec section 6.9, I5). The ensure stays on the caller's own company even for
 * a super admin: other tenants' runtime shipments get their file on their own
 * list, on "Open file" or at the next server start, so a read never sweeps the
 * whole database.
 */
export async function listFiles(
  caller: FileCaller,
  q: ListFilesQuery = {},
): Promise<FileListItem[]> {
  await ensureFilesForShipments({ companyId: caller.companyId });
  const conditions = [
    scopeByTenant(
      shipmentFiles.companyId,
      caller.isSuperAdmin ? undefined : caller.companyId,
    ),
  ];
  if (q.status) conditions.push(eq(shipmentFiles.opsStatus, q.status));
  if (q.role) conditions.push(eq(shipmentFiles.userRole, q.role));
  if (q.incoterm) conditions.push(eq(shipmentFiles.incotermRule, q.incoterm));
  const needle = q.q?.trim().toLowerCase();
  if (needle) {
    conditions.push(
      sql`(instr(lower(${shipmentFiles.fileNumber}), ${needle}) > 0
        or instr(lower(coalesce(${shipmentFiles.title}, '')), ${needle}) > 0
        or exists (select 1 from ${fileLinks}
          where ${fileLinks.fileId} = ${shipmentFiles.id}
          and instr(lower(coalesce(${fileLinks.shipmentId}, '')), ${needle}) > 0))`,
    );
  }
  const files = await db
    .select()
    .from(shipmentFiles)
    .where(and(...conditions))
    .orderBy(desc(shipmentFiles.createdAt), desc(shipmentFiles.id))
    .limit(q.limit ?? 50)
    .offset(q.offset ?? 0);
  if (files.length === 0) return [];

  const primaries = await db
    .select({ fileId: fileLinks.fileId, shipmentId: fileLinks.shipmentId })
    .from(fileLinks)
    .where(
      and(
        inArray(
          fileLinks.fileId,
          files.map((f) => f.id),
        ),
        eq(fileLinks.linkRole, "PRIMARY_SHIPMENT"),
      ),
    );
  const primaryByFile = new Map(primaries.map((p) => [p.fileId, p.shipmentId]));
  return files.map((f) => ({
    ...f,
    primaryShipmentId: primaryByFile.get(f.id) ?? null,
  }));
}

/**
 * Finds the file of a shipment, creating it lazily through the idempotent
 * backfill. A shipment of another company is NOT_FOUND.
 */
export async function findFileByShipment(
  caller: FileCaller,
  shipmentId: string,
): Promise<{ id: string }> {
  const [shipment] = await db
    .select({ companyId: shipments.companyId })
    .from(shipments)
    .where(eq(shipments.id, shipmentId));
  if (
    !shipment ||
    (!caller.isSuperAdmin && shipment.companyId !== caller.companyId)
  ) {
    throw new FileDomainError("NOT_FOUND", 404);
  }
  await ensureFilesForShipments({ shipmentIds: [shipmentId] });
  const [link] = await db
    .select({ fileId: fileLinks.fileId })
    .from(fileLinks)
    .where(
      and(
        eq(fileLinks.shipmentId, shipmentId),
        eq(fileLinks.linkRole, "PRIMARY_SHIPMENT"),
      ),
    );
  if (!link) throw new FileDomainError("NOT_FOUND", 404);
  return { id: link.fileId };
}

// ==== 4. PATCH FILE / SEGMENT ====

/** Patches file attributes and recomputes segment ownership in one transaction. */
export async function patchFile(
  caller: FileCaller,
  id: string,
  body: PatchFileBody,
): Promise<FileAggregate> {
  return db.transaction(async (tx) => {
    const file = await loadWritableFile(tx, caller, id);
    await assertAddressesExist(tx, body);
    // While legs exist the mode is derived from them (ADR 0092, ruling 6);
    // the workspace modal resends the unchanged value, which stays accepted.
    if (
      body.primaryMode !== undefined &&
      body.primaryMode !== file.primaryMode &&
      (await countLegs(tx, id)) > 0
    ) {
      throw new FileDomainError("PRIMARY_MODE_DERIVED", 422);
    }

    const userRole = body.role ?? file.userRole;
    assertPurchaseAllowed(userRole, body);
    const roleChanged = userRole !== file.userRole;
    let actingFor =
      body.actingFor !== undefined ? body.actingFor : file.actingFor;
    if (roleChanged && isProviderRole(userRole) && !actingFor) {
      throw new FileDomainError("ACTING_FOR_REQUIRED", 422);
    }
    if (!isProviderRole(userRole)) actingFor = null;
    const incotermRule =
      body.incotermRule !== undefined ? body.incotermRule : file.incotermRule;
    const namedPlaceIsSellerPremises =
      body.namedPlaceIsSellerPremises !== undefined
        ? body.namedPlaceIsSellerPremises
        : file.namedPlaceIsSellerPremises;

    // Purchase contract: merge the body over the stored values on a TRADER file;
    // any other resulting role stores nulls (the DB CHECK requires it).
    const purchase = purchaseColumns(userRole, {
      purchaseIncotermRule:
        body.purchaseIncotermRule !== undefined
          ? body.purchaseIncotermRule
          : file.purchaseIncotermRule,
      purchaseIncotermNamedPlace:
        body.purchaseIncotermNamedPlace !== undefined
          ? body.purchaseIncotermNamedPlace
          : file.purchaseIncotermNamedPlace,
      purchaseNamedPlaceIsSellerPremises:
        body.purchaseNamedPlaceIsSellerPremises !== undefined
          ? body.purchaseNamedPlaceIsSellerPremises
          : file.purchaseNamedPlaceIsSellerPremises,
    });

    const before = await ownershipMap(tx, id);
    const previousContracts = contractsOf(file);
    await tx
      .update(shipmentFiles)
      .set({
        ...stripUndefined({
          title: body.title,
          primaryMode: body.primaryMode,
          incotermNamedPlace: body.incotermNamedPlace,
          fcaOnboardBlRequested: body.fcaOnboardBlRequested,
          sellerAddressId: body.sellerAddressId,
          buyerAddressId: body.buyerAddressId,
          namedPlaceAddressId: body.namedPlaceAddressId,
          originAddressId: body.originAddressId,
          destinationAddressId: body.destinationAddressId,
        }),
        userRole,
        actingFor,
        incotermRule,
        namedPlaceIsSellerPremises,
        ...purchase,
        updatedAt: new Date(),
      })
      .where(eq(shipmentFiles.id, id));

    // A manual scope survives Incoterm changes; only role or principal reset it.
    if (roleChanged || actingFor !== file.actingFor) {
      await resetServiceScopes(tx, file, {
        userRole,
        actingFor,
        incotermRule,
        namedPlaceIsSellerPremises,
      });
    }
    const updated = await loadFileForCaller(tx, caller, id);
    const nextContracts = contractsOf(updated);
    const incotermsChanged =
      !sameContract(previousContracts.sale, nextContracts.sale) ||
      !sameContract(previousContracts.purchase, nextContracts.purchase);
    const needsEnsure =
      incotermsChanged ||
      roleChanged ||
      actingFor !== file.actingFor ||
      updated.primaryMode !== file.primaryMode ||
      updated.fcaOnboardBlRequested !== file.fcaOnboardBlRequested ||
      updated.namedPlaceIsSellerPremises !== file.namedPlaceIsSellerPremises ||
      updated.purchaseNamedPlaceIsSellerPremises !==
        file.purchaseNamedPlaceIsSellerPremises;
    // Recomputes the base columns and ownership, and re-ensures the template
    // milestones for the new rule, mode, FCA flag or role (additive, I3).
    // A PATCH that changes none of those inputs leaves the segments alone.
    if (needsEnsure) await ensureFileSegments(id, tx);

    if (incotermsChanged) {
      await publishFileEvent(tx, caller, "file.incoterms_changed", updated, {
        previous: previousContracts,
        next: nextContracts,
      });
    }
    await emitOwnershipChange(tx, caller, updated, before, "file_updated");
    return loadAggregate(tx, id, caller);
  });
}

function stripUndefined<T extends Record<string, unknown>>(obj: T): Partial<T> {
  return Object.fromEntries(
    Object.entries(obj).filter(([, v]) => v !== undefined),
  ) as Partial<T>;
}

/**
 * Patches a segment's service scope or arranger override. Writes only the
 * `override_*` columns (and the scope), never the base columns that
 * `ensureFileSegments` recomputes.
 */
export async function patchSegment(
  caller: FileCaller,
  id: string,
  code: SegmentCode,
  body: PatchSegmentBody,
): Promise<FileAggregate> {
  return db.transaction(async (tx) => {
    const file = await loadWritableFile(tx, caller, id);
    const [segment] = await tx
      .select()
      .from(filePhaseSegments)
      .where(
        and(
          eq(filePhaseSegments.fileId, id),
          eq(filePhaseSegments.segmentCode, code),
        ),
      );
    if (!segment) throw new FileDomainError("NOT_FOUND", 404);

    // Only providers toggle scope, and never on the commercial phases.
    if (body.inServiceScope !== undefined) {
      if (!isProviderRole(file.userRole)) {
        throw new FileDomainError("SERVICE_SCOPE_PROVIDER_ONLY", 422);
      }
      if (NON_SCOPE_SEGMENTS.includes(code)) {
        throw new FileDomainError("SEGMENT_NOT_SCOPABLE", 422);
      }
    }

    const setsOverride =
      body.overrideArranges !== undefined && body.overrideArranges !== null;
    const reason = body.overrideReason?.trim();
    if (setsOverride && !reason) {
      throw new FileDomainError("OVERRIDE_REASON_REQUIRED", 422);
    }

    const updates: Partial<typeof filePhaseSegments.$inferInsert> = {
      updatedAt: new Date(),
    };
    if (body.overrideArranges !== undefined) {
      updates.overrideArranges = body.overrideArranges;
      updates.overrideReason = setsOverride ? (reason ?? null) : null;
    }
    if (body.inServiceScope !== undefined) {
      updates.inServiceScope = body.inServiceScope;
    }

    const before = await ownershipMap(tx, id);
    await tx
      .update(filePhaseSegments)
      .set(updates)
      .where(eq(filePhaseSegments.id, segment.id));
    await ensureFileSegments(id, tx);
    await emitOwnershipChange(tx, caller, file, before, `segment_${code}`);
    return loadAggregate(tx, id, caller);
  });
}

// ==== 5. LINKS ====

/** Links an existing record. A shipment may be PRIMARY on one file only. */
export async function addLink(
  caller: FileCaller,
  id: string,
  body: AddLinkBody,
): Promise<FileAggregate> {
  return db.transaction(async (tx) => {
    const file = await loadWritableFile(tx, caller, id);
    await assertLinkTargetsOwned(tx, file, body, caller);
    const linkId = `flink_${randomUUID()}`;
    try {
      // The partial unique index idx_file_links_primary_shipment is the real guard.
      await tx.insert(fileLinks).values({
        id: linkId,
        fileId: id,
        companyId: file.companyId,
        linkRole: body.linkRole,
        shipmentId: body.shipmentId ?? null,
        purchaseOrderId: body.purchaseOrderId ?? null,
        bookingId: body.bookingId ?? null,
        airwayBillId: body.airwayBillId ?? null,
        roadConsignmentId: body.roadConsignmentId ?? null,
        customsClearanceId: body.customsClearanceId ?? null,
        commercialContractId: body.commercialContractId ?? null,
      });
    } catch (err) {
      if (body.linkRole === "PRIMARY_SHIPMENT" && isUniqueViolation(err)) {
        throw new FileDomainError("SHIPMENT_ALREADY_PRIMARY", 409);
      }
      throw err;
    }
    await publishFileEvent(tx, caller, "file.link_added", file, {
      linkId,
      linkRole: body.linkRole,
    });
    if (body.linkRole === "PRIMARY_SHIPMENT") {
      const before = await ownershipMap(tx, id);
      await ensureFileSegments(id, tx);
      await emitOwnershipChange(tx, caller, file, before, "primary_linked");
      // Consolidation shares that waited for a shipment (ADR 0092).
      await postPendingShares(tx, caller, id, body.shipmentId ?? "");
    }
    return loadAggregate(tx, id, caller);
  });
}

/**
 * Removes a link from a file. The PRIMARY_SHIPMENT link is required in Phase 1
 * (409 PRIMARY_LINK_REQUIRED): removing it would let the lazy ensure restore it
 * or create a duplicate file for the shipment (I4).
 */
export async function removeLink(
  caller: FileCaller,
  id: string,
  linkId: string,
): Promise<FileAggregate> {
  return db.transaction(async (tx) => {
    const file = await loadWritableFile(tx, caller, id);
    const [link] = await tx
      .select({ id: fileLinks.id, linkRole: fileLinks.linkRole })
      .from(fileLinks)
      .where(and(eq(fileLinks.id, linkId), eq(fileLinks.fileId, id)));
    if (!link) throw new FileDomainError("NOT_FOUND", 404);
    if (link.linkRole === "PRIMARY_SHIPMENT") {
      throw new FileDomainError("PRIMARY_LINK_REQUIRED", 409);
    }
    await tx.delete(fileLinks).where(eq(fileLinks.id, linkId));
    await publishFileEvent(tx, caller, "file.link_removed", file, {
      linkId,
      linkRole: link.linkRole,
    });
    return loadAggregate(tx, id, caller);
  });
}

// ==== 6. CANCEL ====

/**
 * Cancels a file. Refused once the derived status reached HANDED_OVER or any
 * later status in the chain.
 */
export async function cancelFile(
  caller: FileCaller,
  id: string,
): Promise<FileAggregate> {
  return db.transaction(async (tx) => {
    const file = await loadFileForCaller(tx, caller, id);
    if (file.cancelledAt) throw new FileDomainError("FILE_CANCELLED", 409);

    const milestones = await tx
      .select()
      .from(fileMilestones)
      .where(eq(fileMilestones.fileId, id));
    const derived = deriveOpsStatus(milestones, {
      cancelledAt: null,
      hasEquipment: milestones.some((m) => m.code === "EMPTY_RETURNED"),
    });
    if (
      FILE_OPS_STATUSES.indexOf(derived) >=
      FILE_OPS_STATUSES.indexOf("HANDED_OVER")
    ) {
      throw new FileDomainError("FILE_ALREADY_HANDED_OVER", 409);
    }

    const now = new Date();
    await tx
      .update(shipmentFiles)
      .set({ cancelledAt: now, updatedAt: now })
      .where(eq(shipmentFiles.id, id));
    await recomputeFileStatus(tx, caller, id);
    return loadAggregate(tx, id, caller);
  });
}
