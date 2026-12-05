/**
 * @file operational-work.routes.ts
 * @description SCM v1 kernel: Audit trail, timeline, projections, operational exceptions, outbox DLQ and work-management tasks.
 * Registered only by the scm-v1 plugin (../scm-v1.routes.ts), whose preHandler
 * refuses tenant-bound callers; do not register this module on its own.
 * @module @atlas/routes/scm-v1/operational-work
 */

import type { FastifyInstance } from "fastify";
import { actorFromRequest as extractActorFromRequest } from "../../lib/request-actor.js";
import { outboxBus } from "../../scm/kernel/outbox-bus.js";
import {
  getShipmentOperationalTimeline,
  getProjectionsHealth,
  rebuildAllOperationalProjections,
} from "../../scm/contexts/operational-intelligence/operations-cockpit-bff.context.js";
import {
  raiseOperationalException,
  assignOperationalException,
  resolveOperationalException,
  listOperationalExceptionsForShipment,
  listAllOperationalExceptions,
} from "../../scm/contexts/operational-intelligence/operational-exceptions.context.js";
import { getOperationalAuditTrail } from "../../scm/contexts/operational-core/operational-core.context.js";
import {
  createTask,
  addTaskDependency,
  completeTask,
  getTasksForSubject,
} from "../../scm/contexts/work-management/work-management.context.js";
import {
  OPENAPI_FLEXIBLE_ARRAY_SCHEMA,
  OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
  buildParamSchema,
} from "../openapi.schemas.js";
import { SCM_ERROR_RESPONSES, SCM_TAG, handleDomainError } from "./shared.js";

export function registerScmV1OperationalWorkRoutes(
  fastify: FastifyInstance,
): void {
  fastify.get(
    "/operational/shipments/:shipmentId/audit-trail",
    {
      schema: {
        tags: [...SCM_TAG],
        summary:
          "Retrieve immutable outbox audit trail for an operational shipment",
        params: buildParamSchema(
          "shipmentId",
          "Operational shipment identifier.",
        ),
        response: {
          200: OPENAPI_FLEXIBLE_ARRAY_SCHEMA,
          ...SCM_ERROR_RESPONSES,
        },
      },
    },
    async (request, reply) => {
      try {
        const { shipmentId } = request.params as { shipmentId: string };
        const result = await getOperationalAuditTrail(shipmentId);
        return reply.code(200).send(result);
      } catch (err) {
        return handleDomainError(err, reply);
      }
    },
  );

  fastify.get(
    "/operational/shipments/:shipmentId/timeline",
    {
      schema: {
        tags: [...SCM_TAG],
        summary:
          "Retrieve chronological operational timeline events for a shipment",
        params: buildParamSchema(
          "shipmentId",
          "Operational shipment identifier.",
        ),
        response: {
          200: OPENAPI_FLEXIBLE_ARRAY_SCHEMA,
          ...SCM_ERROR_RESPONSES,
        },
      },
    },
    async (request, reply) => {
      try {
        const { shipmentId } = request.params as { shipmentId: string };
        const result = await getShipmentOperationalTimeline(shipmentId);
        return reply.code(200).send(result);
      } catch (err) {
        return handleDomainError(err, reply);
      }
    },
  );

  fastify.get(
    "/operational/projections/health",
    {
      schema: {
        tags: [...SCM_TAG],
        summary: "Check CQRS operational projection and outbox health metrics",
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...SCM_ERROR_RESPONSES,
        },
      },
    },
    async (_request, reply) => {
      try {
        const result = await getProjectionsHealth();
        return reply.code(200).send(result);
      } catch (err) {
        return handleDomainError(err, reply);
      }
    },
  );

  fastify.post(
    "/operational/projections/rebuild",
    {
      schema: {
        tags: [...SCM_TAG],
        summary:
          "Trigger full authoritative rebuild of CQRS operational projections",
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...SCM_ERROR_RESPONSES,
        },
      },
    },
    async (request, reply) => {
      try {
        const actor = extractActorFromRequest(request);
        if (
          !actor.roles.some((r) =>
            ["ADMIN", "SYSTEM_ADMIN"].includes(r.toUpperCase()),
          )
        ) {
          return reply.code(403).send({
            error: "FORBIDDEN",
            message: "ADMIN role required to rebuild operational projections.",
          });
        }
        const result = await rebuildAllOperationalProjections();
        return reply.code(200).send(result);
      } catch (err) {
        return handleDomainError(err, reply);
      }
    },
  );

  // Operational Exceptions Engine
  fastify.post(
    "/operational/exceptions",
    {
      schema: {
        tags: [...SCM_TAG],
        summary: "Raise a new operational exception record on a shipment",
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
          (request.body as Parameters<typeof raiseOperationalException>[0]) ||
          {};
        const result = await raiseOperationalException(body, actor);
        return reply.code(201).send(result);
      } catch (err) {
        return handleDomainError(err, reply);
      }
    },
  );

  fastify.put(
    "/operational/exceptions/:exceptionId/assign",
    {
      schema: {
        tags: [...SCM_TAG],
        summary: "Assign an operational exception to an operator or team",
        params: buildParamSchema(
          "exceptionId",
          "Operational exception identifier.",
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
        const { exceptionId } = request.params as { exceptionId: string };
        const body =
          (request.body as Parameters<typeof assignOperationalException>[1]) ||
          {};
        const result = await assignOperationalException(
          exceptionId,
          body,
          actor,
        );
        return reply.code(200).send(result);
      } catch (err) {
        return handleDomainError(err, reply);
      }
    },
  );

  fastify.post(
    "/operational/exceptions/:exceptionId/resolve",
    {
      schema: {
        tags: [...SCM_TAG],
        summary: "Resolve an open operational exception with audit note",
        params: buildParamSchema(
          "exceptionId",
          "Operational exception identifier.",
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
        const { exceptionId } = request.params as { exceptionId: string };
        const body =
          (request.body as Parameters<typeof resolveOperationalException>[1]) ||
          {};
        const result = await resolveOperationalException(
          exceptionId,
          body,
          actor,
        );
        return reply.code(200).send(result);
      } catch (err) {
        return handleDomainError(err, reply);
      }
    },
  );

  fastify.get(
    "/operational/exceptions",
    {
      schema: {
        tags: [...SCM_TAG],
        summary:
          "List operational exceptions with status, severity, and team filters",
        response: {
          200: OPENAPI_FLEXIBLE_ARRAY_SCHEMA,
          ...SCM_ERROR_RESPONSES,
        },
      },
    },
    async (request, reply) => {
      try {
        const query =
          (request.query as Parameters<
            typeof listAllOperationalExceptions
          >[0]) || {};
        const result = await listAllOperationalExceptions(query);
        return reply.code(200).send(result);
      } catch (err) {
        return handleDomainError(err, reply);
      }
    },
  );

  fastify.get(
    "/operational/shipments/:shipmentId/exceptions",
    {
      schema: {
        tags: [...SCM_TAG],
        summary: "List operational exceptions linked to a specific shipment",
        params: buildParamSchema(
          "shipmentId",
          "Operational shipment identifier.",
        ),
        response: {
          200: OPENAPI_FLEXIBLE_ARRAY_SCHEMA,
          ...SCM_ERROR_RESPONSES,
        },
      },
    },
    async (request, reply) => {
      try {
        const { shipmentId } = request.params as { shipmentId: string };
        const result = await listOperationalExceptionsForShipment(shipmentId);
        return reply.code(200).send(result);
      } catch (err) {
        return handleDomainError(err, reply);
      }
    },
  );

  fastify.get(
    "/operational/outbox/dlq",
    {
      schema: {
        tags: [...SCM_TAG],
        summary: "Inspect dead-letter queue (DLQ) failed outbox events",
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...SCM_ERROR_RESPONSES,
        },
      },
    },
    async (_request, reply) => {
      try {
        const dlq = await outboxBus.getDeadLetterQueue();
        return reply.code(200).send({
          dlqCount: dlq.length,
          messages: dlq,
        });
      } catch (err) {
        return handleDomainError(err, reply);
      }
    },
  );

  fastify.post(
    "/operational/outbox/dlq/:eventId/replay",
    {
      schema: {
        tags: [...SCM_TAG],
        summary: "Replay a failed dead-letter queue outbox event",
        params: buildParamSchema(
          "eventId",
          "Dead-letter outbox event identifier.",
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
        if (
          !actor.roles.some((r) =>
            ["ADMIN", "SYSTEM_ADMIN"].includes(r.toUpperCase()),
          )
        ) {
          return reply.code(403).send({
            error: "FORBIDDEN",
            message: "ADMIN role required to replay DLQ outbox events.",
          });
        }
        const { eventId } = request.params as { eventId: string };
        const success = await outboxBus.replayDeadLetterMessage(eventId);
        return reply.code(200).send({
          eventId,
          replayed: success,
        });
      } catch (err) {
        return handleDomainError(err, reply);
      }
    },
  );

  fastify.post(
    "/operational/tasks",
    {
      schema: {
        tags: [...SCM_TAG],
        summary:
          "Create a work-management task bound to an operational subject",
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
        const body = (request.body as Parameters<typeof createTask>[0]) || {};
        const result = await createTask(body, actor);
        return reply.code(201).send(result);
      } catch (err) {
        return handleDomainError(err, reply);
      }
    },
  );

  fastify.post(
    "/operational/tasks/dependencies",
    {
      schema: {
        tags: [...SCM_TAG],
        summary: "Register a directed prerequisite dependency between tasks",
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
          (request.body as Parameters<typeof addTaskDependency>[0]) || {};
        const result = await addTaskDependency(body, actor);
        return reply.code(201).send(result);
      } catch (err) {
        return handleDomainError(err, reply);
      }
    },
  );

  fastify.post(
    "/operational/tasks/:taskId/complete",
    {
      schema: {
        tags: [...SCM_TAG],
        summary:
          "Complete an operational work-management task and unlock dependents",
        params: buildParamSchema("taskId", "Operational task identifier."),
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...SCM_ERROR_RESPONSES,
        },
      },
    },
    async (request, reply) => {
      try {
        const actor = extractActorFromRequest(request);
        const { taskId } = request.params as { taskId: string };
        const body =
          (request.body as {
            idempotencyKey?: string;
            result?: Record<string, unknown>;
          }) || {};
        const idempotencyKey =
          (request.headers["x-idempotency-key"] as string) ||
          body.idempotencyKey;
        const result = await completeTask(taskId, body.result, actor, {
          idempotencyKey,
        });
        return reply.code(200).send(result);
      } catch (err) {
        return handleDomainError(err, reply);
      }
    },
  );

  fastify.get(
    "/operational/tasks",
    {
      schema: {
        tags: [...SCM_TAG],
        summary:
          "List work-management tasks and DAG dependencies for a subject",
        response: {
          200: OPENAPI_FLEXIBLE_ARRAY_SCHEMA,
          ...SCM_ERROR_RESPONSES,
        },
      },
    },
    async (request, reply) => {
      try {
        const query =
          (request.query as {
            subjectType?: Parameters<typeof getTasksForSubject>[0];
            subjectId?: string;
          }) || {};
        const result = await getTasksForSubject(
          query.subjectType || "SHIPMENT",
          query.subjectId || "",
        );
        return reply.code(200).send(result);
      } catch (err) {
        return handleDomainError(err, reply);
      }
    },
  );
}
