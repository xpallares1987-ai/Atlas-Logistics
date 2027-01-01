/**
 * @file freight-matching.routes.ts
 * @description Fastify OpenAPI REST routes for Freight Invoice OCR Extractions and 3-Way Match Reconciliations.
 * @module @atlas/routes/financial/freight-matching
 * @see {@link docs/adr/0045-freight-invoice-ocr-extraction-and-3way-match-reconciler.md}
 */

import { refuseTenantBoundCaller } from "../../lib/tenancy/operator-only.js";
import { FastifyInstance, FastifyPluginAsync } from "fastify";
import { z } from "zod";
import { desc, eq } from "drizzle-orm";
import { db } from "../../db/index.js";
import { invoices } from "../../db/schema/finance.js";
import {
  freightInvoiceLines,
  threeWayMatchAudits,
} from "../../db/schema/freight_matching.js";
import { authMiddleware, requireRole } from "../../middleware/auth.js";
import { threeWayMatchService } from "../../services/financial/three-way-match.service.js";
import {
  executeSafeDraftApThreeWayMatch,
  type ApDisputeDraft,
} from "../../services/accounting/three-way-match.service.js";
import { fromCents } from "../../lib/money.js";
import {
  OPENAPI_ID_PARAMS_SCHEMA,
  OPENAPI_RESULT_ENVELOPE_SCHEMA,
  buildErrorResponses,
  openApiObject,
} from "../openapi.schemas.js";

const apBillMatchBodySchema = z.object({
  apInvoiceId: z.string().trim().min(1).optional(),
  extractionId: z.string().trim().min(1).optional(),
  shipmentId: z.string().trim().min(1).optional(),
  vendorCompanyId: z.string().trim().min(1).optional(),
  carrierName: z.string().trim().max(200).optional(),
  carrierInvoiceNumber: z.string().trim().max(120).optional(),
  currency: z.string().trim().min(3).max(6).optional(),
  dueDate: z.string().trim().optional(),
  billedAmountCents: z.number().int().nonnegative().optional(),
  maxToleranceCents: z.number().int().nonnegative().optional(),
  maxTolerancePercent: z.number().nonnegative().max(100).optional(),
  lines: z
    .array(
      z.object({
        chargeCode: z
          .enum([
            "BAS_FREIGHT",
            "BAF_FUEL",
            "CAF_CURRENCY",
            "THC_ORIGIN",
            "THC_DESTINATION",
            "DEMURRAGE",
            "DETENTION",
            "SECURITY_ISPS",
            "CUSTOMS_CLEARANCE",
            "DOCUMENTATION_FEE",
            "STORAGE_PORT",
            "MISCELLANEOUS",
          ])
          .optional(),
        description: z.string().trim().min(1).max(300),
        amountCents: z.number().int().nonnegative(),
        currency: z.string().trim().min(3).max(6).optional(),
        containerNumber: z.string().trim().max(32).nullable().optional(),
      }),
    )
    .optional(),
});

const FREIGHT_MATCHING_READ_ROLES = [
  "ADMIN",
  "MANAGER",
  "OPERATIONS",
  "EXECUTIVE",
  "ACCOUNTING",
  "MANAGEMENT",
];

export const freightMatchingRoutes: FastifyPluginAsync = async (
  app: FastifyInstance,
) => {
  // Three-way matching reconciles carrier invoices the operator pays, so it is
  // operator-only: tenant-bound callers are refused.
  app.addHook("preHandler", async (_request, reply) => {
    if (refuseTenantBoundCaller(reply, "Freight invoice matching"))
      return reply;
  });
  // Carrier invoices and freight cost extractions are cost-side data: finance,
  // operations and management only. Sales sees sell-side quotes, not these.
  app.addHook("preHandler", requireRole(FREIGHT_MATCHING_READ_ROLES));

  // 1. List All Freight Extractions
  app.get(
    "/extractions",
    {
      schema: {
        summary: "List all freight invoice OCR extractions with status",
        tags: ["Financial & Settlement"],
        response: {
          200: OPENAPI_RESULT_ENVELOPE_SCHEMA,
          ...buildErrorResponses([401, 403, 500]),
        },
      },
    },
    async (request, reply) => {
      try {
        const list = await threeWayMatchService.listExtractions();
        return reply.send({ data: list });
      } catch (err: unknown) {
        request.log.error(err, "Failed to list freight extractions");
        return reply.status(500).send({
          statusCode: 500,
          error: "Internal Server Error",
          message: err instanceof Error ? err.message : String(err),
        });
      }
    },
  );

  // 2. Get Single Extraction Details with Lines and 3-Way Match Audit
  app.get<{ Params: { id: string } }>(
    "/extractions/:id",
    {
      schema: {
        summary:
          "Get freight extraction details by ID with itemized lines and audit",
        tags: ["Financial & Settlement"],
        response: {
          200: OPENAPI_RESULT_ENVELOPE_SCHEMA,
          ...buildErrorResponses([401, 403, 404, 500]),
        },
      },
    },
    async (request, reply) => {
      try {
        const item = await threeWayMatchService.getExtractionById(
          request.params.id,
        );
        if (!item) {
          return reply.status(404).send({
            statusCode: 404,
            error: "Not Found",
            message: `Freight extraction '${request.params.id}' not found.`,
          });
        }
        return reply.send({ data: item });
      } catch (err: unknown) {
        request.log.error(err, "Failed to get freight extraction");
        return reply.status(500).send({
          statusCode: 500,
          error: "Internal Server Error",
          message: err instanceof Error ? err.message : String(err),
        });
      }
    },
  );

  // 3. Ingest and Parse Raw Freight Invoice Text
  app.post<{
    Body: {
      rawText: string;
      carrierAddressId?: string;
      shipmentReference?: string;
    };
  }>(
    "/extractions/parse",
    {
      schema: {
        summary:
          "Parse unstructured invoice text, normalize charges, and extract lines",
        tags: ["Financial & Settlement"],
        response: {
          201: OPENAPI_RESULT_ENVELOPE_SCHEMA,
          ...buildErrorResponses([400, 401, 403, 500]),
        },
      },
    },
    async (request, reply) => {
      try {
        if (!request.body.rawText || request.body.rawText.trim().length === 0) {
          return reply.status(400).send({
            statusCode: 400,
            error: "Bad Request",
            message: "Missing required rawText field.",
          });
        }

        const result = await threeWayMatchService.parseAndIngestInvoiceText(
          request.body.rawText,
          {
            carrierAddressId: request.body.carrierAddressId,
            shipmentReference: request.body.shipmentReference,
          },
        );

        return reply.status(201).send({ data: result });
      } catch (err: unknown) {
        request.log.error(err, "Failed to parse invoice text");
        return reply.status(500).send({
          statusCode: 500,
          error: "Internal Server Error",
          message: err instanceof Error ? err.message : String(err),
        });
      }
    },
  );

  // 4. Run 3-Way Match Reconciliation
  app.post<{
    Params: { id: string };
    Body?: { toleranceThresholdEur?: number };
  }>(
    "/extractions/:id/reconcile",
    {
      schema: {
        summary:
          "Reconcile extracted invoice lines against operational quote and demurrage",
        tags: ["Financial & Settlement"],
        response: {
          200: OPENAPI_RESULT_ENVELOPE_SCHEMA,
          ...buildErrorResponses([400, 401, 403, 500]),
        },
      },
    },
    async (request, reply) => {
      try {
        const result = await threeWayMatchService.reconcileInvoice(
          request.params.id,
          request.body?.toleranceThresholdEur ?? 25.0,
        );

        return reply.send({
          message: "3-Way Match reconciliation computed successfully",
          data: result,
        });
      } catch (err: unknown) {
        request.log.error(err, "Failed to reconcile invoice");
        return reply.status(400).send({
          statusCode: 400,
          error: "Bad Request",
          message: err instanceof Error ? err.message : String(err),
        });
      }
    },
  );

  // 5. ADR 0083 Phase 1A: Safe-Draft AP 3-Way Match (<=2% or <=$25 -> MATCHED_PENDING_APPROVAL; else VARIANCE_DISPUTED)
  app.post<{ Body: z.infer<typeof apBillMatchBodySchema> }>(
    "/ap-bills/match",
    {
      preHandler: [
        authMiddleware,
        requireRole(["ACCOUNTING", "OPERATIONS", "ADMIN"]),
      ],
      schema: {
        summary:
          "Execute safe-draft AP 3-way match against live shipment accruals with <=2% / <=$25 dual tolerance (ADR 0083)",
        tags: ["Financial & Settlement"],
        body: openApiObject({
          apInvoiceId: { type: "string" },
          extractionId: { type: "string" },
          shipmentId: { type: "string" },
          vendorCompanyId: { type: "string" },
          carrierName: { type: "string" },
          carrierInvoiceNumber: { type: "string" },
          currency: { type: "string" },
          dueDate: { type: "string" },
          billedAmountCents: { type: "integer" },
          maxToleranceCents: { type: "integer" },
          maxTolerancePercent: { type: "number" },
          lines: {
            type: "array",
            items: { type: "object", additionalProperties: true },
          },
        }),
        response: {
          200: OPENAPI_RESULT_ENVELOPE_SCHEMA,
          ...buildErrorResponses([400, 401, 403, 404, 500]),
        },
      },
    },
    async (request, reply) => {
      try {
        const parsed = apBillMatchBodySchema.safeParse(request.body ?? {});
        if (!parsed.success) {
          return reply.status(400).send({
            statusCode: 400,
            error: "Bad Request",
            message: "Invalid AP 3-way match payload",
            details: parsed.error.issues,
          });
        }

        const result = await executeSafeDraftApThreeWayMatch({
          ...parsed.data,
          actor: {
            userId: request.user?.id || "accounting_user",
            roles: [request.user?.role || "ACCOUNTING"],
          },
        });

        return reply.status(200).send({
          message:
            result.matchStatus === "MATCHED_PENDING_APPROVAL"
              ? "AP invoice matched within safe-draft tolerance; pending ACCOUNTING approval"
              : "AP invoice exceeded variance tolerance; blocking exception and dispute draft opened",
          data: result,
        });
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        const statusCode = msg.includes("not found") ? 404 : 400;
        return reply.status(statusCode).send({
          statusCode,
          error: statusCode === 404 ? "Not Found" : "Bad Request",
          message: msg,
        });
      }
    },
  );

  // 6. ADR 0083 Phase 1A: Fetch AP 3-Way Match Audit, Line Variances & Dispute Draft
  app.get<{ Params: { id: string } }>(
    "/ap-bills/:id/match",
    {
      preHandler: [
        authMiddleware,
        requireRole(["ACCOUNTING", "OPERATIONS", "ADMIN"]),
      ],
      schema: {
        summary:
          "Get AP invoice 3-way match audit, line variances, blocking exception, and carrier dispute draft (ADR 0083)",
        tags: ["Financial & Settlement"],
        params: OPENAPI_ID_PARAMS_SCHEMA,
        response: {
          200: OPENAPI_RESULT_ENVELOPE_SCHEMA,
          ...buildErrorResponses([401, 403, 404, 500]),
        },
      },
    },
    async (request, reply) => {
      try {
        const { id } = request.params;
        const [inv] = await db
          .select()
          .from(invoices)
          .where(eq(invoices.id, id))
          .limit(1);

        if (!inv) {
          return reply.status(404).send({
            statusCode: 404,
            error: "Not Found",
            message: `AP invoice '${id}' not found.`,
          });
        }

        const [audit] = await db
          .select()
          .from(threeWayMatchAudits)
          .where(eq(threeWayMatchAudits.apInvoiceId, id))
          .orderBy(desc(threeWayMatchAudits.createdAt))
          .limit(1);

        const extractionId =
          inv.sourceExtractionId ?? audit?.extractionId ?? null;
        const lines = extractionId
          ? await db
              .select()
              .from(freightInvoiceLines)
              .where(eq(freightInvoiceLines.extractionId, extractionId))
              .orderBy(freightInvoiceLines.lineIndex)
          : [];

        let disputeDraft: ApDisputeDraft | null = null;
        if (audit?.disputeDraftJson) {
          try {
            disputeDraft = JSON.parse(audit.disputeDraftJson) as ApDisputeDraft;
          } catch {
            disputeDraft = null;
          }
        }

        return reply.status(200).send({
          data: {
            apInvoiceId: inv.id,
            invoiceNumber: inv.invoiceNumber,
            shipmentId: inv.shipmentId,
            status: inv.status,
            matchStatus: inv.matchStatus ?? "UNMATCHED",
            amountCents: inv.amountCents,
            amount: fromCents(inv.amountCents),
            expectedAccrualCents: inv.expectedAccrualCents ?? null,
            varianceCents: inv.varianceCents ?? null,
            currency: inv.currency,
            sourceExtractionId: extractionId,
            audit: audit ?? null,
            blockingExceptionId: audit?.blockingExceptionId ?? null,
            disputeDraft,
            lines,
          },
        });
      } catch (err: unknown) {
        request.log.error(err, "Failed to fetch AP 3-way match detail");
        return reply.status(500).send({
          statusCode: 500,
          error: "Internal Server Error",
          message: err instanceof Error ? err.message : String(err),
        });
      }
    },
  );
};
