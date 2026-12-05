/**
 * @file edi-reconciliation.routes.ts
 * @description Fastify REST API routes for B2B EDI 310/315/214 carrier status events,
 * milestone sequence audits, 310 freight invoice reconciliation, and dispute resolution.
 * @module @atlas/api/routes/edi/edi-reconciliation-routes
 * @see {@link docs/adr/0058-b2b-edi-310-315-214-gateway-and-discrepancy-reconciliation.md}
 */

import { refuseTenantBoundCaller } from "../lib/tenancy/operator-only.js";
import { FastifyPluginAsync } from "fastify";
import { z } from "zod";
import {
  ediReconciliationService,
  type IngestMilestoneInput,
  type ProcessInvoice310Input,
} from "../services/edi/edi-reconciliation.service.js";
import {
  OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
  OPENAPI_FLEXIBLE_ARRAY_SCHEMA,
  buildErrorResponses,
  getErrorMessage,
} from "./openapi.schemas.js";
import { engineEvaluationService } from "../services/engine-evaluation.service.js";

const EDI_RECONCILIATION_TAG = ["B2B EDI 310/315/214 Carrier Reconciliation"];

// ============================================================================
// 1. ZOD VALIDATION SCHEMAS
// ============================================================================

const IngestMilestoneSchema = z.object({
  tenantId: z.string().optional().default("tenant-default"),
  shipmentId: z.string().optional(),
  bookingReference: z.string().min(1),
  containerNumber: z.string().optional(),
  carrierScac: z.string().min(2),
  transactionSet: z.enum(["315_OCEAN", "214_MOTOR"]),
  statusCode: z.string().min(1),
  milestoneName: z.string().min(1),
  eventTimestamp: z.string().min(10),
  locationUnlocode: z.string().optional(),
  locationCity: z.string().optional(),
  locationState: z.string().optional(),
  locationCountry: z.string().optional(),
  vesselName: z.string().optional(),
  voyageNumber: z.string().optional(),
  latitude: z.number().optional(),
  longitude: z.number().optional(),
  isException: z.boolean().optional().default(false),
  exceptionReason: z.string().optional(),
  rawEdiSegment: z.string().optional(),
});

const ProcessInvoiceSchema = z.object({
  shipmentId: z.string().optional(),
  dryRun: z.boolean().optional(),
  tenantId: z.string().optional().default("tenant-default"),
  carrierId: z.string().optional(),
  carrierScac: z.string().min(2),
  invoiceNumber: z.string().min(1),
  transactionSet: z
    .enum(["310_OCEAN_FREIGHT", "210_MOTOR_FREIGHT"])
    .optional()
    .default("310_OCEAN_FREIGHT"),
  invoiceDate: z.string().min(10),
  dueDate: z.string().optional(),
  bookingReference: z.string().min(1),
  billOfLadingNumber: z.string().optional(),
  currency: z.string().default("USD"),
  paymentTerms: z.string().optional(),
  lines: z.array(
    z.object({
      lineNumber: z.number().int().positive(),
      chargeCode: z.string().min(1),
      description: z.string().min(1),
      containerNumber: z.string().optional(),
      billedAmount: z.number().nonnegative(),
      expectedAmount: z.number().nonnegative(),
    }),
  ),
});

const ResolveDiscrepancySchema = z.object({
  shipmentId: z.string().optional(),
  dryRun: z.boolean().optional(),
  discrepancyId: z.string().min(1),
  disputeStatus: z.enum([
    "CARRIER_CREDIT_ISSUED",
    "ACCEPTED_WITH_CONCESSION",
    "REJECTED_FINAL",
  ]),
  resolutionNotes: z.string().min(1),
  disputeNoticeReference: z.string().optional(),
});

// ============================================================================
// 2. FASTIFY ROUTE PLUGIN
// ============================================================================

export const ediReconciliationRoutes: FastifyPluginAsync = async (fastify) => {
  // Carrier EDI 310 invoices and status milestones reconcile the operator's
  // own payables, so they are operator-only like the EDI interchanges.
  fastify.addHook("preHandler", async (_request, reply) => {
    if (refuseTenantBoundCaller(reply, "EDI carrier reconciliation"))
      return reply;
  });

  /**
   * POST /api/edi/reconciliation/milestone - Ingest status event (315 or 214)
   */
  fastify.post(
    "/milestone",
    {
      schema: {
        description:
          "Ingest and validate container/truck milestone from EDI 315 or 214",
        tags: EDI_RECONCILIATION_TAG,
        response: {
          201: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 500]),
        },
      },
    },
    async (request, reply) => {
      try {
        const body = IngestMilestoneSchema.parse(request.body);
        const result = await ediReconciliationService.ingestMilestone(
          body as IngestMilestoneInput,
        );
        return reply.status(201).send(result);
      } catch (err) {
        return reply.status(400).send({
          statusCode: 400,
          error: "Bad Request",
          message: getErrorMessage(err),
        });
      }
    },
  );

  /**
   * GET /api/edi/reconciliation/milestones/:bookingReference - Get milestone history
   */
  fastify.get(
    "/milestones/:bookingReference",
    {
      schema: {
        description: "Get chronological milestone event sequence for a booking",
        tags: EDI_RECONCILIATION_TAG,
        response: {
          200: OPENAPI_FLEXIBLE_ARRAY_SCHEMA,
          ...buildErrorResponses([500]),
        },
      },
    },
    async (request, reply) => {
      try {
        const { bookingReference } = request.params as {
          bookingReference: string;
        };
        const milestones =
          await ediReconciliationService.getMilestonesByBooking(
            bookingReference,
          );
        return reply.send(milestones);
      } catch (err) {
        return reply.status(500).send({
          statusCode: 500,
          error: "Internal Server Error",
          message: getErrorMessage(err),
        });
      }
    },
  );

  /**
   * POST /api/edi/reconciliation/invoice-310 - Reconcile 310 or 210 freight invoice
   */
  fastify.post(
    "/invoice-310",
    {
      schema: {
        description:
          "Process and reconcile carrier freight invoice lines with dual-threshold tolerance",
        tags: EDI_RECONCILIATION_TAG,
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 500]),
        },
      },
    },
    async (request, reply) => {
      try {
        const body = ProcessInvoiceSchema.parse(request.body);
        const { shipmentId, dryRun, ...invoiceInput } = body;
        const reconciliation = await ediReconciliationService.processInvoice(
          invoiceInput as ProcessInvoice310Input,
        );
        const invoiceRecord = (
          reconciliation as unknown as Record<string, unknown>
        ).invoice as { id?: string } | undefined;
        const persistence = await engineEvaluationService.tryRecordEvaluation({
          shipmentId,
          dryRun,
          engineDomain: "EDI_RECONCILIATION",
          engineAction: "invoice-310",
          referenceCode: body.invoiceNumber,
          status: "DISPUTED",
          linkedEntityTable: invoiceRecord?.id ? "edi_carrier_invoices" : null,
          linkedEntityId: invoiceRecord?.id ?? null,
          publishOutboxEvent: true,
          inputPayload: body as unknown as Record<string, unknown>,
          resultPayload: reconciliation as unknown as Record<string, unknown>,
        });
        return reply.send({
          ...reconciliation,
          _persistence: persistence,
        });
      } catch (err) {
        return reply.status(400).send({
          statusCode: 400,
          error: "Bad Request",
          message: getErrorMessage(err),
        });
      }
    },
  );

  /**
   * GET /api/edi/reconciliation/discrepancies - List flagged charge discrepancies
   */
  fastify.get(
    "/discrepancies",
    {
      schema: {
        description:
          "List flagged invoice charge discrepancies requiring dispute or concession",
        tags: EDI_RECONCILIATION_TAG,
        response: {
          200: OPENAPI_FLEXIBLE_ARRAY_SCHEMA,
          ...buildErrorResponses([500]),
        },
      },
    },
    async (request, reply) => {
      try {
        const query = request.query as {
          carrierScac?: string;
          disputeStatus?: string;
        };
        const discrepancies =
          await ediReconciliationService.listDiscrepancies(query);
        return reply.send(discrepancies);
      } catch (err) {
        return reply.status(500).send({
          statusCode: 500,
          error: "Internal Server Error",
          message: getErrorMessage(err),
        });
      }
    },
  );

  /**
   * POST /api/edi/reconciliation/resolve-discrepancy - Settle or dispute discrepancy
   */
  fastify.post(
    "/resolve-discrepancy",
    {
      schema: {
        description:
          "Resolve an open discrepancy with resolution notes and status transition",
        tags: EDI_RECONCILIATION_TAG,
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 500]),
        },
      },
    },
    async (request, reply) => {
      try {
        const body = ResolveDiscrepancySchema.parse(request.body);
        const { shipmentId, dryRun, ...resolveInput } = body;
        const resolved =
          await ediReconciliationService.resolveDiscrepancy(resolveInput);
        const persistence = await engineEvaluationService.tryRecordEvaluation({
          shipmentId,
          dryRun,
          engineDomain: "EDI_RECONCILIATION",
          engineAction: "resolve-discrepancy",
          referenceCode: body.discrepancyId,
          status: "APPROVED",
          linkedEntityTable: "edi_invoice_discrepancies",
          linkedEntityId: body.discrepancyId,
          publishOutboxEvent: true,
          inputPayload: body as unknown as Record<string, unknown>,
          resultPayload: resolved as unknown as Record<string, unknown>,
        });
        return reply.send({
          ...resolved,
          _persistence: persistence,
        });
      } catch (err) {
        return reply.status(400).send({
          statusCode: 400,
          error: "Bad Request",
          message: getErrorMessage(err),
        });
      }
    },
  );
};

export default ediReconciliationRoutes;
