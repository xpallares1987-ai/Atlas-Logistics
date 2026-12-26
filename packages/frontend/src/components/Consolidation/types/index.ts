/**
 * @file index.ts
 * @description Wire types of the consolidation endpoints (`/api/consolidations`), as the consolidation pages and the leg lock badge read them.
 * @module @atlas/frontend/components/Consolidation/types
 * @see docs/adr/0092-file-legs-documents-consolidations.md
 */

import type {
  LegMode,
  TransportSegmentCode,
} from "../../ShipmentFile/types/index";

// ==== 1. VOCABULARY ====

/** Mirrors the server `CONSOLIDATION_TYPES`. */
export type ConsolidationType =
  "LCL_CONSOLE" | "AIR_CONSOLE" | "ROAD_GROUPAGE" | "BUYERS_CONSOLIDATION";

export const CONSOLIDATION_TYPES: readonly ConsolidationType[] = [
  "LCL_CONSOLE",
  "AIR_CONSOLE",
  "ROAD_GROUPAGE",
  "BUYERS_CONSOLIDATION",
];

/** Mirrors the server `CONSOLIDATION_STATUSES`. */
export type ConsolidationStatus = "OPEN" | "CLOSED" | "COMPLETED" | "CANCELLED";

export const CONSOLIDATION_STATUSES: readonly ConsolidationStatus[] = [
  "OPEN",
  "CLOSED",
  "COMPLETED",
  "CANCELLED",
];

/** Milestones a consolidation records and propagates to its member legs. */
export type ConsolidationMilestoneCode = "DEPARTED" | "ARRIVED" | "TRANSHIPPED";

export const CONSOLIDATION_MILESTONE_CODES: readonly ConsolidationMilestoneCode[] =
  ["DEPARTED", "ARRIVED", "TRANSHIPPED"];

/** Types a master document may have. */
export type MasterDocumentType = "MBL" | "SWB" | "MAWB";

export const MASTER_DOCUMENT_TYPES: readonly MasterDocumentType[] = [
  "MBL",
  "SWB",
  "MAWB",
];

// ==== 2. LIST AND DETAIL ====

/** One row of `GET /api/consolidations`. */
export interface ConsolidationListItem {
  id: string;
  consolidationNumber: string;
  type: ConsolidationType;
  status: ConsolidationStatus;
  mode: LegMode;
  fromLabel: string | null;
  toLabel: string | null;
  transportRef: string | null;
  memberCount: number;
}

/** The consolidation row of the detail. */
export interface Consolidation {
  id: string;
  companyId: string;
  consolidationNumber: string;
  type: ConsolidationType;
  status: ConsolidationStatus;
  parentConsolidationId: string | null;
  mode: LegMode;
}

/** The shared leg every member leg copies. */
export interface SharedLeg {
  mode: LegMode;
  fromAddressId: string | null;
  fromLabel: string | null;
  toAddressId: string | null;
  toLabel: string | null;
  contractingCarrierAddressId: string | null;
  contractingCarrierLabel: string | null;
  performingCarrierAddressId: string | null;
  performingCarrierLabel: string | null;
  transportMeansName: string | null;
  transportRef: string | null;
  imoNumber: string | null;
}

export interface ConsolidationMember {
  id: string;
  fileId: string;
  fileNumber: string;
  legId: string;
  houseDocumentId: string | null;
  houseDocumentNumber: string | null;
  packages: number | null;
  grossWeightKg: number | null;
  volumeCbm: number | null;
  joinedAt: string;
}

export interface MasterDocument {
  id: string;
  level: "MASTER" | "SUBMASTER";
  documentType: MasterDocumentType;
  number: string | null;
  status: string;
  releaseType: string | null;
  issuedAt: string | null;
}

export interface ConsolidationMilestone {
  id: string;
  code: ConsolidationMilestoneCode;
  occurrence: number;
  plannedAt: string | null;
  actualAt: string | null;
  source: string;
}

/** `GET /api/consolidations/:id`. */
export interface ConsolidationAggregate {
  consolidation: Consolidation;
  sharedLeg: SharedLeg;
  members: ConsolidationMember[];
  masterDocument: MasterDocument | null;
  milestones: ConsolidationMilestone[];
  canEdit: boolean;
  canChangeMembers: boolean;
}

// ==== 3. INPUTS AND RESULTS ====

export interface CreateConsolidationInput {
  type: ConsolidationType;
  mode: LegMode;
  transportMeansName?: string | null;
  transportRef?: string | null;
}

export interface JoinInput {
  fileId: string;
  legId?: string;
  segmentCode?: TransportSegmentCode;
  cargo?: { grossWeightKg: number; volumeCbm: number; packages?: number };
}

export interface RecordMilestoneInput {
  code: ConsolidationMilestoneCode;
  plannedAt?: string | null;
  actualAt?: string | null;
}

export interface MasterDocumentInput {
  level: "MASTER" | "SUBMASTER";
  documentType: MasterDocumentType;
  number: string;
  status: "ISSUED" | "RELEASED";
}

/** Why a member leg did not take a propagated milestone. */
export type SkipReason = "HIGHER_TRUST_ACTUAL" | "FILE_CANCELLED";

/** Answer of a milestone write: which members took it and which did not. */
export interface PropagationResult {
  milestone: ConsolidationMilestone;
  applied: string[];
  skipped: { fileId: string; fileNumber: string; reason: SkipReason }[];
}

/** One row of `GET /api/consolidations/:id/member-candidates`. */
export interface MemberCandidate {
  fileId: string;
  fileNumber: string;
  editableSegments: TransportSegmentCode[];
}
