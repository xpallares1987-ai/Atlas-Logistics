/**
 * @file epod-closure.routes.ts
 * @description Fastify v5 routes for ADR 0087 TMS Road Dispatch & e-POD
 * Delivery Proof, Box 24 OS&D Billing Hold, and Safe-Draft AR Invoice Closure.
 * @module @atlas/modules/road-freight/epod-closure
 * @see {@link docs/adr/0087-tms-road-dispatch-epod-billing-and-delivery-closure.md}
 */

import { FastifyInstance, FastifyPluginAsync } from "fastify";
import { z } from "zod";
import {
  assertTenantAccess,
  TenantAccessDeniedError,
} from "../../lib/tenancy/index.js";
import { authMiddleware, requireRole } from "../../middleware/auth.js";
import {
  buildErrorResponses,
  OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
} from "../../routes/openapi.schemas.js";
import {
  confirmConsignmentEpod,
  EpodClosureError,
  getEpodClosureSummary,
} from "../../services/road-freight/epod-delivery-closure.service.js";

// ==== 1. REQUEST VALIDATION SCHEMAS ====

const consignmentParamsSchema = z.object({
  consignmentId: z.string().trim().min(1, "consignmentId is required"),
});

const confirmEpodBodySchema = z.object({
  signatoryName: z.string().trim().min(2, "signatoryName is required"),
  consigneeRemarks: z.string().trim().max(1000).optional(),
  hasDamageReservation: z.boolean().optional(),
  gpsCoordinates: z
    .object({
      latitude: z.number().min(-90).max(90),
      longitude: z.number().min(-180).max(180),
    })
    .optional(),
  quotedRevenueCents: z.number().int().min(0).optional(),
  defaultMarginRate: z.number().min(0).max(5).optional(),
  vatRate: z.number().min(0).max(0.5).optional(),
});

const EPOD_CONFIRM_ROLES = [
  "ADMIN",
  "OPERATIONS",
  "OPERATIONS_MANAGER",
  "DISPATCHER",
  "DRIVER",
  "FINANCE_MANAGER",
];

// ==== 2. ROUTE PLUGIN ====

export const epodClosureRoutes: FastifyPluginAsync = async (
  app: FastifyInstance,
) => {
  /**
   * GET /api/road-freight/epod-closure/:consignmentId/summary
   * Evaluates e-POD closure readiness, Job P&L summary, and Safe-Draft AR invoice preview.
   */
  app.get<{ Params: { consignmentId: string } }>(
    "/:consignmentId/summary",
    {
      preHandler: [authMiddleware],
      schema: {
        tags: ["Road Freight"],
        summary:
          "Evaluate ADR 0087 e-POD delivery closure readiness, Job P&L summary, and Safe-Draft AR invoice preview for a road consignment",
        params: {
          type: "object",
          required: ["consignmentId"],
          properties: {
            consignmentId: { type: "string" },
          },
        },
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 401, 403, 404, 500]),
        },
      },
    },
    async (request, reply) => {
      const parsed = consignmentParamsSchema.safeParse(request.params);
      if (!parsed.success) {
        return reply.code(400).send({
          error: "Invalid consignmentId parameter",
          details: parsed.error.flatten(),
        });
      }

      try {
        const summary = await getEpodClosureSummary(parsed.data.consignmentId);
        assertTenantAccess(summary.companyId);
        return reply.code(200).send(summary);
      } catch (err) {
        if (err instanceof TenantAccessDeniedError) {
          return reply.code(403).send({ error: err.message, code: err.code });
        }
        if (err instanceof EpodClosureError) {
          return reply.code(err.statusCode as 400 | 404).send({
            error: err.message,
            code: err.code,
          });
        }
        request.log.error(
          { err, consignmentId: parsed.data.consignmentId },
          "Failed to load e-POD closure summary",
        );
        return reply
          .code(500)
          .send({ error: "Failed to load e-POD closure summary" });
      }
    },
  );

  /**
   * POST /api/road-freight/epod-closure/:consignmentId/confirm-epod
   * Records consignee e-POD sign-off, marks shipment DELIVERED, and creates either
   * an idempotent DRAFT AR invoice or a Box 24 OS&D billing-hold exception.
   */
  app.post<{
    Params: { consignmentId: string };
    Body: z.infer<typeof confirmEpodBodySchema>;
  }>(
    "/:consignmentId/confirm-epod",
    {
      preHandler: [authMiddleware, requireRole(EPOD_CONFIRM_ROLES)],
      schema: {
        tags: ["Road Freight"],
        summary:
          "Confirm consignee e-POD delivery, transition shipment to DELIVERED, emit shipment.delivered_pod, and trigger Safe-Draft AR invoicing or Box 24 OS&D billing hold",
        params: {
          type: "object",
          required: ["consignmentId"],
          properties: {
            consignmentId: { type: "string" },
          },
        },
        body: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 401, 403, 404, 409, 500]),
        },
      },
    },
    async (request, reply) => {
      const paramsParsed = consignmentParamsSchema.safeParse(request.params);
      if (!paramsParsed.success) {
        return reply.code(400).send({
          error: "Invalid consignmentId parameter",
          details: paramsParsed.error.flatten(),
        });
      }

      const bodyParsed = confirmEpodBodySchema.safeParse(request.body);
      if (!bodyParsed.success) {
        return reply.code(400).send({
          error: "Invalid e-POD confirmation payload",
          details: bodyParsed.error.flatten(),
        });
      }

      try {
        const preCheck = await getEpodClosureSummary(
          paramsParsed.data.consignmentId,
        );
        assertTenantAccess(preCheck.companyId);

        const user = request.user;
        const result = await confirmConsignmentEpod({
          consignmentId: paramsParsed.data.consignmentId,
          ...bodyParsed.data,
          actor: {
            userId: user?.id || "system",
            organizationId:
              user?.companyId || user?.company_id || preCheck.companyId,
            roles: user?.role ? [user.role] : undefined,
          },
        });

        return reply.code(200).send(result);
      } catch (err) {
        if (err instanceof TenantAccessDeniedError) {
          return reply.code(403).send({ error: err.message, code: err.code });
        }
        if (err instanceof EpodClosureError) {
          const status = err.statusCode as 400 | 404 | 409;
          return reply.code(status).send({
            error: err.message,
            code: err.code,
            assessment: err.assessment,
          });
        }
        request.log.error(
          { err, consignmentId: paramsParsed.data.consignmentId },
          "Failed to confirm e-POD delivery closure",
        );
        return reply
          .code(500)
          .send({ error: "Failed to confirm e-POD delivery closure" });
      }
    },
  );
};
