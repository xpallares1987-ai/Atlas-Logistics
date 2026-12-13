/**
 * @file customs-release.routes.ts
 * @description Fastify v5 routes for ADR 0086 Customs & EU CBAM Automated Duty
 * Accrual, Annex I CN Verification, and Cargo Release Readiness Authorization.
 * @module @atlas/modules/customs/customs-release
 * @see {@link docs/adr/0086-customs-cbam-duty-accrual-and-cargo-release-cohesion.md}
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
  authorizeShipmentCargoRelease,
  CustomsReleaseError,
  evaluateShipmentReleaseReadiness,
} from "../../services/customs/customs-cbam-release.service.js";

// ==== 1. REQUEST VALIDATION SCHEMAS ====

const shipmentParamsSchema = z.object({
  shipmentId: z.string().trim().min(1, "shipmentId is required"),
});

const RELEASE_AUTHORIZED_ROLES = [
  "ADMIN",
  "CUSTOMS_BROKER",
  "OPERATIONS_MANAGER",
  "FINANCE_MANAGER",
];

// ==== 2. ROUTE PLUGIN ====

export const customsReleaseRoutes: FastifyPluginAsync = async (
  app: FastifyInstance,
) => {
  /**
   * GET /api/customs/release-readiness/:shipmentId
   * Evaluates all 4 ADR 0086 cargo release gates and returns planned duty/CBAM accruals.
   */
  app.get<{ Params: { shipmentId: string } }>(
    "/:shipmentId",
    {
      preHandler: [authMiddleware],
      schema: {
        tags: ["Customs"],
        summary:
          "Evaluate ADR 0086 4-gate customs, CBAM CN, zero-markup disbursement, and credit-hold cargo release readiness for a shipment",
        params: {
          type: "object",
          required: ["shipmentId"],
          properties: {
            shipmentId: { type: "string" },
          },
        },
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 401, 403, 404, 500]),
        },
      },
    },
    async (request, reply) => {
      const parsed = shipmentParamsSchema.safeParse(request.params);
      if (!parsed.success) {
        return reply.code(400).send({
          error: "Invalid shipmentId parameter",
          details: parsed.error.flatten(),
        });
      }

      try {
        const readiness = await evaluateShipmentReleaseReadiness(
          parsed.data.shipmentId,
        );
        assertTenantAccess(readiness.companyId);
        return reply.code(200).send(readiness);
      } catch (err) {
        if (err instanceof TenantAccessDeniedError) {
          return reply.code(403).send({ error: err.message, code: err.code });
        }
        if (err instanceof CustomsReleaseError) {
          return reply.code(err.statusCode as 400 | 404).send({
            error: err.message,
            code: err.code,
          });
        }
        request.log.error(
          { err, shipmentId: parsed.data.shipmentId },
          "Failed to evaluate customs release readiness",
        );
        return reply
          .code(500)
          .send({ error: "Failed to evaluate customs release readiness" });
      }
    },
  );

  /**
   * POST /api/customs/release-readiness/:shipmentId/authorize-release
   * Authorizes cargo release and idempotently posts CUSTOMS_DUTY + CBAM_LIABILITY accruals.
   */
  app.post<{ Params: { shipmentId: string } }>(
    "/:shipmentId/authorize-release",
    {
      preHandler: [authMiddleware, requireRole(RELEASE_AUTHORIZED_ROLES)],
      schema: {
        tags: ["Customs"],
        summary:
          "Authorize cargo release and idempotently post CUSTOMS_DUTY and CBAM_LIABILITY accruals into Job P&L costs",
        params: {
          type: "object",
          required: ["shipmentId"],
          properties: {
            shipmentId: { type: "string" },
          },
        },
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 401, 403, 404, 409, 500]),
        },
      },
    },
    async (request, reply) => {
      const parsed = shipmentParamsSchema.safeParse(request.params);
      if (!parsed.success) {
        return reply.code(400).send({
          error: "Invalid shipmentId parameter",
          details: parsed.error.flatten(),
        });
      }

      try {
        const readiness = await evaluateShipmentReleaseReadiness(
          parsed.data.shipmentId,
        );
        assertTenantAccess(readiness.companyId);

        const user = request.user;
        const result = await authorizeShipmentCargoRelease({
          shipmentId: parsed.data.shipmentId,
          actor: {
            userId: user?.id || "system",
            organizationId:
              user?.companyId || user?.company_id || readiness.companyId,
            roles: user?.role ? [user.role] : undefined,
          },
        });

        return reply.code(200).send(result);
      } catch (err) {
        if (err instanceof TenantAccessDeniedError) {
          return reply.code(403).send({ error: err.message, code: err.code });
        }
        if (err instanceof CustomsReleaseError) {
          const status = err.statusCode as 400 | 404 | 409;
          return reply.code(status).send({
            error: err.message,
            code: err.code,
            assessment: err.assessment,
          });
        }
        request.log.error(
          { err, shipmentId: parsed.data.shipmentId },
          "Failed to authorize cargo release",
        );
        return reply
          .code(500)
          .send({ error: "Failed to authorize cargo release" });
      }
    },
  );
};
