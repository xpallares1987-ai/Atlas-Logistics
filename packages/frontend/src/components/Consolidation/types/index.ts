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
  /** Whether a house document or the member row supplies the figures. */
  cargoSource: "HOUSE_DOCUMENT" | "MEMBER";
  /** No weight or no volume: that figure counts as 0. */
  cargoIncomplete: boolean;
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
  capacity: Capacity;
  masterCosts: MasterCost[];
  allocations: Allocation[];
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

export interface JoinInput extends CapacityForce {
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

// ==== 4. CAPACITY AND COSTS ====

/** The fields that repeat a change past the capacity block. */
export interface CapacityForce {
  forceCapacity?: boolean;
  capacityReason?: string;
}

/** The figures a refused change answers with. */
export interface CapacityFigures {
  weightPercent: number;
  volumePercent: number;
  percent: number;
}

export type CapacityUnitKind = "CONTAINER" | "ULD" | "TRUCK";

export const CAPACITY_UNIT_KINDS: readonly CapacityUnitKind[] = [
  "CONTAINER",
  "ULD",
  "TRUCK",
];

export interface CapacityUnit {
  id: string;
  unitKind: CapacityUnitKind;
  containerIsoCode: string | null;
  unitRef: string | null;
  maxPayloadKg: number;
  maxVolumeCbm: number;
  shipmentContainerId: string | null;
}

export interface Utilisation extends CapacityFigures {
  weightKg: number;
  volumeCbm: number;
  maxPayloadKg: number;
  maxVolumeCbm: number;
}

export interface StowageContainer {
  id: string;
  containerNumber: string;
  fileNumber: string;
}

export interface Capacity {
  units: CapacityUnit[];
  utilisation: Utilisation | null;
  override: { reason: string; userId: string | null; at: string | null } | null;
  shipmentContainers: StowageContainer[];
}

export interface ContainerType {
  isoCode: string;
  industryCode: string;
  description: string;
  maxPayloadKg: number;
  volumeCbm: number;
}

/** Body of a unit create or edit. */
export interface CapacityUnitInput extends CapacityForce {
  unitKind?: CapacityUnitKind;
  containerIsoCode?: string | null;
  unitRef?: string | null;
  maxPayloadKg?: number;
  maxVolumeCbm?: number;
  shipmentContainerId?: string | null;
}

export type AllocationBasis =
  "CHARGEABLE_WEIGHT" | "VOLUME_CBM" | "GROSS_WEIGHT";

export const ALLOCATION_BASES: readonly AllocationBasis[] = [
  "CHARGEABLE_WEIGHT",
  "VOLUME_CBM",
  "GROSS_WEIGHT",
];

export type CostCategory =
  | "FREIGHT_BUY"
  | "DEMURRAGE"
  | "DETENTION"
  | "WMS_STORAGE"
  | "CFS_HANDLING"
  | "CUSTOMS_DISBURSEMENT"
  | "OTHER";

export const COST_CATEGORIES: readonly CostCategory[] = [
  "FREIGHT_BUY",
  "DEMURRAGE",
  "DETENTION",
  "WMS_STORAGE",
  "CFS_HANDLING",
  "CUSTOMS_DISBURSEMENT",
  "OTHER",
];

export interface MasterCost {
  id: string;
  description: string;
  costCategory: CostCategory;
  vendorAddressId: string | null;
  vendorLabel: string | null;
  amount: number;
  currency: string;
  allocationBasis: AllocationBasis;
}

export type MasterCostInput = Omit<MasterCost, "id" | "vendorLabel">;

export interface Allocation {
  id: string;
  masterCostId: string;
  memberId: string | null;
  fileId: string;
  fileNumber: string;
  basisValue: number;
  shareRatio: number;
  amount: number;
  currency: string;
  status: "POSTED" | "PENDING_NO_SHIPMENT";
}

/** Body of a member cargo change. */
export interface MemberCargoInput extends CapacityForce {
  cargo: { packages?: number; grossWeightKg?: number; volumeCbm?: number };
}
