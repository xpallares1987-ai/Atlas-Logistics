/**
 * @file einvoicing.schemas.ts
 * @description Zod request schemas of the /api/einvoicing routes: the company's e-invoicing profile inputs. Unknown fields are rejected.
 * @module @atlas/modules/einvoicing/schemas
 * @see docs/superpowers/specs/2026-12-26-b2b-einvoicing-phase-1-scope-design.md
 */
import { z } from "zod";
import { CHANNEL_MODES, EXEMPTION_CODES } from "./exemptions.js";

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
    channelMode: z.enum(CHANNEL_MODES).nullable().optional(),
  })
  .strict();

export type PutEinvoicingProfileBody = z.infer<
  typeof PutEinvoicingProfileBodySchema
>;

export const EvaluateInvoiceScopeBodySchema = z
  .object({
    recipient: z
      .object({
        isBusiness: z.boolean(),
        establishmentCountry: z.string().regex(/^[A-Za-z]{2}$/),
        hasPermanentEstablishmentInSpain: z.boolean().optional(),
      })
      .strict(),
    context: z
      .object({
        isSimplifiedInvoice: z.boolean().optional(),
        explicitExemptionCode: z.enum(EXEMPTION_CODES).nullable().optional(),
      })
      .strict()
      .optional(),
    invoiceDate: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .optional(),
  })
  .strict();

export type EvaluateInvoiceScopeBody = z.infer<
  typeof EvaluateInvoiceScopeBodySchema
>;
