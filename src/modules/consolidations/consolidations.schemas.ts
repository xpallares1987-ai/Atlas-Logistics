/**
 * @file consolidations.schemas.ts
 * @description Zod request schemas of the /api/consolidations routes: create,
 * patch (shared leg fields and status), list query and the registered master
 * document, members, capacity units and master cost lines. Field rules match the file leg bodies (ids, 100-char texts,
 * 7-digit IMO). Milestone bodies match the file milestone patch body.
 * @module @atlas/modules/consolidations/schemas
 * @see docs/adr/0092-file-legs-documents-consolidations.md
 */
import { z } from "zod";
import {
  ALLOCATION_BASES,
  CAPACITY_UNIT_KINDS,
  CONSOLIDATION_MILESTONE_CODES,
  CONSOLIDATION_STATUSES,
  CONSOLIDATION_TYPES,
  COST_CATEGORIES,
  LEG_MODES,
  TRANSPORT_SEGMENT_CODES,
  MASTER_DOCUMENT_TYPES,
  RELEASE_TYPES,
} from "../../scm/engines/shipment-file.vocabulary.js";
import { capacityForceFields } from "../shipment-files/shipment-files.schemas.js";

// ==== 1. SHARED LEG FIELDS ====

const optionalId = z.string().min(1).nullable().optional();
const shortText = z.string().max(100).nullable().optional();

/** The shared-leg fields a consolidation copies onto every member leg. */
const sharedLegFields = {
  mode: z.enum(LEG_MODES),
  parentConsolidationId: optionalId,
  fromAddressId: optionalId,
  toAddressId: optionalId,
  contractingCarrierAddressId: optionalId,
  performingCarrierAddressId: optionalId,
  transportMeansName: shortText,
  transportRef: shortText,
  imoNumber: z
    .string()
    .regex(/^\d{7}$/)
    .nullable()
    .optional(),
};

// ==== 2. CONSOLIDATION BODIES ====

export const CreateConsolidationBodySchema = z.object({
  type: z.enum(CONSOLIDATION_TYPES),
  ...sharedLegFields,
});
export type CreateConsolidationBody = z.infer<
  typeof CreateConsolidationBodySchema
>;

/** The type never changes; status moves through the engine's transitions. */
export const PatchConsolidationBodySchema = z
  .object({
    ...sharedLegFields,
    status: z.enum(CONSOLIDATION_STATUSES),
  })
  .partial()
  .refine((body) => Object.values(body).some((v) => v !== undefined), {
    message: "at least one field is required",
  });
export type PatchConsolidationBody = z.infer<
  typeof PatchConsolidationBodySchema
>;

export const ListConsolidationsQuerySchema = z.object({
  type: z.enum(CONSOLIDATION_TYPES).optional(),
  status: z.enum(CONSOLIDATION_STATUSES).optional(),
  q: z.string().trim().min(1).max(100).optional(),
});
export type ListConsolidationsQuery = z.infer<
  typeof ListConsolidationsQuerySchema
>;

// ==== 3. MASTER DOCUMENT ====

const issuedAt = z.iso.datetime({ offset: true }).pipe(z.coerce.date());

/** A master document a carrier issued; Atlas only registers it. */
export const MasterDocumentBodySchema = z.object({
  level: z.enum(["MASTER", "SUBMASTER"]),
  documentType: z.enum(MASTER_DOCUMENT_TYPES),
  number: z.string().trim().min(1).max(50),
  status: z.enum(["ISSUED", "RELEASED"]),
  issuerAddressId: z.string().min(1).optional(),
  releaseType: z.enum(RELEASE_TYPES).optional(),
  issuedAt: issuedAt.optional(),
});
export type MasterDocumentBody = z.infer<typeof MasterDocumentBodySchema>;

/** Corrections of a registered master document, or its release or void. */
export const PatchMasterDocumentBodySchema = z
  .object({
    number: z.string().trim().min(1).max(50),
    status: z.enum(["ISSUED", "RELEASED", "VOID"]),
    issuerAddressId: z.string().min(1).nullable(),
    releaseType: z.enum(RELEASE_TYPES).nullable(),
    issuedAt,
  })
  .partial()
  .refine((body) => Object.values(body).some((v) => v !== undefined), {
    message: "at least one field is required",
  });
export type PatchMasterDocumentBody = z.infer<
  typeof PatchMasterDocumentBodySchema
>;

// ==== 4. MEMBERS ====

const cargoAmount = z.number().positive().max(1_000_000_000);

/**
 * Joins a file to a consolidation: an existing leg, or a new one at the end
 * of `segmentCode` (MAIN_CARRIAGE by default). Cargo is required unless a
 * house document carries it.
 */
export const JoinConsolidationBodySchema = z.object({
  fileId: z.string().min(1),
  legId: z.string().min(1).optional(),
  segmentCode: z.enum(TRANSPORT_SEGMENT_CODES).optional(),
  houseDocumentId: z.string().min(1).optional(),
  cargo: z
    .object({
      packages: z.number().int().positive().max(1_000_000).optional(),
      grossWeightKg: cargoAmount.optional(),
      volumeCbm: cargoAmount.optional(),
    })
    .optional(),
  ...capacityForceFields,
});
export type JoinConsolidationBody = z.infer<typeof JoinConsolidationBodySchema>;

export const MemberCandidatesQuerySchema = z.object({
  q: z.string().trim().min(1).max(100).optional(),
});

/** New cargo figures of a member without a house document figure (D2). */
export const PatchMemberBodySchema = z.object({
  cargo: z
    .object({
      packages: z.number().int().positive().max(1_000_000),
      grossWeightKg: cargoAmount,
      volumeCbm: cargoAmount,
    })
    .partial()
    .refine((cargo) => Object.values(cargo).some((v) => v !== undefined), {
      message: "at least one cargo figure is required",
    }),
  ...capacityForceFields,
});
export type PatchMemberBody = z.infer<typeof PatchMemberBodySchema>;

// ==== 5. MILESTONES ====

/** Date fields of a consolidation milestone; null clears (actual needs a reason). */
const milestoneDateFields = {
  plannedAt: z.coerce.date().nullable().optional(),
  actualAt: z.coerce.date().nullable().optional(),
  correctionReason: z.string().max(500).optional(),
};

export const RecordConsolidationMilestoneBodySchema = z.object({
  code: z.enum(CONSOLIDATION_MILESTONE_CODES),
  occurrence: z.number().int().min(0).optional(),
  ...milestoneDateFields,
});
export type RecordConsolidationMilestoneBody = z.infer<
  typeof RecordConsolidationMilestoneBodySchema
>;

export const PatchConsolidationMilestoneBodySchema = z
  .object(milestoneDateFields)
  .refine(
    (body) => body.plannedAt !== undefined || body.actualAt !== undefined,
    { message: "plannedAt or actualAt is required" },
  );
export type PatchConsolidationMilestoneBody = z.infer<
  typeof PatchConsolidationMilestoneBodySchema
>;

// ==== 6. CAPACITY UNITS ====

const unitFields = {
  containerIsoCode: optionalId,
  unitRef: shortText,
  maxPayloadKg: cargoAmount.optional(),
  maxVolumeCbm: cargoAmount.optional(),
  shipmentContainerId: optionalId,
};

/** Which limits a kind takes or refuses is checked by the service. */
export const CreateCapacityUnitBodySchema = z.object({
  unitKind: z.enum(CAPACITY_UNIT_KINDS),
  ...unitFields,
  ...capacityForceFields,
});
export type CreateCapacityUnitBody = z.infer<
  typeof CreateCapacityUnitBodySchema
>;

/** The kind of a unit never changes. */
export const PatchCapacityUnitBodySchema = z
  .object({ ...unitFields, ...capacityForceFields })
  .refine(
    ({ forceCapacity: _f, capacityReason: _r, ...fields }) =>
      Object.values(fields).some((v) => v !== undefined),
    { message: "at least one field is required" },
  );
export type PatchCapacityUnitBody = z.infer<typeof PatchCapacityUnitBodySchema>;

export const RemoveCapacityUnitBodySchema = z.object(capacityForceFields);
export type RemoveCapacityUnitBody = z.infer<
  typeof RemoveCapacityUnitBodySchema
>;

// ==== 7. MASTER COSTS ====

/** An amount of money: positive, at most 2 decimals. */
const money = z
  .number()
  .positive()
  .max(1_000_000_000)
  .refine((v) => Math.abs(v * 100 - Math.round(v * 100)) < 1e-6, {
    message: "at most 2 decimals",
  });

const masterCostFields = {
  description: z.string().trim().min(1).max(200),
  costCategory: z.enum(COST_CATEGORIES),
  vendorAddressId: optionalId,
  amount: money,
  currency: z.string().regex(/^[A-Z]{3}$/),
  allocationBasis: z.enum(ALLOCATION_BASES),
};

export const CreateMasterCostBodySchema = z.object({
  ...masterCostFields,
  allocationBasis:
    masterCostFields.allocationBasis.default("CHARGEABLE_WEIGHT"),
});
export type CreateMasterCostBody = z.infer<typeof CreateMasterCostBodySchema>;

export const PatchMasterCostBodySchema = z
  .object(masterCostFields)
  .partial()
  .refine((body) => Object.values(body).some((v) => v !== undefined), {
    message: "at least one field is required",
  });
export type PatchMasterCostBody = z.infer<typeof PatchMasterCostBodySchema>;
