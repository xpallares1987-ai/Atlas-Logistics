/**
 * @file documents.ts
 * @description Frontend mirror of the transport documents of a shipment file: the read-model view and the request bodies of /api/files/:id/documents (dates are ISO strings).
 * @module @atlas/frontend/components/ShipmentFile/types/documents
 * @see docs/adr/0092-file-legs-documents-consolidations.md
 */

import type { CapacityForce } from "../../Consolidation/types/index";
import type { FileMilestone, TransportSegmentCode } from "./index";

// ==== 1. VOCABULARY ====

export type TransportDocumentLevel = "HOUSE" | "MASTER" | "SUBMASTER";
/** The levels, in the server order. */
export const TRANSPORT_DOCUMENT_LEVELS: readonly TransportDocumentLevel[] = [
  "HOUSE",
  "MASTER",
  "SUBMASTER",
];
export type TransportDocumentType =
  "HBL" | "FBL" | "HAWB" | "CMR" | "CIM" | "MBL" | "SWB" | "MAWB";
export type TransportDocumentStatus = "DRAFT" | "ISSUED" | "RELEASED" | "VOID";
export type ReleaseType = "ORIGINAL" | "TELEX" | "SEAWAY" | "EBL";
export type FreightTerms = "PREPAID" | "COLLECT";
/** State of the MLETR record behind an eBL. */
export type EblRecordStatus =
  "ISSUED" | "PLEDGED" | "ENDORSED" | "SURRENDERED" | "ACCOMPLISHED" | "VOIDED";
export type EblHolderRole = "SHIPPER" | "BANK" | "CONSIGNEE" | "CARRIER";
/** Roles an endorsement may hand the eBL to. */
export type EblTargetRole = "SHIPPER" | "BANK" | "CONSIGNEE";
export const EBL_TARGET_ROLES: readonly EblTargetRole[] = [
  "BANK",
  "CONSIGNEE",
  "SHIPPER",
];
export type EblTransferType =
  | "ORIGINAL_ISSUE"
  | "PLEDGE_TO_BANK"
  | "SPECIAL_ENDORSEMENT"
  | "SURRENDER_FOR_RELEASE"
  | "ACCOMPLISH_CARGO_RELEASE"
  | "VOID_RECORD";

// ==== 2. READ MODEL ====

/** What the caller may do with a document (server-computed). */
export interface DocumentActions {
  edit: boolean;
  issue: boolean;
  amend: boolean;
  release: boolean;
  void: boolean;
  /** Hand the eBL to another holder (eBL documents only). */
  endorse: boolean;
  /** Surrender the eBL to the carrier, which releases the document. */
  surrender: boolean;
}

/** The eBL record behind a document (server `EblSummary`). */
export interface EblSummary {
  recordId: string;
  status: EblRecordStatus;
  currentHolder: string;
  currentHolderRole: EblHolderRole;
  totalEndorsements: number;
}

/** One transport document of the read model (server `TransportDocumentView`). */
export interface TransportDocument {
  id: string;
  companyId: string;
  fileId: string | null;
  level: TransportDocumentLevel;
  documentType: TransportDocumentType;
  /** Null only on a DRAFT that Atlas will issue. */
  number: string | null;
  status: TransportDocumentStatus;
  releaseType: ReleaseType | null;
  issuedByAtlas: boolean;
  issuerAddressId: string | null;
  shipperAddressId: string | null;
  consigneeAddressId: string | null;
  notifyAddressId: string | null;
  fromLegId: string | null;
  toLegId: string | null;
  packages: number | null;
  packageType: string | null;
  grossWeightKg: number | null;
  volumeCbm: number | null;
  goodsDescription: string | null;
  marksAndNumbers: string | null;
  freightTerms: FreightTerms | null;
  placeOfIssue: string | null;
  /** ORIGINAL release only. */
  numberOfOriginals: number | null;
  revision: number;
  issuedAt: string | null;
  releasedAt: string | null;
  voidedAt: string | null;
  voidReason: string | null;
  /** Current PDF; null on registered and draft documents. */
  pdfDocumentId: string | null;
  airwayBillId: string | null;
  roadConsignmentId: string | null;
  createdAt: string | null;
  updatedAt: string | null;
  isDeleted: boolean;
  isActive: boolean;
  canEdit: boolean;
  canIssue: boolean;
  actions: DocumentActions;
  /** Segment of the first leg, or MAIN_CARRIAGE without a range. */
  segmentCode: TransportSegmentCode;
  /** The document's DOCUMENT-scope milestones. */
  milestones: FileMilestone[];
  /** Server-computed `"<name>, <city>"`; null when unset or the address is gone. */
  issuerLabel: string | null;
  shipperLabel: string | null;
  consigneeLabel: string | null;
  notifyLabel: string | null;
  /** The eBL record; null unless an Atlas-issued eBL document. */
  ebl: EblSummary | null;
}

/** One block of the eBL ledger (dates are ISO strings). */
export interface EblBlock {
  id: string;
  blockNumber: number;
  transferType: EblTransferType;
  fromParty: string;
  toParty: string;
  timestamp: string;
}

/** Result of `POST …/ebl/verify`: the hash chain checked end to end. */
export interface EblChainVerification {
  isValid: boolean;
  totalBlocks: number;
  corruptedBlockNumber?: number;
  reason?: string;
  verifiedAt: string;
}

/** `GET /api/files/:id/documents/:docId/ebl`: the record and its ledger. */
export interface EblLedger {
  record: { id: string; status: EblRecordStatus };
  blocks: EblBlock[];
  verification: EblChainVerification;
}

// ==== 3. REQUESTS ====

/** The fields a document create may send and a patch may change. */
export interface DocumentFields {
  number: string;
  /** Registered documents only: when the third party issued it. */
  issuedAt: string;
  releaseType: ReleaseType;
  issuerAddressId: string;
  shipperAddressId: string;
  consigneeAddressId: string;
  notifyAddressId: string;
  fromLegId: string;
  toLegId: string;
  packages: number;
  packageType: string;
  grossWeightKg: number;
  volumeCbm: number;
  goodsDescription: string;
  marksAndNumbers: string;
  freightTerms: FreightTerms;
  placeOfIssue: string;
  numberOfOriginals: number;
  airwayBillId: string;
  roadConsignmentId: string;
}

/** `POST /api/files/:id/documents`: a registration or an Atlas draft. */
export type CreateDocumentInput = Partial<DocumentFields> & {
  level: TransportDocumentLevel;
  documentType: TransportDocumentType;
  issuedByAtlas: boolean;
};

/** Body of `PATCH /api/files/:id/documents/:docId`; null clears a value. */
export type DocumentChanges = {
  [K in keyof DocumentFields]?: DocumentFields[K] | null;
};

/** Patch variables; the document id travels beside the body. */
export type PatchDocumentInput = DocumentChanges &
  CapacityForce & { docId: string };

/** Body of `POST …/amend`: the number, issue date and air waybill stay. */
export type AmendDocumentChanges = Omit<
  DocumentChanges,
  "number" | "issuedAt" | "airwayBillId"
>;

/** Amend variables; the document id travels beside the body. */
export type AmendDocumentInput = AmendDocumentChanges &
  CapacityForce & { docId: string };

export interface ReleaseDocumentInput {
  docId: string;
  /** Without a date the release is recorded now. */
  releasedAt?: string;
}

export interface VoidDocumentInput {
  docId: string;
  reason: string;
}

export interface EndorseEblInput {
  docId: string;
  toParty: string;
  toRole: EblTargetRole;
}

export interface SurrenderEblInput {
  docId: string;
  notes?: string;
}

/** `GET /api/files/:id/documents/:docId/issue-preview`. */
export interface IssuePreview {
  number: string;
}
