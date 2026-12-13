/**
 * @file o2c.routes.ts
 * @description Fastify v5 routes for ADR 0085 Order-to-Cash (O2C) AR Collections,
 * Aging Reports, ISO 20022 CRDT Receipts, Automated Dunning Escalation, and
 * Soft-Gate Credit-Hold Inspection / Audited Finance Overrides.
 * @module @atlas/routes/financial/o2c
 * @see {@link docs/adr/0085-order-to-cash-ar-collections-dunning-and-credit-hold.md}
 */

import { FastifyPluginAsync } from "fastify";
import { z } from "zod";
import {
  assertTenantAccess,
  getCurrentTenant,
  TenantAccessDeniedError,
} from "../../lib/tenancy/index.js";
import { authMiddleware, requireRole } from "../../middleware/auth.js";
import {
  applyArReceipt,
  getArAgingSummary,
  getCompanyCreditHoldStatus,
  O2cCollectionsError,
  overrideCompanyCreditHold,
  runArDunningCycle,
} from "../../services/accounting/o2c-collections.service.js";
import {
  OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
  buildErrorResponses,
} from "../openapi.schemas.js";

// ==== 1. ZOD REQUEST VALIDATION SCHEMAS (STRICTLY TYPED) ====

const AgingQuerySchema = z.object({
  companyId: z.string().min(1).max(128).optional(),
  asOf: z.string().datetime().optional(),
});

const ApplyReceiptBodySchema = z.object({
  invoiceId: z.string().min(1).max(128),
  amountCents: z.number().int().positive(),
  reference: z.string().min(1).max(128).optional(),
  iso20022Ref: z.string().min(1).max(128).optional(),
  paymentDate: z.string().datetime().optional(),
});

const RunDunningBodySchema = z.object({
  companyId: z.string().min(1).max(128).optional(),
  asOf: z.string().datetime().optional(),
  dryRun: z.boolean().optional(),
});

const CompanyIdParamsSchema = z.object({
  companyId: z.string().min(1).max(128),
});

const OverrideCreditHoldBodySchema = z.object({
  reason: z.string().min(5).max(500),
  expiresInHours: z.number().int().min(1).max(720).default(24),
});

// ==== 2. ROUTE HANDLERS ====

export const o2cRoutes: FastifyPluginAsync = async (fastify) => {
  fastify.get(
    "/finance/o2c/aging",
    {
      preHandler: [authMiddleware],
      schema: {
        tags: ["Finance O2C"],
        summary:
          "Get AR aging buckets, per-company exposure, and dunning eligibility",
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 401, 403, 500]),
        },
      },
    },
    async (request, reply) => {
      const parsed = AgingQuerySchema.safeParse(request.query);
      if (!parsed.success) {
        return reply.code(400).send({
          error: "Invalid aging query parameters",
          details: parsed.error.flatten(),
        });
      }

      const tenant = getCurrentTenant();
      const effectiveCompanyId =
        tenant && !tenant.isSuperAdmin && !parsed.data.companyId
          ? tenant.organizationId
          : parsed.data.companyId;
      if (effectiveCompanyId) {
        try {
          assertTenantAccess(effectiveCompanyId);
        } catch (err) {
          if (err instanceof TenantAccessDeniedError) {
            return reply.code(403).send({ error: err.message });
          }
          throw err;
        }
      }

      const asOfMs = parsed.data.asOf
        ? Date.parse(parsed.data.asOf)
        : undefined;
      const report = await getArAgingSummary({
        companyId: effectiveCompanyId,
        asOfMs,
      });
      return reply.code(200).send(report);
    },
  );

  fastify.post(
    "/finance/o2c/receipts",
    {
      preHandler: [
        authMiddleware,
        requireRole(["ADMIN", "FINANCE_MANAGER", "ACCOUNTING"]),
      ],
      schema: {
        tags: ["Finance O2C"],
        summary:
          "Apply customer AR receipt / ISO 20022 CRDT payment with GL 101000/120000 sync",
        response: {
          201: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 401, 403, 404, 409, 500]),
        },
      },
    },
    async (request, reply) => {
      const parsed = ApplyReceiptBodySchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({
          error: "Invalid AR receipt payload",
          details: parsed.error.flatten(),
        });
      }

      try {
        const result = await applyArReceipt({
          invoiceId: parsed.data.invoiceId,
          amountCents: parsed.data.amountCents,
          reference: parsed.data.reference,
          iso20022Ref: parsed.data.iso20022Ref,
          paymentDate: parsed.data.paymentDate
            ? new Date(parsed.data.paymentDate)
            : undefined,
          actor: request.user
            ? {
                userId: request.user.id,
                roles: request.user.role ? [request.user.role] : undefined,
              }
            : undefined,
        });
        return reply.code(201).send(result);
      } catch (err) {
        if (err instanceof O2cCollectionsError) {
          return reply
            .code(err.statusCode as 400 | 404 | 409)
            .send({ error: err.message, code: err.code });
        }
        throw err;
      }
    },
  );

  fastify.post(
    "/finance/o2c/dunning/run",
    {
      preHandler: [
        authMiddleware,
        requireRole(["ADMIN", "FINANCE_MANAGER", "ACCOUNTING"]),
      ],
      schema: {
        tags: ["Finance O2C"],
        summary:
          "Execute automated AR dunning escalation cycle (L1 15d, L2 30d, L3 60d + auto credit-hold)",
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 401, 403, 500]),
        },
      },
    },
    async (request, reply) => {
      const parsed = RunDunningBodySchema.safeParse(request.body ?? {});
      if (!parsed.success) {
        return reply.code(400).send({
          error: "Invalid dunning run payload",
          details: parsed.error.flatten(),
        });
      }

      const result = await runArDunningCycle({
        companyId: parsed.data.companyId,
        asOfMs: parsed.data.asOf ? Date.parse(parsed.data.asOf) : undefined,
        dryRun: parsed.data.dryRun,
        actor: request.user
          ? {
              userId: request.user.id,
              roles: request.user.role ? [request.user.role] : undefined,
            }
          : undefined,
      });
      return reply.code(200).send(result);
    },
  );

  fastify.get(
    "/finance/o2c/credit-hold/:companyId",
    {
      preHandler: [authMiddleware],
      schema: {
        tags: ["Finance O2C"],
        summary:
          "Inspect live O2C credit-hold evaluation and utilization for a customer company",
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 401, 403, 404, 500]),
        },
      },
    },
    async (request, reply) => {
      const parsed = CompanyIdParamsSchema.safeParse(request.params);
      if (!parsed.success) {
        return reply.code(400).send({ error: "Invalid companyId parameter" });
      }

      try {
        assertTenantAccess(parsed.data.companyId);
        const evaluation = await getCompanyCreditHoldStatus(
          parsed.data.companyId,
        );
        return reply.code(200).send({
          companyId: parsed.data.companyId,
          ...evaluation,
        });
      } catch (err) {
        if (err instanceof TenantAccessDeniedError) {
          return reply.code(403).send({ error: err.message });
        }
        if (err instanceof O2cCollectionsError) {
          return reply
            .code(err.statusCode as 400 | 404)
            .send({ error: err.message, code: err.code });
        }
        throw err;
      }
    },
  );

  fastify.post(
    "/finance/o2c/credit-hold/:companyId/override",
    {
      preHandler: [authMiddleware, requireRole(["ADMIN", "FINANCE_MANAGER"])],
      schema: {
        tags: ["Finance O2C"],
        summary:
          "Record an audited time-bounded Finance Manager override for a customer credit hold",
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 401, 403, 404, 500]),
        },
      },
    },
    async (request, reply) => {
      const paramsParsed = CompanyIdParamsSchema.safeParse(request.params);
      const bodyParsed = OverrideCreditHoldBodySchema.safeParse(request.body);
      if (!paramsParsed.success || !bodyParsed.success) {
        return reply.code(400).send({
          error: "Invalid credit-hold override request",
        });
      }

      try {
        assertTenantAccess(paramsParsed.data.companyId);
        const result = await overrideCompanyCreditHold({
          companyId: paramsParsed.data.companyId,
          reason: bodyParsed.data.reason,
          expiresInHours: bodyParsed.data.expiresInHours,
          actor: request.user
            ? {
                userId: request.user.id,
                roles: request.user.role ? [request.user.role] : undefined,
              }
            : undefined,
        });
        return reply.code(200).send(result);
      } catch (err) {
        if (err instanceof TenantAccessDeniedError) {
          return reply.code(403).send({ error: err.message });
        }
        if (err instanceof O2cCollectionsError) {
          return reply
            .code(err.statusCode as 400 | 404)
            .send({ error: err.message, code: err.code });
        }
        throw err;
      }
    },
  );
};
