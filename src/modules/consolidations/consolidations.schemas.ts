/**
 * @file consolidations.schemas.ts
 * @description Zod request schemas of the /api/consolidations routes: create,
 * patch (shared leg fields and status), list query and the registered master
 * document. Field rules match the file leg bodies (ids, 100-char texts,
 * 7-digit IMO).
 * @module @atlas/modules/consolidations/schemas
 * @see docs/adr/0092-file-legs-documents-consolidations.md
 */
import { z } from "zod";
import {
  CONSOLIDATION_STATUSES,
  CONSOLIDATION_TYPES,
  LEG_MODES,
  MASTER_DOCUMENT_TYPES,
  RELEASE_TYPES,
} from "../../scm/engines/shipment-file.vocabulary.js";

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
