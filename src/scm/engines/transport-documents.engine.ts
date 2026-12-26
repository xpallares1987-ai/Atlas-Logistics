/**
 * @file transport-documents.engine.ts
 * @description Pure rules of the transport documents of a shipment file:
 * level/type and type/mode matching, the release-type rule, the actions allowed
 * per status, number formatting, series prefixes and the leg range.
 * No DB, no Fastify, no I/O.
 * @module @atlas/scm/engines/transport-documents
 * @see docs/adr/0092-file-legs-documents-consolidations.md
 */
import {
  HOUSE_DOCUMENT_TYPES,
  LEG_MODES,
  MASTER_DOCUMENT_TYPES,
  SEA_DOCUMENT_TYPES,
  type FilePrimaryMode,
  type FileUserRole,
  type LegMode,
  type ReleaseType,
  type TransportDocumentLevel,
  type TransportDocumentStatus,
  type TransportDocumentType,
  type NumberSeriesType,
} from "./shipment-file.vocabulary.js";
import type {
  DcsaDocumentStatus,
  DcsaTransferType,
} from "./dcsa-ebl-lifecycle.engine.js";

// ==== 1. TYPES ====

/** What the caller may do with a document. */
export interface DocumentActions {
  edit: boolean;
  issue: boolean;
  amend: boolean;
  release: boolean;
  void: boolean;
  /** Transfer the eBL to a new holder (endorse or pledge). */
  endorse: boolean;
  /** Surrender the eBL to the carrier, which releases the document. */
  surrender: boolean;
}

/** Holder roles a shipment file eBL can be transferred to. */
export type EblTargetRole = "SHIPPER" | "BANK" | "CONSIGNEE";

// ==== 2. CONSTANTS ====

const SEA_MODES: readonly LegMode[] = ["SEA", "BARGE"];

/** eBL record statuses in which the title can still be transferred or surrendered. */
export const EBL_OPEN_STATUSES = ["ISSUED", "ENDORSED", "PLEDGED"] as const;

/** Leg modes each document type can cover. FBL is multimodal: any of them. */
const TYPE_MODES: Record<TransportDocumentType, readonly LegMode[]> = {
  HBL: SEA_MODES,
  FBL: LEG_MODES,
  HAWB: ["AIR"],
  CMR: ["ROAD"],
  CIM: ["RAIL"],
  MBL: SEA_MODES,
  SWB: SEA_MODES,
  MAWB: ["AIR"],
};

// ==== 3. TYPE AND MODE RULES ====

/** True when a document of this level may have this type. */
export function levelAllowsType(
  level: TransportDocumentLevel,
  type: TransportDocumentType,
): boolean {
  const allowed: readonly TransportDocumentType[] =
    level === "HOUSE" ? HOUSE_DOCUMENT_TYPES : MASTER_DOCUMENT_TYPES;
  return allowed.includes(type);
}

/** True for bills of lading and sea waybills, the types with a release type. */
export function isSeaDocument(type: TransportDocumentType): boolean {
  return (SEA_DOCUMENT_TYPES as readonly TransportDocumentType[]).includes(
    type,
  );
}

/** Leg modes assumed for a file without legs, from its primary mode. */
export function modesForPrimaryMode(mode: FilePrimaryMode): readonly LegMode[] {
  switch (mode) {
    case "SEA_FCL":
    case "SEA_LCL":
      return ["SEA"];
    case "AIR":
      return ["AIR"];
    case "ROAD":
      return ["ROAD"];
    case "RAIL":
      return ["RAIL"];
    case "MULTIMODAL":
      return LEG_MODES;
  }
}

/** True when one of the modes suits the type; FBL suits any, even none. */
export function documentModeMatches(
  type: TransportDocumentType,
  modes: readonly LegMode[],
): boolean {
  if (type === "FBL") return true;
  return modes.some((mode) => TYPE_MODES[type].includes(mode));
}

// ==== 4. LIFECYCLE RULES ====

/**
 * Release-type rule: sea documents need one from ISSUED on, other types carry
 * none, and EBL is accepted on an HBL Atlas issues (it becomes an MLETR
 * record) or on a registered MBL (the fact is recorded only).
 * @returns The error code, or null when the combination is valid.
 */
export function releaseTypeError(input: {
  type: TransportDocumentType;
  releaseType: ReleaseType | null;
  issuedByAtlas: boolean;
  targetStatus: TransportDocumentStatus;
}): "RELEASE_TYPE_REQUIRED" | "RELEASE_TYPE_NOT_ALLOWED" | null {
  const { type, releaseType, issuedByAtlas, targetStatus } = input;
  if (releaseType === null) {
    const required =
      isSeaDocument(type) &&
      (targetStatus === "ISSUED" || targetStatus === "RELEASED");
    return required ? "RELEASE_TYPE_REQUIRED" : null;
  }
  const allowed =
    isSeaDocument(type) &&
    (releaseType !== "EBL" ||
      (type === "HBL" && issuedByAtlas) ||
      (type === "MBL" && !issuedByAtlas));
  return allowed ? null : "RELEASE_TYPE_NOT_ALLOWED";
}

/**
 * Actions a document offers in its status, given the caller's rights.
 * With an eBL record, release happens only by surrender, amend only before the
 * first transfer, and void is closed once the title was surrendered.
 * @param input.ebl The linked MLETR record status, or null when there is none.
 */
export function documentActions(input: {
  status: TransportDocumentStatus;
  issuedByAtlas: boolean;
  canEdit: boolean;
  canIssue: boolean;
  ebl: { status: DcsaDocumentStatus } | null;
}): DocumentActions {
  const { status, issuedByAtlas, canEdit, canIssue, ebl } = input;
  const draft = status === "DRAFT";
  const issued = status === "ISSUED";
  const base = {
    edit: canEdit && (draft || (issued && !issuedByAtlas)),
    issue: canIssue && draft,
    amend: canIssue && issued && issuedByAtlas,
    release: canEdit && issued,
    void: canEdit && status !== "VOID",
  };
  if (ebl === null) return { ...base, endorse: false, surrender: false };
  const open = (EBL_OPEN_STATUSES as readonly string[]).includes(ebl.status);
  const transferable = canIssue && issued && open;
  const closed = ebl.status === "SURRENDERED" || ebl.status === "ACCOMPLISHED";
  return {
    ...base,
    amend: base.amend && ebl.status === "ISSUED",
    release: false,
    void: base.void && !closed,
    endorse: transferable,
    surrender: transferable,
  };
}

/** DCSA transfer type that moves an eBL to a holder of the given role. */
export function eblTransferFor(
  toRole: EblTargetRole,
): Extract<DcsaTransferType, "PLEDGE_TO_BANK" | "SPECIAL_ENDORSEMENT"> {
  return toRole === "BANK" ? "PLEDGE_TO_BANK" : "SPECIAL_ENDORSEMENT";
}

/** True when a file role may issue and amend Atlas documents. */
export function canIssueOnRole(role: FileUserRole): boolean {
  return role === "FORWARDER" || role === "CARRIER";
}

/** Owner side of the milestones of a document of this level. */
export function documentOwnerSide(
  level: TransportDocumentLevel,
): "PROVIDER" | "CARRIER" {
  return level === "HOUSE" ? "PROVIDER" : "CARRIER";
}

// ==== 5. NUMBERING ====

/** Series number: prefix plus `n` zero-padded to at least `padding` digits. */
export function formatDocumentNumber(
  prefix: string,
  n: number,
  padding: number,
): string {
  return `${prefix}${String(n).padStart(padding, "0")}`;
}

const alphanumeric = (value: string): string =>
  value.replace(/[^a-z0-9]/gi, "").toUpperCase();

/** Company code used in series prefixes: group code, else the start of the id. */
export function companySeriesCode(company: {
  id: string;
  groupCode: string | null;
}): string {
  return (
    alphanumeric(company.groupCode ?? "") ||
    alphanumeric(company.id).slice(0, 6)
  );
}

/**
 * Default prefix of a company's series. HAWB and MAWB carry the company code:
 * their numbers become air waybill numbers, which are unique across companies.
 * CONSOLIDATION numbers read `CONS-<year>-`.
 */
export function defaultSeriesPrefix(
  type: NumberSeriesType,
  year: number,
  companyCode: string,
): string {
  if (type === "CONSOLIDATION") return `CONS-${year}-`;
  return type === "HAWB" || type === "MAWB"
    ? `${type}-${companyCode}-${year}-`
    : `${type}-${year}-`;
}

// ==== 6. LEG RANGE ====

/**
 * Legs covered by a document: every leg whose sequence lies between the two
 * ends, whichever comes first.
 * @returns The legs ordered by sequence, or null when an end is not found.
 */
export function legRange<L extends { id: string; sequence: number }>(
  legs: readonly L[],
  fromLegId: string,
  toLegId: string,
): L[] | null {
  const from = legs.find((l) => l.id === fromLegId);
  const to = legs.find((l) => l.id === toLegId);
  if (!from || !to) return null;
  const min = Math.min(from.sequence, to.sequence);
  const max = Math.max(from.sequence, to.sequence);
  return legs
    .filter((l) => l.sequence >= min && l.sequence <= max)
    .sort((a, b) => a.sequence - b.sequence);
}
