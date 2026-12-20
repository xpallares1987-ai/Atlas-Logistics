/**
 * @file shipment-files-link-labels.test.ts
 * @description Integration tests for the computed `label` on each link of the
 * file aggregate (spec 6.6: each row shows the record's number): the display
 * number per target type and the fallback the shared label expression defines.
 * Namespaced `test_sfll_*` fixtures; deletes only its own rows.
 * @module @atlas/tests/shipment-files-link-labels
 * @see docs/adr/0091-role-aware-door-to-door-shipment-file.md
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { inArray } from "drizzle-orm";
import { db } from "../src/db/index.js";
import { bookings, shipments } from "../src/db/schema/index.js";
import { deleteTestShipmentFiles } from "./helpers/shipment-file-cleanup.js";
import {
  addLink,
  createFile,
  getFile,
} from "../src/modules/shipment-files/shipment-files.service.js";
import type { FileCaller } from "../src/modules/shipment-files/shipment-files.schemas.js";

// ==== 1. FIXTURES ====

const sfx = randomUUID().slice(0, 8);
const caller: FileCaller = {
  userId: `test_sfll_user_${sfx}`,
  companyId: "c-1",
  role: "OPERATOR",
  isSuperAdmin: false,
};
const shipWithNumber = `test_sfll_ship_a_${sfx}`;
const shipNoNumber = `test_sfll_ship_b_${sfx}`;
const bookingId = `test_sfll_bkg_${sfx}`;
const trackingNumber = `SFLL-TRK-${sfx}`;
const referenceNumber = `SFLL-BKG-${sfx}`;
const fileIds: string[] = [];
let fileId = "";

// ==== 2. TESTS ====

describe("file aggregate link labels", () => {
  beforeAll(async () => {
    await db.insert(shipments).values([
      {
        id: shipWithNumber,
        status: "BOOKED",
        trackingNumber,
        companyId: "c-1",
      },
      { id: shipNoNumber, status: "BOOKED", companyId: "c-1" },
    ]);
    await db
      .insert(bookings)
      .values({ id: bookingId, referenceNumber, customerId: "c-1" });
    const agg = await createFile(caller, {
      role: "SELLER",
      incotermRule: "FOB",
      title: "test_sfll_file",
    });
    fileId = agg.file.id;
    fileIds.push(fileId);
    await addLink(caller, fileId, {
      linkRole: "HOUSE_SHIPMENT",
      shipmentId: shipWithNumber,
    });
    await addLink(caller, fileId, {
      linkRole: "HOUSE_SHIPMENT",
      shipmentId: shipNoNumber,
    });
    await addLink(caller, fileId, {
      linkRole: "BOOKING",
      bookingId,
    });
  }, 60_000);

  afterAll(async () => {
    await deleteTestShipmentFiles(fileIds);
    await db.delete(bookings).where(inArray(bookings.id, [bookingId]));
    await db
      .delete(shipments)
      .where(inArray(shipments.id, [shipWithNumber, shipNoNumber]));
  });

  it("labels a linked shipment with its tracking number", async () => {
    const { links } = await getFile(caller, fileId);
    const link = links.find((l) => l.shipmentId === shipWithNumber);
    expect(link?.label).toBe(trackingNumber);
  });

  it("falls back to the shipment id when it has no tracking number", async () => {
    const { links } = await getFile(caller, fileId);
    const link = links.find((l) => l.shipmentId === shipNoNumber);
    expect(link?.label).toBe(shipNoNumber);
  });

  it("labels a linked booking with its reference number", async () => {
    const { links } = await getFile(caller, fileId);
    const link = links.find((l) => l.bookingId === bookingId);
    expect(link?.label).toBe(referenceNumber);
  });

  it("gives every link a string label", async () => {
    const agg = await getFile(caller, fileId);
    expect(agg.links.every((l) => typeof l.label === "string")).toBe(true);
  });
});
