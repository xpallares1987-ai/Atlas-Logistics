/**
 * @file transport-documents.seed.ts
 * @description Demo transport documents of `file_demo_01`: a registered ocean
 * MBL over the SEA legs and an HBL draft door to door, both with fixed ids.
 * Nothing is issued, so no PDF is written and no series number is consumed.
 * Idempotent: an existing document id is skipped.
 * @module @atlas/db/seeds/transport-documents
 * @see docs/adr/0092-file-legs-documents-consolidations.md
 */
import { and, asc, eq, inArray } from "drizzle-orm";
import { db } from "../index.js";
import {
  addresses,
  fileLegs,
  fileMilestones,
  shipmentFiles,
  transportDocuments,
} from "../schema/index.js";
import { fileIdForShipment } from "../../modules/shipment-files/file-backfill.service.js";
import { createDocument } from "../../modules/shipment-files/transport-documents.service.js";
import type {
  CreateDocumentBody,
  FileCaller,
} from "../../modules/shipment-files/shipment-files.schemas.js";
import { DEFAULT_OPERATOR_ACTOR } from "../../scm/kernel/primitives.js";

// ==== 1. CONSTANTS ====

const FILE_ID = fileIdForShipment("sh_demo_01"); // "file_demo_01"
const MBL_ID = "tdoc_demo_01_mbl";
const HBL_ID = "tdoc_demo_01_hbl";
/** Issue date of the MBL while its first SEA leg has no planned departure. */
const FIXED_ISSUED_AT = new Date("2026-10-02T18:00:00Z");
/** Parties of the HBL draft while the demo file names no seller or buyer. */
const DEMO_SHIPPER_ID = "addr_cust_valencia_citrus";
const DEMO_CONSIGNEE_ID = "addr_cust_bavarian";

/** System caller for company c-1; never the master admin account. */
const SEED_CALLER: FileCaller = {
  userId: DEFAULT_OPERATOR_ACTOR.userId,
  companyId: "c-1",
  role: "OPERATOR",
  isSuperAdmin: false,
  isSystem: true,
};

// ==== 2. HELPERS ====

/** The planned departure of a leg, from its DEPARTED milestone. */
async function plannedDeparture(legId: string): Promise<Date | null> {
  const [row] = await db
    .select({ plannedAt: fileMilestones.plannedAt })
    .from(fileMilestones)
    .where(
      and(
        eq(fileMilestones.fileId, FILE_ID),
        eq(fileMilestones.scopeType, "LEG"),
        eq(fileMilestones.scopeRefId, legId),
        eq(fileMilestones.code, "DEPARTED"),
      ),
    );
  return row?.plannedAt ?? null;
}

async function createOnce(id: string, body: CreateDocumentBody): Promise<void> {
  const [existing] = await db
    .select({ id: transportDocuments.id })
    .from(transportDocuments)
    .where(eq(transportDocuments.id, id));
  if (existing) return;
  await createDocument(SEED_CALLER, FILE_ID, body, { id });
}

// ==== 3. ENTRY POINT ====

/**
 * Seeds the two demo documents; safe to run repeatedly. Skips, with a warning,
 * when the demo file has no SEA leg or a demo party address is missing (the
 * address seed has not run).
 */
export async function seedDemoTransportDocuments(): Promise<void> {
  const legs = await db
    .select({ id: fileLegs.id, mode: fileLegs.mode })
    .from(fileLegs)
    .where(eq(fileLegs.fileId, FILE_ID))
    .orderBy(asc(fileLegs.sequence));
  const sea = legs.filter((l) => l.mode === "SEA");
  const [file] = await db
    .select({
      sellerId: shipmentFiles.sellerAddressId,
      buyerId: shipmentFiles.buyerAddressId,
    })
    .from(shipmentFiles)
    .where(eq(shipmentFiles.id, FILE_ID));
  const shipperId = file?.sellerId ?? DEMO_SHIPPER_ID;
  const consigneeId = file?.buyerId ?? DEMO_CONSIGNEE_ID;
  const found = await db
    .select({ id: addresses.id })
    .from(addresses)
    .where(inArray(addresses.id, [shipperId, consigneeId]));
  if (
    sea.length === 0 ||
    found.length !== new Set([shipperId, consigneeId]).size
  ) {
    console.warn(
      "[shipment-files seed] demo transport documents skipped; missing SEA legs or party addresses",
    );
    return;
  }

  await createOnce(MBL_ID, {
    level: "MASTER",
    documentType: "MBL",
    issuedByAtlas: false,
    number: "DEMO-MBL-0001",
    releaseType: "ORIGINAL",
    fromLegId: sea[0].id,
    toLegId: sea[sea.length - 1].id,
    issuedAt: (await plannedDeparture(sea[0].id)) ?? FIXED_ISSUED_AT,
  });
  await createOnce(HBL_ID, {
    level: "HOUSE",
    documentType: "HBL",
    issuedByAtlas: true,
    releaseType: "ORIGINAL",
    fromLegId: legs[0].id,
    toLegId: legs[legs.length - 1].id,
    shipperAddressId: shipperId,
    consigneeAddressId: consigneeId,
    goodsDescription: "Fresh citrus fruit",
    packages: 40,
    grossWeightKg: 28450,
  });
}
