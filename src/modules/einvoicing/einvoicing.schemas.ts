/**
 * @file einvoicing.schemas.ts
 * @description Zod request schemas of the /api/einvoicing routes: the company's e-invoicing profile inputs. Unknown fields are rejected.
 * @module @atlas/modules/einvoicing/schemas
 * @see docs/superpowers/specs/2026-12-26-b2b-einvoicing-phase-1-scope-design.md
 */
import { z } from "zod";

export const ENTITY_KINDS = [
  "LEGAL_ENTITY",
  "INDIVIDUAL",
  "INCOME_ATTRIBUTION",
] as const;

export const PutEinvoicingProfileBodySchema = z
  .object({
    priorYearVatTurnoverEur: z
      .number()
      .finite()
      .nonnegative()
      .max(1_000_000_000_000)
      .nullable(),
    entityKind: z.enum(ENTITY_KINDS).nullable(),
  })
  .strict();

export type PutEinvoicingProfileBody = z.infer<
  typeof PutEinvoicingProfileBodySchema
>;
