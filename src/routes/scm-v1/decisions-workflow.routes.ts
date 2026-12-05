/**
 * @file decisions-workflow.routes.ts
 * @description SCM v1 kernel: Decision tables and the per-shipment workflow runtime (slice 4).
 * Registered only by the scm-v1 plugin (../scm-v1.routes.ts), whose preHandler
 * refuses tenant-bound callers; do not register this module on its own.
 * @module @atlas/routes/scm-v1/decisions-workflow
 */

import type { FastifyInstance } from "fastify";
import { actorFromRequest as extractActorFromRequest } from "../../lib/request-actor.js";
import { outboxBus } from "../../scm/kernel/outbox-bus.js";
import {
  listDecisionDefinitions,
  publishDecisionTableVersion,
  evaluateDecisionTable,
  getWorkflowStateForShipment,
  getDecisionEvaluationsForShipment,
  advanceWorkflowTokenForShipment,
  toggleWorkflowInstanceState,
} from "../../scm/contexts/automation/workflow-rules.context.js";
import {
  OPENAPI_FLEXIBLE_ARRAY_SCHEMA,
  OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
  OPENAPI_ID_PARAMS_SCHEMA,
  buildParamSchema,
} from "../openapi.schemas.js";
import { SCM_ERROR_RESPONSES, SCM_TAG, handleDomainError } from "./shared.js";

export function registerScmV1DecisionAndWorkflowRuntimeRoutes(
  fastify: FastifyInstance,
): void {
  // ==========================================================================
  // 20 & 21. SLICE 4 ENDPOINTS — WORKFLOW RUNTIME & DECISION TABLES
  // ==========================================================================
  fastify.get(
    "/decisions",
    {
      schema: {
        tags: [...SCM_TAG],
        summary: "List automated DMN workflow decision table definitions",
        response: {
          200: OPENAPI_FLEXIBLE_ARRAY_SCHEMA,
          ...SCM_ERROR_RESPONSES,
        },
      },
    },
    async (_request, reply) => {
      try {
        const list = await listDecisionDefinitions();
        return reply.send(list);
      } catch (err) {
        return handleDomainError(err, reply);
      }
    },
  );

  fastify.post(
    "/decisions",
    {
      schema: {
        tags: [...SCM_TAG],
        summary: "Publish a new version of a workflow decision table",
        body: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
        response: {
          201: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...SCM_ERROR_RESPONSES,
        },
      },
    },
    async (request, reply) => {
      try {
        const actor = extractActorFromRequest(request);
        const body =
          (request.body as Parameters<typeof publishDecisionTableVersion>[0]) ||
          {};
        const result = await publishDecisionTableVersion(body, actor);
        return reply.code(201).send(result);
      } catch (err) {
        return handleDomainError(err, reply);
      }
    },
  );

  fastify.post(
    "/decisions/:decisionKey/evaluate",
    {
      schema: {
        tags: [...SCM_TAG],
        summary: "Evaluate a workflow decision table against shipment facts",
        params: buildParamSchema("decisionKey", "Decision table key."),
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...SCM_ERROR_RESPONSES,
        },
      },
    },
    async (request, reply) => {
      try {
        const actor = extractActorFromRequest(request);
        const { decisionKey } = request.params as { decisionKey: string };
        const body =
          (request.body as {
            shipmentId?: string;
            inputs?: Record<string, unknown>;
            callerContext?: string;
          }) || {};
        const record = await evaluateDecisionTable(
          {
            decisionKey,
            shipmentId: body.shipmentId || "shp_ad_hoc",
            inputs: body.inputs || {},
            callerContext: body.callerContext || "api.DirectDecisionEvaluation",
          },
          actor,
        );
        await outboxBus.relayPendingEvents();
        return reply.send(record);
      } catch (err) {
        return handleDomainError(err, reply);
      }
    },
  );

  fastify.get(
    "/shipments/:id/workflow",
    {
      schema: {
        tags: [...SCM_TAG],
        summary: "Retrieve shipment workflow state and decision explainability",
        params: OPENAPI_ID_PARAMS_SCHEMA,
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...SCM_ERROR_RESPONSES,
        },
      },
    },
    async (request, reply) => {
      try {
        const { id } = request.params as { id: string };
        const [workflowState, decisionExplainability] = await Promise.all([
          getWorkflowStateForShipment(id),
          getDecisionEvaluationsForShipment(id),
        ]);
        return reply.send({ workflowState, decisionExplainability });
      } catch (err) {
        return handleDomainError(err, reply);
      }
    },
  );

  fastify.post(
    "/shipments/:id/workflow/advance",
    {
      schema: {
        tags: [...SCM_TAG],
        summary: "Advance the BPMN workflow token for a shipment",
        params: OPENAPI_ID_PARAMS_SCHEMA,
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...SCM_ERROR_RESPONSES,
        },
      },
    },
    async (request, reply) => {
      try {
        const actor = extractActorFromRequest(request);
        const { id } = request.params as { id: string };
        const body =
          (request.body as {
            triggerReason?: string;
            strictGateAssertion?: boolean;
          }) || {};
        const result = await advanceWorkflowTokenForShipment(
          {
            shipmentId: id,
            triggerReason:
              body.triggerReason || "api.ManualOperatorWorkflowAdvance",
            strictGateAssertion: body.strictGateAssertion ?? true,
          },
          actor,
        );
        await outboxBus.relayPendingEvents();
        return reply.send(result);
      } catch (err) {
        return handleDomainError(err, reply);
      }
    },
  );

  fastify.post(
    "/shipments/:id/workflow/state",
    {
      schema: {
        tags: [...SCM_TAG],
        summary: "Toggle shipment workflow instance active/suspended state",
        params: OPENAPI_ID_PARAMS_SCHEMA,
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...SCM_ERROR_RESPONSES,
        },
      },
    },
    async (request, reply) => {
      try {
        const actor = extractActorFromRequest(request);
        const { id } = request.params as { id: string };
        const body =
          (request.body as {
            action?: Parameters<
              typeof toggleWorkflowInstanceState
            >[0]["action"];
            reason?: string;
          }) || {};
        const result = await toggleWorkflowInstanceState(
          {
            shipmentId: id,
            action: body.action || "SUSPEND",
            reason: body.reason,
          },
          actor,
        );
        return reply.send(result);
      } catch (err) {
        return handleDomainError(err, reply);
      }
    },
  );
}
