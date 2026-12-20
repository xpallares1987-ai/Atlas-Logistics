/**
 * @file index.ts
 * @description Frontend mirror of the /api/files response shapes and request bodies (enum unions restated locally; dates are ISO strings).
 * @module @atlas/frontend/components/ShipmentFile/types
 * @see docs/adr/0091-role-aware-door-to-door-shipment-file.md
 */

// ==== 1. VOCABULARY ====

export type FileUserRole =
  | "SELLER"
  | "BUYER"
  | "TRADER"
  | "FORWARDER"
  | "CUSTOMS_BROKER"
  | "CARRIER"
  | "WAREHOUSE";
export type FilePrincipal = "SELLER" | "BUYER";
/** Who arranges a phase on a TRADER file (mirrors the server vocabulary). */
export type TraderParty = "SUPPLIER" | "TRADER" | "CUSTOMER" | "CONFLICT";
export type CorrectionField = "ACTUAL" | "PLANNED";
export type FilePrimaryMode =
  "SEA_FCL" | "SEA_LCL" | "AIR" | "ROAD" | "RAIL" | "MULTIMODAL";
export type IncotermRule =
  | "EXW"
  | "FCA"
  | "FAS"
  | "FOB"
  | "CFR"
  | "CIF"
  | "CPT"
  | "CIP"
  | "DAP"
  | "DPU"
  | "DDP";
/** The 11 Incoterms 2020 rules, in the ICC order (mirrors the server vocabulary). */
export const INCOTERM_RULES: readonly IncotermRule[] = [
  "EXW",
  "FCA",
  "FAS",
  "FOB",
  "CFR",
  "CIF",
  "CPT",
  "CIP",
  "DAP",
  "DPU",
  "DDP",
];
export type SegmentCode =
  | "COMMERCIAL_ORDER"
  | "PRODUCTION"
  | "ORIGIN_LOADING"
  | "EXPORT_CLEARANCE"
  | "PRE_CARRIAGE"
  | "MAIN_CARRIAGE"
  | "CARGO_INSURANCE"
  | "DEST_UNLOADING"
  | "IMPORT_CLEARANCE"
  | "ON_CARRIAGE"
  | "FINAL_UNLOADING";
export type SegmentOwnership =
  "OWN" | "COUNTERPARTY" | "PROVIDER_SCOPE" | "OUT_OF_SCOPE";
export type FileOpsStatus =
  | "DRAFT"
  | "ORDERED"
  | "PLANNED"
  | "CARGO_READY"
  | "HANDED_OVER"
  | "EXPORT_CLEARED"
  | "IN_TRANSIT"
  | "ARRIVED"
  | "IMPORT_CLEARED"
  | "RELEASED"
  | "DELIVERED"
  | "EQUIPMENT_RETURNED"
  | "OPS_COMPLETE"
  | "CANCELLED";
export type FileFinancialStatus = "OPEN";
export type MilestoneScopeType =
  "FILE" | "SEGMENT" | "LEG" | "DOCUMENT" | "EQUIPMENT";
export type MilestoneOwnerSide =
  "SELLER" | "BUYER" | "CARRIER" | "AUTHORITY" | "PROVIDER";
export type MilestoneSource =
  "MANUAL" | "SYSTEM" | "EDI" | "DCSA" | "IATA" | "PCS" | "AEAT" | "IMPORT";
export type MilestoneCode =
  | "ORDER_PLACED"
  | "ORDER_CONFIRMED"
  | "ORDER_CHANGED"
  | "PRODUCTION_PLANNED"
  | "PRODUCTION_STARTED"
  | "INSPECTION_DONE"
  | "CARGO_READY"
  | "EMPTY_RELEASED"
  | "EMPTY_PICKED_UP"
  | "STUFFED"
  | "VGM_SUBMITTED"
  | "LOADED_AT_ORIGIN"
  | "EXPORT_LODGED"
  | "EXPORT_RELEASED"
  | "EXITED"
  | "PICKED_UP"
  | "GATE_IN_FULL"
  | "DELIVERED_PER_INCOTERM"
  | "BOOKING_CONFIRMED"
  | "SI_SUBMITTED"
  | "CY_CUTOFF"
  | "SI_CUTOFF"
  | "VGM_CUTOFF"
  | "ENS_CUTOFF"
  | "DOC_CUTOFF"
  | "SHIPPED_ON_BOARD"
  | "DEPARTED"
  | "TRANSHIPPED"
  | "ARRIVED"
  | "DISCHARGED"
  | "INSURANCE_DECLARED"
  | "CERTIFICATE_ISSUED"
  | "UNLOADED_AT_ARRIVAL"
  | "ENS_ACCEPTED"
  | "GOODS_PRESENTED"
  | "IMPORT_LODGED"
  | "CIRCUIT_ASSIGNED"
  | "RELEASED_CUSTOMS"
  | "HEALTH_CLEARED"
  | "RELEASED_CARRIER"
  | "GATE_OUT_FULL"
  | "OUT_FOR_DELIVERY"
  | "DELIVERED"
  | "UNLOADED"
  | "EMPTY_RETURNED";
export type FileLinkRole =
  | "PRIMARY_SHIPMENT"
  | "HOUSE_SHIPMENT"
  | "PURCHASE_ORDER"
  | "BOOKING"
  | "AIRWAY_BILL"
  | "ROAD_CONSIGNMENT"
  | "CUSTOMS_CLEARANCE"
  | "COMMERCIAL_CONTRACT";

// ==== 2. ROW & AGGREGATE SHAPES ====

/** Audit columns shared by every row (ISO strings over JSON). */
interface AuditFields {
  createdAt: string | null;
  updatedAt: string | null;
}

export interface ShipmentFileRow extends AuditFields {
  id: string;
  companyId: string;
  fileNumber: string;
  title: string | null;
  userRole: FileUserRole;
  actingFor: FilePrincipal | null;
  sellerAddressId: string | null;
  buyerAddressId: string | null;
  primaryMode: FilePrimaryMode;
  incotermRule: IncotermRule | null;
  incotermVersion: string;
  incotermNamedPlace: string | null;
  namedPlaceAddressId: string | null;
  originAddressId: string | null;
  destinationAddressId: string | null;
  fcaOnboardBlRequested: boolean;
  namedPlaceIsSellerPremises: boolean | null;
  /** Trader files only: the purchase-side contract. */
  purchaseIncotermRule: IncotermRule | null;
  purchaseIncotermVersion: string | null;
  purchaseIncotermNamedPlace: string | null;
  purchaseNamedPlaceIsSellerPremises: boolean | null;
  opsStatus: FileOpsStatus;
  financialStatus: FileFinancialStatus;
  cancelledAt: string | null;
  incotermDeliveredAt: string | null;
}

export interface FileSegment extends AuditFields {
  id: string;
  fileId: string;
  segmentCode: SegmentCode;
  sequence: number;
  arranges: FilePrincipal | null;
  pays: FilePrincipal | null;
  risk: FilePrincipal | null;
  ownership: SegmentOwnership | null;
  inServiceScope: boolean;
  overrideArranges: FilePrincipal | null;
  overrideReason: string | null;
  /** Trader files: who arranges the phase under the purchase Incoterm. */
  purchaseArranges: FilePrincipal | null;
  /** Trader files: who arranges the phase; null on other roles or when unknown. */
  party: TraderParty | null;
  /** True while the trader bears risk in this phase. */
  inTraderRiskWindow: boolean;
}

export interface FileMilestone extends AuditFields {
  id: string;
  fileId: string;
  segmentId: string | null;
  scopeType: MilestoneScopeType;
  scopeRefId: string;
  code: MilestoneCode;
  occurrence: number;
  ownerSide: MilestoneOwnerSide;
  plannedAt: string | null;
  estimatedAt: string | null;
  actualAt: string | null;
  isDeadline: boolean;
  source: MilestoneSource;
  sourceCode: string | null;
  sourceTrustRank: number;
  quantity: number | null;
  quantityUnit: string | null;
  /** Server-computed: the caller may plan, estimate, record and correct it. */
  editable: boolean;
  /** Server-computed: the caller may only report what they know (counterparty trust). */
  reportable: boolean;
  /** Server-computed: number of rows in the corrections history. */
  correctionCount: number;
}

export interface FileLink extends AuditFields {
  id: string;
  fileId: string;
  companyId: string;
  linkRole: FileLinkRole;
  shipmentId: string | null;
  purchaseOrderId: string | null;
  bookingId: string | null;
  airwayBillId: string | null;
  roadConsignmentId: string | null;
  customsClearanceId: string | null;
  commercialContractId: string | null;
  /** Display number of the linked record (server-computed); null when unknown. */
  label: string | null;
}

/** `GET /api/files/:id` and `GET /api/files/by-shipment/:shipmentId`. */
export interface FileAggregate {
  file: ShipmentFileRow;
  segments: FileSegment[];
  milestones: FileMilestone[];
  links: FileLink[];
  riskTransferPoint: SegmentCode | null;
  /** Trader files only: where risk passes under the purchase Incoterm. */
  purchaseRiskTransferPoint: SegmentCode | null;
  costTransferPoint: SegmentCode | null;
  isCRule: boolean;
}

/**
 * Response of `POST /api/files/:id/milestones` and
 * `PATCH /api/files/:id/milestones/:milestoneId`.
 */
export interface MilestoneMutationResult {
  milestone: FileMilestone;
  opsStatus: FileOpsStatus;
}

/** `GET /api/files` list row. */
export type FileListItem = ShipmentFileRow & {
  primaryShipmentId: string | null;
};

// ==== 3. REQUESTS ====

/** List filters; `q` is the free-text search param the backend accepts. */
export interface FileListFilters {
  status?: FileOpsStatus;
  role?: FileUserRole;
  incoterm?: IncotermRule;
  q?: string;
}

export interface PatchFileInput {
  title?: string | null;
  role?: FileUserRole;
  actingFor?: FilePrincipal | null;
  /** Changing the mode re-ensures the template milestones (for example equipment rows). */
  primaryMode?: FilePrimaryMode;
  incotermRule?: IncotermRule | null;
  incotermNamedPlace?: string | null;
  namedPlaceIsSellerPremises?: boolean | null;
  /** Purchase fields are accepted only on TRADER files (non-null values). */
  purchaseIncotermRule?: IncotermRule | null;
  purchaseIncotermNamedPlace?: string | null;
  purchaseNamedPlaceIsSellerPremises?: boolean | null;
  fcaOnboardBlRequested?: boolean;
  sellerAddressId?: string | null;
  buyerAddressId?: string | null;
  namedPlaceAddressId?: string | null;
  originAddressId?: string | null;
  destinationAddressId?: string | null;
}

export interface PatchSegmentInput {
  segmentCode: SegmentCode;
  inServiceScope?: boolean;
  /** Null clears the override. */
  overrideArranges?: FilePrincipal | null;
  overrideReason?: string;
}

/**
 * Manual milestone add. The server derives owner side, deadline flag and scope
 * from its templates table and validates code, segment and occurrence.
 */
export interface AddMilestoneInput {
  segmentCode: SegmentCode;
  code: MilestoneCode;
  /** Above 0 only for repeatable codes (TRANSHIPPED), at most 20. */
  occurrence?: number;
  plannedAt?: string | null;
  estimatedAt?: string;
  actualAt?: string;
}

export interface PatchMilestoneInput {
  milestoneId: string;
  plannedAt?: string | null;
  /** Null clears the estimate (no history row). */
  estimatedAt?: string | null;
  /** Null clears the actual; the server requires `correctionReason` for it. */
  actualAt?: string | null;
  correctionReason?: string;
}

// ==== 4. HISTORY & LINK CANDIDATES ====

/** One audited correction of a milestone's actual or planned date. */
export interface MilestoneCorrection {
  id: string;
  milestoneId: string;
  fileId: string;
  field: CorrectionField;
  previousAt: string | null;
  newAt: string | null;
  previousSource: MilestoneSource | null;
  previousTrustRank: number | null;
  /** Null on PLANNED rows (source and trust describe the actual date only). */
  newSource: MilestoneSource | null;
  newTrustRank: number | null;
  reason: string | null;
  /** Null for a system write. */
  userId: string | null;
  /** Null when the author is gone or the write was a system write. */
  userEmail: string | null;
  createdAt: string;
}

/** One recorded estimate of a milestone. */
export interface MilestoneEstimate {
  id: string;
  milestoneId: string;
  estimatedAt: string;
  recordedAt: string;
  source: MilestoneSource;
  sourceCode: string | null;
}

/** `GET /api/files/:id/milestones/:milestoneId/history`, newest first. */
export interface MilestoneHistory {
  corrections: MilestoneCorrection[];
  estimates: MilestoneEstimate[];
}

/** Link target types a candidates search accepts. */
export type LinkCandidateType = Exclude<FileLinkRole, "PRIMARY_SHIPMENT">;

export interface LinkCandidate {
  id: string;
  label: string;
  sublabel: string | null;
  alreadyLinked: boolean;
}

/** `POST /api/files/:id/links` body: the role plus the one matching target id. */
export interface AddLinkInput {
  linkRole: FileLinkRole;
  shipmentId?: string;
  purchaseOrderId?: string;
  bookingId?: string;
  airwayBillId?: string;
  roadConsignmentId?: string;
  customsClearanceId?: string;
  commercialContractId?: string;
}

/** Badge tones for a segment's ownership. */
export type SegmentTone =
  "own" | "counterparty" | "provider" | "out" | "unknown";
