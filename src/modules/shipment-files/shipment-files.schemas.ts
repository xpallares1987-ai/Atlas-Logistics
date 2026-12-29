/**
 * @file shipment-files.schemas.ts
 * @description Zod request bodies, error codes and the domain error for the
 * shipment file services (ADR 0091). Types are inferred from the schemas.
 * @module @atlas/modules/shipment-files/schemas
 * @see docs/adr/0091-role-aware-door-to-door-shipment-file.md
 * @see docs/superpowers/specs/2026-12-17-shipment-file-design.md section 6.7
 * @see docs/superpowers/specs/2026-12-19-shipment-file-phase-2-design.md section 6.3
 * @see docs/adr/0092-file-legs-documents-consolidations.md
 */
import { z } from "zod";
import {
  FILE_LINK_ROLES,
  FILE_OPS_STATUSES,
  FILE_PRIMARY_MODES,
  FILE_PRINCIPALS,
  FILE_USER_ROLES,
  FREIGHT_TERMS,
  INCOTERM_RULES,
  LEG_LOAD_TYPES,
  LEG_MODES,
  MILESTONE_CODES,
  MILESTONE_SOURCES,
  RELEASE_TYPES,
  SEGMENT_CODES,
  TRANSPORT_DOCUMENT_LEVELS,
  TRANSPORT_DOCUMENT_TYPES,
  TRANSPORT_SEGMENT_CODES,
} from "../../scm/engines/shipment-file.vocabulary.js";

// ==== 1. ERRORS ====

/** Consolidation error codes (ADR 0092, delivery 4, D6). */
export const CONSOLIDATION_ERROR_CODES = [
  "CONSOLIDATION_NOT_OPEN",
  "CONSOLIDATION_READ_ONLY",
  "CONSOLIDATION_HAS_MEMBERS",
  "CONSOLIDATION_STATUS_INVALID",
  "CONSOLIDATION_MODE_MISMATCH",
  "CONSOLIDATION_PARENT_INVALID",
  "CONSOLIDATION_TOO_LARGE",
  "CONSOLIDATION_MASTER_EXISTS",
  "FILE_ALREADY_IN_CONSOLIDATION",
  "LEG_ALREADY_CONSOLIDATED",
  "LEG_LOCKED_BY_CONSOLIDATION",
  "FILE_HAS_ISSUED_DOCUMENTS",
  "MEMBER_CARGO_REQUIRED",
  // Capacity and cost allocation (delivery 5).
  "CAPACITY_EXCEEDED",
  "CAPACITY_REASON_REQUIRED",
  "CAPACITY_UNIT_INVALID",
  "MEMBER_CARGO_FROM_DOCUMENT",
  "ALLOCATION_RECONCILED",
] as const;

/**
 * Error codes of spec 6.7, plus NOT_FOUND (also cross-tenant),
 * MILESTONE_ALREADY_EXISTS (duplicate add), the manual-add validation codes,
 * PRIMARY_LINK_REQUIRED (phase 1 keeps the primary link) and ADDRESS_NOT_FOUND.
 */
export const FILE_ERROR_CODES = [
  "PURCHASE_INCOTERM_TRADER_ONLY",
  "SERVICE_SCOPE_PROVIDER_ONLY",
  "SEGMENT_NOT_SCOPABLE",
  "LINK_TYPE_OPERATOR_ONLY",
  "ACTING_FOR_REQUIRED",
  "FILE_CANCELLED",
  "OVERRIDE_REASON_REQUIRED",
  "FILE_SEGMENT_NOT_OWNED",
  "LOWER_TRUST_SOURCE",
  "CORRECTION_REASON_REQUIRED",
  "SHIPMENT_ALREADY_PRIMARY",
  "FILE_ALREADY_HANDED_OVER",
  "NOT_FOUND",
  "MILESTONE_ALREADY_EXISTS",
  "MILESTONE_CODE_NOT_IN_SEGMENT",
  "MILESTONE_OCCURRENCE_NOT_ALLOWED",
  "PRIMARY_LINK_REQUIRED",
  "ADDRESS_NOT_FOUND",
  // Transport legs (ADR 0092).
  "LEGS_ALREADY_EXIST",
  "LEG_SEGMENT_INVALID",
  "LEG_CARRIER_TYPE_MISMATCH",
  "LEG_ORDER_INVALID",
  "PRIMARY_MODE_DERIVED",
  "LEG_FIELD_NOT_FOR_MODE",
  // Transport documents (ADR 0092).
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
  // eBL of a transport document (ADR 0092, delivery 3).
  "EBL_REQUIRES_PRIMARY_SHIPMENT",
  "EBL_NOT_ENABLED",
  "EBL_TRANSITION_INVALID",
  "EBL_RECORD_SURRENDERED",
  "EBL_AMEND_LOCKED",
  "EBL_STEP_UP_REQUIRED",
  "EBL_STEP_UP_FAILED",
  "EBL_PASSKEY_NOT_REGISTERED",
  ...CONSOLIDATION_ERROR_CODES,
] as const;
export type FileErrorCode = (typeof FILE_ERROR_CODES)[number];

/** Domain error carrying the machine-readable code and the HTTP status. */
export class FileDomainError extends Error {
  constructor(
    public code: FileErrorCode,
    public status: 403 | 404 | 409 | 413 | 422 | 500,
    /** Why the domain refused, when the code alone does not say it. */
    public details?: string | Record<string, unknown>,
  ) {
    super(code);
    this.name = "FileDomainError";
  }
}

/** Authenticated caller as the services see it. */
export interface FileCaller {
  userId: string;
  companyId: string;
  role: string;
  isSuperAdmin: boolean;
  /** System writer (seed, feeds): history rows store a null user id. */
  isSystem?: boolean;
}

// ==== 2. FILE BODIES ====

const optionalId = z.string().min(1).nullable().optional();

export const CreateFileBodySchema = z.object({
  title: z.string().min(1).max(200).nullable().optional(),
  role: z.enum(FILE_USER_ROLES),
  actingFor: z.enum(FILE_PRINCIPALS).nullable().optional(),
  primaryMode: z.enum(FILE_PRIMARY_MODES).optional(),
  incotermRule: z.enum(INCOTERM_RULES).nullable().optional(),
  incotermNamedPlace: z.string().max(200).nullable().optional(),
  namedPlaceIsSellerPremises: z.boolean().nullable().optional(),
  fcaOnboardBlRequested: z.boolean().optional(),
  purchaseIncotermRule: z.enum(INCOTERM_RULES).nullable().optional(),
  purchaseIncotermNamedPlace: z.string().max(200).nullable().optional(),
  purchaseNamedPlaceIsSellerPremises: z.boolean().nullable().optional(),
  sellerAddressId: optionalId,
  buyerAddressId: optionalId,
  namedPlaceAddressId: optionalId,
  originAddressId: optionalId,
  destinationAddressId: optionalId,
  primaryShipmentId: z.string().min(1).optional(),
});
export type CreateFileBody = z.infer<typeof CreateFileBodySchema>;

export const PatchFileBodySchema = z.object({
  title: z.string().min(1).max(200).nullable().optional(),
  role: z.enum(FILE_USER_ROLES).optional(),
  actingFor: z.enum(FILE_PRINCIPALS).nullable().optional(),
  primaryMode: z.enum(FILE_PRIMARY_MODES).optional(),
  incotermRule: z.enum(INCOTERM_RULES).nullable().optional(),
  incotermNamedPlace: z.string().max(200).nullable().optional(),
  namedPlaceIsSellerPremises: z.boolean().nullable().optional(),
  fcaOnboardBlRequested: z.boolean().optional(),
  purchaseIncotermRule: z.enum(INCOTERM_RULES).nullable().optional(),
  purchaseIncotermNamedPlace: z.string().max(200).nullable().optional(),
  purchaseNamedPlaceIsSellerPremises: z.boolean().nullable().optional(),
  sellerAddressId: optionalId,
  buyerAddressId: optionalId,
  namedPlaceAddressId: optionalId,
  originAddressId: optionalId,
  destinationAddressId: optionalId,
});
export type PatchFileBody = z.infer<typeof PatchFileBodySchema>;

export const ListFilesQuerySchema = z.object({
  status: z.enum(FILE_OPS_STATUSES).optional(),
  role: z.enum(FILE_USER_ROLES).optional(),
  incoterm: z.enum(INCOTERM_RULES).optional(),
  q: z.string().max(100).optional(),
  limit: z.coerce.number().int().min(1).max(200).optional(),
  offset: z.coerce.number().int().min(0).optional(),
});
export type ListFilesQuery = z.infer<typeof ListFilesQuerySchema>;

// ==== 3. SEGMENT AND LINK BODIES ====

export const SegmentCodeSchema = z.enum(SEGMENT_CODES);

export const PatchSegmentBodySchema = z.object({
  inServiceScope: z.boolean().optional(),
  /** Null clears the override. */
  overrideArranges: z.enum(FILE_PRINCIPALS).nullable().optional(),
  overrideReason: z.string().min(1).max(500).optional(),
});
export type PatchSegmentBody = z.infer<typeof PatchSegmentBodySchema>;

const LINK_TARGET_BY_ROLE = {
  PRIMARY_SHIPMENT: "shipmentId",
  HOUSE_SHIPMENT: "shipmentId",
  PURCHASE_ORDER: "purchaseOrderId",
  BOOKING: "bookingId",
  AIRWAY_BILL: "airwayBillId",
  ROAD_CONSIGNMENT: "roadConsignmentId",
  CUSTOMS_CLEARANCE: "customsClearanceId",
  COMMERCIAL_CONTRACT: "commercialContractId",
} as const;

const LINK_TARGET_KEYS = [
  ...new Set(Object.values(LINK_TARGET_BY_ROLE)),
] as readonly string[];

export const AddLinkBodySchema = z
  .object({
    linkRole: z.enum(FILE_LINK_ROLES),
    shipmentId: z.string().min(1).optional(),
    purchaseOrderId: z.string().min(1).optional(),
    bookingId: z.string().min(1).optional(),
    airwayBillId: z.string().min(1).optional(),
    roadConsignmentId: z.string().min(1).optional(),
    customsClearanceId: z.string().min(1).optional(),
    commercialContractId: z.string().min(1).optional(),
  })
  .superRefine((body, ctx) => {
    const expected = LINK_TARGET_BY_ROLE[body.linkRole];
    const record = body as Record<string, unknown>;
    const wrong = LINK_TARGET_KEYS.filter(
      (k) => (k === expected) !== (record[k] !== undefined),
    );
    if (wrong.length > 0) {
      ctx.addIssue({
        code: "custom",
        message: `link role ${body.linkRole} requires exactly ${expected}`,
      });
    }
  });
export type AddLinkBody = z.infer<typeof AddLinkBodySchema>;

// ==== 3b. LINK CANDIDATES QUERY ====

/** Link roles a candidates search accepts: every role but the primary shipment. */
export const LINK_CANDIDATE_TYPES = FILE_LINK_ROLES.filter(
  (r) => r !== "PRIMARY_SHIPMENT",
) as [
  Exclude<(typeof FILE_LINK_ROLES)[number], "PRIMARY_SHIPMENT">,
  ...Exclude<(typeof FILE_LINK_ROLES)[number], "PRIMARY_SHIPMENT">[],
];

/**
 * Query of `GET /api/files/:id/link-candidates`. The schema accepts any
 * positive `limit`; the service caps it at 50 (ruling 4).
 */
export const LinkCandidatesQuerySchema = z.object({
  type: z.enum(LINK_CANDIDATE_TYPES),
  q: z.string().trim().max(100).optional(),
  limit: z.coerce.number().int().min(1).default(20),
});
export type LinkCandidatesQuery = z.infer<typeof LinkCandidatesQuerySchema>;

// ==== 4. MILESTONE BODIES ====

/**
 * Body of a manual milestone add. Owner side, deadline flag and scope are not
 * accepted from the client (spec G4): the service derives them from the
 * templates table, and phase 1 milestones are always SEGMENT-scoped. Unknown
 * keys are stripped by Zod.
 */
export const AddMilestoneBodySchema = z.object({
  segmentCode: SegmentCodeSchema,
  code: z.enum(MILESTONE_CODES),
  occurrence: z.number().int().min(0).optional(),
  plannedAt: z.coerce.date().nullable().optional(),
  estimatedAt: z.coerce.date().optional(),
  actualAt: z.coerce.date().optional(),
});
/**
 * Source of a milestone report. Never part of a public body (R15): only
 * integrations and tests pass it, through the services' `opts` argument.
 */
export const MilestoneSourceOptsSchema = z.object({
  source: z.enum(MILESTONE_SOURCES).optional(),
  sourceCode: z.string().max(100).optional(),
});
export type MilestoneSourceOpts = z.infer<typeof MilestoneSourceOptsSchema>;

export type AddMilestoneBody = z.infer<typeof AddMilestoneBodySchema>;

export const PatchMilestoneBodySchema = z.object({
  plannedAt: z.coerce.date().nullable().optional(),
  // null clears the value (I7). `nullable()` short-circuits null before the
  // coercion, so null never becomes the epoch.
  estimatedAt: z.coerce.date().nullable().optional(),
  // Clearing the actual is a correction: it needs `correctionReason`.
  actualAt: z.coerce.date().nullable().optional(),
  correctionReason: z.string().max(500).optional(),
});
export type PatchMilestoneBody = z.infer<typeof PatchMilestoneBodySchema>;

// ==== 5. LEG BODIES ====

/** A transport leg (ADR 0092). Sequences are server-assigned, never sent. */
export const LegBodySchema = z.object({
  segmentCode: z.enum(TRANSPORT_SEGMENT_CODES),
  mode: z.enum(LEG_MODES),
  fromAddressId: optionalId,
  toAddressId: optionalId,
  contractingCarrierAddressId: optionalId,
  performingCarrierAddressId: optionalId,
  transportMeansName: z.string().max(100).nullable().optional(),
  transportRef: z.string().max(100).nullable().optional(),
  imoNumber: z
    .string()
    .regex(/^\d{7}$/)
    .nullable()
    .optional(),
  loadType: z.enum(LEG_LOAD_TYPES).nullable().optional(),
});
export type LegBody = z.infer<typeof LegBodySchema>;

export const PatchLegBodySchema = LegBodySchema.partial();
export type PatchLegBody = z.infer<typeof PatchLegBodySchema>;

/** The full new order of the file's legs: exactly its leg ids, once each. */
export const ReorderLegsBodySchema = z.object({
  legIds: z.array(z.string().min(1)).min(1).max(50),
});
export type ReorderLegsBody = z.infer<typeof ReorderLegsBodySchema>;

/**
 * A saved proposal (ruling 9): 1 to 20 legs stored all-or-nothing, each with
 * its provenance link and the planned dates the proposal carried.
 */
export const BulkLegsBodySchema = z.object({
  legs: z
    .array(
      LegBodySchema.extend({
        proposedFromLinkId: optionalId,
        plannedDepartureAt: z.coerce.date().nullable().optional(),
        plannedArrivalAt: z.coerce.date().nullable().optional(),
      }),
    )
    .min(1)
    .max(20),
});
export type BulkLegsBody = z.infer<typeof BulkLegsBodySchema>;

// ==== 6. NUMBER SERIES BODIES ====

/** What an ADMIN may change on a document number series (ADR 0092). */
const seriesSettings = {
  prefix: z.string().trim().min(1).max(20).optional(),
  padding: z.number().int().min(1).max(10).optional(),
};
const hasSeriesSetting = (body: { prefix?: string; padding?: number }) =>
  body.prefix !== undefined || body.padding !== undefined;
const SERIES_SETTING_REQUIRED = { message: "prefix or padding is required" };

export const PatchSeriesBodySchema = z
  .object(seriesSettings)
  .refine(hasSeriesSetting, SERIES_SETTING_REQUIRED);
export type PatchSeriesBody = z.infer<typeof PatchSeriesBodySchema>;

/** Creates or changes the series of a company, type and year. */
export const PutSeriesBodySchema = z
  .object({
    /** The caller's own company when absent. */
    companyId: z.string().min(1).optional(),
    documentType: z.enum(TRANSPORT_DOCUMENT_TYPES),
    year: z.number().int().min(2000).max(2100),
    ...seriesSettings,
  })
  .refine(hasSeriesSetting, SERIES_SETTING_REQUIRED);
export type PutSeriesBody = z.infer<typeof PutSeriesBodySchema>;

export const ListSeriesQuerySchema = z.object({
  companyId: z.string().min(1).optional(),
});
export type ListSeriesQuery = z.infer<typeof ListSeriesQuerySchema>;

// ==== 7. TRANSPORT DOCUMENT BODIES ====

const documentId = z.string().min(1);
const quantity = z.number().min(0);
const longText = z.string().max(2000);

/** The fields a document create may send and a patch may change. */
const documentFields = {
  number: z.string().trim().min(1).max(50),
  /** Register only: when the third party issued it. */
  issuedAt: z.iso.datetime({ offset: true }).pipe(z.coerce.date()),
  releaseType: z.enum(RELEASE_TYPES),
  issuerAddressId: documentId,
  shipperAddressId: documentId,
  consigneeAddressId: documentId,
  notifyAddressId: documentId,
  fromLegId: documentId,
  toLegId: documentId,
  packages: z.number().int().min(0),
  packageType: z.string().max(50),
  grossWeightKg: quantity,
  volumeCbm: quantity,
  goodsDescription: longText,
  marksAndNumbers: longText,
  freightTerms: z.enum(FREIGHT_TERMS),
  placeOfIssue: z.string().max(200),
  numberOfOriginals: z.number().int().min(1).max(10),
  airwayBillId: documentId,
  roadConsignmentId: documentId,
};

type DocumentFields = typeof documentFields;

/** The same fields, each also nullable (null clears the value on a patch). */
const nullableDocumentFields = Object.fromEntries(
  Object.entries(documentFields).map(([key, field]) => [key, field.nullable()]),
) as { [K in keyof DocumentFields]: z.ZodNullable<DocumentFields[K]> };

/** Repeats a refused change past the capacity block (ADR 0092 D4). */
export const capacityForceFields = {
  forceCapacity: z.boolean().optional(),
  capacityReason: z.string().max(500).optional(),
};

/** A registered document or an Atlas draft (ADR 0092). */
export const CreateDocumentBodySchema = z
  .object(documentFields)
  .partial()
  .extend({
    level: z.enum(TRANSPORT_DOCUMENT_LEVELS),
    documentType: z.enum(TRANSPORT_DOCUMENT_TYPES),
    issuedByAtlas: z.boolean(),
  });
export type CreateDocumentBody = z.infer<typeof CreateDocumentBodySchema>;

/** Level, type and origin of a document never change. */
export const PatchDocumentBodySchema = z
  .object(nullableDocumentFields)
  .partial()
  .extend(capacityForceFields)
  .refine(
    // The force fields are not columns: alone they patch nothing.
    ({ forceCapacity: _force, capacityReason: _reason, ...fields }) =>
      Object.values(fields).some((v) => v !== undefined),
    { message: "at least one field is required" },
  );
export type PatchDocumentBody = z.infer<typeof PatchDocumentBodySchema>;

/**
 * What an amendment of an Atlas-issued document may change. Its number, issue
 * date and air waybill stay, as do level and type; any other key is refused.
 * An empty body seals the stored content again.
 */
export const AmendDocumentBodySchema = z
  .object(nullableDocumentFields)
  .omit({ number: true, issuedAt: true, airwayBillId: true })
  .partial()
  .extend(capacityForceFields)
  .strict();
export type AmendDocumentBody = z.infer<typeof AmendDocumentBodySchema>;

/** Without a date the release is recorded now. */
export const ReleaseDocumentBodySchema = z.object({
  releasedAt: z.iso.datetime({ offset: true }).pipe(z.coerce.date()).optional(),
});
export type ReleaseDocumentBody = z.infer<typeof ReleaseDocumentBodySchema>;

/** A blank or missing reason is VOID_REASON_REQUIRED in the service. */
export const VoidDocumentBodySchema = z.object({
  reason: z.string().max(500).default(""),
});
export type VoidDocumentBody = z.infer<typeof VoidDocumentBodySchema>;

/** Body of an eBL endorsement: the new holder and their role (ADR 0092 D2). */
export const EndorseEblBodySchema = z
  .object({
    toParty: z.string().trim().min(1).max(200),
    toRole: z.enum(["SHIPPER", "BANK", "CONSIGNEE"]),
  })
  .strict();
export type EndorseEblBody = z.infer<typeof EndorseEblBodySchema>;

const assertionPart = z.string().min(1).max(4096);

/** Body of an eBL surrender, with the WebAuthn step-up assertion (D1). */
export const SurrenderEblBodySchema = z
  .object({
    notes: z.string().max(500).optional(),
    stepUp: z
      .object({
        credentialId: assertionPart,
        challenge: assertionPart,
        clientDataJSON: assertionPart,
        authenticatorData: assertionPart,
        signature: assertionPart,
      })
      .strict()
      .optional(),
  })
  .strict();
export type SurrenderEblBody = z.infer<typeof SurrenderEblBodySchema>;
