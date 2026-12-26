/**
 * @file file-shipment-cascade.test.ts
 * @description Deleting a shipment cascades to its shipment file (ADR 0091
 * phase 1.1): the file whose PRIMARY_SHIPMENT link targets the shipment is
 * deleted with its segments and milestones, and a HOUSE_SHIPMENT link on
 * another file is detached while that file survives. Uses `test_*` ids only
 * and removes exactly what it created.
 * @module @atlas/modules/shipment-files/cascade.test
 * @see docs/adr/0091-role-aware-door-to-door-shipment-file.md
 */
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";

vi.mock("../../middleware/auth.js", () => ({
  authMiddleware: vi.fn(async (req: { user?: unknown }) => {
    req.user = { id: "test-admin", role: "ADMIN", companyId: "c-1" };
  }),
  requireRole: vi.fn(() => async () => {}),
}));

import { and, eq, inArray } from "drizzle-orm";
import app from "../../app.js";
import { db } from "../../db/index.js";
import {
  deleteTestConsolidations,
  deleteTestShipmentFiles,
} from "../../../tests/helpers/shipment-file-cleanup.js";
import {
  addresses,
  consolidationMembers,
  consolidations,
  shipments,
  shipmentFiles,
  fileLinks,
  filePhaseSegments,
  fileMilestones,
  transportDocuments,
} from "../../db/schema/index.js";
import { scmOutboxMessages } from "../../db/schema/scm_foundation.js";
import { DEFAULT_OPERATOR_ACTOR } from "../../scm/kernel/primitives.js";
import { deleteFilesForShipment } from "./file-shipment-cascade.service.js";
import { FileDomainError } from "./shipment-files.schemas.js";

// ==== 1. FIXTURES ====

const stamp = Date.now();
const primaryShipmentId = `test_cascade_sh_${stamp}`;
const houseShipmentId = `test_cascade_house_${stamp}`;
const createdShipmentIds = [primaryShipmentId, houseShipmentId];
const createdFileIds: string[] = [];

async function insertShipment(id: string): Promise<void> {
  await db.insert(shipments).values({
    id,
    companyId: "c-1",
    trackingNumber: `TRK-${id}`,
    status: "BOOKED",
    origin: "ESVLC",
    destination: "NLRTM",
  });
}

async function fileIdForShipment(shipmentId: string): Promise<string> {
  const res = await app.inject({
    method: "GET",
    url: `/api/files/by-shipment/${shipmentId}`,
  });
  expect(res.statusCode).toBe(200);
  const id = res.json().id as string;
  createdFileIds.push(id);
  return id;
}

afterAll(async () => {
  await app.close();
});

// ==== 2. TESTS ====

describe("Shipment delete cascades to its shipment file", () => {
  beforeAll(async () => {
    await app.ready();
    await insertShipment(primaryShipmentId);
    await insertShipment(houseShipmentId);
  }, 60_000);

  afterAll(async () => {
    await deleteTestShipmentFiles(createdFileIds);
    await db.delete(shipments).where(inArray(shipments.id, createdShipmentIds));
  });

  it("deletes the primary file and detaches a house link on another file", async () => {
    const primaryFileId = await fileIdForShipment(primaryShipmentId);
    const otherFileId = await fileIdForShipment(houseShipmentId);

    const link = await app.inject({
      method: "POST",
      url: `/api/files/${otherFileId}/links`,
      payload: { linkRole: "HOUSE_SHIPMENT", shipmentId: primaryShipmentId },
    });
    expect(link.statusCode).toBe(201);

    const res = await app.inject({
      method: "DELETE",
      url: `/api/shipments/${primaryShipmentId}`,
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ success: true });

    const [shipment] = await db
      .select({ id: shipments.id })
      .from(shipments)
      .where(eq(shipments.id, primaryShipmentId));
    expect(shipment).toBeUndefined();

    const files = await db
      .select({ id: shipmentFiles.id })
      .from(shipmentFiles)
      .where(inArray(shipmentFiles.id, [primaryFileId, otherFileId]));
    expect(files.map((f) => f.id)).toEqual([otherFileId]);

    const segments = await db
      .select({ id: filePhaseSegments.id })
      .from(filePhaseSegments)
      .where(eq(filePhaseSegments.fileId, primaryFileId));
    expect(segments).toHaveLength(0);

    const milestones = await db
      .select({ id: fileMilestones.id })
      .from(fileMilestones)
      .where(eq(fileMilestones.fileId, primaryFileId));
    expect(milestones).toHaveLength(0);

    const danglingLinks = await db
      .select({ id: fileLinks.id })
      .from(fileLinks)
      .where(eq(fileLinks.shipmentId, primaryShipmentId));
    expect(danglingLinks).toHaveLength(0);

    const otherLinks = await db
      .select({ linkRole: fileLinks.linkRole })
      .from(fileLinks)
      .where(eq(fileLinks.fileId, otherFileId));
    expect(otherLinks.map((l) => l.linkRole)).toEqual(["PRIMARY_SHIPMENT"]);
  });

  it("still returns 404 for an unknown shipment", async () => {
    const res = await app.inject({
      method: "DELETE",
      url: "/api/shipments/test_cascade_missing",
    });
    expect(res.statusCode).toBe(404);
  });

  it("rejects an id with dots or encoded characters with 400", async () => {
    for (const bad of ["sh_demo_01.json", "sh%2e%2e"]) {
      const res = await app.inject({
        method: "DELETE",
        url: `/api/shipments/${bad}`,
      });
      expect(res.statusCode).toBe(400);
    }
  });
});

// ==== 3. GUARD: ISSUED DOCUMENTS AND CLOSED CONSOLIDATIONS ====

describe("Shipment delete guard (ADR 0092, delivery 4)", () => {
  const OCA_ID = `test_cascade_oca_${stamp}`;
  const guardShipmentIds: string[] = [];
  const guardFileIds: string[] = [];
  const guardConsolidationIds: string[] = [];
  let seq = 0;

  /** A new shipment and its primary file. */
  async function shipmentWithFile(): Promise<{
    shipmentId: string;
    fileId: string;
  }> {
    const shipmentId = `test_cascade_guard_${stamp}_${seq++}`;
    guardShipmentIds.push(shipmentId);
    await insertShipment(shipmentId);
    const res = await app.inject({
      method: "GET",
      url: `/api/files/by-shipment/${shipmentId}`,
    });
    expect(res.statusCode).toBe(200);
    const fileId = res.json().id as string;
    guardFileIds.push(fileId);
    // A forwarder buying EXW owns the main carriage, so the file may join.
    const patched = await app.inject({
      method: "PATCH",
      url: `/api/files/${fileId}`,
      payload: { role: "FORWARDER", actingFor: "BUYER", incotermRule: "EXW" },
    });
    expect(patched.statusCode).toBe(200);
    return { shipmentId, fileId };
  }

  /** A consolidation the file joins, then moved to `status` when given. */
  async function consolidate(
    fileId: string,
    status?: "CLOSED",
  ): Promise<string> {
    const created = await app.inject({
      method: "POST",
      url: "/api/consolidations",
      payload: {
        type: "LCL_CONSOLE",
        mode: "SEA",
        contractingCarrierAddressId: OCA_ID,
        transportRef: "VOY-CASCADE",
      },
    });
    expect(created.statusCode).toBe(201);
    const id = created.json().id as string;
    guardConsolidationIds.push(id);
    const joined = await app.inject({
      method: "POST",
      url: `/api/consolidations/${id}/members`,
      payload: {
        fileId,
        cargo: { grossWeightKg: 500, volumeCbm: 1.5, packages: 2 },
      },
    });
    expect(joined.statusCode).toBe(201);
    if (status) {
      const patched = await app.inject({
        method: "PATCH",
        url: `/api/consolidations/${id}`,
        payload: { status },
      });
      expect(patched.statusCode).toBe(200);
    }
    return id;
  }

  async function cascade(shipmentId: string) {
    return db.transaction((tx) =>
      deleteFilesForShipment(tx, shipmentId, DEFAULT_OPERATOR_ACTOR),
    );
  }

  async function membersOf(consolidationId: string) {
    return db
      .select({ id: consolidationMembers.id })
      .from(consolidationMembers)
      .where(eq(consolidationMembers.consolidationId, consolidationId));
  }

  async function fileExists(fileId: string): Promise<boolean> {
    const [row] = await db
      .select({ id: shipmentFiles.id })
      .from(shipmentFiles)
      .where(eq(shipmentFiles.id, fileId));
    return Boolean(row);
  }

  beforeAll(async () => {
    await app.ready();
    await db.insert(addresses).values({
      id: OCA_ID,
      companyId: "c-1",
      addressType: "OCA",
      companyName: "Test Cascade Ocean Carrier",
      street1: "Test Street 1",
      zipCode: "00000",
      city: "Test City",
      country: "ES",
    });
  }, 60_000);

  afterAll(async () => {
    await deleteTestConsolidations(guardConsolidationIds);
    await deleteTestShipmentFiles(guardFileIds);
    await db.delete(shipments).where(inArray(shipments.id, guardShipmentIds));
    await db.delete(addresses).where(eq(addresses.id, OCA_ID));
  });

  it("leaves an OPEN consolidation and deletes the file", async () => {
    const { shipmentId, fileId } = await shipmentWithFile();
    const consolidationId = await consolidate(fileId);

    const result = await cascade(shipmentId);
    expect(result.deletedFileIds).toEqual([fileId]);
    expect(await fileExists(fileId)).toBe(false);

    const [cons] = await db
      .select({ id: consolidations.id })
      .from(consolidations)
      .where(eq(consolidations.id, consolidationId));
    expect(cons?.id).toBe(consolidationId);
    expect(await membersOf(consolidationId)).toHaveLength(0);
    // The member left through the domain, not only through the FK cascade.
    const left = await db
      .select({ id: scmOutboxMessages.eventId })
      .from(scmOutboxMessages)
      .where(
        and(
          eq(scmOutboxMessages.aggregateId, consolidationId),
          eq(scmOutboxMessages.eventType, "consolidation.member_left"),
        ),
      );
    expect(left).toHaveLength(1);
  });

  it("refuses a file in a CLOSED consolidation and keeps everything", async () => {
    const { shipmentId, fileId } = await shipmentWithFile();
    const consolidationId = await consolidate(fileId, "CLOSED");

    await expect(cascade(shipmentId)).rejects.toMatchObject({
      code: "FILE_HAS_ISSUED_DOCUMENTS",
      status: 409,
    });
    await expect(cascade(shipmentId)).rejects.toBeInstanceOf(FileDomainError);
    expect(await fileExists(fileId)).toBe(true);
    expect(await membersOf(consolidationId)).toHaveLength(1);
  });

  it("refuses a file with an ISSUED house bill of lading", async () => {
    const { shipmentId, fileId } = await shipmentWithFile();
    await db.insert(transportDocuments).values({
      id: `test_cascade_hbl_${stamp}`,
      companyId: "c-1",
      fileId,
      level: "HOUSE",
      documentType: "HBL",
      number: `TEST-HBL-${stamp}`,
      status: "ISSUED",
      issuedByAtlas: true,
      issuedAt: new Date(),
    });

    await expect(cascade(shipmentId)).rejects.toMatchObject({
      code: "FILE_HAS_ISSUED_DOCUMENTS",
    });
    expect(await fileExists(fileId)).toBe(true);
  });

  it("answers DELETE /api/shipments/:id with 409 and keeps the shipment", async () => {
    const { shipmentId, fileId } = await shipmentWithFile();
    await consolidate(fileId, "CLOSED");

    const res = await app.inject({
      method: "DELETE",
      url: `/api/shipments/${shipmentId}`,
    });
    expect(res.statusCode).toBe(409);
    expect(res.json()).toEqual({ error: "FILE_HAS_ISSUED_DOCUMENTS" });

    const [shipment] = await db
      .select({ id: shipments.id })
      .from(shipments)
      .where(eq(shipments.id, shipmentId));
    expect(shipment?.id).toBe(shipmentId);
    expect(await fileExists(fileId)).toBe(true);
  });
});
