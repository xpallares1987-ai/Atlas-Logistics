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

function isProviderRole(role: FileUserRole): boolean {
  return role !== "SELLER" && role !== "BUYER" && role !== "TRADER";
}

/** The purchase-contract fields a create or patch body may carry. */
interface PurchaseFields {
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
function assertPurchaseAllowed(role: FileUserRole, body: PurchaseFields): void {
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

function contractsOf(file: FileRow): {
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

function sameContract(a: IncotermContract, b: IncotermContract): boolean {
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
async function assertAddressesExist(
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

async function loadAggregate(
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

async function ownershipMap(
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
async function emitOwnershipChange(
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
async function resetServiceScopes(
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
