/**
 * @file file-leg-proposal.service.ts
 * @description One-time leg proposal and bulk save (ADR 0092). The proposal
 * copies legs once from the file's links (booking with its ocean booking
 * details, air waybill, and the primary shipment when no booking is linked),
 * resolving port, airport and carrier codes to addresses. It writes nothing.
 * The bulk save stores an edited proposal all-or-nothing; after it the legs
 * belong to the user and are never synced from the links again.
 * @module @atlas/modules/shipment-files/file-leg-proposal
 * @see docs/adr/0092-file-legs-documents-consolidations.md
 * @see docs/superpowers/plans/2026-12-21-shipment-file-legs-delivery-1.md ruling 7
 */
import { and, asc, eq, inArray, ne } from "drizzle-orm";
import { db } from "../../db/index.js";
import {
  addressIdentifiers,
  addresses,
  airwayBills,
  bookings,
  fileLinks,
  filePhaseSegments,
  oceanBookingDetails,
  shipments,
} from "../../db/schema/index.js";
import { canEditTransportItem } from "../../scm/engines/file-legs.engine.js";
import type {
  LegLoadType,
  LegMode,
  TransportSegmentCode,
} from "../../scm/engines/shipment-file.vocabulary.js";
import type { DbTx } from "./file-backfill.service.js";
import {
  countLegs,
  insertLegInTx,
  listLegsForFile,
  syncDerivedMode,
  type LegView,
} from "./file-legs.service.js";
import {
  loadFileForCaller,
  loadWritableFile,
  publishFileEvent,
} from "./file-milestones.service.js";
import {
  FileDomainError,
  type BulkLegsBody,
  type FileCaller,
} from "./shipment-files.schemas.js";

// ==== 1. TYPES ====

/** A field of a proposed leg whose code did not resolve to an address. */
export type UnresolvedField = "from" | "to" | "carrier";

/** A leg built from a link; an editable draft until the user saves it. */
export interface ProposedLeg {
  segmentCode: TransportSegmentCode;
  mode: LegMode;
  loadType: LegLoadType | null;
  fromAddressId: string | null;
  toAddressId: string | null;
  contractingCarrierAddressId: string | null;
  transportMeansName: string | null;
  transportRef: string | null;
  plannedDepartureAt: Date | null;
  proposedFromLinkId: string;
  /** True when any of from, to or carrier is unresolved. */
  incomplete: boolean;
  unresolved: UnresolvedField[];
}

/** A proposed leg before the completeness flags are computed. */
type DraftLeg = Omit<ProposedLeg, "incomplete" | "unresolved">;

// ==== 2. CODE RESOLUTION (ruling 7) ====

const PORT_ADDRESS_TYPES = ["POL", "POD", "TSP"] as const;

/** True for a letter A–Z (input already upper-cased). */
function isLetter(ch: string): boolean {
  return ch >= "A" && ch <= "Z";
}

/**
 * The UN/LOCODE in a free-text port field, or null: trimmed and upper-cased,
 * exactly 2 letters followed by 3 letters or digits 2–9. A character loop, so
 * no regular expression can backtrack (AGENTS.md, ReDoS).
 */
export function parseUnLocode(text: string | null | undefined): string | null {
  const code = (text ?? "").trim().toUpperCase();
  if (code.length !== 5) return null;
  for (let i = 0; i < 5; i++) {
    const ch = code.charAt(i);
    const ok = i < 2 ? isLetter(ch) : isLetter(ch) || (ch >= "2" && ch <= "9");
    if (!ok) return null;
  }
  return code;
}

/** First port address (by id) with the UN/LOCODE in the text, or null. */
async function resolvePort(
  tx: DbTx,
  text: string | null | undefined,
): Promise<string | null> {
  const code = parseUnLocode(text);
  if (!code) return null;
  const [row] = await tx
    .select({ id: addresses.id })
    .from(addresses)
    .where(
      and(
        eq(addresses.unLocode, code),
        inArray(addresses.addressType, [...PORT_ADDRESS_TYPES]),
      ),
    )
    .orderBy(asc(addresses.id))
    .limit(1);
  return row?.id ?? null;
}

/**
 * First address (by id) carrying the identifier, restricted by address type:
 * `onlyType` keeps that type, `exceptType` drops it.
 */
async function resolveIdentifier(
  tx: DbTx,
  scheme: "IATA" | "SCAC",
  value: string | null | undefined,
  filter: {
    onlyType?: "ACA" | "OCA";
    exceptType?: "ACA";
    transportMode?: "AIR";
  },
): Promise<string | null> {
  const code = (value ?? "").trim().toUpperCase();
  if (!code) return null;
  const conditions = [
    eq(addressIdentifiers.scheme, scheme),
    eq(addressIdentifiers.value, code),
  ];
  if (filter.transportMode) {
    conditions.push(eq(addressIdentifiers.transportMode, filter.transportMode));
  }
  if (filter.onlyType) {
    conditions.push(eq(addresses.addressType, filter.onlyType));
  }
  if (filter.exceptType) {
    conditions.push(ne(addresses.addressType, filter.exceptType));
  }
  const [row] = await tx
    .select({ id: addresses.id })
    .from(addressIdentifiers)
    .innerJoin(addresses, eq(addresses.id, addressIdentifiers.addressId))
    .where(and(...conditions))
    .orderBy(asc(addresses.id))
    .limit(1);
  return row?.id ?? null;
}

function loadTypeOf(serviceType: string | null): LegLoadType | null {
  const value = serviceType?.trim().toUpperCase();
  return value === "FCL" || value === "LCL" ? value : null;
}

function withFlags(leg: DraftLeg): ProposedLeg {
  const unresolved: UnresolvedField[] = [];
  if (!leg.fromAddressId) unresolved.push("from");
  if (!leg.toAddressId) unresolved.push("to");
  if (!leg.contractingCarrierAddressId) unresolved.push("carrier");
  return { ...leg, incomplete: unresolved.length > 0, unresolved };
}

// ==== 3. SOURCES ====

type LinkRow = typeof fileLinks.$inferSelect;

/** Booking: one SEA MAIN leg with vessel, voyage, ports and SCAC carrier. */
async function fromBooking(tx: DbTx, link: LinkRow): Promise<DraftLeg | null> {
  if (!link.bookingId) return null;
  const [booking] = await tx
    .select()
    .from(bookings)
    .where(eq(bookings.id, link.bookingId));
  if (!booking) return null;
  const [details] = await tx
    .select({ carrierScac: oceanBookingDetails.carrierScac })
    .from(oceanBookingDetails)
    .where(eq(oceanBookingDetails.bookingId, booking.id))
    .orderBy(asc(oceanBookingDetails.id))
    .limit(1);
  return {
    segmentCode: "MAIN_CARRIAGE",
    mode: "SEA",
    loadType: loadTypeOf(booking.serviceType),
    fromAddressId: await resolvePort(tx, booking.origin),
    toAddressId: await resolvePort(tx, booking.destination),
    contractingCarrierAddressId: await resolveIdentifier(
      tx,
      "SCAC",
      details?.carrierScac,
      { onlyType: "OCA" },
    ),
    transportMeansName: booking.vessel,
    transportRef: booking.voyage,
    plannedDepartureAt: booking.estimatedDeparture,
    proposedFromLinkId: link.id,
  };
}

/** Air waybill: one AIR MAIN leg with flight, airports and airline. */
async function fromAirwayBill(
  tx: DbTx,
  link: LinkRow,
): Promise<DraftLeg | null> {
  if (!link.airwayBillId) return null;
  const [awb] = await tx
    .select()
    .from(airwayBills)
    .where(eq(airwayBills.id, link.airwayBillId));
  if (!awb) return null;
  const airport = (code: string) =>
    resolveIdentifier(tx, "IATA", code, {
      transportMode: "AIR",
      exceptType: "ACA",
    });
  return {
    segmentCode: "MAIN_CARRIAGE",
    mode: "AIR",
    loadType: null,
    fromAddressId: await airport(awb.originAirport),
    toAddressId: await airport(awb.destinationAirport),
    contractingCarrierAddressId: await resolveIdentifier(
      tx,
      "IATA",
      awb.airlinePrefix,
      { onlyType: "ACA" },
    ),
    transportMeansName: null,
    transportRef: awb.flightNumber,
    plannedDepartureAt: awb.flightDate,
    proposedFromLinkId: link.id,
  };
}

/**
 * Primary shipment: the SEA leg's fields when no booking is linked. The
 * shipment has no carrier column, so the carrier stays unresolved. Skipped for
 * an AIR or ROAD shipment, which describes no sea leg.
 */
async function fromPrimaryShipment(
  tx: DbTx,
  link: LinkRow,
): Promise<DraftLeg | null> {
  if (!link.shipmentId) return null;
  const [shipment] = await tx
    .select()
    .from(shipments)
    .where(eq(shipments.id, link.shipmentId));
  if (!shipment) return null;
  const serviceType = shipment.serviceType?.trim().toUpperCase();
  if (serviceType === "AIR" || serviceType === "ROAD") return null;
  return {
    segmentCode: "MAIN_CARRIAGE",
    mode: "SEA",
    loadType: loadTypeOf(shipment.serviceType),
    fromAddressId: await resolvePort(tx, shipment.origin),
    toAddressId: await resolvePort(tx, shipment.destination),
    contractingCarrierAddressId: null,
    transportMeansName: shipment.vesselName,
    transportRef: shipment.voyageNumber,
    plannedDepartureAt: null,
    proposedFromLinkId: link.id,
  };
}

// ==== 4. PROPOSAL ====

/**
 * Builds the one-time proposal from the file's links. Writes nothing; 409
 * LEGS_ALREADY_EXIST once the file has legs. Only legs in segments the caller
 * can edit are proposed.
 */
export async function proposeLegs(
  caller: FileCaller,
  fileId: string,
): Promise<{ legs: ProposedLeg[] }> {
  const file = await loadFileForCaller(db, caller, fileId);
  if ((await countLegs(db, file.id)) > 0) {
    throw new FileDomainError("LEGS_ALREADY_EXIST", 409);
  }
  if (file.cancelledAt) return { legs: [] };

  const segments = await db
    .select()
    .from(filePhaseSegments)
    .where(eq(filePhaseSegments.fileId, file.id));
  const editable = new Set(
    segments
      .filter((s) =>
        canEditTransportItem({
          segmentOwnership: s.ownership,
          lockedByConsolidation: false,
        }),
      )
      .map((s) => s.segmentCode),
  );

  const links = await db
    .select()
    .from(fileLinks)
    .where(eq(fileLinks.fileId, file.id))
    .orderBy(asc(fileLinks.createdAt), asc(fileLinks.id));
  const byRole = (role: LinkRow["linkRole"]) =>
    links.filter((l) => l.linkRole === role);

  const drafts: (DraftLeg | null)[] = [];
  const bookingLinks = byRole("BOOKING");
  for (const link of bookingLinks) drafts.push(await fromBooking(db, link));
  for (const link of byRole("AIRWAY_BILL")) {
    drafts.push(await fromAirwayBill(db, link));
  }
  if (bookingLinks.length === 0) {
    for (const link of byRole("PRIMARY_SHIPMENT")) {
      drafts.push(await fromPrimaryShipment(db, link));
    }
  }

  return {
    legs: drafts
      .filter((d): d is DraftLeg => d !== null)
      .filter((d) => editable.has(d.segmentCode))
      .map(withFlags),
  };
}

// ==== 5. BULK SAVE ====

/**
 * Saves a proposal in one transaction (ruling 9): 409 LEGS_ALREADY_EXIST when
 * the file has legs, 404 for a provenance link of another file, and any leg in
 * a segment the caller cannot edit fails the whole request with 403. Planned
 * dates are stored with `source = IMPORT`; one `file.leg_added` per leg.
 */
export async function bulkAddLegs(
  caller: FileCaller,
  fileId: string,
  body: BulkLegsBody,
): Promise<{ legs: LegView[] }> {
  return db.transaction(async (tx) => {
    const file = await loadWritableFile(tx, caller, fileId);
    if ((await countLegs(tx, file.id)) > 0) {
      throw new FileDomainError("LEGS_ALREADY_EXIST", 409);
    }
    const linkIds = [
      ...new Set(
        body.legs
          .map((l) => l.proposedFromLinkId)
          .filter((id): id is string => typeof id === "string" && id !== ""),
      ),
    ];
    if (linkIds.length > 0) {
      const own = await tx
        .select({ id: fileLinks.id })
        .from(fileLinks)
        .where(
          and(eq(fileLinks.fileId, file.id), inArray(fileLinks.id, linkIds)),
        );
      if (own.length !== linkIds.length) {
        throw new FileDomainError("NOT_FOUND", 404);
      }
    }

    const insertedIds: string[] = [];
    for (const leg of body.legs) {
      const {
        proposedFromLinkId,
        plannedDepartureAt,
        plannedArrivalAt,
        ...legBody
      } = leg;
      const row = await insertLegInTx(tx, caller, file, legBody, {
        proposedFromLinkId: proposedFromLinkId || null,
        planned: {
          departure: plannedDepartureAt ?? null,
          arrival: plannedArrivalAt ?? null,
        },
        plannedSource: "IMPORT",
      });
      insertedIds.push(row.id);
    }
    await syncDerivedMode(tx, caller, file);

    // Events carry the final sequences, known once every leg is in place.
    const { legs } = await listLegsForFile(tx, file, caller);
    for (const leg of legs.filter((l) => insertedIds.includes(l.id))) {
      await publishFileEvent(tx, caller, "file.leg_added", file, {
        legId: leg.id,
        sequence: leg.sequence,
        segmentCode: leg.segmentCode,
        mode: leg.mode,
      });
    }
    return { legs };
  });
}
