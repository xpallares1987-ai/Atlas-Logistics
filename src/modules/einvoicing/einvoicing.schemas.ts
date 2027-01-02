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

const EinvoicePartySchema = z
  .object({
    name: z.string().min(1).max(200),
    taxId: z.string().min(1).max(32),
    address: z
      .object({
        street: z.string().max(200).optional(),
        city: z.string().min(1).max(120),
        postalCode: z.string().max(24).optional(),
        countryCode: z.string().regex(/^[A-Za-z]{2}$/),
      })
      .strict(),
  })
  .strict();

const TaxCategoryCodeSchema = z.enum(["S", "Z", "E", "AE", "K", "G", "O"]);

export const CanonicalEinvoiceSchema = z
  .object({
    customizationId: z.string().max(200).optional(),
    profileId: z.string().max(200).optional(),
    documentType: z.enum(["INVOICE", "CREDIT_NOTE"]),
    series: z.string().max(32),
    number: z.string().min(1).max(64),
    issueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    dueDate: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .optional(),
    currencyCode: z.string().regex(/^[A-Za-z]{3}$/),
    billingReferenceInvoiceNumber: z.string().max(96).optional(),
    paymentMeansCode: z.string().max(16).optional(),
    supplier: EinvoicePartySchema,
    customer: EinvoicePartySchema,
    lines: z
      .array(
        z
          .object({
            id: z.string().min(1).max(32),
            description: z.string().min(1).max(400),
            quantity: z.number().finite(),
            unitCode: z.string().min(1).max(8),
            unitPriceCents: z.number().int(),
            lineExtensionAmountCents: z.number().int(),
            taxCategoryCode: TaxCategoryCodeSchema,
            taxRateBps: z.number().int().nonnegative().max(10_000),
          })
          .strict(),
      )
      .min(1),
    taxSubtotals: z
      .array(
        z
          .object({
            taxableAmountCents: z.number().int(),
            taxAmountCents: z.number().int(),
            taxCategoryCode: TaxCategoryCodeSchema,
            taxRateBps: z.number().int().nonnegative().max(10_000),
          })
          .strict(),
      )
      .min(1),
    totals: z
      .object({
        lineExtensionAmountCents: z.number().int(),
        taxExclusiveAmountCents: z.number().int(),
        taxTotalCents: z.number().int(),
        taxInclusiveAmountCents: z.number().int(),
        payableAmountCents: z.number().int(),
      })
      .strict(),
    note: z.string().max(1000).optional(),
  })
  .strict();

export const ValidateEinvoiceBodySchema = z
  .object({
    xml: z.string().min(1).optional(),
    invoice: CanonicalEinvoiceSchema.optional(),
  })
  .strict()
  .refine((v) => Boolean(v.xml) !== Boolean(v.invoice), {
    message: "Provide exactly one of 'xml' or 'invoice'.",
  });

export const GenerateEinvoiceBodySchema = z
  .object({
    invoice: CanonicalEinvoiceSchema,
    invoiceId: z.string().max(128).nullable().optional(),
    replacesInvoiceCode: z.string().max(160).nullable().optional(),
    includePdfCompanion: z.boolean().optional(),
  })
  .strict();

export const IngestEinvoiceBodySchema = z
  .object({
    xml: z.string().min(1),
  })
  .strict();

export const OutboxStatusFilterSchema = z.enum([
  "PENDING",
  "SENDING",
  "ACKED",
  "REJECTED",
  "FAILED_PERMANENT",
]);

export const OutboxChannelFilterSchema = z.enum(["SPFE", "PRIVATE_PLATFORM"]);

export const OutboxMessageKindFilterSchema = z.enum([
  "ISSUE",
  "FAITHFUL_COPY",
  "STATUS_REPORT",
  "PAYMENT_REPORT",
]);

export const ListOutboxQuerySchema = z
  .object({
    status: OutboxStatusFilterSchema.optional(),
    channel: OutboxChannelFilterSchema.optional(),
    messageKind: OutboxMessageKindFilterSchema.optional(),
    limit: z.coerce.number().int().min(1).max(100).optional(),
    offset: z.coerce.number().int().min(0).optional(),
  })
  .strict();

export type ListOutboxQuery = z.infer<typeof ListOutboxQuerySchema>;

export const RecordStatusEventBodySchema = z
  .object({
    eventType: z.enum([
      "ISSUED",
      "ACCEPTED",
      "REJECTED",
      "DUE_DATE_SET",
      "PAID_IN_FULL",
    ]),
    effectiveDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    dueDate: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .nullable()
      .optional(),
    reason: z.string().max(1000).nullable().optional(),
    source: z.enum(["MESSAGE", "USER", "SYSTEM"]).optional(),
    externalEventId: z.string().max(160).nullable().optional(),
    sequenceNo: z.number().int().positive().nullable().optional(),
  })
  .strict();

export const IngestStatusMessageBodySchema = z
  .object({
    xml: z.string().min(1).optional(),
    uniqueInvoiceCode: z.string().min(1).max(160).optional(),
    eventType: z
      .enum(["ACCEPTED", "REJECTED", "DUE_DATE_SET", "PAID_IN_FULL"])
      .optional(),
    effectiveDate: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .optional(),
    dueDate: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .nullable()
      .optional(),
    reason: z.string().max(1000).nullable().optional(),
    externalEventId: z.string().min(1).max(160).optional(),
    sequenceNo: z.number().int().positive().nullable().optional(),
  })
  .strict()
  .refine(
    (v) =>
      Boolean(v.xml) !==
      Boolean(
        v.uniqueInvoiceCode &&
        v.eventType &&
        v.effectiveDate &&
        v.externalEventId,
      ),
    {
      message:
        "Provide either 'xml' or structured (uniqueInvoiceCode, eventType, effectiveDate, externalEventId).",
    },
  );
