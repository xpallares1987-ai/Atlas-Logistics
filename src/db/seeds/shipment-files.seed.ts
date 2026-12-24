/**
 * @file shipment-files.seed.ts
 * @description Deterministic canonical demo shipment file `file_demo_01`
 * (`FILE-2026-00001`): a FORWARDER acting for the BUYER on FOB, linked as
 * PRIMARY_SHIPMENT to `sh_demo_01`. Milestone actuals are written through the
 * milestone services with source SYSTEM so `opsStatus` is derived, never set.
 * Three demo legs (feeder, mother vessel, road on-carriage) make the file
 * MULTIMODAL. Two demo transport documents hang on those legs. Idempotent: a
 * second run changes nothing.
 * @module @atlas/db/seeds/shipment-files
 * @see docs/adr/0091-role-aware-door-to-door-shipment-file.md
 * @see docs/adr/0092-file-legs-documents-consolidations.md
 */
import { and, count, eq, inArray, ne, notInArray } from "drizzle-orm";
import { db } from "../index.js";
import {
  addresses,
  companies,
  fileLegs,
  shipments,
  shipmentFiles,
  fileMilestones,
  fileMilestoneEstimates,
  fileLinks,
  filePhaseSegments,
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
import {
  insertLegInTx,
  syncDerivedMode,
} from "../../modules/shipment-files/file-legs.service.js";
import {
  FileDomainError,
  type AddMilestoneBody,
  type FileCaller,
  type LegBody,
} from "../../modules/shipment-files/shipment-files.schemas.js";
import { seedDemoTransportDocuments } from "./transport-documents.seed.js";
import { DEFAULT_OPERATOR_ACTOR } from "../../scm/kernel/primitives.js";
import type { DbTx } from "../../modules/shipment-files/file-backfill.service.js";
import type { MilestoneCode } from "../../scm/engines/shipment-file.vocabulary.js";

// ==== 1. CONSTANTS ====

const COMPANY_ID = "c-1";
const SHIPMENT_ID = "sh_demo_01";
const FILE_ID = fileIdForShipment(SHIPMENT_ID); // "file_demo_01"
const FILE_NUMBER = "FILE-2026-00001";
/** Trust rank of the SYSTEM source; anything above it must never be overwritten. */
const SYSTEM_RANK = 50;

/** System caller for company c-1; never the master admin account. */
const SEED_CALLER: FileCaller = {
  userId: DEFAULT_OPERATOR_ACTOR.userId,
  companyId: COMPANY_ID,
  role: "OPERATOR",
  isSuperAdmin: false,
  isSystem: true,
};

const OPTS = { source: "SYSTEM" as const };

interface SeedActual {
  code: MilestoneCode;
  segmentCode: AddMilestoneBody["segmentCode"];
  at: Date;
}

/** Fixed actuals (UTC) so the seed is byte-stable across runs. */
export const DEMO_ACTUALS: readonly SeedActual[] = [
  {
    code: "ORDER_CONFIRMED",
    segmentCode: "COMMERCIAL_ORDER",
    at: new Date("2026-09-01T09:00:00Z"),
  },
  {
    code: "CARGO_READY",
    segmentCode: "PRODUCTION",
    at: new Date("2026-09-20T12:00:00Z"),
  },
  {
    code: "GATE_IN_FULL",
    segmentCode: "PRE_CARRIAGE",
    at: new Date("2026-09-28T08:30:00Z"),
  },
  {
    code: "EXPORT_RELEASED",
    segmentCode: "EXPORT_CLEARANCE",
    at: new Date("2026-09-29T10:00:00Z"),
  },
  {
    code: "DEPARTED",
    segmentCode: "MAIN_CARRIAGE",
    at: new Date("2026-10-02T18:00:00Z"),
  },
];
export const DEMO_ARRIVED_ESTIMATE = new Date("2026-10-25T08:00:00Z");

/** Fixed demo legs (ruling 12); `null` destination means the file's own. */
const DEMO_LEGS: ReadonlyArray<{
  id: string;
  body: Omit<LegBody, "toAddressId"> & { toAddressId: string | null };
}> = [
  {
    id: "fleg_demo_01_1",
    body: {
      segmentCode: "MAIN_CARRIAGE",
      mode: "SEA",
      fromAddressId: "addr_pol_valencia",
      toAddressId: "addr_port_bcn",
      contractingCarrierAddressId: "addr_carr_maersk",
      transportMeansName: "Feeder vessel",
    },
  },
  {
    id: "fleg_demo_01_2",
    body: {
      segmentCode: "MAIN_CARRIAGE",
      mode: "SEA",
      fromAddressId: "addr_port_bcn",
      toAddressId: "addr_pod_rotterdam",
      contractingCarrierAddressId: "addr_carr_maersk",
      transportMeansName: "Mother vessel",
    },
  },
  {
    id: "fleg_demo_01_3",
    body: {
      segmentCode: "ON_CARRIAGE",
      mode: "ROAD",
      fromAddressId: "addr_pod_rotterdam",
      toAddressId: null,
      contractingCarrierAddressId: "addr_rca_renfe_mad",
    },
  },
];

// ==== 2. PARENTS ====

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

// ==== 3. FILE ROW, LINK AND SEGMENTS (ONE TRANSACTION) ====

/** Moves another c-1 file off the canonical number so the demo can claim it. */
async function freeFileNumber(tx: DbTx): Promise<void> {
  const [clash] = await tx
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
  const next = await nextFileNumber(tx, COMPANY_ID, 2026);
  await tx
    .update(shipmentFiles)
    .set({ fileNumber: next, updatedAt: new Date() })
    .where(eq(shipmentFiles.id, clash.id));
}

/**
 * Drops file_demo_01's milestones so `ensureFileSegments` rebuilds the templates
 * for FOB / SEA_FCL. Runs only when the pre-upsert file was bound to another
 * Incoterm or mode (e.g. by the migration backfill). Refuses, with a warning,
 * when any milestone or estimate has a source ranking above SYSTEM.
 */
async function resetTemplates(tx: DbTx): Promise<void> {
  // LEG and DOCUMENT milestones belong to the legs and the documents, not to
  // the templates: keep them.
  const ms = await tx
    .select()
    .from(fileMilestones)
    .where(
      and(
        eq(fileMilestones.fileId, FILE_ID),
        notInArray(fileMilestones.scopeType, ["LEG", "DOCUMENT"]),
      ),
    );
  if (ms.length === 0) return;
  const ests = [];
  for (const m of ms) {
    ests.push(
      ...(await tx
        .select()
        .from(fileMilestoneEstimates)
        .where(eq(fileMilestoneEstimates.milestoneId, m.id))),
    );
  }
  if (
    ms.some((m) => m.sourceTrustRank > SYSTEM_RANK) ||
    ests.some((e) => e.source !== "SYSTEM")
  ) {
    console.warn(
      "[shipment-files seed] file_demo_01 is bound to another rule/mode but holds data above SYSTEM trust; templates left untouched",
    );
    return;
  }
  for (const m of ms) {
    await tx
      .delete(fileMilestoneEstimates)
      .where(eq(fileMilestoneEstimates.milestoneId, m.id));
  }
  await tx.delete(fileMilestones).where(
    inArray(
      fileMilestones.id,
      ms.map((m) => m.id),
    ),
  );
}

async function bindDemoFile(): Promise<void> {
  const binding = {
    companyId: COMPANY_ID,
    fileNumber: FILE_NUMBER,
    title: "Demo file: door-to-door FOB import",
    userRole: "FORWARDER" as const,
    actingFor: "BUYER" as const,
    primaryMode: "SEA_FCL" as const,
    incotermRule: "FOB" as const,
  };
  await db.transaction(async (tx) => {
    const [before] = await tx
      .select()
      .from(shipmentFiles)
      .where(eq(shipmentFiles.id, FILE_ID));
    // Once the file has legs its mode is derived from them (ADR 0092): the
    // derived mode is not a rebind. Templates are still built for SEA_FCL
    // (GATE_IN_FULL is an FCL template the seed cannot add by hand), then the
    // mode is re-derived below; template generation is additive, so the
    // result is the same on every run.
    const [{ n: legCount }] = await tx
      .select({ n: count() })
      .from(fileLegs)
      .where(eq(fileLegs.fileId, FILE_ID));
    const hasLegs = legCount > 0;
    const rebound =
      before !== undefined &&
      (before.incotermRule !== binding.incotermRule ||
        (!hasLegs && before.primaryMode !== binding.primaryMode));

    await freeFileNumber(tx);
    await tx
      .insert(shipmentFiles)
      .values({ id: FILE_ID, ...binding })
      .onConflictDoUpdate({
        target: shipmentFiles.id,
        set: { ...binding, updatedAt: new Date() },
      });

    // Re-point any backfill-made PRIMARY link of the demo shipment to the
    // canonical file instead of deleting the other file (it is left link-less).
    await tx
      .update(fileLinks)
      .set({ fileId: FILE_ID, companyId: COMPANY_ID })
      .where(
        and(
          eq(fileLinks.shipmentId, SHIPMENT_ID),
          eq(fileLinks.linkRole, "PRIMARY_SHIPMENT"),
        ),
      );
    const [primary] = await tx
      .select({ id: fileLinks.id })
      .from(fileLinks)
      .where(
        and(
          eq(fileLinks.fileId, FILE_ID),
          eq(fileLinks.linkRole, "PRIMARY_SHIPMENT"),
        ),
      );
    if (!primary) {
      await tx.insert(fileLinks).values({
        id: `flink_${SHIPMENT_ID}`,
        fileId: FILE_ID,
        companyId: COMPANY_ID,
        linkRole: "PRIMARY_SHIPMENT",
        shipmentId: SHIPMENT_ID,
      });
    }

    // A startup backfill may have created this file before the seed bound its role
    // (acting-for unset, so every scope resolved to false). `ensureFileSegments`
    // keeps a stored scope once `arranges` is known, so clear it to let the
    // canonical scope be recomputed from the demo binding.
    await tx
      .update(filePhaseSegments)
      .set({ arranges: null })
      .where(eq(filePhaseSegments.fileId, FILE_ID));
    if (rebound) await resetTemplates(tx);
    await ensureFileSegments(FILE_ID, tx);
    if (hasLegs) {
      const [file] = await tx
        .select()
        .from(shipmentFiles)
        .where(eq(shipmentFiles.id, FILE_ID));
      await syncDerivedMode(tx, SEED_CALLER, file);
    }
  });
}

// ==== 4. MILESTONES ====

async function findMilestone(code: MilestoneCode) {
  const [row] = await db
    .select()
    .from(fileMilestones)
    .where(
      and(
        eq(fileMilestones.fileId, FILE_ID),
        eq(fileMilestones.scopeType, "SEGMENT"),
        eq(fileMilestones.scopeRefId, ""),
        eq(fileMilestones.code, code),
        eq(fileMilestones.occurrence, 0),
      ),
    );
  return row;
}

async function writeActuals(): Promise<void> {
  for (const a of DEMO_ACTUALS) {
    let row = await findMilestone(a.code);
    if (!row) {
      // Not a template milestone for this role/rule: create it, then set the actual.
      row = (
        await addMilestone(
          SEED_CALLER,
          FILE_ID,
          { code: a.code, segmentCode: a.segmentCode },
          OPTS,
        )
      ).milestone;
    }
    // Same value already recorded (by any source): nothing to do.
    if (row.actualAt?.getTime() === a.at.getTime()) continue;
    try {
      await patchMilestone(
        SEED_CALLER,
        FILE_ID,
        row.id,
        { actualAt: a.at },
        OPTS,
      );
    } catch (err) {
      if (err instanceof FileDomainError && err.code === "LOWER_TRUST_SOURCE") {
        console.warn(
          `[shipment-files seed] ${a.code} keeps its higher-trust actual; seed value skipped`,
        );
        continue;
      }
      throw err;
    }
  }

  let arrived = await findMilestone("ARRIVED");
  if (!arrived) {
    arrived = (
      await addMilestone(
        SEED_CALLER,
        FILE_ID,
        { code: "ARRIVED", segmentCode: "MAIN_CARRIAGE" },
        OPTS,
      )
    ).milestone;
  }
  if (arrived.estimatedAt?.getTime() !== DEMO_ARRIVED_ESTIMATE.getTime()) {
    await patchMilestone(
      SEED_CALLER,
      FILE_ID,
      arrived.id,
      { estimatedAt: DEMO_ARRIVED_ESTIMATE },
      OPTS,
    );
  }
}

// ==== 5. LEGS ====

/**
 * Inserts the missing demo legs (fixed ids) and re-derives the file's mode.
 * Leaves existing legs alone. Skips, with a warning, when a parent address
 * is missing (e.g. the address seed has not run).
 */
async function seedDemoLegs(): Promise<void> {
  const needed = [
    ...new Set(
      DEMO_LEGS.flatMap((l) => [
        l.body.fromAddressId,
        l.body.toAddressId,
        l.body.contractingCarrierAddressId,
      ]).filter((id): id is string => typeof id === "string"),
    ),
  ];
  const found = await db
    .select({ id: addresses.id })
    .from(addresses)
    .where(inArray(addresses.id, needed));
  if (found.length !== needed.length) {
    const have = new Set(found.map((a) => a.id));
    console.warn(
      `[shipment-files seed] demo legs skipped; missing addresses: ${needed
        .filter((id) => !have.has(id))
        .join(", ")}`,
    );
    return;
  }

  await db.transaction(async (tx) => {
    const [file] = await tx
      .select()
      .from(shipmentFiles)
      .where(eq(shipmentFiles.id, FILE_ID));
    if (!file) return;
    const existing = new Set(
      (
        await tx
          .select({ id: fileLegs.id })
          .from(fileLegs)
          .where(eq(fileLegs.fileId, FILE_ID))
      ).map((l) => l.id),
    );
    for (const leg of DEMO_LEGS) {
      if (existing.has(leg.id)) continue;
      await insertLegInTx(
        tx,
        SEED_CALLER,
        file,
        {
          ...leg.body,
          toAddressId: leg.body.toAddressId ?? file.destinationAddressId,
        },
        { id: leg.id },
      );
    }
    await syncDerivedMode(tx, SEED_CALLER, file);
  });
}

// ==== 6. ENTRY POINT ====

/**
 * Seeds the canonical demo shipment file; safe to run repeatedly.
 *
 * @param opts.backfill - When true (the default, used by `db:seed`), finishes
 *   with the database-wide `ensureFilesForShipments()` sweep (spec section 6.9).
 *   Tests pass false: the sweep would link shipments that parallel suites are
 *   still using, and the restrict FK on `file_links` would then block their
 *   cleanup.
 */
export async function seedShipmentFiles(
  opts: { backfill?: boolean } = {},
): Promise<void> {
  console.log(
    "📁 [SHIPMENT-FILES] Seeding canonical demo file file_demo_01...",
  );
  await ensureParents();
  await bindDemoFile();
  await writeActuals();
  await seedDemoLegs();
  await seedDemoTransportDocuments();
  if (opts.backfill ?? true) await ensureFilesForShipments();
}
