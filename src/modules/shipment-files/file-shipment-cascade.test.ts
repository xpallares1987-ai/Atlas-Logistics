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

import { eq, inArray } from "drizzle-orm";
import app from "../../app.js";
import { db } from "../../db/index.js";
import { deleteTestShipmentFiles } from "../../../tests/helpers/shipment-file-cleanup.js";
import {
  shipments,
  shipmentFiles,
  fileLinks,
  filePhaseSegments,
  fileMilestones,
} from "../../db/schema/index.js";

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
    await app.close();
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
