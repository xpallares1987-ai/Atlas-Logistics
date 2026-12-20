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
import { eq, inArray } from "drizzle-orm";
import { db } from "../src/db/index.js";
import {
  airwayBills,
  bookings,
  companies,
  shipments,
} from "../src/db/schema/index.js";
import { deleteTestShipmentFiles } from "./helpers/shipment-file-cleanup.js";
import {
  addLink,
  createFile,
  getFile,
} from "../src/modules/shipment-files/shipment-files.service.js";
import {
  FileDomainError,
  type FileCaller,
} from "../src/modules/shipment-files/shipment-files.schemas.js";

// ==== 1. FIXTURES ====

const sfx = randomUUID().slice(0, 8);
const caller: FileCaller = {
  userId: `test_sfll_user_${sfx}`,
  companyId: "c-1",
  role: "OPERATOR",
  isSuperAdmin: false,
};
const superCaller: FileCaller = { ...caller, isSuperAdmin: true };
const otherCompany = `test_sfll_co_${sfx}`;
const awbId = `test_sfll_awb_${sfx}`;
const awbNumber = `SFLL-AWB-${sfx}`;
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
    await db
      .insert(companies)
      .values({ id: otherCompany, name: `Test SFLL Co ${sfx}` });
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
    await db.delete(airwayBills).where(eq(airwayBills.id, awbId));
    await db.delete(companies).where(eq(companies.id, otherCompany));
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
  it("returns a null label once the target belongs to another company", async () => {
    const own = await createFile(caller, {
      role: "SELLER",
      incotermRule: "FOB",
      title: "test_sfll_reassign",
    });
    fileIds.push(own.file.id);
    await addLink(caller, own.file.id, {
      linkRole: "BOOKING",
      bookingId,
    });
    const before = await getFile(caller, own.file.id);
    expect(before.links[0]?.label).toBe(referenceNumber);
    await db
      .update(bookings)
      .set({ customerId: otherCompany })
      .where(eq(bookings.id, bookingId));
    try {
      const after = await getFile(caller, own.file.id);
      expect(after.links[0]?.label).toBeNull();
    } finally {
      await db
        .update(bookings)
        .set({ customerId: "c-1" })
        .where(eq(bookings.id, bookingId));
    }
  });

  describe("air waybills", () => {
    let awbFileId = "";

    beforeAll(async () => {
      await db.insert(airwayBills).values({ id: awbId, awbNumber });
      const agg = await createFile(caller, {
        role: "SELLER",
        incotermRule: "FOB",
        title: "test_sfll_awb",
      });
      awbFileId = agg.file.id;
      fileIds.push(awbFileId);
      await addLink(superCaller, awbFileId, {
        linkRole: "AIRWAY_BILL",
        airwayBillId: awbId,
      });
    });

    it("shows the AWB number to a super admin only", async () => {
      const asAdmin = await getFile(superCaller, awbFileId);
      expect(asAdmin.links[0]?.label).toBe(awbNumber);
      const asTenant = await getFile(caller, awbFileId);
      expect(asTenant.links).toHaveLength(1);
      expect(asTenant.links[0]?.label).toBeNull();
    });

    it("refuses a tenant AWB link with 403 LINK_TYPE_OPERATOR_ONLY", async () => {
      const err = await addLink(caller, awbFileId, {
        linkRole: "AIRWAY_BILL",
        airwayBillId: awbId,
      }).then(
        () => null,
        (e: unknown) => e,
      );
      expect(err).toBeInstanceOf(FileDomainError);
      expect((err as FileDomainError).code).toBe("LINK_TYPE_OPERATOR_ONLY");
      expect((err as FileDomainError).status).toBe(403);
    });
  });
});
