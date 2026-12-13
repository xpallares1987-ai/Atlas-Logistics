/**
 * @file bonded-release.routes.ts
 * @description Fastify v5 routes for ADR 0088 WMS/CFS Bonded Warehouse Release
 * -> ADR 0086 Customs Release Gate, Guarantee Credit Restoration, and 3PL
 * Storage Billing Accruals.
 * @module @atlas/modules/warehouse/bonded-release
 * @see {@link docs/adr/0088-wms-bonded-release-customs-gate-and-3pl-storage-billing.md}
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
  authorizeBondedLotDischarge,
  BondedReleaseError,
  evaluateBondedLotReadiness,
} from "../../services/warehouse/wms-bonded-release.service.js";

// ==== 1. REQUEST VALIDATION SCHEMAS ====

const DISCHARGE_REGIMES = [
  "4071",
  "3171",
  "7171",
  "5171",
  "DOMESTIC_COMMERCE_DDA",
] as const;

const lotParamsSchema = z.object({
  lotId: z.string().trim().min(1, "lotId is required"),
});

const readinessQuerySchema = z.object({
  shipmentId: z.string().trim().optional(),
  regime: z.enum(DISCHARGE_REGIMES).optional(),
  packages: z.coerce.number().int().positive().optional(),
  dischargeDuaMrn: z.string().trim().optional(),
  freeStorageDays: z.coerce.number().int().min(0).optional(),
  dailyRatePerPackageEur: z.coerce.number().min(0).optional(),
  handlingRatePerPackageEur: z.coerce.number().min(0).optional(),
});

const authorizeDischargeBodySchema = z.object({
  shipmentId: z.string().trim().optional(),
  dischargeRegime: z.enum(DISCHARGE_REGIMES).default("4071"),
  requestedPackages: z.number().int().positive(),
  dischargeDuaMrn: z.string().trim().optional(),
  destinationConsigneeName: z.string().trim().min(2),
  destinationCountryCode: z.string().trim().min(2).max(3),
  customsClearanceOfficer: z.string().trim().optional(),
  allowExpiredStayOverride: z.boolean().optional(),
  freeStorageDays: z.number().int().min(0).optional(),
  dailyRatePerPackageEur: z.number().min(0).optional(),
  handlingRatePerPackageEur: z.number().min(0).optional(),
});

const BONDED_RELEASE_ROLES = [
  "ADMIN",
  "WAREHOUSE_MANAGER",
  "CUSTOMS_BROKER",
  "OPERATIONS_MANAGER",
  "FINANCE_MANAGER",
];

// ==== 2. ROUTE PLUGIN ====

export const bondedReleaseRoutes: FastifyPluginAsync = async (
  app: FastifyInstance,
) => {
  /**
   * GET /api/customs-warehouse/bonded-release/:lotId/readiness
   * Evaluates regime-aware bonded release gates, guarantee credit release, and 3PL storage fees.
   */
  app.get<{
    Params: { lotId: string };
    Querystring: Record<string, string | undefined>;
  }>(
    "/:lotId/readiness",
    {
      preHandler: [authMiddleware],
      schema: {
        tags: ["Customs Warehouse"],
        summary:
          "Evaluate ADR 0088 regime-aware bonded warehouse discharge gates, ADR 0086 Customs/CBAM readiness, and 3PL storage billing preview",
        params: {
          type: "object",
          required: ["lotId"],
          properties: {
            lotId: { type: "string" },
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
      const paramsParsed = lotParamsSchema.safeParse(request.params);
      if (!paramsParsed.success) {
        return reply.code(400).send({
          error: "Invalid lotId parameter",
          details: paramsParsed.error.flatten(),
        });
      }

      const queryParsed = readinessQuerySchema.safeParse(request.query || {});
      if (!queryParsed.success) {
        return reply.code(400).send({
          error: "Invalid query parameters",
          details: queryParsed.error.flatten(),
        });
      }

      try {
        const result = await evaluateBondedLotReadiness({
          lotId: paramsParsed.data.lotId,
          shipmentId: queryParsed.data.shipmentId,
          dischargeRegime: queryParsed.data.regime,
          requestedPackages: queryParsed.data.packages,
          dischargeDuaMrn: queryParsed.data.dischargeDuaMrn,
          freeStorageDays: queryParsed.data.freeStorageDays,
          dailyRatePerPackageEur: queryParsed.data.dailyRatePerPackageEur,
          handlingRatePerPackageEur: queryParsed.data.handlingRatePerPackageEur,
        });
        assertTenantAccess(result.companyId);
        return reply.code(200).send(result);
      } catch (err) {
        if (err instanceof TenantAccessDeniedError) {
          return reply.code(403).send({ error: err.message, code: err.code });
        }
        if (err instanceof BondedReleaseError) {
          return reply.code(err.statusCode as 400 | 404).send({
            error: err.message,
            code: err.code,
          });
        }
        request.log.error(
          { err, lotId: paramsParsed.data.lotId },
          "Failed to evaluate bonded lot release readiness",
        );
        return reply
          .code(500)
          .send({ error: "Failed to evaluate bonded lot release readiness" });
      }
    },
  );

  /**
   * POST /api/customs-warehouse/bonded-release/:lotId/authorize-discharge
   * Executes bonded discharge, updates AEAT stock ledger & guarantee credit, and accrues 3PL storage fees.
   */
  app.post<{
    Params: { lotId: string };
    Body: z.infer<typeof authorizeDischargeBodySchema>;
  }>(
    "/:lotId/authorize-discharge",
    {
      preHandler: [authMiddleware, requireRole(BONDED_RELEASE_ROLES)],
      schema: {
        tags: ["Customs Warehouse"],
        summary:
          "Authorize bonded lot discharge, restore customs guarantee credit, append AEAT stock ledger entry, and accrue 3PL WMS_STORAGE/CFS_HANDLING costs",
        params: {
          type: "object",
          required: ["lotId"],
          properties: {
            lotId: { type: "string" },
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
      const paramsParsed = lotParamsSchema.safeParse(request.params);
      if (!paramsParsed.success) {
        return reply.code(400).send({
          error: "Invalid lotId parameter",
          details: paramsParsed.error.flatten(),
        });
      }

      const bodyParsed = authorizeDischargeBodySchema.safeParse(request.body);
      if (!bodyParsed.success) {
        return reply.code(400).send({
          error: "Invalid bonded discharge payload",
          details: bodyParsed.error.flatten(),
        });
      }

      try {
        const preCheck = await evaluateBondedLotReadiness({
          lotId: paramsParsed.data.lotId,
          shipmentId: bodyParsed.data.shipmentId,
          dischargeRegime: bodyParsed.data.dischargeRegime,
          requestedPackages: bodyParsed.data.requestedPackages,
          dischargeDuaMrn: bodyParsed.data.dischargeDuaMrn,
        });
        assertTenantAccess(preCheck.companyId);

        const user = request.user;
        const result = await authorizeBondedLotDischarge({
          lotId: paramsParsed.data.lotId,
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
        if (err instanceof BondedReleaseError) {
          const status = err.statusCode as 400 | 404 | 409;
          return reply.code(status).send({
            error: err.message,
            code: err.code,
            assessment: err.assessment,
          });
        }
        request.log.error(
          { err, lotId: paramsParsed.data.lotId },
          "Failed to authorize bonded lot discharge",
        );
        return reply
          .code(500)
          .send({ error: "Failed to authorize bonded lot discharge" });
      }
    },
  );
};
