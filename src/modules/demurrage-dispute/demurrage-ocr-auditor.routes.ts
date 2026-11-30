/**
 * @file demurrage-ocr-auditor.routes.ts
 * @description Fastify REST API routes for Carrier Demurrage & Detention Invoice OCR Extraction,
 * Terminal Telemetry Cross-Referencing, Overcharge Auditing, and Automated Dispute Notice Generation.
 * @module @atlas/api/modules/demurrage-dispute/ocr-auditor-routes
 * @see {@link docs/adr/0053-carrier-demurrage-and-detention-invoice-ocr-and-discrepancy-auditor.md}
 */

import { FastifyPluginAsync } from "fastify";
import { z } from "zod";
import {
  parseDemurrageInvoiceText,
  auditDemurrageDiscrepancies,
  generateCarrierDisputePackage,
  type ParsedDndInvoice,
  type TerminalContainerTelemetry,
  type DemurrageAuditResult,
  type MerchantDisputeDetails,
} from "../../scm/engines/demurrage-ocr-auditor.engine.js";
import {
  OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
  buildErrorResponses,
  getErrorMessage,
} from "../../routes/openapi.schemas.js";

const DEMURRAGE_OCR_TAG = [
  "Carrier Demurrage & Detention OCR & Discrepancy Auditor",
];

// ============================================================================
// 1. ZOD VALIDATION SCHEMAS
// ============================================================================

const ParseInvoiceRequestSchema = z.object({
  rawText: z.string().min(10),
});

const TariffTierSchema = z.object({
  fromDay: z.number().int().min(1),
  toDay: z.number().int().optional(),
  dailyRate: z.number().positive(),
  currency: z.string().default("USD"),
});

const ContainerChargeSchema = z.object({
  containerNumber: z.string().min(7),
  containerType: z
    .enum(["20GP", "40GP", "40HC", "40RF", "45HC"])
    .default("40HC"),
  chargeType: z
    .enum(["DEMURRAGE", "DETENTION", "COMBINED_DND"])
    .default("DEMURRAGE"),
  freeTimeStartDate: z.string().optional(),
  freeTimeEndDate: z.string().optional(),
  freeTimeDaysAllowed: z.number().nonnegative().default(5),
  billedStartDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  billedEndDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  totalBilledDays: z.number().positive(),
  rateTiers: z.array(TariffTierSchema).min(1),
  totalBilledAmount: z.number().nonnegative(),
  currency: z.string().default("USD"),
});

const InvoiceSchema = z.object({
  carrierName: z.string().min(1),
  carrierScac: z.string().min(2).max(6),
  invoiceNumber: z.string().min(1),
  invoiceDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  invoiceDueDate: z.string().optional(),
  billOfLadingNumber: z.string().optional(),
  vesselVoyage: z.string().optional(),
  portOfDischarge: z.string().optional(),
  currency: z.string().default("USD"),
  containers: z.array(ContainerChargeSchema).min(1),
  totalInvoiceAmount: z.number().nonnegative(),
  rawTextExcerpt: z.string().optional(),
});

const OperationalIntervalSchema = z.object({
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  reason: z.string().min(1),
});

const ContainerTelemetrySchema = z.object({
  containerNumber: z.string().min(7),
  vesselDischargeDate: z.string().optional(),
  physicalAvailabilityDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  gateOutDate: z.string().optional(),
  emptyGateInDate: z.string().optional(),
  terminalOutages: z.array(OperationalIntervalSchema).optional(),
  customsHolds: z.array(OperationalIntervalSchema).optional(),
});

const AuditInvoiceRequestSchema = z.object({
  invoice: InvoiceSchema,
  telemetryMap: z.record(z.string(), ContainerTelemetrySchema),
});

const MerchantDetailsSchema = z.object({
  companyName: z.string().min(1),
  officerName: z.string().min(1),
  officerTitle: z.string().min(1),
  email: z.string().email(),
  phone: z.string().optional(),
  disputeReference: z.string().optional(),
});

const GenerateDisputeRequestSchema = z.object({
  auditResult: z.record(z.string(), z.unknown()), // DemurrageAuditResult
  merchant: MerchantDetailsSchema,
});

// ============================================================================
// 2. ROUTE HANDLERS
// ============================================================================

export const demurrageOcrAuditorRoutes: FastifyPluginAsync = async (
  fastify,
) => {
  /**
   * GET /api/demurrage/ocr-auditor/status
   */
  fastify.get(
    "/status",
    {
      schema: {
        tags: DEMURRAGE_OCR_TAG,
        summary: "Carrier Demurrage OCR & Discrepancy Auditor status",
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([500]),
        },
      },
    },
    async (_request, reply) => {
      return reply.status(200).send({
        status: "OPERATIONAL",
        supportedCarriers: [
          { name: "A.P. Moller - Maersk", scac: "MAEU" },
          { name: "Mediterranean Shipping Company (MSC)", scac: "MSCU" },
          { name: "CMA CGM Group", scac: "CMDU" },
          { name: "Hapag-Lloyd AG", scac: "HLCU" },
          { name: "COSCO Shipping Lines", scac: "COSU" },
          { name: "Ocean Network Express (ONE)", scac: "ONEY" },
          { name: "Evergreen Marine Corp.", scac: "EGLV" },
        ],
        auditRules: [
          "Physical Availability vs Free Time Commencing (46 CFR § 541.6(e))",
          "Terminal Clock-Stopping Events & Gate Closures (46 CFR § 545.5 Incentive Principle)",
          "Post-Return Equipment Detention Overbilling (46 U.S.C. § 41102(c))",
          "Timeliness 30-Day Statutory Issuance Limit (46 CFR § 541.5)",
          "Mandatory 13 Statutory Elements & Discharge of Payment (46 CFR § 541.4)",
        ],
      });
    },
  );

  /**
   * POST /api/demurrage/ocr-auditor/parse
   * Ingests unstructured OCR text and returns parsed carrier D&D invoice
   */
  fastify.post(
    "/parse",
    {
      schema: {
        tags: DEMURRAGE_OCR_TAG,
        summary:
          "Parse raw OCR text into structured carrier D&D invoice records",
        body: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 500]),
        },
      },
    },
    async (request, reply) => {
      const parse = ParseInvoiceRequestSchema.safeParse(request.body);
      if (!parse.success) {
        return reply.status(400).send({
          error: "INVALID_OCR_PAYLOAD",
          details: parse.error.issues,
        });
      }

      try {
        const invoice = parseDemurrageInvoiceText(parse.data.rawText);
        return reply.status(200).send(invoice);
      } catch (err: unknown) {
        request.log.error(err, "Failed to parse demurrage invoice OCR text");
        return reply.status(500).send({
          error: "DEMURRAGE_OCR_PARSE_FAILED",
          message: getErrorMessage(err),
        });
      }
    },
  );

  /**
   * POST /api/demurrage/ocr-auditor/audit
   * Audits invoice against terminal telemetry and computes overcharges
   */
  fastify.post(
    "/audit",
    {
      schema: {
        tags: DEMURRAGE_OCR_TAG,
        summary:
          "Cross-reference invoice against terminal telemetry and compute discrepancies",
        body: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 500]),
        },
      },
    },
    async (request, reply) => {
      const parse = AuditInvoiceRequestSchema.safeParse(request.body);
      if (!parse.success) {
        return reply.status(400).send({
          error: "INVALID_AUDIT_REQUEST_PAYLOAD",
          details: parse.error.issues,
        });
      }

      try {
        const invoice = parse.data.invoice as ParsedDndInvoice;
        const telemetryMap = parse.data.telemetryMap as Record<
          string,
          TerminalContainerTelemetry
        >;

        const auditResult = auditDemurrageDiscrepancies(invoice, telemetryMap);
        return reply.status(200).send(auditResult);
      } catch (err: unknown) {
        request.log.error(err, "Failed to audit demurrage invoice");
        return reply.status(500).send({
          error: "DEMURRAGE_AUDIT_FAILED",
          message: getErrorMessage(err),
        });
      }
    },
  );

  /**
   * POST /api/demurrage/ocr-auditor/generate-dispute
   * Synthesizes formal carrier dispute notice and evidence letter
   */
  fastify.post(
    "/generate-dispute",
    {
      schema: {
        tags: DEMURRAGE_OCR_TAG,
        summary:
          "Generate formal dispute package, itemized audit tables, and demand letter",
        body: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 500]),
        },
      },
    },
    async (request, reply) => {
      const parse = GenerateDisputeRequestSchema.safeParse(request.body);
      if (!parse.success) {
        return reply.status(400).send({
          error: "INVALID_GENERATE_DISPUTE_PAYLOAD",
          details: parse.error.issues,
        });
      }

      try {
        const auditResult = parse.data
          .auditResult as unknown as DemurrageAuditResult;
        const merchant = parse.data
          .merchant as unknown as MerchantDisputeDetails;

        const disputePackage = generateCarrierDisputePackage(
          auditResult,
          merchant,
        );
        return reply.status(200).send(disputePackage);
      } catch (err: unknown) {
        request.log.error(err, "Failed to generate dispute package");
        return reply.status(500).send({
          error: "DISPUTE_PACKAGE_GENERATION_FAILED",
          message: getErrorMessage(err),
        });
      }
    },
  );
};

export default demurrageOcrAuditorRoutes;
