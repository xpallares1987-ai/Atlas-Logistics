/**
 * @file admin-outbox.routes.ts
 * @description Administrative Transactional Outbox observability, on-demand relay, and
 * Dead Letter Queue (DLQ) inspection & 1-click replay endpoints (ADR 0082).
 * @module @atlas/api/routes/admin-outbox
 * @see {@link docs/adr/0082-unified-operational-cohesion-event-backbone.md}
 */

import type { FastifyPluginAsync } from "fastify";
import { outboxBus } from "../scm/kernel/outbox-bus.js";
import { outboxRelayScheduler } from "../scm/kernel/outbox-relay-scheduler.js";
import { isRoleAuthorized } from "../middleware/roles.js";
import {
  OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
  OPENAPI_SUCCESS_FLAG_SCHEMA,
  buildErrorResponses,
  buildParamSchema,
} from "./openapi.schemas.js";

const ADMIN_OUTBOX_TAG = ["Admin Outbox & DLQ"] as const;

interface DlqQuery {
  limit?: string | number;
  offset?: string | number;
}

interface ReplayParams {
  eventId: string;
}

const adminOutboxRoutes: FastifyPluginAsync = async (fastify) => {
  fastify.addHook("onRequest", async (request, reply) => {
    const user = request.user;
    if (!user || !isRoleAuthorized(user.role, ["ADMIN"])) {
      return reply
        .status(403)
        .send({ error: "Forbidden: ADMIN role required" });
    }
  });

  fastify.get(
    "/summary",
    {
      schema: {
        tags: [...ADMIN_OUTBOX_TAG],
        summary:
          "Retrieve transactional outbox status counts and in-process relay scheduler telemetry",
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([401, 403, 500]),
        },
      },
    },
    async () => {
      const summary = await outboxBus.getOutboxSummary();
      const scheduler = outboxRelayScheduler.getStatus();
      return { summary, scheduler };
    },
  );

  fastify.get<{ Querystring: DlqQuery }>(
    "/dlq",
    {
      schema: {
        tags: [...ADMIN_OUTBOX_TAG],
        summary: "List dead-lettered (FAILED) transactional outbox messages",
        querystring: {
          type: "object",
          properties: {
            limit: { type: "integer", minimum: 1, maximum: 200 },
            offset: { type: "integer", minimum: 0 },
          },
        },
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([401, 403, 500]),
        },
      },
    },
    async (request) => {
      const parsedLimit = Number(request.query.limit);
      const parsedOffset = Number(request.query.offset);
      const limit =
        Number.isFinite(parsedLimit) && parsedLimit > 0
          ? Math.min(200, Math.floor(parsedLimit))
          : 50;
      const offset =
        Number.isFinite(parsedOffset) && parsedOffset >= 0
          ? Math.floor(parsedOffset)
          : 0;

      const items = await outboxBus.getDeadLetterQueue({ limit, offset });
      return {
        count: items.length,
        limit,
        offset,
        items: items.map((item) => ({
          ...item,
          occurredAt:
            item.occurredAt instanceof Date
              ? item.occurredAt.toISOString()
              : String(item.occurredAt),
        })),
      };
    },
  );

  fastify.post(
    "/relay",
    {
      schema: {
        tags: [...ADMIN_OUTBOX_TAG],
        summary:
          "Trigger an immediate single-flight transactional outbox relay pass",
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([401, 403, 500]),
        },
      },
    },
    async () => {
      const result = await outboxRelayScheduler.runOnce();
      return { success: true, result };
    },
  );

  fastify.post<{ Params: ReplayParams }>(
    "/:eventId/replay",
    {
      schema: {
        tags: [...ADMIN_OUTBOX_TAG],
        summary:
          "Reset a FAILED dead-letter outbox message back to PENDING and replay it idempotently",
        params: buildParamSchema("eventId", "Outbox event UUID to replay"),
        response: {
          200: OPENAPI_SUCCESS_FLAG_SCHEMA,
          ...buildErrorResponses([400, 401, 403, 404, 500]),
        },
      },
    },
    async (request, reply) => {
      const eventId = request.params.eventId?.trim();
      if (!eventId) {
        return reply.status(400).send({ error: "eventId is required" });
      }

      const replayed = await outboxBus.replayDeadLetterMessage(eventId);
      if (!replayed) {
        return reply.status(404).send({
          error:
            "Outbox event not found or not currently in FAILED (DLQ) status",
          eventId,
        });
      }

      return { success: true, eventId };
    },
  );
};

export default adminOutboxRoutes;
