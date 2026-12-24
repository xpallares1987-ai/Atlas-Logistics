/**
 * @file documentForm.ts
 * @description Form state of the transport-document drawer: building it from a saved document, validating it and turning it into a create or patch body.
 * @module @atlas/frontend/components/ShipmentFile/lib/documentForm
 * @see docs/adr/0092-file-legs-documents-consolidations.md
 */

import { isSeaDocumentType, typesForLevel } from "./documents";
import { fromDatetimeLocal, toDatetimeLocal } from "./milestones";
import type {
  AmendDocumentChanges,
  CreateDocumentInput,
  DocumentChanges,
  FreightTerms,
  ReleaseType,
  TransportDocument,
  TransportDocumentLevel,
  TransportDocumentType,
} from "../types/index";

// ==== 1. TYPES ====

/** Display names of the picked addresses, kept beside their ids. */
export interface DocumentFormLabels {
  issuer: string | null;
  shipper: string | null;
  consignee: string | null;
  notify: string | null;
}

/** A document while it is edited: typed fields stay strings until submit. */
export interface DocumentFormState {
  level: TransportDocumentLevel;
  documentType: TransportDocumentType;
  number: string;
  /** `datetime-local` value. */
  issuedAt: string;
  releaseType: ReleaseType | null;
  issuerAddressId: string | null;
  shipperAddressId: string | null;
  consigneeAddressId: string | null;
  notifyAddressId: string | null;
  fromLegId: string | null;
  toLegId: string | null;
  packages: string;
  packageType: string;
  grossWeightKg: string;
  volumeCbm: string;
  goodsDescription: string;
  marksAndNumbers: string;
  freightTerms: FreightTerms | null;
  placeOfIssue: string;
  numberOfOriginals: string;
  airwayBillId: string | null;
  roadConsignmentId: string | null;
  labels: DocumentFormLabels;
}

// ==== 2. BUILDERS ====

/** A blank document of the level, on its first type. */
export function emptyDocumentForm(
  level: TransportDocumentLevel,
): DocumentFormState {
  return {
    level,
    documentType: typesForLevel(level)[0],
    number: "",
    issuedAt: "",
    releaseType: null,
    issuerAddressId: null,
    shipperAddressId: null,
    consigneeAddressId: null,
    notifyAddressId: null,
    fromLegId: null,
    toLegId: null,
    packages: "",
    packageType: "",
    grossWeightKg: "",
    volumeCbm: "",
    goodsDescription: "",
    marksAndNumbers: "",
    freightTerms: null,
    placeOfIssue: "",
    numberOfOriginals: "",
    airwayBillId: null,
    roadConsignmentId: null,
    labels: { issuer: null, shipper: null, consignee: null, notify: null },
  };
}

const text = (value: number | string | null): string =>
  value === null ? "" : String(value);

/** The form of a saved document, with the server's address labels. */
export function documentFormFromView(
  doc: TransportDocument,
): DocumentFormState {
  return {
    level: doc.level,
    documentType: doc.documentType,
    number: text(doc.number),
    issuedAt: toDatetimeLocal(doc.issuedAt),
    releaseType: doc.releaseType,
    issuerAddressId: doc.issuerAddressId,
    shipperAddressId: doc.shipperAddressId,
    consigneeAddressId: doc.consigneeAddressId,
    notifyAddressId: doc.notifyAddressId,
    fromLegId: doc.fromLegId,
    toLegId: doc.toLegId,
    packages: text(doc.packages),
    packageType: text(doc.packageType),
    grossWeightKg: text(doc.grossWeightKg),
    volumeCbm: text(doc.volumeCbm),
    goodsDescription: text(doc.goodsDescription),
    marksAndNumbers: text(doc.marksAndNumbers),
    freightTerms: doc.freightTerms,
    placeOfIssue: text(doc.placeOfIssue),
    numberOfOriginals: text(doc.numberOfOriginals),
    airwayBillId: doc.airwayBillId,
    roadConsignmentId: doc.roadConsignmentId,
    labels: {
      issuer: doc.issuerLabel,
      shipper: doc.shipperLabel,
      consignee: doc.consigneeLabel,
      notify: doc.notifyLabel,
    },
  };
}

// ==== 3. REQUEST BODIES ====

const textOrNull = (value: string): string | null => value.trim() || null;
const numberOrNull = (value: string): number | null =>
  value.trim() ? Number(value) : null;

/** Every field as the API takes it; null stands for an empty one. */
function fieldValues(state: DocumentFormState): Required<DocumentChanges> {
  return {
    number: textOrNull(state.number),
    issuedAt: fromDatetimeLocal(state.issuedAt) ?? null,
    releaseType: state.releaseType,
    issuerAddressId: state.issuerAddressId,
    shipperAddressId: state.shipperAddressId,
    consigneeAddressId: state.consigneeAddressId,
    notifyAddressId: state.notifyAddressId,
    fromLegId: state.fromLegId,
    toLegId: state.toLegId,
    packages: numberOrNull(state.packages),
    packageType: textOrNull(state.packageType),
    grossWeightKg: numberOrNull(state.grossWeightKg),
    volumeCbm: numberOrNull(state.volumeCbm),
    goodsDescription: textOrNull(state.goodsDescription),
    marksAndNumbers: textOrNull(state.marksAndNumbers),
    freightTerms: state.freightTerms,
    placeOfIssue: textOrNull(state.placeOfIssue),
    numberOfOriginals: numberOrNull(state.numberOfOriginals),
    airwayBillId: state.airwayBillId,
    roadConsignmentId: state.roadConsignmentId,
  };
}

/**
 * The body of `POST /documents`: filled fields only. A draft Atlas will issue
 * carries no number and no issue date (the server refuses the number).
 */
export function documentFormToCreateBody(
  state: DocumentFormState,
  issuedByAtlas: boolean,
): CreateDocumentInput {
  const values = fieldValues(state);
  if (issuedByAtlas) {
    values.number = null;
    values.issuedAt = null;
  }
  return {
    ...Object.fromEntries(
      Object.entries(values).filter(([, value]) => value !== null),
    ),
    level: state.level,
    documentType: state.documentType,
    issuedByAtlas,
  };
}

/** The body of `PATCH /documents/:docId`: changed keys only, null to clear. */
export function documentFormToPatchBody(
  state: DocumentFormState,
  original: TransportDocument,
): DocumentChanges {
  // Both sides go through the form, so the seconds a `datetime-local` input
  // drops do not count as a change.
  const before = fieldValues(documentFormFromView(original));
  return Object.fromEntries(
    Object.entries(fieldValues(state)).filter(
      ([key, value]) => value !== before[key as keyof DocumentChanges],
    ),
  );
}

/** The body of `POST /documents/:docId/amend`: the changed, amendable keys. */
export function documentFormToAmendBody(
  state: DocumentFormState,
  original: TransportDocument,
): AmendDocumentChanges {
  const {
    number: _number,
    issuedAt: _issuedAt,
    airwayBillId: _airwayBillId,
    ...changes
  } = documentFormToPatchBody(state, original);
  return changes;
}

// ==== 4. VALIDATION ====

const validation = (name: string): string =>
  `shipmentFile.documents.validation.${name}`;

/**
 * Field errors as i18n keys; an empty object means the form may be sent.
 * A registration needs a number and, on sea types, a release type.
 */
export function validateDocumentForm(
  state: DocumentFormState,
  mode: "register" | "draft",
): Record<string, string> {
  const errors: Record<string, string> = {};
  if (mode === "register") {
    if (!state.number.trim()) errors.number = validation("numberRequired");
    if (isSeaDocumentType(state.documentType) && !state.releaseType) {
      errors.releaseType = validation("releaseTypeRequired");
    }
  }
  if (!state.fromLegId !== !state.toLegId) {
    errors[state.fromLegId ? "toLegId" : "fromLegId"] =
      validation("rangeIncomplete");
  }
  for (const field of ["packages", "grossWeightKg", "volumeCbm"] as const) {
    const value = numberOrNull(state[field]);
    if (value === null) continue;
    if (!Number.isFinite(value) || value < 0) {
      errors[field] = validation("nonNegative");
    } else if (field === "packages" && !Number.isInteger(value)) {
      errors[field] = validation("wholeNumber");
    }
  }
  const originals = numberOrNull(state.numberOfOriginals);
  if (
    originals !== null &&
    !(Number.isInteger(originals) && originals >= 1 && originals <= 10)
  ) {
    errors.numberOfOriginals = validation("originalsRange");
  }
  return errors;
}
