/**
 * @file definitive-settlement.routes.ts
 * @description Fastify v5 routes for ADR 0090 EU CBAM Definitive Quarterly
 * Reconciliation, 50 t De Minimis Guard, and Atomic FIFO Certificate Surrender.
 * @module @atlas/modules/cbam/definitive-settlement
 * @see {@link docs/adr/0090-cbam-definitive-quarterly-reconciliation-fifo-surrender.md}
 */

import { FastifyInstance, FastifyPluginAsync } from "fastify";
import { z } from "zod";
import {
  assertTenantAccess,
  getCurrentTenant,
  TenantAccessDeniedError,
} from "../../lib/tenancy/index.js";
import { authMiddleware, requireRole } from "../../middleware/auth.js";
import {
  buildErrorResponses,
  OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
} from "../../routes/openapi.schemas.js";
import {
  CbamSettlementError,
  evaluateDeclarationDefinitiveSettlement,
  executeDeclarationDefinitiveSurrender,
} from "../../services/cbam/cbam-definitive-settlement.service.js";

// ==== 1. REQUEST VALIDATION SCHEMAS ====

const declarationParamsSchema = z.object({
  declarationId: z.string().trim().min(1, "declarationId is required"),
});

const executeSurrenderBodySchema = z.object({
  tenantId: z.string().trim().optional(),
  verifierName: z.string().trim().min(2, "verifierName is required"),
  verifierAccreditationNumber: z
    .string()
    .trim()
    .min(2, "verifierAccreditationNumber is required"),
  verificationReportId: z
    .string()
    .trim()
    .min(2, "verificationReportId is required"),
  iso20022PaymentTransmissionId: z.string().trim().optional(),
});

const CBAM_SURRENDER_ROLES = [
  "ADMIN",
  "ESG_OFFICER",
  "CUSTOMS_BROKER",
  "FINANCE_MANAGER",
  "OPERATIONS_MANAGER",
];

// ==== 2. ROUTE PLUGIN ====

export const cbamDefinitiveSettlementRoutes: FastifyPluginAsync = async (
  app: FastifyInstance,
) => {
  /**
   * GET /api/cbam/definitive-settlement/:declarationId/readiness
   * Re-audits lines under Annex I & II, evaluates 50 t de minimis, and computes FIFO lot plan.
   */
  app.get<{
    Params: { declarationId: string };
    Querystring: { tenantId?: string };
  }>(
    "/:declarationId/readiness",
    {
      preHandler: [authMiddleware],
      schema: {
        tags: ["CBAM Compliance"],
        summary:
          "Evaluate ADR 0090 EU CBAM Annex I/II quarterly reconciliation, 50 t de minimis guard, and FIFO certificate lot allocation",
        params: {
          type: "object",
          required: ["declarationId"],
          properties: {
            declarationId: { type: "string" },
          },
        },
        querystring: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 401, 403, 404, 500]),
        },
      },
    },
    async (request, reply) => {
      const parsed = declarationParamsSchema.safeParse(request.params);
      if (!parsed.success) {
        return reply.code(400).send({
          error: "Invalid declarationId parameter",
          details: parsed.error.flatten(),
        });
      }

      try {
        const tenantCtx = getCurrentTenant();
        const requestedTenant =
          typeof request.query?.tenantId === "string" &&
          request.query.tenantId.trim()
            ? request.query.tenantId.trim()
            : tenantCtx?.organizationId || "tenant-default";

        if (
          tenantCtx &&
          !tenantCtx.isSuperAdmin &&
          requestedTenant !== "tenant-default"
        ) {
          assertTenantAccess(requestedTenant);
        }

        const result = await evaluateDeclarationDefinitiveSettlement(
          parsed.data.declarationId,
          requestedTenant,
        );
        return reply.code(200).send(result);
      } catch (err) {
        if (err instanceof TenantAccessDeniedError) {
          return reply.code(403).send({ error: err.message, code: err.code });
        }
        if (err instanceof CbamSettlementError) {
          return reply.code(err.statusCode as 400 | 404).send({
            error: err.message,
            code: err.code,
          });
        }
        request.log.error(
          { err, declarationId: parsed.data.declarationId },
          "Failed to evaluate CBAM definitive settlement readiness",
        );
        return reply.code(500).send({
          error: "Failed to evaluate CBAM definitive settlement readiness",
        });
      }
    },
  );

  /**
   * POST /api/cbam/definitive-settlement/:declarationId/execute
   * Atomically deducts FIFO certificate lots, records SHA-256 Art. 8 verifier seal,
   * and transitions cbam_declarations.status -> CERTIFICATES_SURRENDERED.
   */
  app.post<{
    Params: { declarationId: string };
    Body: z.infer<typeof executeSurrenderBodySchema>;
  }>(
    "/:declarationId/execute",
    {
      preHandler: [authMiddleware, requireRole(CBAM_SURRENDER_ROLES)],
      schema: {
        tags: ["CBAM Compliance"],
        summary:
          "Execute atomic FIFO CBAM certificate surrender with Art. 8 Verifier SHA-256 non-repudiation seal (returns 409 with NCA purchase quote if inventory is short)",
        params: {
          type: "object",
          required: ["declarationId"],
          properties: {
            declarationId: { type: "string" },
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
      const paramsParsed = declarationParamsSchema.safeParse(request.params);
      if (!paramsParsed.success) {
        return reply.code(400).send({
          error: "Invalid declarationId parameter",
          details: paramsParsed.error.flatten(),
        });
      }

      const bodyParsed = executeSurrenderBodySchema.safeParse(request.body);
      if (!bodyParsed.success) {
        return reply.code(400).send({
          error: "Invalid CBAM surrender payload",
          details: bodyParsed.error.flatten(),
        });
      }

      try {
        const tenantCtx = getCurrentTenant();
        const effectiveTenant =
          bodyParsed.data.tenantId ||
          tenantCtx?.organizationId ||
          "tenant-default";

        if (
          tenantCtx &&
          !tenantCtx.isSuperAdmin &&
          effectiveTenant !== "tenant-default"
        ) {
          assertTenantAccess(effectiveTenant);
        }

        const user = request.user;
        const result = await executeDeclarationDefinitiveSurrender({
          declarationId: paramsParsed.data.declarationId,
          ...bodyParsed.data,
          tenantId: effectiveTenant,
          actor: {
            userId: user?.id || "system",
            organizationId:
              user?.companyId || user?.company_id || effectiveTenant,
            roles: user?.role ? [user.role] : undefined,
          },
        });

        return reply.code(200).send(result);
      } catch (err) {
        if (err instanceof TenantAccessDeniedError) {
          return reply.code(403).send({ error: err.message, code: err.code });
        }
        if (err instanceof CbamSettlementError) {
          const status = err.statusCode as 400 | 404 | 409;
          return reply.code(status).send({
            error: err.message,
            code: err.code,
            assessment: err.assessment,
          });
        }
        request.log.error(
          { err, declarationId: paramsParsed.data.declarationId },
          "Failed to execute CBAM definitive surrender",
        );
        return reply
          .code(500)
          .send({ error: "Failed to execute CBAM definitive surrender" });
      }
    },
  );
};
