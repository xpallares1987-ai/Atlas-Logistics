/**
 * @file documents.ts
 * @description Pure helpers for the transport-document panel: grouping by level, the leg-range text, the types of each level and error copy keys.
 * @module @atlas/frontend/components/ShipmentFile/lib/documents
 * @see docs/adr/0092-file-legs-documents-consolidations.md
 */

import type { TFunction } from "i18next";
import {
  TRANSPORT_DOCUMENT_LEVELS,
  type FileLeg,
  type TransportDocument,
  type TransportDocumentLevel,
  type TransportDocumentType,
} from "../types/index";

// ==== 1. LEVELS AND TYPES ====

const HOUSE_TYPES: readonly TransportDocumentType[] = [
  "HBL",
  "FBL",
  "HAWB",
  "CMR",
  "CIM",
];
const MASTER_TYPES: readonly TransportDocumentType[] = ["MBL", "SWB", "MAWB"];
const SEA_TYPES: readonly TransportDocumentType[] = [
  "HBL",
  "FBL",
  "MBL",
  "SWB",
];

/** Document types a level allows (mirrors the server engine). */
export function typesForLevel(
  level: TransportDocumentLevel,
): TransportDocumentType[] {
  return [...(level === "HOUSE" ? HOUSE_TYPES : MASTER_TYPES)];
}

/** True for bills of lading and sea waybills, the types with a release type. */
export function isSeaDocumentType(type: TransportDocumentType): boolean {
  return SEA_TYPES.includes(type);
}

/** Documents per level, house first; levels without documents are left out. */
export function groupDocumentsByLevel(
  docs: readonly TransportDocument[],
): Array<{ level: TransportDocumentLevel; docs: TransportDocument[] }> {
  return TRANSPORT_DOCUMENT_LEVELS.map((level) => ({
    level,
    docs: docs.filter((doc) => doc.level === level),
  })).filter((group) => group.docs.length > 0);
}

// ==== 2. LEG RANGE ====

/**
 * `"Legs 2–3: <from> → <to>"` for a document's leg range, whichever end comes
 * first; null without a range or when an end is not among the legs.
 */
export function legRangeText(
  legs: readonly FileLeg[],
  fromLegId: string | null,
  toLegId: string | null,
  t: TFunction,
): string | null {
  const from = legs.find((leg) => leg.id === fromLegId);
  const to = legs.find((leg) => leg.id === toLegId);
  if (!from || !to) return null;
  const [first, last] = from.sequence <= to.sequence ? [from, to] : [to, from];
  const places = {
    from: first.fromLabel ?? "?",
    to: last.toLabel ?? "?",
  };
  return first.id === last.id
    ? t("shipmentFile.documents.range.single", {
        ...places,
        sequence: first.sequence,
      })
    : t("shipmentFile.documents.range.multiple", {
        ...places,
        first: first.sequence,
        last: last.sequence,
      });
}

// ==== 3. ERROR COPY ====

/** Server error codes of the document endpoints with their own copy. */
export const DOCUMENT_ERROR_CODES = [
  "DOCUMENT_LEVEL_TYPE_MISMATCH",
  "DOCUMENT_MODE_MISMATCH",
  "DOCUMENT_NUMBER_REQUIRED",
  "DOCUMENT_NUMBER_NOT_ALLOWED",
  "DOCUMENT_NUMBER_TAKEN",
  "DOCUMENT_NUMBER_CONFLICT",
  "DOCUMENT_RANGE_REQUIRED",
  "DOCUMENT_RANGE_INVALID",
  "DOCUMENT_STATUS_INVALID",
  "DOCUMENT_ISSUE_NOT_ALLOWED",
  "RELEASE_TYPE_REQUIRED",
  "RELEASE_TYPE_NOT_ALLOWED",
  "VOID_REASON_REQUIRED",
  "DOCUMENT_RENDER_FAILED",
  "AWB_NUMBER_TAKEN",
  "LEG_IN_USE_BY_DOCUMENT",
  "EBL_REQUIRES_PRIMARY_SHIPMENT",
  "EBL_NOT_ENABLED",
  "EBL_TRANSITION_INVALID",
  "EBL_RECORD_SURRENDERED",
  "EBL_AMEND_LOCKED",
  "EBL_STEP_UP_REQUIRED",
  "EBL_STEP_UP_FAILED",
  "EBL_PASSKEY_NOT_REGISTERED",
  "CAPACITY_EXCEEDED",
  "CAPACITY_REASON_REQUIRED",
  "ALLOCATION_RECONCILED",
] as const;

const KNOWN_DOCUMENT_ERRORS = new Set<string>(DOCUMENT_ERROR_CODES);

/** i18n key for a server error code; unknown codes get the file error. */
export function documentErrorKey(code: string): string {
  return KNOWN_DOCUMENT_ERRORS.has(code)
    ? `shipmentFile.documents.errors.${code}`
    : "shipmentFile.error";
}
