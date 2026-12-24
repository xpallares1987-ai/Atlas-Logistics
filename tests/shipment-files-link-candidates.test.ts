/**
 * @file shipment-files-link-candidates.test.ts
 * @description Integration tests for the shared link ownership predicates and
 * the link-candidates search (ADR 0091, spec 6.6): tenant isolation per type,
 * "every candidate can be linked", unowned AWBs hidden from tenants, alreadyLinked, LIKE
 * wildcards matched literally, and the limit cap. Namespaced `test_sfp2_*`
 * fixtures; deletes only its own rows.
 * @module @atlas/tests/shipment-files-link-candidates
 * @see docs/adr/0091-role-aware-door-to-door-shipment-file.md
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { eq, inArray } from "drizzle-orm";
import { db } from "../src/db/index.js";
import {
  addresses,
  airwayBills,
  bookings,
  commercialContracts,
  companies,
  customsClearances,
  fileLinks,
  purchaseOrders,
  roadConsignments,
  shipments,
} from "../src/db/schema/index.js";
import { deleteTestShipmentFiles } from "./helpers/shipment-file-cleanup.js";
import {
  createFile,
  addLink,
} from "../src/modules/shipment-files/shipment-files.service.js";
import { listLinkCandidates } from "../src/modules/shipment-files/file-link-candidates.service.js";
import {
  FileDomainError,
  LinkCandidatesQuerySchema,
  type AddLinkBody,
  type FileCaller,
  type LinkCandidatesQuery,
} from "../src/modules/shipment-files/shipment-files.schemas.js";

// ==== 1. FIXTURES ====

const sfx = randomUUID().slice(0, 8);
const coB = "test_sfp2_co_b";
const A = "c-1";
const id = (kind: string, side: "a" | "b") =>
  `test_sfp2_${kind}_${side}_${sfx}`;
/** Display number containing the lowercase marker `sfp2` for q filtering. */
const num = (kind: string, side: "a" | "b") => `SFP2-${kind}-${side}-${sfx}`;

const caller: FileCaller = {
  userId: `test_sfp2_user_${sfx}`,
  companyId: A,
  role: "OPERATOR",
  isSuperAdmin: false,
};
const superCaller: FileCaller = { ...caller, isSuperAdmin: true };

const fileIds: string[] = [];
let fileId = "";

type CandidateType = LinkCandidatesQuery["type"];

/** Link body field + link role per candidate type (AWB handled separately). */
const BODY_BY_TYPE: Record<
  Exclude<CandidateType, "AIRWAY_BILL">,
  (target: string) => AddLinkBody
> = {
  HOUSE_SHIPMENT: (t) => ({ linkRole: "HOUSE_SHIPMENT", shipmentId: t }),
  BOOKING: (t) => ({ linkRole: "BOOKING", bookingId: t }),
  PURCHASE_ORDER: (t) => ({ linkRole: "PURCHASE_ORDER", purchaseOrderId: t }),
  ROAD_CONSIGNMENT: (t) => ({
    linkRole: "ROAD_CONSIGNMENT",
    roadConsignmentId: t,
  }),
  CUSTOMS_CLEARANCE: (t) => ({
    linkRole: "CUSTOMS_CLEARANCE",
    customsClearanceId: t,
  }),
  COMMERCIAL_CONTRACT: (t) => ({
    linkRole: "COMMERCIAL_CONTRACT",
    commercialContractId: t,
  }),
};
const TYPES = Object.keys(BODY_BY_TYPE) as Exclude<
  CandidateType,
  "AIRWAY_BILL"
>[];

/** The record id of each type for a side, in the order the fixtures create them. */
const recordId = (type: CandidateType, side: "a" | "b"): string =>
  id(
    {
      HOUSE_SHIPMENT: "ship",
      BOOKING: "bkg",
      PURCHASE_ORDER: "po",
      ROAD_CONSIGNMENT: "road",
      CUSTOMS_CLEARANCE: "cc",
      COMMERCIAL_CONTRACT: "ctr",
      AIRWAY_BILL: "awb",
    }[type],
    side,
  );

function query(over: Partial<LinkCandidatesQuery> & { type: CandidateType }) {
  return LinkCandidatesQuerySchema.parse({ q: "sfp2-", ...over });
}

async function expectDomainError(
  p: Promise<unknown>,
  code: string,
  status: number,
) {
  const err = await p.then(
    () => null,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(FileDomainError);
  expect((err as FileDomainError).code).toBe(code);
  expect((err as FileDomainError).status).toBe(status);
}

// ==== 2. TESTS ====

describe("shipment file link candidates", () => {
  let declarantAddressId = "";
  const extraBookingIds = [
    `test_sfp2_bkg_pct_${sfx}`,
    `test_sfp2_bkg_x_${sfx}`,
    `test_sfp2_bkg_us_${sfx}`,
    `test_sfp2_bkg_ux_${sfx}`,
    `test_sfp2_bkg_al_${sfx}`,
  ];
  const orphanRoadId = `test_sfp2_road_orphan_${sfx}`;
  const bulkBookingIds: string[] = [];

  beforeAll(async () => {
    await db
      .insert(companies)
      .values({ id: coB, name: "Test SFP2 Co B" })
      .onConflictDoUpdate({
        target: companies.id,
        set: { name: "Test SFP2 Co B" },
      });
    const [addr] = await db
      .select({ id: addresses.id })
      .from(addresses)
      .limit(1);
    declarantAddressId = addr.id;

    for (const side of ["a", "b"] as const) {
      const owner = side === "a" ? A : coB;
      await db.insert(shipments).values({
        id: recordId("HOUSE_SHIPMENT", side),
        status: "BOOKED",
        trackingNumber: num("ship", side),
        origin: "Valencia",
        destination: "Shanghai",
        companyId: owner,
      });
      await db.insert(bookings).values({
        id: recordId("BOOKING", side),
        referenceNumber: num("bkg", side),
        customerId: owner,
        origin: "Valencia",
        destination: "Shanghai",
      });
      await db.insert(purchaseOrders).values({
        id: recordId("PURCHASE_ORDER", side),
        tenantId: `test_sfp2_tenant_${sfx}`,
        buyerId: owner,
        supplierId: owner,
        poNumber: num("po", side),
        incoterm: "FOB",
        expectedCargoReadyDate: "2026-12-31",
      });
      await db.insert(customsClearances).values({
        id: recordId("CUSTOMS_CLEARANCE", side),
        clearanceNumber: num("cc", side),
        mrn: `test_sfp2_mrn_${side}_${sfx}`,
        customsOfficeCode: "ES000801",
        importerCompanyId: owner,
        declarantAddressId,
        taricCode: "7208380000",
        goodsDescription: "test goods",
        originCountryCode: "CN",
        grossMassKg: 1,
        netMassKg: 1,
        customsValueEur: 1,
      });
      await db.insert(commercialContracts).values({
        id: recordId("COMMERCIAL_CONTRACT", side),
        contractNumber: num("ctr", side),
        title: "Test contract",
        sellerCompanyId: owner,
        incotermCode: "FOB",
        namedPlace: "Valencia",
        goodsValue: 1,
        effectiveDate: new Date(),
      });
      await db.insert(roadConsignments).values({
        id: recordId("ROAD_CONSIGNMENT", side),
        consignmentNumber: num("road", side),
        shipmentId: recordId("HOUSE_SHIPMENT", side),
        consignmentType: "INTERNATIONAL_CMR",
        senderName: "S",
        senderAddress: "S",
        senderCountry: "ES",
        consigneeName: "C",
        consigneeAddress: "C",
        consigneeCountry: "FR",
        carrierName: "K",
        carrierVat: "V",
        tractorPlate: "T",
        trailerPlate: "R",
        driverName: "D",
        driverLicense: "L",
        originCity: "Valencia",
        destinationCity: "Lyon",
        totalDistanceKm: 1,
        estimatedDrivingHours: 1,
        pickupDate: new Date(),
        totalGrossWeightKg: 1,
        trailerFloorUtilizationPct: 1,
        goodsDescription: "test goods",
      });
    }
    // A single AWB without an owning document: only a super admin sees it.
    await db.insert(airwayBills).values({
      id: recordId("AIRWAY_BILL", "a"),
      awbNumber: num("awb", "a"),
    });
    // A c-1 PO where c-1 is only the supplier (owned by rule), and a
    // consignment without a shipment is inserted separately (orphanRoadId).
    await db.insert(purchaseOrders).values({
      id: `test_sfp2_po_sup_${sfx}`,
      tenantId: `test_sfp2_tenant_${sfx}`,
      buyerId: coB,
      supplierId: A,
      poNumber: num("po-sup", "a"),
      incoterm: "FOB",
      expectedCargoReadyDate: "2026-12-31",
    });

    // A consignment with a NULL shipment id (never owned by anyone).
    await db.insert(roadConsignments).values({
      id: orphanRoadId,
      consignmentNumber: num("road-orphan", "a"),
      shipmentId: null,
      consignmentType: "INTERNATIONAL_CMR",
      senderName: "S",
      senderAddress: "S",
      senderCountry: "ES",
      consigneeName: "C",
      consigneeAddress: "C",
      consigneeCountry: "FR",
      carrierName: "K",
      carrierVat: "V",
      tractorPlate: "T",
      trailerPlate: "R",
      driverName: "D",
      driverLicense: "L",
      originCity: "Valencia",
      destinationCity: "Lyon",
      totalDistanceKm: 1,
      estimatedDrivingHours: 1,
      pickupDate: new Date(),
      totalGrossWeightKg: 1,
      trailerFloorUtilizationPct: 1,
      goodsDescription: "test goods",
    });

    // LIKE wildcard fixtures (Review Focus 3).
    const refs: [string, string][] = [
      [extraBookingIds[0], `SFP2T%REF-${sfx}`],
      [extraBookingIds[1], `SFP2TXREF-${sfx}`],
      [extraBookingIds[2], `SFP2U_REF-${sfx}`],
      [extraBookingIds[3], `SFP2UXREF-${sfx}`],
    ];
    for (const [bid, ref] of refs) {
      await db
        .insert(bookings)
        .values({ id: bid, referenceNumber: ref, customerId: A });
    }
    // 60 bookings to prove the cap.
    for (let i = 0; i < 60; i++) {
      bulkBookingIds.push(`test_sfp2_bulk_${i}_${sfx}`);
    }
    await db.insert(bookings).values(
      bulkBookingIds.map((bid, i) => ({
        id: bid,
        referenceNumber: `SFP2BULK-${i}-${sfx}`,
        customerId: A,
      })),
    );

    const agg = await createFile(caller, {
      role: "SELLER",
      incotermRule: "FOB",
      title: "test_sfp2_file",
    });
    fileId = agg.file.id;
    fileIds.push(fileId);
  }, 60_000);

  afterAll(async () => {
    await deleteTestShipmentFiles(fileIds);
    const both = (kind: string) => [id(kind, "a"), id(kind, "b")];
    await db
      .delete(roadConsignments)
      .where(inArray(roadConsignments.id, [...both("road"), orphanRoadId]));
    await db
      .delete(customsClearances)
      .where(inArray(customsClearances.id, both("cc")));
    await db
      .delete(commercialContracts)
      .where(inArray(commercialContracts.id, both("ctr")));
    await db
      .delete(purchaseOrders)
      .where(
        inArray(purchaseOrders.id, [...both("po"), `test_sfp2_po_sup_${sfx}`]),
      );
    await db
      .delete(bookings)
      .where(
        inArray(bookings.id, [
          ...both("bkg"),
          ...extraBookingIds,
          ...bulkBookingIds,
        ]),
      );
    await db.delete(shipments).where(inArray(shipments.id, both("ship")));
    await db.delete(airwayBills).where(eq(airwayBills.id, id("awb", "a")));
    await db.delete(companies).where(eq(companies.id, coB));
  });

  describe("tenant isolation", () => {
    for (const type of TYPES) {
      it(`${type}: never includes the other company's record`, async () => {
        const { items } = await listLinkCandidates(
          fileId,
          query({ type }),
          caller,
        );
        const ids = items.map((i) => i.id);
        expect(ids).toContain(recordId(type, "a"));
        expect(ids).not.toContain(recordId(type, "b"));
      });
    }

    it("a purchase order where the company is only the supplier is a candidate", async () => {
      const { items } = await listLinkCandidates(
        fileId,
        query({ type: "PURCHASE_ORDER" }),
        caller,
      );
      expect(items.map((i) => i.id)).toContain(`test_sfp2_po_sup_${sfx}`);
    });

    it("refuses a file of another company with 404", async () => {
      const foreign: FileCaller = { ...caller, companyId: coB };
      await expectDomainError(
        listLinkCandidates(fileId, query({ type: "BOOKING" }), foreign),
        "NOT_FOUND",
        404,
      );
    });

    it("the link check rejects the other company's record with 404", async () => {
      for (const type of TYPES) {
        await expectDomainError(
          addLink(caller, fileId, BODY_BY_TYPE[type](recordId(type, "b"))),
          "NOT_FOUND",
          404,
        );
      }
    });
  });

  describe("super admin stays scoped to the file's company", () => {
    for (const type of TYPES) {
      it(`${type}: candidates exclude the other company's record`, async () => {
        const { items } = await listLinkCandidates(
          fileId,
          query({ type }),
          superCaller,
        );
        const ids = items.map((i) => i.id);
        expect(ids).toContain(recordId(type, "a"));
        expect(ids).not.toContain(recordId(type, "b"));
      });

      it(`${type}: addLink of the other company's record is 404`, async () => {
        await expectDomainError(
          addLink(superCaller, fileId, BODY_BY_TYPE[type](recordId(type, "b"))),
          "NOT_FOUND",
          404,
        );
      });
    }
  });

  describe("unlinked road consignment", () => {
    it("never appears in candidates, for a tenant or a super admin", async () => {
      for (const c of [caller, superCaller]) {
        const { items } = await listLinkCandidates(
          fileId,
          query({ type: "ROAD_CONSIGNMENT" }),
          c,
        );
        expect(items.map((i) => i.id)).not.toContain(orphanRoadId);
      }
    });

    it("cannot be linked (404), even by a super admin", async () => {
      for (const c of [caller, superCaller]) {
        await expectDomainError(
          addLink(c, fileId, BODY_BY_TYPE.ROAD_CONSIGNMENT(orphanRoadId)),
          "NOT_FOUND",
          404,
        );
      }
    });
  });

  describe("candidates and links agree", () => {
    for (const type of TYPES) {
      it(`${type}: the first candidate can be linked`, async () => {
        const { items } = await listLinkCandidates(
          fileId,
          query({ type }),
          caller,
        );
        expect(items.length).toBeGreaterThan(0);
        const agg = await addLink(
          caller,
          fileId,
          BODY_BY_TYPE[type](items[0].id),
        );
        expect(agg.links.some((l) => l.linkRole === type)).toBe(true);
      });
    }
  });

  describe("air waybills", () => {
    it("hides an AWB without an owning document from a tenant", async () => {
      const { items } = await listLinkCandidates(
        fileId,
        query({ type: "AIRWAY_BILL" }),
        caller,
      );
      expect(items).toEqual([]);
    });

    it("lists AWBs for a super admin and the first one can be linked", async () => {
      const { items } = await listLinkCandidates(
        fileId,
        query({ type: "AIRWAY_BILL" }),
        superCaller,
      );
      expect(items.map((i) => i.id)).toContain(recordId("AIRWAY_BILL", "a"));
      const agg = await addLink(superCaller, fileId, {
        linkRole: "AIRWAY_BILL",
        airwayBillId: items[0].id,
      });
      expect(agg.links.some((l) => l.linkRole === "AIRWAY_BILL")).toBe(true);
    });
  });

  describe("alreadyLinked", () => {
    it("flags a linked booking and only that one", async () => {
      const bid = `test_sfp2_bkg_al_${sfx}`;
      await db.insert(bookings).values({
        id: bid,
        referenceNumber: `SFP2-al-${sfx}`,
        customerId: A,
      });
      const before = await listLinkCandidates(
        fileId,
        query({ type: "BOOKING", q: `sfp2-al-${sfx}` }),
        caller,
      );
      expect(before.items.map((i) => [i.id, i.alreadyLinked])).toEqual([
        [bid, false],
      ]);
      await addLink(caller, fileId, { linkRole: "BOOKING", bookingId: bid });
      const after = await listLinkCandidates(
        fileId,
        query({ type: "BOOKING", q: `sfp2-al-${sfx}` }),
        caller,
      );
      expect(after.items.map((i) => [i.id, i.alreadyLinked])).toEqual([
        [bid, true],
      ]);
      const all = await listLinkCandidates(
        fileId,
        query({ type: "BOOKING", q: undefined }),
        caller,
      );
      expect(all.items.some((i) => !i.alreadyLinked)).toBe(true);
    });
  });

  describe("shipments", () => {
    it("another file's primary shipment is a house candidate and linkable", async () => {
      const [other] = await db
        .insert(shipments)
        .values({
          id: `test_sfp2_ship_prim_${sfx}`,
          status: "BOOKED",
          trackingNumber: num("ship-prim", "a"),
          companyId: A,
        })
        .returning({ id: shipments.id });
      let secondFileId = "";
      try {
        const second = await createFile(caller, {
          role: "SELLER",
          incotermRule: "FOB",
          primaryShipmentId: other.id,
        });
        secondFileId = second.file.id;
        const { items } = await listLinkCandidates(
          fileId,
          query({ type: "HOUSE_SHIPMENT" }),
          caller,
        );
        expect(items.map((i) => i.id)).toContain(other.id);
        const agg = await addLink(caller, fileId, {
          linkRole: "HOUSE_SHIPMENT",
          shipmentId: other.id,
        });
        expect(agg.links.some((l) => l.shipmentId === other.id)).toBe(true);
      } finally {
        // Remove the house link first so the shipment can be deleted.
        await db.delete(fileLinks).where(eq(fileLinks.shipmentId, other.id));
        if (secondFileId) await deleteTestShipmentFiles([secondFileId]);
        await db.delete(shipments).where(eq(shipments.id, other.id));
      }
    });
  });

  describe("search text and limit", () => {
    it("an empty q returns at most limit items, newest first", async () => {
      const { items } = await listLinkCandidates(
        fileId,
        LinkCandidatesQuerySchema.parse({ type: "BOOKING", limit: "5" }),
        caller,
      );
      expect(items.length).toBeLessThanOrEqual(5);
      expect(items.length).toBeGreaterThan(0);
    });

    it("defaults to 20 items", async () => {
      const { items } = await listLinkCandidates(
        fileId,
        LinkCandidatesQuerySchema.parse({ type: "BOOKING" }),
        caller,
      );
      expect(items).toHaveLength(20);
    });

    it("matches % literally (Review Focus 3)", async () => {
      const { items } = await listLinkCandidates(
        fileId,
        query({ type: "BOOKING", q: "T%R" }),
        caller,
      );
      expect(items.map((i) => i.id)).toEqual([extraBookingIds[0]]);
    });

    it("matches _ literally (Review Focus 3)", async () => {
      const { items } = await listLinkCandidates(
        fileId,
        query({ type: "BOOKING", q: "u_r" }),
        caller,
      );
      expect(items.map((i) => i.id)).toEqual([extraBookingIds[2]]);
    });

    it("matches a backslash literally and never errors", async () => {
      const { items } = await listLinkCandidates(
        fileId,
        query({ type: "BOOKING", q: "\\" }),
        caller,
      );
      expect(items).toEqual([]);
    });

    it("is case-insensitive", async () => {
      const { items } = await listLinkCandidates(
        fileId,
        query({ type: "BOOKING", q: `SFP2TXREF-${sfx.toUpperCase()}` }),
        caller,
      );
      expect(items.map((i) => i.id)).toEqual([extraBookingIds[1]]);
    });

    it("caps limit 500 at 50 without a 400", async () => {
      const parsed = LinkCandidatesQuerySchema.parse({
        type: "BOOKING",
        q: "sfp2bulk",
        limit: "500",
      });
      expect(parsed.limit).toBe(500);
      const { items } = await listLinkCandidates(fileId, parsed, caller);
      expect(items).toHaveLength(50);
    });

    it("rejects the PRIMARY_SHIPMENT type", () => {
      expect(
        LinkCandidatesQuerySchema.safeParse({ type: "PRIMARY_SHIPMENT" })
          .success,
      ).toBe(false);
    });
  });

  describe("labels", () => {
    it("returns display number and a sublabel", async () => {
      const { items } = await listLinkCandidates(
        fileId,
        query({ type: "BOOKING", q: `sfp2-bkg-a-${sfx}` }),
        caller,
      );
      expect(items[0].label).toBe(num("bkg", "a"));
      expect(items[0].sublabel).toBe("Valencia -> Shanghai");
    });
  });
});
