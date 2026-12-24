/**
 * @file shipment-file-legs-proposal.test.ts
 * @description Service-level tests for the one-time leg proposal built from a
 * file's links (booking, air waybill, primary shipment) and for the
 * all-or-nothing bulk save of a proposal (delivery 1, ruling 7 and 9). Uses
 * `test_sflp_*` fixtures with codes no seed row uses, and deletes only its own
 * rows.
 * @module @atlas/tests/shipment-file-legs-proposal
 * @see docs/adr/0092-file-legs-documents-consolidations.md
 * @see docs/superpowers/plans/2026-12-21-shipment-file-legs-delivery-1.md Task 5
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import { db } from "../src/db/index.js";
import {
  addressIdentifiers,
  addresses,
  airwayBills,
  bookings,
  companies,
  fileLegs,
  fileLinks,
  fileMilestones,
  oceanBookingDetails,
  shipments,
} from "../src/db/schema/index.js";
import { deleteTestShipmentFiles } from "./helpers/shipment-file-cleanup.js";
import { fileIdForShipment } from "../src/modules/shipment-files/file-backfill.service.js";
import { createFile } from "../src/modules/shipment-files/shipment-files.service.js";
import {
  bulkAddLegs,
  proposeLegs,
  type ProposedLeg,
} from "../src/modules/shipment-files/file-leg-proposal.service.js";
import {
  FileDomainError,
  type BulkLegsBody,
  type CreateFileBody,
  type FileCaller,
} from "../src/modules/shipment-files/shipment-files.schemas.js";
import type { FileLinkRole } from "../src/scm/engines/shipment-file.vocabulary.js";

// ==== 1. FIXTURES ====

const suffix = randomUUID().slice(0, 8);
const coA = `test_sflp_co_${suffix}`;
const caller: FileCaller = {
  userId: `test_sflp_user_${suffix}`,
  companyId: coA,
  role: "OPERATOR",
  isSuperAdmin: false,
};
const createdFileIds: string[] = [];

/** Codes chosen so that no seed row carries them (checked in beforeAll). */
const CODE = {
  pol: "XZAA2",
  pod: "XZAB3",
  scac: "TSQZ",
  airport: "XQZ",
  airline: "998",
};

const addr = {
  pol: `test_sflp_pol_${suffix}`,
  pod: `test_sflp_pod_${suffix}`,
  oca: `test_sflp_oca_${suffix}`,
  airport: `test_sflp_apt_${suffix}`,
  aca: `test_sflp_aca_${suffix}`,
};
const sh = {
  booking: `test_sflp_sh_bk_${suffix}`,
  primary: `test_sflp_sh_pr_${suffix}`,
};
const bk = {
  resolved: `test_sflp_bk_ok_${suffix}`,
  unresolved: `test_sflp_bk_unres_${suffix}`,
  counterparty: `test_sflp_bk_cp_${suffix}`,
};
const awbId = `test_sflp_awb_${suffix}`;
const departure = new Date("2027-02-01T10:00:00.000Z");
const flightDate = new Date("2027-02-03T08:30:00.000Z");

/** Buyer's forwarder on EXW: every transport segment is PROVIDER_SCOPE. */
const exwForwarder: CreateFileBody = {
  role: "FORWARDER",
  actingFor: "BUYER",
  incotermRule: "EXW",
  incotermNamedPlace: "Valencia",
  primaryMode: "MULTIMODAL",
};

async function make(body: CreateFileBody = exwForwarder) {
  const agg = await createFile(caller, body);
  createdFileIds.push(agg.file.id);
  return agg;
}

async function link(
  fileId: string,
  linkRole: FileLinkRole,
  target: Partial<typeof fileLinks.$inferInsert>,
): Promise<string> {
  const id = `test_sflp_lnk_${randomUUID().slice(0, 12)}`;
  await db
    .insert(fileLinks)
    .values({ id, fileId, companyId: coA, linkRole, ...target });
  return id;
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

/** The bulk body that saves a proposal unchanged. */
function bulkBodyOf(proposed: ProposedLeg[]): BulkLegsBody {
  return {
    legs: proposed.map(({ incomplete: _i, unresolved: _u, ...leg }) => leg),
  };
}

// ==== 2. TESTS ====

describe("one-time leg proposal and bulk save", () => {
  beforeAll(async () => {
    await db
      .insert(companies)
      .values({ id: coA, name: `Test SFLP Co ${suffix}` });
    const base = {
      companyId: coA,
      street1: "Test street 1",
      zipCode: "00000",
      city: "Test city",
      country: "ES",
    };
    await db.insert(addresses).values([
      {
        ...base,
        id: addr.pol,
        addressType: "POL",
        companyName: "Test SFLP POL",
        unLocode: CODE.pol,
      },
      {
        ...base,
        id: addr.pod,
        addressType: "POD",
        companyName: "Test SFLP POD",
        unLocode: CODE.pod,
      },
      {
        ...base,
        id: addr.oca,
        addressType: "OCA",
        companyName: "Test SFLP ocean carrier",
      },
      {
        ...base,
        id: addr.airport,
        addressType: "POL",
        companyName: "Test SFLP airport",
      },
      {
        ...base,
        id: addr.aca,
        addressType: "ACA",
        companyName: "Test SFLP airline",
      },
    ]);
    await db.insert(addressIdentifiers).values([
      {
        id: `test_sflp_aid_scac_${suffix}`,
        addressId: addr.oca,
        scheme: "SCAC",
        value: CODE.scac,
        transportMode: "OCEAN",
      },
      {
        id: `test_sflp_aid_apt_${suffix}`,
        addressId: addr.airport,
        scheme: "IATA",
        value: CODE.airport,
        transportMode: "AIR",
      },
      {
        id: `test_sflp_aid_aca_${suffix}`,
        addressId: addr.aca,
        scheme: "IATA",
        value: CODE.airline,
        transportMode: "AIR",
      },
    ]);
    await db.insert(shipments).values([
      { id: sh.booking, status: "BOOKED", companyId: coA },
      {
        id: sh.primary,
        status: "BOOKED",
        companyId: coA,
        vesselName: "TEST SFLP PRIMARY",
        voyageNumber: "PR01",
        origin: CODE.pol,
        destination: CODE.pod,
      },
    ]);
    const booking = {
      customerId: coA,
      status: "Confirmed",
      serviceType: "FCL",
      destination: CODE.pod,
      vessel: "TEST SFLP VESSEL",
      voyage: "001E",
      estimatedDeparture: departure,
    };
    await db.insert(bookings).values([
      // Lower case and padding: the code is trimmed and upper-cased.
      { ...booking, id: bk.resolved, origin: ` ${CODE.pol.toLowerCase()} ` },
      { ...booking, id: bk.unresolved, origin: "Valencia port" },
      { ...booking, id: bk.counterparty, origin: CODE.pol },
    ]);
    await db.insert(oceanBookingDetails).values(
      Object.values(bk).map((bookingId) => ({
        id: `test_sflp_obd_${bookingId}`,
        bookingId,
        shipmentId: sh.booking,
        carrierScac: CODE.scac,
      })),
    );
    await db.insert(airwayBills).values({
      id: awbId,
      type: "MAWB",
      awbNumber: `test-sflp-${suffix}`,
      airlinePrefix: CODE.airline,
      originAirport: CODE.airport,
      destinationAirport: "XQY",
      flightNumber: "TS0123",
      flightDate,
    });

    // Each code resolves to exactly one address, ours.
    const locodes = await db
      .select({ id: addresses.id })
      .from(addresses)
      .where(inArray(addresses.unLocode, [CODE.pol, CODE.pod]));
    expect(locodes).toHaveLength(2);
    for (const [scheme, value] of [
      ["SCAC", CODE.scac],
      ["IATA", CODE.airport],
      ["IATA", CODE.airline],
    ] as const) {
      const rows = await db
        .select({ id: addressIdentifiers.id })
        .from(addressIdentifiers)
        .where(
          and(
            eq(addressIdentifiers.scheme, scheme),
            eq(addressIdentifiers.value, value),
          ),
        );
      expect(rows).toHaveLength(1);
    }
  });

  afterAll(async () => {
    await deleteTestShipmentFiles([
      ...createdFileIds,
      fileIdForShipment(sh.booking),
      fileIdForShipment(sh.primary),
    ]);
    await db.delete(airwayBills).where(eq(airwayBills.id, awbId));
    await db
      .delete(oceanBookingDetails)
      .where(inArray(oceanBookingDetails.bookingId, Object.values(bk)));
    await db.delete(bookings).where(inArray(bookings.id, Object.values(bk)));
    await db.delete(shipments).where(inArray(shipments.id, Object.values(sh)));
    await db
      .delete(addresses)
      .where(inArray(addresses.id, Object.values(addr)));
    await db.delete(companies).where(eq(companies.id, coA));
  });

  it("booking proposal: one SEA MAIN leg with resolved ports and carrier", async () => {
    const agg = await make();
    const linkId = await link(agg.file.id, "BOOKING", {
      bookingId: bk.resolved,
    });
    const { legs } = await proposeLegs(caller, agg.file.id);
    expect(legs).toHaveLength(1);
    expect(legs[0]).toMatchObject({
      segmentCode: "MAIN_CARRIAGE",
      mode: "SEA",
      loadType: "FCL",
      fromAddressId: addr.pol,
      toAddressId: addr.pod,
      contractingCarrierAddressId: addr.oca,
      transportMeansName: "TEST SFLP VESSEL",
      transportRef: "001E",
      plannedDepartureAt: departure,
      proposedFromLinkId: linkId,
      incomplete: false,
      unresolved: [],
    });
  });

  it("AWB proposal: one AIR MAIN leg with the flight as reference and planned departure", async () => {
    const agg = await make();
    const linkId = await link(agg.file.id, "AIRWAY_BILL", {
      airwayBillId: awbId,
    });
    const { legs } = await proposeLegs(caller, agg.file.id);
    expect(legs).toHaveLength(1);
    expect(legs[0]).toMatchObject({
      segmentCode: "MAIN_CARRIAGE",
      mode: "AIR",
      loadType: null,
      fromAddressId: addr.airport,
      toAddressId: null,
      contractingCarrierAddressId: addr.aca,
      transportRef: "TS0123",
      plannedDepartureAt: flightDate,
      proposedFromLinkId: linkId,
      incomplete: true,
      unresolved: ["to"],
    });
  });

  it("primary shipment fallback: a SEA leg from vessel and voyage, carrier unresolved", async () => {
    const agg = await make();
    const linkId = await link(agg.file.id, "PRIMARY_SHIPMENT", {
      shipmentId: sh.primary,
    });
    const { legs } = await proposeLegs(caller, agg.file.id);
    expect(legs).toHaveLength(1);
    expect(legs[0]).toMatchObject({
      segmentCode: "MAIN_CARRIAGE",
      mode: "SEA",
      fromAddressId: addr.pol,
      toAddressId: addr.pod,
      contractingCarrierAddressId: null,
      transportMeansName: "TEST SFLP PRIMARY",
      transportRef: "PR01",
      proposedFromLinkId: linkId,
      incomplete: true,
    });
    expect(legs[0].unresolved).toContain("carrier");
  });

  it("unresolved codes: text that is not a UN/LOCODE leaves the address null and flags the leg", async () => {
    const agg = await make();
    await link(agg.file.id, "BOOKING", { bookingId: bk.unresolved });
    const { legs } = await proposeLegs(caller, agg.file.id);
    expect(legs).toHaveLength(1);
    expect(legs[0].fromAddressId).toBeNull();
    expect(legs[0].toAddressId).toBe(addr.pod);
    expect(legs[0].incomplete).toBe(true);
    expect(legs[0].unresolved).toEqual(["from"]);
  });

  it("writes nothing", async () => {
    const agg = await make();
    await link(agg.file.id, "BOOKING", { bookingId: bk.resolved });
    await proposeLegs(caller, agg.file.id);
    const rows = await db
      .select()
      .from(fileLegs)
      .where(eq(fileLegs.fileId, agg.file.id));
    expect(rows).toHaveLength(0);
  });

  it("not editable segment: a seller under FOB gets no MAIN leg proposed", async () => {
    const agg = await make({ role: "SELLER", incotermRule: "FOB" });
    await link(agg.file.id, "BOOKING", { bookingId: bk.counterparty });
    const { legs } = await proposeLegs(caller, agg.file.id);
    expect(legs).toEqual([]);
  });

  it("bulk save stores the proposal with provenance and IMPORT planned dates; a second proposal or bulk is 409", async () => {
    const agg = await make();
    const linkId = await link(agg.file.id, "BOOKING", {
      bookingId: bk.resolved,
    });
    const { legs: proposed } = await proposeLegs(caller, agg.file.id);
    const saved = await bulkAddLegs(caller, agg.file.id, bulkBodyOf(proposed));
    expect(saved.legs).toHaveLength(1);
    const [leg] = saved.legs;
    expect(leg.proposedFromLinkId).toBe(linkId);
    expect(leg.sequence).toBe(1);
    expect(leg.imoNumber).toBeNull();

    const departed = leg.milestones.find((m) => m.code === "DEPARTED");
    expect(departed?.plannedAt).toEqual(departure);
    expect(departed?.source).toBe("IMPORT");
    const arrived = leg.milestones.find((m) => m.code === "ARRIVED");
    expect(arrived?.plannedAt).toBeNull();
    expect(arrived?.source).toBe("SYSTEM");

    await expectDomainError(
      proposeLegs(caller, agg.file.id),
      "LEGS_ALREADY_EXIST",
      409,
    );
    await expectDomainError(
      bulkAddLegs(caller, agg.file.id, bulkBodyOf(proposed)),
      "LEGS_ALREADY_EXIST",
      409,
    );
  });

  it("bulk save is all-or-nothing: one leg in a non-editable segment fails the request and stores nothing", async () => {
    const agg = await make({ role: "SELLER", incotermRule: "FOB" });
    await expectDomainError(
      bulkAddLegs(caller, agg.file.id, {
        legs: [
          // PRE_CARRIAGE is the seller's own under FOB; MAIN is not.
          { segmentCode: "PRE_CARRIAGE", mode: "ROAD" },
          { segmentCode: "MAIN_CARRIAGE", mode: "SEA" },
        ],
      }),
      "FILE_SEGMENT_NOT_OWNED",
      403,
    );
    const rows = await db
      .select()
      .from(fileLegs)
      .where(eq(fileLegs.fileId, agg.file.id));
    expect(rows).toHaveLength(0);
    const legMilestones = await db
      .select()
      .from(fileMilestones)
      .where(
        and(
          eq(fileMilestones.fileId, agg.file.id),
          eq(fileMilestones.scopeType, "LEG"),
        ),
      );
    expect(legMilestones).toHaveLength(0);
  });

  it("bulk save refuses a provenance link of another file with 404", async () => {
    const other = await make();
    const foreignLink = await link(other.file.id, "BOOKING", {
      bookingId: bk.resolved,
    });
    const agg = await make();
    await expectDomainError(
      bulkAddLegs(caller, agg.file.id, {
        legs: [
          {
            segmentCode: "MAIN_CARRIAGE",
            mode: "SEA",
            proposedFromLinkId: foreignLink,
          },
        ],
      }),
      "NOT_FOUND",
      404,
    );
  });

  it("hides another company's file from the proposal with 404", async () => {
    const agg = await make();
    const foreign: FileCaller = {
      ...caller,
      userId: `test_sflp_foreign_${suffix}`,
      companyId: `test_sflp_co_foreign_${suffix}`,
    };
    await expectDomainError(
      proposeLegs(foreign, agg.file.id),
      "NOT_FOUND",
      404,
    );
  });
});
