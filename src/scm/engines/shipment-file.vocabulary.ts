/**
 * @file shipment-file.vocabulary.ts
 * @description Shared, dependency-free vocabulary of the role-aware door-to-door
 * shipment file (expediente): enum tuples used by the Drizzle schema, the pure
 * engines, the services and the API, plus parsers that map free-form legacy
 * shipment text onto the vocabulary. Pure module: no DB, no Fastify, no I/O.
 * @module @atlas/scm/engines/shipment-file.vocabulary
 * @see docs/adr/0091-role-aware-door-to-door-shipment-file.md
 */

// ==== 1. ROLES & PARTIES ====

/**
 * What the operating company is in a given file.
 *
 * Supplier decision: SUPPLIER is an access type, not a file party. A supplier
 * of goods is the commercial SELLER of the file, so a SUPPLIER user takes the
 * SELLER file role. The file engines never see SUPPLIER; it is mapped at the
 * user-role level (see ROLE_HIERARCHY_ALIASES in src/middleware/roles.ts).
 */
export const FILE_USER_ROLES = [
  "SELLER",
  "BUYER",
  "TRADER",
  "FORWARDER",
  "CUSTOMS_BROKER",
  "CARRIER",
  "WAREHOUSE",
] as const;
export type FileUserRole = (typeof FILE_USER_ROLES)[number];

/** The two commercial principals a provider role can act for. */
export const FILE_PRINCIPALS = ["SELLER", "BUYER"] as const;
export type FilePrincipal = (typeof FILE_PRINCIPALS)[number];

/** Who arranges a phase on a TRADER file (derived from the two Incoterms). */
export const TRADER_PARTIES = [
  "SUPPLIER",
  "TRADER",
  "CUSTOMER",
  "CONFLICT",
] as const;
export type TraderParty = (typeof TRADER_PARTIES)[number];

// ==== 2. MODES & INCOTERMS ====

/** Main transport mode of a file; selects the milestone template. */
export const FILE_PRIMARY_MODES = [
  "SEA_FCL",
  "SEA_LCL",
  "AIR",
  "ROAD",
  "RAIL",
  "MULTIMODAL",
] as const;
export type FilePrimaryMode = (typeof FILE_PRIMARY_MODES)[number];

/** The 11 Incoterms 2020 rules. */
export const INCOTERM_RULES = [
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
] as const;
export type IncotermRule = (typeof INCOTERM_RULES)[number];

// ==== 3. SEGMENTS & OWNERSHIP ====

/** Phase segments of the door-to-door chain, in display order. */
export const SEGMENT_CODES = [
  "COMMERCIAL_ORDER",
  "PRODUCTION",
  "ORIGIN_LOADING",
  "EXPORT_CLEARANCE",
  "PRE_CARRIAGE",
  "MAIN_CARRIAGE",
  "CARGO_INSURANCE",
  "DEST_UNLOADING",
  "IMPORT_CLEARANCE",
  "ON_CARRIAGE",
  "FINAL_UNLOADING",
] as const;
export type SegmentCode = (typeof SEGMENT_CODES)[number];

/** Editability of a segment for the file's user role. */
export const SEGMENT_OWNERSHIPS = [
  "OWN",
  "COUNTERPARTY",
  "PROVIDER_SCOPE",
  "OUT_OF_SCOPE",
] as const;
export type SegmentOwnership = (typeof SEGMENT_OWNERSHIPS)[number];

// ==== 4. STATUSES ====

/** Derived operational status chain (spec 6.5), CANCELLED set only by cancel. */
export const FILE_OPS_STATUSES = [
  "DRAFT",
  "ORDERED",
  "PLANNED",
  "CARGO_READY",
  "HANDED_OVER",
  "EXPORT_CLEARED",
  "IN_TRANSIT",
  "ARRIVED",
  "IMPORT_CLEARED",
  "RELEASED",
  "DELIVERED",
  "EQUIPMENT_RETURNED",
  "OPS_COMPLETE",
  "CANCELLED",
] as const;
export type FileOpsStatus = (typeof FILE_OPS_STATUSES)[number];

/** Reserved financial status; no logic in phase 1. */
export const FILE_FINANCIAL_STATUSES = ["OPEN"] as const;
export type FileFinancialStatus = (typeof FILE_FINANCIAL_STATUSES)[number];

// ==== 5. MILESTONES ====

export const MILESTONE_SCOPE_TYPES = [
  "FILE",
  "SEGMENT",
  "LEG",
  "DOCUMENT",
  "EQUIPMENT",
] as const;
export type MilestoneScopeType = (typeof MILESTONE_SCOPE_TYPES)[number];

export const MILESTONE_OWNER_SIDES = [
  "SELLER",
  "BUYER",
  "CARRIER",
  "AUTHORITY",
  "PROVIDER",
] as const;
export type MilestoneOwnerSide = (typeof MILESTONE_OWNER_SIDES)[number];

export const MILESTONE_SOURCES = [
  "MANUAL",
  "SYSTEM",
  "EDI",
  "DCSA",
  "IATA",
  "PCS",
  "AEAT",
  "IMPORT",
  /** Propagated from a consolidation milestone (ADR 0092 delivery 4). */
  "CONSOLIDATION",
] as const;
export type MilestoneSource = (typeof MILESTONE_SOURCES)[number];

/** Milestone taxonomy of spec Appendix B (47 codes; DELIVERED_PER_INCOTERM once). */
export const MILESTONE_CODES = [
  // COMMERCIAL_ORDER
  "ORDER_PLACED",
  "ORDER_CONFIRMED",
  "ORDER_CHANGED",
  // PRODUCTION
  "PRODUCTION_PLANNED",
  "PRODUCTION_STARTED",
  "INSPECTION_DONE",
  "CARGO_READY",
  // ORIGIN_LOADING
  "EMPTY_RELEASED",
  "EMPTY_PICKED_UP",
  "STUFFED",
  "VGM_SUBMITTED",
  "LOADED_AT_ORIGIN",
  // EXPORT_CLEARANCE
  "EXPORT_LODGED",
  "EXPORT_RELEASED",
  "EXITED",
  // PRE_CARRIAGE
  "PICKED_UP",
  "GATE_IN_FULL",
  "DELIVERED_PER_INCOTERM",
  // MAIN_CARRIAGE
  "BOOKING_CONFIRMED",
  "SI_SUBMITTED",
  "CY_CUTOFF",
  "SI_CUTOFF",
  "VGM_CUTOFF",
  "ENS_CUTOFF",
  "DOC_CUTOFF",
  "SHIPPED_ON_BOARD",
  "DEPARTED",
  "TRANSHIPPED",
  "ARRIVED",
  "DISCHARGED",
  // CARGO_INSURANCE
  "INSURANCE_DECLARED",
  "CERTIFICATE_ISSUED",
  // DEST_UNLOADING
  "UNLOADED_AT_ARRIVAL",
  // IMPORT_CLEARANCE
  "ENS_ACCEPTED",
  "GOODS_PRESENTED",
  "IMPORT_LODGED",
  "CIRCUIT_ASSIGNED",
  "RELEASED_CUSTOMS",
  "HEALTH_CLEARED",
  "RELEASED_CARRIER",
  // ON_CARRIAGE
  "GATE_OUT_FULL",
  "OUT_FOR_DELIVERY",
  // FINAL_UNLOADING
  "DELIVERED",
  "UNLOADED",
  "EMPTY_RETURNED",
  // TRANSPORT DOCUMENTS (scope DOCUMENT)
  "DOCUMENT_ISSUED",
  "DOCUMENT_RELEASED",
] as const;
export type MilestoneCode = (typeof MILESTONE_CODES)[number];

/** Milestone date fields whose corrections are kept in the audit history. */
export const CORRECTION_FIELDS = ["ACTUAL", "PLANNED"] as const;
export type CorrectionField = (typeof CORRECTION_FIELDS)[number];

// ==== 6. LINKS ====

export const FILE_LINK_ROLES = [
  "PRIMARY_SHIPMENT",
  "HOUSE_SHIPMENT",
  "PURCHASE_ORDER",
  "BOOKING",
  "AIRWAY_BILL",
  "ROAD_CONSIGNMENT",
  "CUSTOMS_CLEARANCE",
  "COMMERCIAL_CONTRACT",
] as const;
export type FileLinkRole = (typeof FILE_LINK_ROLES)[number];

// ==== 7. LEGACY PARSERS ====

/**
 * Maps a legacy `shipments.service_type` value onto a file primary mode.
 * @param serviceType - Free-form legacy value (`FCL`, `LCL`, `AIR`, ...), or null.
 * @returns The mapped mode; `MULTIMODAL` for anything unknown or null.
 */
export function primaryModeFromServiceType(
  serviceType: string | null,
): FilePrimaryMode {
  switch (serviceType?.trim().toUpperCase()) {
    case "FCL":
      return "SEA_FCL";
    case "LCL":
      return "SEA_LCL";
    case "AIR":
      return "AIR";
    case "FTL":
    case "LTL":
    case "ROAD":
      return "ROAD";
    case "RAIL":
      return "RAIL";
    default:
      return "MULTIMODAL";
  }
}

/**
 * Parses a free-form legacy `shipments.incoterm` text (`"FOB Shanghai"`,
 * `"fob"`, `"DAT"`, ...) into an Incoterms 2020 rule. Linear token split, no
 * regex with optional groups (ReDoS rule). The retired 2010 rule `DAT` maps to
 * its 2020 successor `DPU`.
 * @param raw - Legacy text, possibly empty or null.
 * @returns The parsed rule, or null when the first token is not a known rule.
 */
export function incotermFromLegacy(raw: string | null): IncotermRule | null {
  if (!raw) return null;
  const token = raw.trim().split(/\s+/)[0]?.toUpperCase() ?? "";
  if (token === "DAT") return "DPU";
  return (INCOTERM_RULES as readonly string[]).includes(token)
    ? (token as IncotermRule)
    : null;
}

// ==== 8. TRANSPORT LEGS ====

/** Transport mode of one leg of the main transport chain. */
export const LEG_MODES = ["SEA", "AIR", "ROAD", "RAIL", "BARGE"] as const;
export type LegMode = (typeof LEG_MODES)[number];

/** Load type of a SEA or BARGE leg. */
export const LEG_LOAD_TYPES = ["FCL", "LCL"] as const;
export type LegLoadType = (typeof LEG_LOAD_TYPES)[number];

/** Segments that can hold transport legs, in chain order. */
export const TRANSPORT_SEGMENT_CODES = [
  "PRE_CARRIAGE",
  "MAIN_CARRIAGE",
  "ON_CARRIAGE",
] as const satisfies readonly SegmentCode[];
export type TransportSegmentCode = (typeof TRANSPORT_SEGMENT_CODES)[number];

// ==== 9. TRANSPORT DOCUMENTS ====

/** Place of a transport document in the house/master chain. */
export const TRANSPORT_DOCUMENT_LEVELS = [
  "HOUSE",
  "MASTER",
  "SUBMASTER",
] as const;
export type TransportDocumentLevel = (typeof TRANSPORT_DOCUMENT_LEVELS)[number];

export const TRANSPORT_DOCUMENT_TYPES = [
  "HBL",
  "FBL",
  "HAWB",
  "CMR",
  "CIM",
  "MBL",
  "SWB",
  "MAWB",
] as const;
export type TransportDocumentType = (typeof TRANSPORT_DOCUMENT_TYPES)[number];

export const TRANSPORT_DOCUMENT_STATUSES = [
  "DRAFT",
  "ISSUED",
  "RELEASED",
  "VOID",
] as const;
export type TransportDocumentStatus =
  (typeof TRANSPORT_DOCUMENT_STATUSES)[number];

/** How the cargo of a sea document is released to the consignee. */
export const RELEASE_TYPES = ["ORIGINAL", "TELEX", "SEAWAY", "EBL"] as const;
export type ReleaseType = (typeof RELEASE_TYPES)[number];

export const FREIGHT_TERMS = ["PREPAID", "COLLECT"] as const;
export type FreightTerm = (typeof FREIGHT_TERMS)[number];

/** Types a HOUSE document may have. */
export const HOUSE_DOCUMENT_TYPES = [
  "HBL",
  "FBL",
  "HAWB",
  "CMR",
  "CIM",
] as const satisfies readonly TransportDocumentType[];

/** Types a MASTER or SUBMASTER document may have. */
export const MASTER_DOCUMENT_TYPES = [
  "MBL",
  "SWB",
  "MAWB",
] as const satisfies readonly TransportDocumentType[];

/** Sea documents, the ones that carry a release type. */
export const SEA_DOCUMENT_TYPES = [
  "HBL",
  "FBL",
  "MBL",
  "SWB",
] as const satisfies readonly TransportDocumentType[];

/**
 * Series types of `document_number_series`: every transport document type
 * plus CONSOLIDATION, which numbers consolidations (`CONS-2026-00012`).
 */
export const NUMBER_SERIES_TYPES = [
  ...TRANSPORT_DOCUMENT_TYPES,
  "CONSOLIDATION",
] as const;
export type NumberSeriesType = (typeof NUMBER_SERIES_TYPES)[number];

// ==== 10. CONSOLIDATIONS ====

export const CONSOLIDATION_TYPES = [
  "LCL_CONSOLE",
  "AIR_CONSOLE",
  "ROAD_GROUPAGE",
  "BUYERS_CONSOLIDATION",
] as const;
export type ConsolidationType = (typeof CONSOLIDATION_TYPES)[number];

export const CONSOLIDATION_STATUSES = [
  "OPEN",
  "CLOSED",
  "COMPLETED",
  "CANCELLED",
] as const;
export type ConsolidationStatus = (typeof CONSOLIDATION_STATUSES)[number];

/** Milestones a consolidation records and propagates to its member legs. */
export const CONSOLIDATION_MILESTONE_CODES = [
  "DEPARTED",
  "ARRIVED",
  "TRANSHIPPED",
] as const satisfies readonly MilestoneCode[];
export type ConsolidationMilestoneCode =
  (typeof CONSOLIDATION_MILESTONE_CODES)[number];

// ==== 11. CAPACITY AND COST ALLOCATION ====

/** Loading units a consolidation's capacity is the total of. */
export const CAPACITY_UNIT_KINDS = ["CONTAINER", "ULD", "TRUCK"] as const;
export type CapacityUnitKind = (typeof CAPACITY_UNIT_KINDS)[number];

/** State of a computed share of a master cost line. */
export const ALLOCATION_STATUSES = [
  "POSTED",
  "PENDING_NO_SHIPMENT",
  "VOID",
] as const;
export type AllocationStatus = (typeof ALLOCATION_STATUSES)[number];

/** Basis a master cost line is prorated by. */
export const ALLOCATION_BASES = [
  "CHARGEABLE_WEIGHT",
  "VOLUME_CBM",
  "GROSS_WEIGHT",
] as const;
export type AllocationBasis = (typeof ALLOCATION_BASES)[number];

/** Operational cost categories of `costs.cost_category` (ADR 0083). */
export const COST_CATEGORIES = [
  "FREIGHT_BUY",
  "DEMURRAGE",
  "DETENTION",
  "WMS_STORAGE",
  "CFS_HANDLING",
  "CUSTOMS_DISBURSEMENT",
  "OTHER",
] as const;
export type CostCategory = (typeof COST_CATEGORIES)[number];

/** `costs.source_type` of a posted share of a consolidation's master cost. */
export const CONSOLIDATION_PRORATE_SOURCE = "CONSOLIDATION_PRORATE";
