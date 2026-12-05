/**
 * @file schemas.ts
 * @description Shared Zod validation schemas, OpenAPI route schemas, and interfaces for Customs DUA routes.
 * @module @atlas/api/modules/customs/schemas
 * @see {@link docs/adr/0020-modular-frontend-decomposition-and-naming-standards.md}
 */

import { z } from "zod";
import { performTripartiteCrossCheck } from "@atlas/shared";
import {
  OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
  buildErrorResponses,
  openApiObject,
} from "../../routes/openapi.schemas.js";

export interface EfirmaStampSummary {
  id: string;
  certificateSerial: string;
  rfcTitular: string;
  razonSocial: string;
  selloDigital: string;
  tamperSealHash: string;
  status: string;
  verifiedAt: string | null;
}

export const CalculateTariffSchema = z.object({
  hsCode: z.string().min(2),
  fobValue: z.number().nonnegative(),
  freightCost: z.number().nonnegative().optional(),
  insuranceCost: z.number().nonnegative().optional(),
  currency: z.string().default("EUR"),
  grossWeightKg: z.number().nonnegative().optional(),
  originCountry: z.string().min(2),
  destinationCountry: z.string().default("ES"),
  hasPreferentialOriginCert: z.boolean().optional(),
});

export const ComplianceAuditSchema = z.object({
  eoriNumber: z.string().optional(),
  consigneeName: z.string().optional(),
  originCountry: z.string().min(2),
  destinationCountry: z.string().default("ES"),
  hsCode: z.string().min(2),
  customsValue: z.number().nonnegative(),
  grossWeightKg: z.number().nonnegative().optional(),
  hasPreferentialOriginCert: z.boolean().optional(),
  attachedDocumentTypes: z.array(z.string()).optional(),
});

export const CreateDeclarationSchema = z.object({
  shipmentId: z.string().min(1),
  brokerId: z.string().optional(),
  hsCodeId: z.string().optional(),
  hsCode: z.string().min(2),
  type: z.string().default("Import"),
  customsValue: z.number().nonnegative(),
  originCountry: z.string().min(2),
  destinationCountry: z.string().default("ES"),
  eoriNumber: z.string().optional(),
  consigneeName: z.string().optional(),
  exporterName: z.string().optional(),
  grossWeightKg: z.number().nonnegative().optional(),
  hasPreferentialOriginCert: z.boolean().optional(),
  attachedDocumentTypes: z.array(z.string()).optional(),
});

export const OcrExtractSchema = z.object({
  documentType: z.enum([
    "COMMERCIAL_INVOICE",
    "PACKING_LIST",
    "TRANSPORT_DOCUMENT",
    "CUSTOMS_DECLARATION",
  ]),
  text: z.string().min(5),
});

export const OcrCrossCheckSchema = z.object({
  invoice: z.unknown(),
  packingList: z.unknown(),
  declaration: z.unknown(),
  transport: z.unknown().optional(),
});

export const DispatchClearanceSchema = z.object({
  channel: z
    .enum([
      "Green Channel",
      "Orange Channel",
      "Yellow Channel",
      "Red Channel",
      "Cleared",
    ])
    .default("Green Channel"),
  certificateSerial: z.string().optional(),
  rfcTitular: z.string().optional(),
  razonSocial: z.string().optional(),
  releaseReference: z.string().optional(),
  remarks: z.string().optional(),
});

export type TripartiteParams = Parameters<typeof performTripartiteCrossCheck>;

export const OCR_EXTRACT_ROUTE_SCHEMA = {
  tags: ["Customs Declarations", "OCR"],
  summary: "Extract structured fields from raw customs or shipping OCR text",
  body: openApiObject({
    documentType: { type: "string" },
    text: { type: "string" },
  }),
  response: {
    200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
    ...buildErrorResponses([400, 401, 403, 500]),
  },
} as const;

export const OCR_CROSS_CHECK_ROUTE_SCHEMA = {
  tags: ["Customs Declarations", "OCR"],
  summary:
    "Perform tripartite reconciliation across invoice, packing list, and DUA",
  body: openApiObject({
    invoice: { type: "object", additionalProperties: true },
    packingList: { type: "object", additionalProperties: true },
    declaration: { type: "object", additionalProperties: true },
    transport: { type: "object", additionalProperties: true },
  }),
  response: {
    200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
    ...buildErrorResponses([400, 401, 403, 500]),
  },
} as const;
