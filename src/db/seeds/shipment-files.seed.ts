/**
 * @file shipment-files.seed.ts
 * @description Deterministic canonical demo shipment file `file_demo_01`
 * (`FILE-2026-00001`): a FORWARDER acting for the BUYER on FOB, linked as
 * PRIMARY_SHIPMENT to `sh_demo_01`. Milestone actuals are written through the
 * milestone services with source SYSTEM so `opsStatus` is derived, never set.
 * Idempotent: a second run changes nothing.
 * @module @atlas/db/seeds/shipment-files
 * @see docs/adr/0091-role-aware-door-to-door-shipment-file.md
 */
import { and, eq, ne } from "drizzle-orm";
import { db } from "../index.js";
import {
  companies,
  shipments,
  shipmentFiles,
  filePhaseSegments,
  fileMilestones,
  fileMilestoneEstimates,
  fileLinks,
} from "../schema/index.js";
import {
  ensureFileSegments,
  ensureFilesForShipments,
  fileIdForShipment,
  nextFileNumber,
} from "../../modules/shipment-files/file-backfill.service.js";
import {
  addMilestone,
  patchMilestone,
} from "../../modules/shipment-files/file-milestones.service.js";
import type { FileCaller } from "../../modules/shipment-files/shipment-files.schemas.js";

// ==== 1. CONSTANTS ====

const COMPANY_ID = "c-1";
const SHIPMENT_ID = "sh_demo_01";
const FILE_ID = fileIdForShipment(SHIPMENT_ID); // "file_demo_01"
const FILE_NUMBER = "FILE-2026-00001";

/** System caller for company c-1; never the master admin account. */
const SEED_CALLER: FileCaller = {
  userId: "usr_ops_coordinator_01",
  companyId: COMPANY_ID,
  role: "OPERATOR",
  isSuperAdmin: false,
};

/** Fixed actuals (UTC) so the seed is byte-stable across runs. */
const ACTUALS: ReadonlyArray<{
  code: string;
  segmentCode: string;
  ownerSide: "SELLER" | "BUYER" | "CARRIER" | "AUTHORITY";
  at: Date;
}> = [
  {
    code: "ORDER_CONFIRMED",
    segmentCode: "COMMERCIAL_ORDER",
    ownerSide: "SELLER",
    at: new Date("2026-09-01T09:00:00Z"),
  },
  {
    code: "CARGO_READY",
    segmentCode: "PRODUCTION",
    ownerSide: "SELLER",
    at: new Date("2026-09-20T12:00:00Z"),
  },
  {
    code: "GATE_IN_FULL",
    segmentCode: "PRE_CARRIAGE",
    ownerSide: "SELLER",
    at: new Date("2026-09-28T08:30:00Z"),
  },
  {
    code: "EXPORT_RELEASED",
    segmentCode: "EXPORT_CLEARANCE",
    ownerSide: "SELLER",
    at: new Date("2026-09-29T10:00:00Z"),
  },
  {
    code: "DEPARTED",
    segmentCode: "MAIN_CARRIAGE",
    ownerSide: "CARRIER",
    at: new Date("2026-10-02T18:00:00Z"),
  },
];
const ARRIVED_ESTIMATE = new Date("2026-10-25T08:00:00Z");

// ==== 2. PARENTS AND FILE ROW ====

async function ensureParents(): Promise<void> {
  await db
    .insert(companies)
    .values({ id: COMPANY_ID, name: "Atlas Demo Company" })
    .onConflictDoNothing();
  await db
    .insert(shipments)
    .values({
      id: SHIPMENT_ID,
      status: "IN_TRANSIT",
      incoterm: "FOB",
      serviceType: "FCL",
      trackingNumber: "BK-2026-67116",
      companyId: COMPANY_ID,
    })
    .onConflictDoNothing();
}

/**
 * Removes a backfill-made duplicate file that holds the PRIMARY link of the
 * demo shipment under another id, so `file_demo_01` can own it.
 */
async function removeDuplicatePrimaryFile(): Promise<void> {
  const dups = await db
    .select({ fileId: fileLinks.fileId })
    .from(fileLinks)
    .where(
      and(
        eq(fileLinks.shipmentId, SHIPMENT_ID),
        eq(fileLinks.linkRole, "PRIMARY_SHIPMENT"),
        ne(fileLinks.fileId, FILE_ID),
      ),
    );
  for (const { fileId } of dups) {
    console.warn(
      `[shipment-files seed] removing duplicate demo file ${fileId}`,
    );
    const ms = await db
      .select({ id: fileMilestones.id })
      .from(fileMilestones)
      .where(eq(fileMilestones.fileId, fileId));
    for (const m of ms) {
      await db
        .delete(fileMilestoneEstimates)
        .where(eq(fileMilestoneEstimates.milestoneId, m.id));
    }
    await db.delete(fileMilestones).where(eq(fileMilestones.fileId, fileId));
    await db.delete(fileLinks).where(eq(fileLinks.fileId, fileId));
    await db
      .delete(filePhaseSegments)
      .where(eq(filePhaseSegments.fileId, fileId));
    await db.delete(shipmentFiles).where(eq(shipmentFiles.id, fileId));
  }
}

/** Moves another c-1 file off the canonical number so the demo can claim it. */
async function freeFileNumber(): Promise<void> {
  const [clash] = await db
    .select({ id: shipmentFiles.id })
    .from(shipmentFiles)
    .where(
      and(
        eq(shipmentFiles.companyId, COMPANY_ID),
        eq(shipmentFiles.fileNumber, FILE_NUMBER),
        ne(shipmentFiles.id, FILE_ID),
      ),
    );
  if (!clash) return;
  const next = await db.transaction((tx) =>
    nextFileNumber(tx, COMPANY_ID, 2026),
  );
  await db
    .update(shipmentFiles)
    .set({ fileNumber: next, updatedAt: new Date() })
    .where(eq(shipmentFiles.id, clash.id));
}

/**
 * A file created earlier by the migration backfill carries template milestones
 * for the legacy (random) Incoterm/mode, e.g. no equipment milestones for LCL.
 * When the GATE_IN_FULL template is missing and every milestone is SYSTEM-sourced
 * (no user data), drop them all so `ensureFileSegments` rebuilds the templates
 * for the canonical rule and mode and the seed rewrites the actuals. A file with
 * any MANUAL/other-source milestone is never touched.
 */
async function resetStaleTemplates(): Promise<void> {
  const ms = await db
    .select()
    .from(fileMilestones)
    .where(eq(fileMilestones.fileId, FILE_ID));
  if (ms.length === 0) return;
  // Stale means the equipment-only template (FCL gate-in) is missing.
  if (ms.some((m) => m.code === "GATE_IN_FULL")) return;
  if (ms.some((m) => m.source !== "SYSTEM")) return;
  for (const m of ms) {
    await db
      .delete(fileMilestoneEstimates)
      .where(eq(fileMilestoneEstimates.milestoneId, m.id));
  }
  await db.delete(fileMilestones).where(eq(fileMilestones.fileId, FILE_ID));
}

async function upsertDemoFile(): Promise<void> {
  const binding = {
    companyId: COMPANY_ID,
    fileNumber: FILE_NUMBER,
    title: "Demo file: door-to-door FOB import",
    userRole: "FORWARDER" as const,
    actingFor: "BUYER" as const,
    primaryMode: "SEA_FCL" as const,
    incotermRule: "FOB" as const,
  };
  await db
    .insert(shipmentFiles)
    .values({ id: FILE_ID, ...binding })
    .onConflictDoUpdate({
      target: shipmentFiles.id,
      set: { ...binding, updatedAt: new Date() },
    });
  await db
    .insert(fileLinks)
    .values({
      id: `flink_${SHIPMENT_ID}`,
      fileId: FILE_ID,
      companyId: COMPANY_ID,
      linkRole: "PRIMARY_SHIPMENT",
      shipmentId: SHIPMENT_ID,
    })
    .onConflictDoUpdate({
      target: fileLinks.id,
      set: {
        fileId: FILE_ID,
        companyId: COMPANY_ID,
        linkRole: "PRIMARY_SHIPMENT",
        shipmentId: SHIPMENT_ID,
      },
    });
}

// ==== 3. MILESTONES ====

async function findMilestone(code: string) {
  const [row] = await db
    .select()
    .from(fileMilestones)
    .where(
      and(
        eq(fileMilestones.fileId, FILE_ID),
        eq(fileMilestones.scopeType, "SEGMENT"),
        eq(fileMilestones.scopeRefId, ""),
        eq(
          fileMilestones.code,
          code as (typeof fileMilestones.$inferSelect)["code"],
        ),
        eq(fileMilestones.occurrence, 0),
      ),
    );
  return row;
}

async function writeActuals(): Promise<void> {
  const opts = { source: "SYSTEM" as const };
  for (const a of ACTUALS) {
    let row = await findMilestone(a.code);
    if (!row) {
      // Not a template milestone for this role/rule: create it, then set the actual.
      const created = await addMilestone(
        SEED_CALLER,
        FILE_ID,
        {
          code: a.code,
          segmentCode: a.segmentCode,
          ownerSide: a.ownerSide,
        } as never,
        opts,
      );
      row = created.milestone;
    }
    if (row.actualAt?.getTime() === a.at.getTime() && row.source === "SYSTEM")
      continue;
    await patchMilestone(
      SEED_CALLER,
      FILE_ID,
      row.id,
      { actualAt: a.at },
      opts,
    );
  }

  let arrived = await findMilestone("ARRIVED");
  if (!arrived) {
    const created = await addMilestone(
      SEED_CALLER,
      FILE_ID,
      {
        code: "ARRIVED",
        segmentCode: "MAIN_CARRIAGE",
        ownerSide: "CARRIER",
      } as never,
      opts,
    );
    arrived = created.milestone;
  }
  if (arrived.estimatedAt?.getTime() !== ARRIVED_ESTIMATE.getTime()) {
    await patchMilestone(
      SEED_CALLER,
      FILE_ID,
      arrived.id,
      { estimatedAt: ARRIVED_ESTIMATE },
      opts,
    );
  }
}

// ==== 4. ENTRY POINT ====

/** Seeds the canonical demo shipment file; safe to run repeatedly. */
export async function seedShipmentFiles(): Promise<void> {
  console.log(
    "📁 [SHIPMENT-FILES] Seeding canonical demo file file_demo_01...",
  );
  await ensureParents();
  await removeDuplicatePrimaryFile();
  await freeFileNumber();
  await resetStaleTemplates();
  await upsertDemoFile();
  await ensureFileSegments(FILE_ID);
  await writeActuals();
  await ensureFilesForShipments();
}
