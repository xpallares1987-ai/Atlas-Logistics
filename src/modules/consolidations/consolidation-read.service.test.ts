/**
 * @file consolidation-read.service.test.ts
 * @description Tests the shipment-side read model of file consolidations
 * (ADR 0092, delivery 4, task 7): a shipment lists the consolidations its
 * primary file belongs to, and the retired SCM v1 consolidation list answers
 * 404. Deletes only what it created.
 * @module @atlas/modules/consolidations/read-service.test
 * @see docs/adr/0092-file-legs-documents-consolidations.md
 */
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";

vi.mock("../../middleware/auth.js", () => ({
  authMiddleware: vi.fn(async (req: { user?: unknown }) => {
    req.user = { id: "test-cread-admin", role: "ADMIN", companyId: "c-1" };
  }),
  requireRole: vi.fn(() => async () => {}),
}));

import { eq, inArray } from "drizzle-orm";
import app from "../../app.js";
import { db } from "../../db/index.js";
import { addresses, shipments } from "../../db/schema/index.js";
import {
  deleteTestConsolidations,
  deleteTestShipmentFiles,
} from "../../../tests/helpers/shipment-file-cleanup.js";
import { listConsolidationsForShipment } from "./consolidation-read.service.js";

// ==== 1. FIXTURES ====

const stamp = Date.now();
const OCA_ID = `test_cread_oca_${stamp}`;
const SHIPMENT_ID = `test_cread_sh_${stamp}`;
const LONE_SHIPMENT_ID = `test_cread_lone_${stamp}`;
const createdFileIds: string[] = [];
const createdConsolidationIds: string[] = [];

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

/** The shipment's primary file, made owner of the main carriage. */
async function primaryFile(shipmentId: string): Promise<string> {
  const res = await app.inject({
    method: "GET",
    url: `/api/files/by-shipment/${shipmentId}`,
  });
  expect(res.statusCode).toBe(200);
  const fileId = res.json().id as string;
  createdFileIds.push(fileId);
  const patched = await app.inject({
    method: "PATCH",
    url: `/api/files/${fileId}`,
    payload: { role: "FORWARDER", actingFor: "BUYER", incotermRule: "EXW" },
  });
  expect(patched.statusCode).toBe(200);
  return fileId;
}

beforeAll(async () => {
  await app.ready();
  await db.insert(addresses).values({
    id: OCA_ID,
    companyId: "c-1",
    addressType: "OCA",
    companyName: "Test Read Ocean Carrier",
    street1: "Test Street 1",
    zipCode: "00000",
    city: "Test City",
    country: "ES",
  });
  await insertShipment(SHIPMENT_ID);
  await insertShipment(LONE_SHIPMENT_ID);
}, 60_000);

afterAll(async () => {
  await deleteTestConsolidations(createdConsolidationIds);
  await deleteTestShipmentFiles(createdFileIds);
  await db
    .delete(shipments)
    .where(inArray(shipments.id, [SHIPMENT_ID, LONE_SHIPMENT_ID]));
  await db.delete(addresses).where(eq(addresses.id, OCA_ID));
  await app.close();
});

// ==== 2. TESTS ====

describe("listConsolidationsForShipment (ADR 0092, delivery 4)", () => {
  it("lists the consolidation the shipment's primary file joined", async () => {
    const fileId = await primaryFile(SHIPMENT_ID);
    const created = await app.inject({
      method: "POST",
      url: "/api/consolidations",
      payload: {
        type: "LCL_CONSOLE",
        mode: "SEA",
        contractingCarrierAddressId: OCA_ID,
        transportRef: "VOY-READ",
      },
    });
    expect(created.statusCode).toBe(201);
    const cons = created.json() as { id: string; consolidationNumber: string };
    createdConsolidationIds.push(cons.id);
    const joined = await app.inject({
      method: "POST",
      url: `/api/consolidations/${cons.id}/members`,
      payload: {
        fileId,
        cargo: { grossWeightKg: 500, volumeCbm: 1.5, packages: 2 },
      },
    });
    expect(joined.statusCode).toBe(201);

    const rows = await listConsolidationsForShipment(SHIPMENT_ID);
    expect(rows).toEqual([
      {
        id: cons.id,
        consolidationNumber: cons.consolidationNumber,
        type: "LCL_CONSOLE",
        status: "OPEN",
        mode: "SEA",
        memberCount: 1,
      },
    ]);
  });

  it("returns an empty list for a shipment whose file joined nothing", async () => {
    await primaryFile(LONE_SHIPMENT_ID);
    expect(await listConsolidationsForShipment(LONE_SHIPMENT_ID)).toEqual([]);
  });

  it("answers 404 on the retired SCM v1 consolidation list", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/api/scm/v1/consolidations",
    });
    expect(res.statusCode).toBe(404);
  });
});
