/**
 * @file transport-document-pdf.ts
 * @description PDF of the transport documents Atlas issues (ADR 0092): the
 * render payload per document type, rendering, storage and the read that
 * re-renders a missing file from the stored payload (never storing that copy).
 * @module @atlas/modules/shipment-files/transport-document-pdf
 * @see docs/adr/0092-file-legs-documents-consolidations.md
 */
import fs from "node:fs";
import path from "node:path";
import { asc, eq, inArray } from "drizzle-orm";
import { logger } from "../../config/logger.js";
import { db } from "../../db/index.js";
import {
  addresses,
  documents,
  fileLegs,
  type TransportDocumentRow,
} from "../../db/schema/index.js";
import type {
  LegMode,
  TransportDocumentType,
} from "../../scm/engines/shipment-file.vocabulary.js";
import { legRange } from "../../scm/engines/transport-documents.engine.js";
import { DocumentSignerService } from "../../services/documents/document-signer.service.js";
import type { DbTx } from "./file-backfill.service.js";
import { loadAddressLabels, placeLabel } from "./file-legs.service.js";
import { loadFileForCaller } from "./file-milestones.service.js";
import { FileDomainError, type FileCaller } from "./shipment-files.schemas.js";
import { TRANSPORT_PDF_ID_PREFIX } from "./transport-pdf-id.js";
import { loadDocument } from "./transport-documents.service.js";

// ==== 1. TYPES ====

export { TRANSPORT_PDF_ID_PREFIX };

/** Printed in every box whose value is not known. */
const UNKNOWN = "—";

export type TransportRenderType = "HBL" | "AWB" | "ECMR" | "CIM";

/** A leg of the document's range, with its addresses resolved. */
export interface RenderLeg {
  mode: LegMode;
  fromLabel: string | null;
  toLabel: string | null;
  carrierLabel: string | null;
  fromUnLocode: string | null;
  toUnLocode: string | null;
  transportMeansName: string | null;
  transportRef: string | null;
}

export interface RenderInput {
  doc: TransportDocumentRow;
  number: string;
  revision: number;
  parties: {
    issuer: string | null;
    shipper: string | null;
    consignee: string | null;
    notify: string | null;
  };
  /** Legs of the range in order; empty without a range. */
  legs: RenderLeg[];
  issuedAt: Date;
}

const HBL_TITLES = {
  HBL: "HOUSE BILL OF LADING",
  FBL: "FIATA MULTIMODAL BILL OF LADING",
  MBL: "MASTER BILL OF LADING",
  SWB: "SEA WAYBILL",
} as const;

// ==== 2. PAYLOAD ====

export function renderTypeFor(
  type: TransportDocumentType,
): TransportRenderType {
  switch (type) {
    case "HBL":
    case "FBL":
    case "MBL":
    case "SWB":
      return "HBL";
    case "HAWB":
    case "MAWB":
      return "AWB";
    case "CMR":
      return "ECMR";
    case "CIM":
      return "CIM";
  }
}

const known = <T>(value: T | null | undefined): T | typeof UNKNOWN =>
  value === null || value === undefined || value === "" ? UNKNOWN : value;

/** IATA code from a UN/LOCODE (`ESMAD` → `MAD`), or "---". */
const airportCode = (unLocode: string | null | undefined): string =>
  unLocode && /[a-z]{3}$/i.test(unLocode)
    ? unLocode.slice(-3).toUpperCase()
    : "---";

/** `"<n>. <MODE> <from> → <to> <means/ref>"`. */
function routingLine(leg: RenderLeg, index: number): string {
  const means = [leg.transportMeansName, leg.transportRef]
    .filter(Boolean)
    .join("/");
  return `${index + 1}. ${leg.mode} ${known(leg.fromLabel)} → ${known(leg.toLabel)} ${known(means)}`;
}

/** Goods description followed by the marks and numbers, when there are any. */
function goodsText(doc: TransportDocumentRow): string {
  const marks = doc.marksAndNumbers ? ` Marks: ${doc.marksAndNumbers}` : "";
  return `${known(doc.goodsDescription)}${marks}`;
}

/** The legs of these modes; every leg of the range when none matches. */
function carriageLegs(
  legs: RenderLeg[],
  modes: readonly LegMode[],
): RenderLeg[] {
  const matching = legs.filter((l) => modes.includes(l.mode));
  return matching.length > 0 ? matching : legs;
}

function hblPayload(input: RenderInput, title: string) {
  const { doc, parties, legs, revision } = input;
  const sea = carriageLegs(legs, ["SEA", "BARGE"]);
  return {
    title,
    blNumber: input.number,
    shipmentId: known(doc.fileId),
    issueDate: input.issuedAt.toISOString().slice(0, 10),
    shipper: known(parties.shipper),
    consignee: known(parties.consignee),
    notifyParty: known(parties.notify),
    placeOfReceipt: known(legs[0]?.fromLabel),
    placeOfDelivery: known(legs.at(-1)?.toLabel),
    portOfLoading: known(sea[0]?.fromLabel),
    portOfDischarge: known(sea.at(-1)?.toLabel),
    vessel: known(sea[0]?.transportMeansName),
    voyage: known(sea[0]?.transportRef),
    routing: legs.map(routingLine),
    containers: [],
    commodities: [
      {
        description: goodsText(doc),
        pieces: known(doc.packages),
        grossWeightKg: known(doc.grossWeightKg),
        volumeCbm: known(doc.volumeCbm),
      },
    ],
    freightTerms: known(doc.freightTerms),
    releaseType: known(doc.releaseType),
    ...(doc.releaseType === "ORIGINAL" && doc.numberOfOriginals
      ? { numberOfOriginals: doc.numberOfOriginals }
      : {}),
    placeOfIssue: known(doc.placeOfIssue),
    ...(revision > 0 ? { amendment: revision } : {}),
  };
}

function awbPayload(input: RenderInput) {
  const { doc, parties, legs } = input;
  const air = legs.filter((l) => l.mode === "AIR");
  const origin = airportCode(air[0]?.fromUnLocode);
  const destination = airportCode(air.at(-1)?.toUnLocode);
  const party = (name: string | null) => ({
    name: known(name),
    address: UNKNOWN,
    country: UNKNOWN,
    contact: UNKNOWN,
  });
  return {
    awbNumber: input.number,
    airline: known(air[0]?.carrierLabel),
    airlineName: known(air[0]?.carrierLabel),
    originAirport: origin,
    destinationAirport: destination,
    airportOfDeparture: origin,
    airportOfDestination: destination,
    flightNumber: known(air[0]?.transportRef),
    flightDate: UNKNOWN,
    shipperData: party(parties.shipper),
    consigneeData: party(parties.consignee),
    issuingAgentData: {
      name: known(parties.issuer),
      city: known(doc.placeOfIssue),
      iataCode: UNKNOWN,
      cassAddress: UNKNOWN,
    },
    handlingInfo: UNKNOWN,
    specialHandlingCodes: [UNKNOWN],
    // A string, so a count of 0 is not read as "unset" by the renderer.
    pieces: String(known(doc.packages)),
    totalPieces: known(doc.packages),
    grossWeightKg: known(doc.grossWeightKg),
    volumeCbm: known(doc.volumeCbm),
    chargeableWeightKg: UNKNOWN,
    rateClass: UNKNOWN,
    ratePerKg: UNKNOWN,
    freightCharge: UNKNOWN,
    chargesCode:
      doc.freightTerms === "COLLECT"
        ? "CC (Collect)"
        : doc.freightTerms === "PREPAID"
          ? "PP (Prepaid)"
          : UNKNOWN,
    natureOfGoods: goodsText(doc),
    eAwbCertified: false,
  };
}

function cmrPayload(input: RenderInput) {
  const { doc, parties, legs } = input;
  const road = carriageLegs(legs, ["ROAD"]);
  return {
    consignmentNumber: input.number,
    senderName: known(parties.shipper),
    senderAddress: UNKNOWN,
    senderCountry: UNKNOWN,
    consigneeName: known(parties.consignee),
    consigneeAddress: UNKNOWN,
    consigneeCountry: UNKNOWN,
    carrier: known(road[0]?.carrierLabel),
    carrierName: known(road[0]?.carrierLabel),
    carrierVat: UNKNOWN,
    vehicleReg: known(road[0]?.transportRef),
    tractorPlate: known(road[0]?.transportRef),
    trailerPlate: UNKNOWN,
    driverName: UNKNOWN,
    originCity: known(legs[0]?.fromLabel),
    destinationCity: known(legs.at(-1)?.toLabel),
    pickupDate: UNKNOWN,
    deliveryDate: UNKNOWN,
    totalPallets: known(doc.packages),
    grossWeightKg: known(doc.grossWeightKg),
    totalGrossWeightKg: known(doc.grossWeightKg),
    adrGoods: UNKNOWN,
    isAdrHazardous: false,
    adrTotalPoints: 0,
    orangePlatesRequired: false,
    goodsDescription: goodsText(doc),
    specialInstructions: UNKNOWN,
  };
}

function cimPayload(input: RenderInput) {
  const { doc, parties, legs } = input;
  const rail = carriageLegs(legs, ["RAIL"]);
  return {
    cimNumber: input.number,
    senderName: known(parties.shipper),
    senderAddress: UNKNOWN,
    senderVat: UNKNOWN,
    consigneeName: known(parties.consignee),
    consigneeAddress: UNKNOWN,
    consigneeVat: UNKNOWN,
    originTerminalName: known(rail[0]?.fromLabel),
    destinationTerminalName: known(rail.at(-1)?.toLabel),
    railwayUndertakingRu: known(rail[0]?.carrierLabel),
    gaugeTransferTerminalName: UNKNOWN,
    customsStatus: UNKNOWN,
    totalGrossMassTonnes:
      doc.grossWeightKg === null ? UNKNOWN : doc.grossWeightKg / 1000,
    responsibleRailwayOfficer: UNKNOWN,
    allocations: [],
  };
}

/**
 * The data handed to `renderPdf`. Every box the renderer would otherwise fill
 * with a sample value carries the document's value or "—".
 */
export function buildRenderPayload(input: RenderInput): {
  renderType: TransportRenderType;
  payload: Record<string, unknown>;
} {
  const type = input.doc.documentType;
  switch (type) {
    case "HBL":
    case "FBL":
    case "MBL":
    case "SWB":
      return {
        renderType: "HBL",
        payload: hblPayload(input, HBL_TITLES[type]),
      };
    case "HAWB":
    case "MAWB":
      return { renderType: "AWB", payload: awbPayload(input) };
    case "CMR":
      return { renderType: "ECMR", payload: cmrPayload(input) };
    case "CIM":
      return { renderType: "CIM", payload: cimPayload(input) };
  }
}

// ==== 3. RENDER AND STORE ====

/** Renders a payload; any failure is DOCUMENT_RENDER_FAILED (500). */
async function render(
  renderType: TransportRenderType,
  payload: Record<string, unknown>,
): Promise<Buffer> {
  try {
    return await DocumentSignerService.renderPdf(renderType, payload);
  } catch (err) {
    logger.error({ err, renderType }, "transport document render failed");
    throw new FileDomainError("DOCUMENT_RENDER_FAILED", 500);
  }
}

export async function renderDocumentPdf(
  input: RenderInput,
): Promise<{ bytes: Buffer; payload: Record<string, unknown> }> {
  const { renderType, payload } = buildRenderPayload(input);
  return { bytes: await render(renderType, payload), payload };
}

/** Writes the bytes to the document's storage path. Throws when it cannot. */
export function writeDocumentPdf(documentId: string, bytes: Buffer): void {
  const target = DocumentSignerService.storagePath(documentId);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, bytes);
}

/**
 * Stores the sealed bytes of an issue or amend; a failure is only logged and
 * later reads re-render.
 */
export function cacheDocumentPdf(documentId: string, bytes: Buffer): void {
  try {
    writeDocumentPdf(documentId, bytes);
  } catch (err) {
    logger.warn({ err, documentId }, "could not store transport document PDF");
  }
}

// ==== 4. DATABASE READS ====

/** Party labels and range legs of a document, ready to render. */
export async function loadRenderParts(
  tx: DbTx,
  doc: TransportDocumentRow,
): Promise<Pick<RenderInput, "parties" | "legs">> {
  const fileLegRows = await tx
    .select()
    .from(fileLegs)
    .where(eq(fileLegs.fileId, doc.fileId ?? ""))
    .orderBy(asc(fileLegs.sequence));
  const range =
    doc.fromLegId && doc.toLegId
      ? (legRange(fileLegRows, doc.fromLegId, doc.toLegId) ?? [])
      : [];
  const labels = await loadAddressLabels(tx, [
    doc.issuerAddressId,
    doc.shipperAddressId,
    doc.consigneeAddressId,
    doc.notifyAddressId,
    ...range.flatMap((l) => [
      l.fromAddressId,
      l.toAddressId,
      l.performingCarrierAddressId ?? l.contractingCarrierAddressId,
    ]),
  ]);
  const endIds = range
    .flatMap((l) => [l.fromAddressId, l.toAddressId])
    .filter((id): id is string => id !== null);
  const locodeRows =
    endIds.length === 0
      ? []
      : await tx
          .select({ id: addresses.id, unLocode: addresses.unLocode })
          .from(addresses)
          .where(inArray(addresses.id, endIds));
  const locodes = new Map(locodeRows.map((a) => [a.id, a.unLocode]));
  return {
    parties: {
      issuer: placeLabel(labels, doc.issuerAddressId),
      shipper: placeLabel(labels, doc.shipperAddressId),
      consignee: placeLabel(labels, doc.consigneeAddressId),
      notify: placeLabel(labels, doc.notifyAddressId),
    },
    legs: range.map((l) => ({
      mode: l.mode,
      fromLabel: placeLabel(labels, l.fromAddressId),
      toLabel: placeLabel(labels, l.toAddressId),
      carrierLabel: placeLabel(
        labels,
        l.performingCarrierAddressId ?? l.contractingCarrierAddressId,
      ),
      fromUnLocode: locodes.get(l.fromAddressId ?? "") ?? null,
      toUnLocode: locodes.get(l.toAddressId ?? "") ?? null,
      transportMeansName: l.transportMeansName,
      transportRef: l.transportRef,
    })),
  };
}

/**
 * The current PDF of a document and its number: the stored file, or else a
 * re-render of the stored payload. A re-rendered copy is unsealed: its hash differs from the
 * sealed `sha256_hash`, so it is never written to the storage path, which only
 * holds sealed bytes. NOT_FOUND for a document without a PDF.
 */
export async function readDocumentPdf(
  caller: FileCaller,
  fileId: string,
  docId: string,
): Promise<{ bytes: Buffer; number: string | null }> {
  const file = await loadFileForCaller(db, caller, fileId);
  const { pdfDocumentId, number } = await loadDocument(db, file.id, docId);
  if (!pdfDocumentId) throw new FileDomainError("NOT_FOUND", 404);
  const target = DocumentSignerService.storagePath(pdfDocumentId);
  if (fs.existsSync(target)) {
    return { bytes: fs.readFileSync(target), number };
  }

  const [row] = await db
    .select({ payloadData: documents.payloadData })
    .from(documents)
    .where(eq(documents.id, pdfDocumentId));
  if (!row) throw new FileDomainError("NOT_FOUND", 404);
  const payload = row.payloadData as Record<string, unknown> & {
    renderType: TransportRenderType;
  };
  return { bytes: await render(payload.renderType, payload), number };
}
