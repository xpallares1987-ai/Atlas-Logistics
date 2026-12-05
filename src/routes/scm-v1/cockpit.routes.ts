/**
 * @file cockpit.routes.ts
 * @description SCM v1 kernel: Shipment 360 and smart work queue read models, outbox telemetry, operational shipments and the operations cockpit.
 * Registered only by the scm-v1 plugin (../scm-v1.routes.ts), whose preHandler
 * refuses tenant-bound callers; do not register this module on its own.
 * @module @atlas/routes/scm-v1/cockpit
 */

import type { FastifyInstance } from "fastify";
import { desc, eq } from "drizzle-orm";
import { scmOperationalCockpitWorkItemsV2 } from "../../db/schema/scm_operational_bff_sqlite.js";
import { validateStationWriteAccess } from "../../middleware/station-context.js";
import { db } from "../../db/index.js";
import {
  scmOutboxMessages,
  scmInboxProcessedMessages,
} from "../../db/schema/scm_foundation.js";
import { actorFromRequest as extractActorFromRequest } from "../../lib/request-actor.js";
import { getShipment360ReadModel } from "../../scm/contexts/operational-intelligence/shipment360.projector.js";
import {
  listOperationsCockpitItems,
  executeCockpitWorkItem,
  listShipment360ReadModels,
} from "../../scm/contexts/operational-intelligence/operations-cockpit.projector.js";
import {
  getShipment360View,
  listShipment360Views,
  listOperationsCockpitItems as listOperationalCockpitItems,
  getCockpitSummary as getOperationalCockpitSummary,
  executeCockpitWorkItem as executeOperationalCockpitWorkItem,
} from "../../scm/contexts/operational-intelligence/operations-cockpit-bff.context.js";
import {
  createOperationalShipment,
  updateOperationalShipment,
  createInitialRoutePlan,
} from "../../scm/contexts/operational-core/operational-core.context.js";
import { broadcastEvent } from "../events.routes.js";
import {
  OPENAPI_FLEXIBLE_ARRAY_SCHEMA,
  OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
  OPENAPI_ID_PARAMS_SCHEMA,
  buildParamSchema,
} from "../openapi.schemas.js";
import { SCM_ERROR_RESPONSES, SCM_TAG, handleDomainError } from "./shared.js";

export function registerScmV1CockpitRoutes(fastify: FastifyInstance): void {
  // ==========================================================================
  // 24. OPERATIONAL INTELLIGENCE — SHIPMENT 360 & SMART WORK QUEUE (CQRS BFF)
  // ==========================================================================
  fastify.get(
    "/shipments-360",
    {
      schema: {
        tags: [...SCM_TAG],
        summary: "List Shipment 360 CQRS projected read models",
        response: {
          200: OPENAPI_FLEXIBLE_ARRAY_SCHEMA,
          ...SCM_ERROR_RESPONSES,
        },
      },
    },
    async (request, reply) => {
      try {
        const actor = extractActorFromRequest(request);
        const list = await listShipment360ReadModels(actor);
        return reply.send(list);
      } catch (err) {
        return handleDomainError(err, reply);
      }
    },
  );

  fastify.get(
    "/shipments/:id/360",
    {
      schema: {
        tags: [...SCM_TAG],
        summary: "Retrieve a single Shipment 360 CQRS read model",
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
        const readModel = await getShipment360ReadModel(id, actor);
        return reply.send(readModel);
      } catch (err) {
        return handleDomainError(err, reply);
      }
    },
  );

  fastify.get(
    "/cockpit",
    {
      schema: {
        tags: [...SCM_TAG],
        summary:
          "Query Operations Cockpit smart work queue and summary metrics",
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...SCM_ERROR_RESPONSES,
        },
      },
    },
    async (request, reply) => {
      try {
        const actor = extractActorFromRequest(request);
        const query =
          (request.query as {
            status?: NonNullable<
              Parameters<typeof listOperationsCockpitItems>[0]
            >["status"];
            urgencyBucket?: string;
            search?: string;
          }) || {};
        const result = await listOperationsCockpitItems(
          {
            status: query.status,
            urgencyBucket: query.urgencyBucket,
            search: query.search,
          },
          actor,
        );
        return reply.send(result);
      } catch (err) {
        return handleDomainError(err, reply);
      }
    },
  );

  fastify.post(
    "/cockpit/:workItemId/execute",
    {
      schema: {
        tags: [...SCM_TAG],
        summary: "Execute an action on a Cockpit smart work item",
        params: buildParamSchema("workItemId", "Cockpit work item identifier."),
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...SCM_ERROR_RESPONSES,
        },
      },
    },
    async (request, reply) => {
      try {
        const actor = extractActorFromRequest(request);
        const { workItemId } = request.params as { workItemId: string };
        const body = (request.body as Record<string, unknown>) || {};
        const result = await executeCockpitWorkItem(workItemId, body, actor);
        return reply.send(result);
      } catch (err) {
        return handleDomainError(err, reply);
      }
    },
  );

  // ==========================================================================
  // 25. PLATFORM GOVERNANCE — TRANSACTIONAL OUTBOX & INBOX TELEMETRY
  // ==========================================================================
  fastify.get(
    "/outbox",
    {
      schema: {
        tags: [...SCM_TAG],
        summary: "Inspect transactional outbox and inbox governance telemetry",
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...SCM_ERROR_RESPONSES,
        },
      },
    },
    async (_request, reply) => {
      try {
        const outbox = await db
          .select()
          .from(scmOutboxMessages)
          .orderBy(desc(scmOutboxMessages.occurredAt))
          .limit(50);

        const inbox = await db
          .select()
          .from(scmInboxProcessedMessages)
          .orderBy(desc(scmInboxProcessedMessages.processedAt))
          .limit(50);

        return reply.send({
          outboxCount: outbox.length,
          inboxProcessedCount: inbox.length,
          outboxMessages: outbox,
          inboxDeliveries: inbox,
        });
      } catch (err) {
        return handleDomainError(err, reply);
      }
    },
  );

  // ==========================================================================
  // 26. SCM LOGICAL MODEL v1 — OPERATIONAL CORE & WORK MANAGEMENT (SLICES 1, 2 & 3)
  // ==========================================================================
  fastify.post(
    "/operational/shipments",
    {
      schema: {
        tags: [...SCM_TAG],
        summary: "Create an operational core shipment via CQRS command",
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
          (request.body as Parameters<typeof createOperationalShipment>[0]) ||
          {};
        const idempotencyKey =
          (request.headers["x-idempotency-key"] as string) ||
          body.idempotencyKey;
        const result = await createOperationalShipment(
          { ...body, idempotencyKey },
          actor,
        );
        return reply.code(201).send(result);
      } catch (err) {
        return handleDomainError(err, reply);
      }
    },
  );

  fastify.put(
    "/operational/shipments/:shipmentId",
    {
      schema: {
        tags: [...SCM_TAG],
        summary: "Update operational core shipment attributes",
        params: buildParamSchema(
          "shipmentId",
          "Operational shipment identifier.",
        ),
        body: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...SCM_ERROR_RESPONSES,
        },
      },
    },
    async (request, reply) => {
      try {
        const actor = extractActorFromRequest(request);
        const { shipmentId } = request.params as { shipmentId: string };
        const body =
          (request.body as Partial<
            Parameters<typeof updateOperationalShipment>[0]
          >) || {};
        const result = await updateOperationalShipment(
          {
            shipmentId,
            expectedVersion: body.expectedVersion ?? 1,
            ...body,
          },
          actor,
        );
        return reply.code(200).send(result);
      } catch (err) {
        return handleDomainError(err, reply);
      }
    },
  );

  fastify.post(
    "/operational/shipments/:shipmentId/route-plan",
    {
      schema: {
        tags: [...SCM_TAG],
        summary:
          "Create initial multimodal route plan for an operational shipment",
        params: buildParamSchema(
          "shipmentId",
          "Operational shipment identifier.",
        ),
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
        const { shipmentId } = request.params as { shipmentId: string };
        const body =
          (request.body as Partial<
            Parameters<typeof createInitialRoutePlan>[0]
          >) || {};
        const idempotencyKey =
          (request.headers["x-idempotency-key"] as string) ||
          body.idempotencyKey;
        const result = await createInitialRoutePlan(
          {
            shipmentId,
            stops: body.stops || [],
            legs: body.legs || [],
            ...body,
            idempotencyKey,
          },
          actor,
        );
        return reply.code(201).send(result);
      } catch (err) {
        return handleDomainError(err, reply);
      }
    },
  );

  fastify.get(
    "/operational/shipments/:shipmentId/360",
    {
      schema: {
        tags: [...SCM_TAG],
        summary: "Retrieve operational BFF Shipment 360 composite view",
        params: buildParamSchema(
          "shipmentId",
          "Operational shipment identifier.",
        ),
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...SCM_ERROR_RESPONSES,
        },
      },
    },
    async (request, reply) => {
      try {
        const { shipmentId } = request.params as { shipmentId: string };
        const result = await getShipment360View(shipmentId);
        return reply.code(200).send(result);
      } catch (err) {
        return handleDomainError(err, reply);
      }
    },
  );

  fastify.get(
    "/operational/shipments-360",
    {
      schema: {
        tags: [...SCM_TAG],
        summary: "List paginated operational BFF Shipment 360 views",
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...SCM_ERROR_RESPONSES,
        },
      },
    },
    async (request, reply) => {
      try {
        const query = (request.query as Record<string, unknown>) || {};
        const result = await listShipment360Views(query);
        return reply.code(200).send(result);
      } catch (err) {
        return handleDomainError(err, reply);
      }
    },
  );

  fastify.get(
    "/operational/cockpit",
    {
      schema: {
        tags: [...SCM_TAG],
        summary: "Query station-scoped operational BFF cockpit work items",
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...SCM_ERROR_RESPONSES,
        },
      },
    },
    async (request, reply) => {
      try {
        const query =
          (request.query as {
            branchId?: string;
            departmentId?: string;
            [key: string]: unknown;
          }) || {};
        const branchId =
          query.branchId || request.stationContext?.stationId || undefined;
        const departmentId = query.departmentId || undefined;
        const result = await listOperationalCockpitItems({
          ...query,
          branchId,
          departmentId,
        });
        return reply.code(200).send(result);
      } catch (err) {
        return handleDomainError(err, reply);
      }
    },
  );

  fastify.get(
    "/operational/my-work",
    {
      schema: {
        tags: [...SCM_TAG],
        summary:
          "Query operational work items assigned to current operator context",
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...SCM_ERROR_RESPONSES,
        },
      },
    },
    async (request, reply) => {
      try {
        const query =
          (request.query as {
            branchId?: string;
            departmentId?: string;
            [key: string]: unknown;
          }) || {};
        const branchId =
          query.branchId || request.stationContext?.stationId || undefined;
        const departmentId = query.departmentId || undefined;
        const result = await listOperationalCockpitItems({
          ...query,
          branchId,
          departmentId,
        });
        return reply.code(200).send(result);
      } catch (err) {
        return handleDomainError(err, reply);
      }
    },
  );

  fastify.get(
    "/operational/cockpit/summary",
    {
      schema: {
        tags: [...SCM_TAG],
        summary: "Retrieve operational BFF cockpit KPI summary counters",
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...SCM_ERROR_RESPONSES,
        },
      },
    },
    async (request, reply) => {
      try {
        const query =
          (request.query as {
            branchId?: string;
            departmentId?: string;
            [key: string]: unknown;
          }) || {};
        const branchId =
          query.branchId || request.stationContext?.stationId || undefined;
        const departmentId = query.departmentId || undefined;
        const result = await getOperationalCockpitSummary({
          branchId,
          departmentId,
        });
        return reply.code(200).send(result);
      } catch (err) {
        return handleDomainError(err, reply);
      }
    },
  );

  fastify.post(
    "/operational/cockpit/:workItemId/execute",
    {
      schema: {
        tags: [...SCM_TAG],
        summary: "Execute a station-authorized operational cockpit work item",
        params: buildParamSchema(
          "workItemId",
          "Operational cockpit work item identifier.",
        ),
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...SCM_ERROR_RESPONSES,
        },
      },
    },
    async (request, reply) => {
      try {
        const actor = extractActorFromRequest(request);
        const { workItemId } = request.params as { workItemId: string };
        const body = (request.body as Record<string, unknown>) || {};

        // Look up target work item to enforce station write authorization
        const itemRows = await db
          .select({ itemJson: scmOperationalCockpitWorkItemsV2.itemJson })
          .from(scmOperationalCockpitWorkItemsV2)
          .where(eq(scmOperationalCockpitWorkItemsV2.workItemId, workItemId))
          .limit(1);

        if (itemRows.length > 0) {
          try {
            const itemData = JSON.parse(itemRows[0].itemJson);
            const targetStationId = itemData.branchId;

            if (targetStationId) {
              const writeAccess = await validateStationWriteAccess(
                request,
                targetStationId,
              );
              if (!writeAccess.allowed) {
                return reply.code(403).send({
                  success: false,
                  error: writeAccess.error || "FORBIDDEN",
                  message: writeAccess.message,
                });
              }
            }
          } catch {
            // Ignore parse error on itemJson
          }
        }

        const result = await executeOperationalCockpitWorkItem(
          workItemId,
          body,
          actor,
        );

        // Propagate real-time event to connected UI clients
        try {
          broadcastEvent({
            type: result.resolvedException
              ? "OPERATIONAL_EXCEPTION_RESOLVED"
              : "OPERATIONAL_TASK_COMPLETED",
            workItemId,
            shipmentId: result.shipment360?.shipmentId,
            unlockedWorkItems: result.unlockedWorkItems,
            message: result.resolvedException
              ? `Operational exception ${workItemId} resolved.`
              : `Task ${result.completedTask?.title || workItemId} completed successfully.`,
          });
        } catch (_ignored) {}

        return reply.code(200).send(result);
      } catch (err) {
        return handleDomainError(err, reply);
      }
    },
  );
}
