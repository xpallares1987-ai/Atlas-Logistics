/**
 * @file fmc-demurrage.routes.ts
 * @description Fastify REST API routes for FMC Ocean Demurrage & Detention Dispute Arbitrator.
 * Implements 46 CFR § 541 statutory invoice compliance audits, terminal clock-stopping
 * evaluations under the Incentive Principle, and FMC Part 502 dispute dossier generation.
 * @module @atlas/api/modules/demurrage-dispute/fmc-routes
 * @see {@link docs/adr/0051-fmc-ocean-demurrage-and-detention-dispute-arbitrator.md}
 */

import { FastifyPluginAsync } from "fastify";
import { z } from "zod";
import {
  FmcDemurrageDisputeEngine,
  FMC_13_STATUTORY_ELEMENTS,
  type FmcInvoiceInput,
  type TerminalClockStopEvent,
  type FmcTariffTier,
} from "../../scm/engines/fmc-demurrage-dispute.engine.js";
import {
  OPENAPI_FLEXIBLE_ARRAY_SCHEMA,
  OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
  buildErrorResponses,
  getErrorMessage,
  openApiObject,
} from "../../routes/openapi.schemas.js";

const FMC_ARBITRATOR_TAG = [
  "FMC Demurrage & Detention Arbitrator (46 CFR § 541)",
];

// ============================================================================
// 1. ZOD VALIDATION SCHEMAS
// ============================================================================

const TariffTierSchema = z.object({
  fromDay: z.number().int().min(1),
  toDay: z.number().int().optional(),
  dailyRate: z.number().positive(),
  currency: z.string().default("USD"),
});

const FmcInvoiceSchema = z.object({
  invoiceNumber: z.string().min(1),
  invoiceDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  carrierName: z.string().min(1),
  carrierScac: z.string().min(2).max(6),
  billOfLadingNumber: z.string().optional(),
  containerNumber: z.string().optional(),
  portOfDischarge: z.string().optional(),
  containerAvailabilityDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  earliestReturnDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  freeTimeStartDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  freeTimeEndDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  freeTimeDaysAllowed: z.number().int().min(0).optional(),
  invoiceDueDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  lastIncurredDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  tariffTiers: z.array(TariffTierSchema).optional(),
  carrierDisputeContact: z.string().optional(),
  hasFmcComplianceCertification: z.boolean().optional(),
  chargeType: z
    .enum(["DEMURRAGE", "DETENTION", "PER_DIEM"])
    .default("DEMURRAGE"),
  totalAmountInvoiced: z.number().positive(),
  currency: z.string().default("USD"),
});

const ClockStopEventSchema = z.object({
  id: z.string().min(1),
  reasonCode: z.enum([
    "TERMINAL_GATE_CLOSED",
    "APPOINTMENT_UNAVAILABLE",
    "GOVERNMENT_HOLD",
    "CHASSIS_DEFICIT",
    "EARLIEST_RETURN_DATE_RESTRICTION",
    "PORT_CONGESTION_FORCE_MAJEURE",
  ]),
  description: z.string().min(3),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  officialNoticeUrl: z.string().optional(),
  terminalCode: z.string().optional(),
});

const EvaluateClockStoppageRequestSchema = z.object({
  invoice: FmcInvoiceSchema,
  billedStartDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  billedEndDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  stopEvents: z.array(ClockStopEventSchema),
  tariffTiers: z.array(TariffTierSchema),
});

const GenerateComplaintRequestSchema = z.object({
  complainantName: z.string().min(2),
  invoice: FmcInvoiceSchema,
  stopEvents: z.array(ClockStopEventSchema).optional(),
  tariffTiers: z.array(TariffTierSchema).optional(),
  billedStartDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  billedEndDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  additionalRemarks: z.string().optional(),
});

// ============================================================================
// 2. FASTIFY PLUGIN ROUTES
// ============================================================================

export const fmcDemurrageRoutes: FastifyPluginAsync = async (fastify) => {
  /**
   * GET /api/demurrage/fmc/statutory-elements
   * Returns metadata for all 13 mandatory data elements under 46 CFR § 541.6.
   */
  fastify.get(
    "/statutory-elements",
    {
      schema: {
        tags: [...FMC_ARBITRATOR_TAG],
        summary:
          "List the 13 statutory mandatory data elements under 46 CFR § 541.6",
        response: {
          200: OPENAPI_FLEXIBLE_ARRAY_SCHEMA,
          ...buildErrorResponses([401, 500]),
        },
      },
    },
    async (_request, reply) => {
      return reply.status(200).send(FMC_13_STATUTORY_ELEMENTS);
    },
  );

  /**
   * POST /api/demurrage/fmc/audit-invoice
   * Audits an ocean carrier invoice for statutory compliance under 46 CFR Part 541.
   */
  fastify.post(
    "/audit-invoice",
    {
      schema: {
        tags: [...FMC_ARBITRATOR_TAG],
        summary:
          "Audit ocean demurrage/detention invoice against 46 CFR § 541 statutory rules",
        body: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 401, 500]),
        },
      },
    },
    async (request, reply) => {
      const parse = FmcInvoiceSchema.safeParse(request.body);
      if (!parse.success) {
        return reply.status(400).send({
          error: "INVALID_FMC_INVOICE_PAYLOAD",
          details: parse.error.issues,
        });
      }

      try {
        const audit = FmcDemurrageDisputeEngine.auditInvoiceCompliance(
          parse.data as FmcInvoiceInput,
        );
        return reply.status(200).send(audit);
      } catch (err: unknown) {
        request.log.error(err, "Failed to audit invoice for FMC compliance");
        return reply.status(500).send({
          error: "FMC_AUDIT_EXECUTION_FAILED",
          message: getErrorMessage(err),
        });
      }
    },
  );

  /**
   * POST /api/demurrage/fmc/evaluate-clock-stoppage
   * Ingests terminal clock-stopping events and calculates lawful vs unlawful charges.
   */
  fastify.post(
    "/evaluate-clock-stoppage",
    {
      schema: {
        tags: [...FMC_ARBITRATOR_TAG],
        summary:
          "Evaluate terminal clock-stopping events under the FMC Incentive Principle",
        body: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 401, 500]),
        },
      },
    },
    async (request, reply) => {
      const parse = EvaluateClockStoppageRequestSchema.safeParse(request.body);
      if (!parse.success) {
        return reply.status(400).send({
          error: "INVALID_CLOCK_STOPPAGE_PAYLOAD",
          details: parse.error.issues,
        });
      }

      try {
        const result = FmcDemurrageDisputeEngine.evaluateClockStoppage({
          invoice: parse.data.invoice as FmcInvoiceInput,
          billedStartDate: parse.data.billedStartDate,
          billedEndDate: parse.data.billedEndDate,
          stopEvents: parse.data.stopEvents as TerminalClockStopEvent[],
          tariffTiers: parse.data.tariffTiers as FmcTariffTier[],
        });
        return reply.status(200).send(result);
      } catch (err: unknown) {
        request.log.error(err, "Failed to evaluate clock-stoppages");
        return reply.status(500).send({
          error: "CLOCK_STOPPAGE_EVALUATION_FAILED",
          message: getErrorMessage(err),
        });
      }
    },
  );

  /**
   * POST /api/demurrage/fmc/generate-charge-complaint
   * Generates a formal FMC Part 502 Charge Complaint dossier with XML envelope and demand letter.
   */
  fastify.post(
    "/generate-charge-complaint",
    {
      schema: {
        tags: [...FMC_ARBITRATOR_TAG],
        summary:
          "Synthesize formal FMC Part 502 Charge Complaint dossier & legal demand package",
        body: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 401, 500]),
        },
      },
    },
    async (request, reply) => {
      const parse = GenerateComplaintRequestSchema.safeParse(request.body);
      if (!parse.success) {
        return reply.status(400).send({
          error: "INVALID_GENERATE_COMPLAINT_PAYLOAD",
          details: parse.error.issues,
        });
      }

      try {
        const invoice = parse.data.invoice as FmcInvoiceInput;
        const auditResult =
          FmcDemurrageDisputeEngine.auditInvoiceCompliance(invoice);

        let clockResult = undefined;
        if (
          parse.data.billedStartDate &&
          parse.data.billedEndDate &&
          parse.data.stopEvents &&
          parse.data.tariffTiers
        ) {
          clockResult = FmcDemurrageDisputeEngine.evaluateClockStoppage({
            invoice,
            billedStartDate: parse.data.billedStartDate,
            billedEndDate: parse.data.billedEndDate,
            stopEvents: parse.data.stopEvents as TerminalClockStopEvent[],
            tariffTiers: parse.data.tariffTiers as FmcTariffTier[],
          });
        }

        const dossier = FmcDemurrageDisputeEngine.generateFmcChargeComplaint({
          complainantName: parse.data.complainantName,
          invoice,
          auditResult,
          clockResult,
          additionalRemarks: parse.data.additionalRemarks,
        });

        return reply.status(200).send(dossier);
      } catch (err: unknown) {
        request.log.error(err, "Failed to generate FMC charge complaint");
        return reply.status(500).send({
          error: "FMC_COMPLAINT_GENERATION_FAILED",
          message: getErrorMessage(err),
        });
      }
    },
  );
};

export default fmcDemurrageRoutes;
