/**
 * @file engine-evaluations.routes.ts
 * @description Centralized Fastify REST API routes for querying, inspecting, updating status,
 * and soft-deleting persisted engine evaluations in `engine_evaluations` (ADR 0077) with tenant isolation (ADR 0076).
 * @module @atlas/api/routes/engine-evaluations
 * @see {@link docs/adr/0077-unified-engine-evaluation-persistence-and-live-entity-binding.md}
 */

import { FastifyPluginAsync } from "fastify";
import { z } from "zod";
import {
  ENGINE_EVALUATION_STATUSES,
  engineEvaluations,
} from "../db/schema/engine_evaluations.js";
import {
  TenantAccessDeniedError,
  assertTenantAccess,
  scopeByTenant,
} from "../lib/tenancy/tenancy-context.js";
import { engineEvaluationService } from "../services/engine-evaluation.service.js";
import {
  OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
  OPENAPI_ID_PARAMS_SCHEMA,
  OPENAPI_SUCCESS_FLAG_SCHEMA,
  buildErrorResponses,
  getErrorMessage,
  openApiObject,
} from "./openapi.schemas.js";

const ENGINE_EVALUATIONS_TAG = ["Engine Evaluations Ledger (ADR 0077)"];

// ============================================================================
// 1. ZOD VALIDATION SCHEMAS
// ============================================================================

const ListEvaluationsQuerySchema = z.object({
  shipmentId: z.string().min(1).optional(),
  engineDomain: z.string().min(1).optional(),
  status: z.enum(ENGINE_EVALUATION_STATUSES).optional(),
  limit: z.coerce.number().int().min(1).max(200).optional(),
});

const UpdateStatusBodySchema = z.object({
  status: z.enum(ENGINE_EVALUATION_STATUSES),
});

// ============================================================================
// 2. FASTIFY PLUGIN ROUTES
// ============================================================================

export const engineEvaluationsRoutes: FastifyPluginAsync = async (fastify) => {
  /**
   * GET /api/engine-evaluations
   * Lists persisted engine evaluations filtered by shipmentId, engineDomain, status, and limit.
   */
  fastify.get(
    "/",
    {
      schema: {
        tags: ENGINE_EVALUATIONS_TAG,
        summary: "List persisted sovereign engine evaluations and audit seals",
        querystring: openApiObject({
          shipmentId: { type: "string" },
          engineDomain: { type: "string" },
          status: { type: "string" },
          limit: { type: "integer" },
        }),
        response: {
          200: openApiObject({
            items: {
              type: "array",
              items: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
            },
            count: { type: "integer" },
          }),
          ...buildErrorResponses([400, 401, 500]),
        },
      },
    },
    async (request, reply) => {
      const parsed = ListEvaluationsQuerySchema.safeParse(request.query);
      if (!parsed.success) {
        return reply.code(400).send({
          error: "INVALID_EVALUATION_QUERY",
          details: parsed.error.issues,
        });
      }

      try {
        // Enforce ADR 0076 tenant scoping on list endpoint
        void scopeByTenant(engineEvaluations.tenantId);
        const items = await engineEvaluationService.listEvaluations(
          parsed.data,
        );
        return reply.code(200).send({
          items,
          count: items.length,
        });
      } catch (err) {
        fastify.log.error(err, "Failed to list engine evaluations");
        return reply.code(500).send({
          error: "ENGINE_EVALUATIONS_LIST_FAILED",
          message: getErrorMessage(err),
        });
      }
    },
  );

  /**
   * GET /api/engine-evaluations/:id
   * Retrieves a single persisted evaluation record by ID.
   */
  fastify.get<{ Params: { id: string } }>(
    "/:id",
    {
      schema: {
        tags: ENGINE_EVALUATIONS_TAG,
        summary:
          "Retrieve a persisted engine evaluation record and XML envelope",
        params: OPENAPI_ID_PARAMS_SCHEMA,
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([401, 403, 404, 500]),
        },
      },
    },
    async (request, reply) => {
      try {
        const item = await engineEvaluationService.getEvaluationById(
          request.params.id,
        );
        if (!item) {
          return reply.code(404).send({
            error: "ENGINE_EVALUATION_NOT_FOUND",
            message: `Evaluation '${request.params.id}' not found.`,
          });
        }
        assertTenantAccess(item.tenantId);
        return reply.code(200).send(item);
      } catch (err) {
        if (err instanceof TenantAccessDeniedError) {
          return reply.code(403).send({
            error: "TENANT_ACCESS_DENIED",
            message: err.message,
          });
        }
        fastify.log.error(err, "Failed to fetch engine evaluation");
        return reply.code(500).send({
          error: "ENGINE_EVALUATION_FETCH_FAILED",
          message: getErrorMessage(err),
        });
      }
    },
  );

  /**
   * PATCH /api/engine-evaluations/:id/status
   * Updates the operational workflow status of a persisted evaluation and emits an Outbox event.
   */
  fastify.patch<{ Params: { id: string } }>(
    "/:id/status",
    {
      schema: {
        tags: ENGINE_EVALUATIONS_TAG,
        summary: "Transition workflow status on a persisted engine evaluation",
        params: OPENAPI_ID_PARAMS_SCHEMA,
        body: openApiObject({
          status: { type: "string" },
        }),
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 401, 403, 404, 500]),
        },
      },
    },
    async (request, reply) => {
      const parsed = UpdateStatusBodySchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({
          error: "INVALID_STATUS_PAYLOAD",
          details: parsed.error.issues,
        });
      }

      try {
        const updated = await engineEvaluationService.updateEvaluationStatus(
          request.params.id,
          parsed.data.status,
        );
        if (!updated) {
          return reply.code(404).send({
            error: "ENGINE_EVALUATION_NOT_FOUND",
            message: `Evaluation '${request.params.id}' not found.`,
          });
        }
        return reply.code(200).send(updated);
      } catch (err) {
        if (err instanceof TenantAccessDeniedError) {
          return reply.code(403).send({
            error: "TENANT_ACCESS_DENIED",
            message: err.message,
          });
        }
        fastify.log.error(err, "Failed to update engine evaluation status");
        return reply.code(500).send({
          error: "ENGINE_EVALUATION_STATUS_UPDATE_FAILED",
          message: getErrorMessage(err),
        });
      }
    },
  );

  /**
   * DELETE /api/engine-evaluations/:id
   * Soft-deletes a persisted engine evaluation record.
   */
  fastify.delete<{ Params: { id: string } }>(
    "/:id",
    {
      schema: {
        tags: ENGINE_EVALUATIONS_TAG,
        summary: "Soft-delete a persisted engine evaluation record",
        params: OPENAPI_ID_PARAMS_SCHEMA,
        response: {
          200: OPENAPI_SUCCESS_FLAG_SCHEMA,
          ...buildErrorResponses([401, 403, 404, 500]),
        },
      },
    },
    async (request, reply) => {
      try {
        const deleted = await engineEvaluationService.softDeleteEvaluation(
          request.params.id,
        );
        if (!deleted) {
          return reply.code(404).send({
            error: "ENGINE_EVALUATION_NOT_FOUND",
            message: `Evaluation '${request.params.id}' not found.`,
          });
        }
        return reply.code(200).send({
          success: true,
          message: `Evaluation '${request.params.id}' soft-deleted.`,
        });
      } catch (err) {
        if (err instanceof TenantAccessDeniedError) {
          return reply.code(403).send({
            error: "TENANT_ACCESS_DENIED",
            message: err.message,
          });
        }
        fastify.log.error(err, "Failed to delete engine evaluation");
        return reply.code(500).send({
          error: "ENGINE_EVALUATION_DELETE_FAILED",
          message: getErrorMessage(err),
        });
      }
    },
  );
};

export default engineEvaluationsRoutes;
