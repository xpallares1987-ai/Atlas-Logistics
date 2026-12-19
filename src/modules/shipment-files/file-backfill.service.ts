/**
 * @file file-backfill.service.ts
 * @description Idempotent backfill of shipment files (expedientes) for existing
 * shipments, and the ensure step that materialises a file's 11 phase segments,
 * ownership and additive template milestones. Safe to run at startup and lazily.
 * @module @atlas/modules/shipment-files/file-backfill
 * @see docs/adr/0091-role-aware-door-to-door-shipment-file.md
 * @see docs/superpowers/specs/2026-12-19-shipment-file-phase-2-design.md section 6.3
 */
import { randomUUID } from "node:crypto";
import { and, asc, eq, inArray, like, sql } from "drizzle-orm";
import { db } from "../../db/index.js";
import { logger } from "../../config/logger.js";
import {
  companies,
  shipments,
  shipmentFiles,
  filePhaseSegments,
  fileMilestones,
  fileLinks,
} from "../../db/schema/index.js";
import type { DbOrTx } from "../../scm/kernel/outbox-bus.js";
import {
  splitForRule,
  type SegmentSplit,
} from "../../scm/engines/incoterm-segments.engine.js";
import { computeOwnership } from "../../scm/engines/file-ownership.engine.js";
import { buildTemplateMilestones } from "../../scm/engines/file-milestone-templates.js";
import {
  SEGMENT_CODES,
  type FilePrincipal,
  type SegmentCode,
  incotermFromLegacy,
  primaryModeFromServiceType,
} from "../../scm/engines/shipment-file.vocabulary.js";

// ==== 1. TYPES ====

/** Database handle or transaction, as used by the SCM kernel. */
export type DbTx = DbOrTx;

// ==== 2. PURE HELPERS ====

/** Mirrors the SQL CASE of the ADR 0091 migration backfill. */
export function fileIdForShipment(shipmentId: string): string {
  return shipmentId === "sh_demo_01" ? "file_demo_01" : `file_${shipmentId}`;
}

export function isUniqueViolation(err: unknown): boolean {
  const text =
    String((err as { message?: string; cause?: unknown })?.message) +
    String((err as { cause?: { message?: string } })?.cause?.message ?? "");
  return /UNIQUE constraint failed/i.test(text);
}

/**
 * Next dense file number for a company and year: `FILE-YYYY-NNNNN` (max + 1).
 * Must be called inside the transaction that inserts the file.
 */
export async function nextFileNumber(
  tx: DbTx,
  companyId: string,
  year: number,
): Promise<string> {
  const prefix = `FILE-${year}-`;
  const rows = await tx
    .select({ fileNumber: shipmentFiles.fileNumber })
    .from(shipmentFiles)
    .where(
      and(
        eq(shipmentFiles.companyId, companyId),
        like(shipmentFiles.fileNumber, `${prefix}%`),
      ),
    );
  let max = 0;
  for (const r of rows) {
    const n = Number.parseInt(r.fileNumber.slice(prefix.length), 10);
    if (Number.isFinite(n) && n > max) max = n;
  }
  return `${prefix}${String(max + 1).padStart(5, "0")}`;
}

// ==== 3. ENSURE SEGMENTS ====

async function ensureSegmentsIn(tx: DbTx, fileId: string): Promise<void> {
  const [file] = await tx
    .select()
    .from(shipmentFiles)
    .where(eq(shipmentFiles.id, fileId));
  if (!file) return;

  const [link] = await tx
    .select({ shipmentId: fileLinks.shipmentId })
    .from(fileLinks)
    .where(
      and(
        eq(fileLinks.fileId, fileId),
        eq(fileLinks.linkRole, "PRIMARY_SHIPMENT"),
      ),
    );
  const [shipment] = link?.shipmentId
    ? await tx.select().from(shipments).where(eq(shipments.id, link.shipmentId))
    : [];

  let rule = file.incotermRule;
  if (rule === null && shipment) {
    rule = incotermFromLegacy(shipment.incoterm);
    if (rule !== null) {
      await tx
        .update(shipmentFiles)
        .set({ incotermRule: rule, updatedAt: new Date() })
        .where(eq(shipmentFiles.id, fileId));
    }
  }

  const split = splitForRule(rule, {
    namedPlaceIsSellerPremises: file.namedPlaceIsSellerPremises,
  });
  // Purchase side (TRADER files only). A null purchase rule leaves every
  // segment's purchase arranger null, including PRODUCTION (spec 6.3).
  const purchaseByCode = new Map<SegmentCode, FilePrincipal | null>();
  if (file.userRole === "TRADER" && file.purchaseIncotermRule !== null) {
    for (const s of splitForRule(file.purchaseIncotermRule, {
      namedPlaceIsSellerPremises:
        file.purchaseNamedPlaceIsSellerPremises ?? false,
    })) {
      purchaseByCode.set(s.code, s.arranges);
    }
  }
  const existing = await tx
    .select()
    .from(filePhaseSegments)
    .where(eq(filePhaseSegments.fileId, fileId));
  const byCode = new Map(existing.map((s) => [s.segmentCode, s]));

  const ownership = computeOwnership({
    role: file.userRole,
    actingFor: file.actingFor,
    segments: split.map((s) => {
      const row = byCode.get(s.code);
      return {
        code: s.code,
        arranges: s.arranges,
        overrideArranges: row?.overrideArranges ?? null,
        purchaseArranges: purchaseByCode.get(s.code) ?? null,
        // Keep an explicit scope only once the segment's arranger was known.
        inServiceScope:
          row && row.arranges !== null ? row.inServiceScope : null,
      };
    }),
  });
  const ownershipByCode = new Map(ownership.map((o) => [o.code, o]));
  const now = new Date();

  const segmentIds = new Map<string, string>();
  for (const s of split) {
    const own = ownershipByCode.get(s.code)!;
    const row = byCode.get(s.code);
    const values = {
      arranges: s.arranges,
      pays: s.pays,
      risk: s.risk,
      purchaseArranges: purchaseByCode.get(s.code) ?? null,
      ownership: own.ownership,
      inServiceScope: own.inServiceScope,
    };
    if (row) {
      segmentIds.set(s.code, row.id);
      // Skip no-op writes so a lazy ensure leaves unchanged rows (and their
      // updatedAt) alone (I5).
      const unchanged = (Object.keys(values) as (keyof typeof values)[]).every(
        (k) => row[k] === values[k],
      );
      if (unchanged) continue;
      await tx
        .update(filePhaseSegments)
        .set({ ...values, updatedAt: now })
        .where(eq(filePhaseSegments.id, row.id));
    } else {
      const id = `fseg_${randomUUID()}`;
      segmentIds.set(s.code, id);
      await tx.insert(filePhaseSegments).values({
        id,
        fileId,
        segmentCode: s.code,
        sequence: SEGMENT_CODES.indexOf(s.code) + 1,
        ...values,
      });
    }
  }

  await ensureTemplateMilestones(tx, file, split, segmentIds, rule);
}

/** Trust rank of the SYSTEM source (template rows). */
const SYSTEM_TRUST_RANK = 50;

/**
 * Whether ensure may still reshape a template row: a SYSTEM row with no actual
 * and no higher-trust source. Rows a user or an integration has touched with
 * an actual are never moved or re-owned.
 */
function isRefreshableTemplateRow(
  row: typeof fileMilestones.$inferSelect,
): boolean {
  return (
    row.actualAt === null &&
    row.source === "SYSTEM" &&
    row.sourceTrustRank <= SYSTEM_TRUST_RANK
  );
}

/**
 * Additive, idempotent template generation. Missing template rows are
 * inserted (the unique key makes the insert a no-op when the row exists), so a
 * rule set later, a mode with equipment or a different risk point all add
 * their rows. Existing refreshable rows (see {@link isRefreshableTemplateRow})
 * get the template's current owner side and segment, which relocates an
 * unactualised DELIVERED_PER_INCOTERM to the new risk transfer point. Rows the
 * template no longer lists are kept.
 */
async function ensureTemplateMilestones(
  tx: DbTx,
  file: typeof shipmentFiles.$inferSelect,
  split: SegmentSplit[],
  segmentIds: Map<string, string>,
  rule: (typeof shipmentFiles.$inferSelect)["incotermRule"],
): Promise<void> {
  const templates = buildTemplateMilestones({
    rule,
    mode: file.primaryMode,
    split,
    fcaOnboardBlRequested: file.fcaOnboardBlRequested,
    namedPlaceIsSellerPremises: file.namedPlaceIsSellerPremises,
  });
  const existing = await tx
    .select()
    .from(fileMilestones)
    .where(
      and(
        eq(fileMilestones.fileId, file.id),
        eq(fileMilestones.scopeType, "SEGMENT"),
        eq(fileMilestones.scopeRefId, ""),
        eq(fileMilestones.occurrence, 0),
      ),
    );
  const byCode = new Map(existing.map((m) => [m.code, m]));
  const now = new Date();

  for (const m of templates) {
    const segmentId = segmentIds.get(m.segmentCode) ?? null;
    const row = byCode.get(m.code);
    if (!row) {
      await tx
        .insert(fileMilestones)
        .values({
          id: `fms_${randomUUID()}`,
          fileId: file.id,
          segmentId,
          scopeType: "SEGMENT",
          scopeRefId: "",
          code: m.code,
          occurrence: m.occurrence,
          ownerSide: m.ownerSide,
          isDeadline: m.isDeadline,
          plannedAt: m.plannedAt,
          source: "SYSTEM",
          sourceTrustRank: SYSTEM_TRUST_RANK,
        })
        .onConflictDoNothing();
      continue;
    }
    if (!isRefreshableTemplateRow(row)) continue;
    const changes = {
      ...(row.ownerSide !== m.ownerSide ? { ownerSide: m.ownerSide } : {}),
      ...(row.segmentId !== segmentId ? { segmentId } : {}),
    };
    if (Object.keys(changes).length === 0) continue;
    await tx
      .update(fileMilestones)
      .set({ ...changes, updatedAt: now })
      .where(eq(fileMilestones.id, row.id));
  }
}

/**
 * Inserts any missing segments, fills `incoterm_rule` from the legacy shipment
 * text while it is null, recomputes ownership, and ensures the template
 * milestones additively (missing rows are added; unactualised SYSTEM rows are
 * re-owned and relocated). A null `acting_for` is valid.
 */
export async function ensureFileSegments(
  fileId: string,
  tx?: DbTx,
): Promise<void> {
  if (tx) return ensureSegmentsIn(tx, fileId);
  await db.transaction((t) => ensureSegmentsIn(t, fileId));
}

// ==== 4. ENSURE FILES ====

async function createFileFor(
  tx: DbTx,
  s: typeof shipments.$inferSelect,
): Promise<boolean> {
  // A shipment that already has a PRIMARY link keeps its file, whatever its id.
  const [primary] = await tx
    .select({ fileId: fileLinks.fileId })
    .from(fileLinks)
    .where(
      and(
        eq(fileLinks.shipmentId, s.id),
        eq(fileLinks.linkRole, "PRIMARY_SHIPMENT"),
      ),
    );
  if (primary) {
    await ensureSegmentsIn(tx, primary.fileId);
    return false;
  }

  const fileId = fileIdForShipment(s.id);
  const [existing] = await tx
    .select({ id: shipmentFiles.id })
    .from(shipmentFiles)
    .where(eq(shipmentFiles.id, fileId));
  let created = false;
  if (!existing) {
    const [company] = await tx
      .select({ role: companies.defaultFileRole })
      .from(companies)
      .where(eq(companies.id, s.companyId));
    // A backfilled file has no purchase Incoterm to work with, so a TRADER
    // company default still falls back to FORWARDER (spec 6.3).
    const role =
      company?.role && company.role !== "TRADER" ? company.role : "FORWARDER";
    const year = (s.createdAt ?? new Date()).getFullYear();
    await tx.insert(shipmentFiles).values({
      id: fileId,
      companyId: s.companyId,
      fileNumber: await nextFileNumber(tx, s.companyId, year),
      userRole: role,
      actingFor: null,
      primaryMode: primaryModeFromServiceType(s.serviceType),
      incotermRule: incotermFromLegacy(s.incoterm),
    });
    created = true;
  }
  await tx.insert(fileLinks).values({
    id: `flink_${s.id}`,
    fileId,
    companyId: s.companyId,
    linkRole: "PRIMARY_SHIPMENT",
    shipmentId: s.id,
  });
  await ensureSegmentsIn(tx, fileId);
  return created;
}

/**
 * Creates a file plus a PRIMARY_SHIPMENT link for every shipment that has none,
 * then ensures segments for each. A failing shipment is logged and counted in
 * `failed`; the rest continue. One transaction per shipment; a file-number
 * collision is retried once. Idempotent.
 *
 * Without `shipmentIds` the sweep is cheap (I5): it only visits shipments with
 * no materialised primary file, that is no PRIMARY_SHIPMENT link, or a link to
 * a file that has no segments yet (files inserted by the ADR 0091 migration
 * backfill). With `shipmentIds` every listed shipment is visited, so its file is
 * re-ensured.
 */
export async function ensureFilesForShipments(
  opts: { companyId?: string; shipmentIds?: string[] } = {},
): Promise<{ created: number; failed: number }> {
  const conditions = [];
  if (opts.companyId) conditions.push(eq(shipments.companyId, opts.companyId));
  if (opts.shipmentIds) {
    if (opts.shipmentIds.length === 0) return { created: 0, failed: 0 };
    conditions.push(inArray(shipments.id, opts.shipmentIds));
  } else {
    conditions.push(
      sql`not exists (select 1 from ${fileLinks}
        where ${fileLinks.shipmentId} = ${shipments.id}
        and ${fileLinks.linkRole} = 'PRIMARY_SHIPMENT'
        and exists (select 1 from ${filePhaseSegments}
          where ${filePhaseSegments.fileId} = ${fileLinks.fileId}))`,
    );
  }
  const rows = await db
    .select()
    .from(shipments)
    .where(conditions.length ? and(...conditions) : undefined)
    .orderBy(asc(shipments.createdAt), asc(shipments.id));

  let created = 0;
  let failed = 0;
  for (const s of rows) {
    let attempt = 0;
    for (;;) {
      try {
        if (await db.transaction((tx) => createFileFor(tx, s))) created += 1;
        break;
      } catch (err) {
        if (attempt === 0 && isUniqueViolation(err)) {
          attempt += 1;
          continue;
        }
        failed += 1;
        logger.error(
          { err, shipmentId: s.id },
          "shipment file backfill failed for shipment",
        );
        break;
      }
    }
  }
  return { created, failed };
}
