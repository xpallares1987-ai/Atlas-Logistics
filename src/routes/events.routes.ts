/**
 * @file events.routes.ts
 * @description Real-time operational event broadcasting via Server-Sent Events (SSE) and WebSockets, including telemetry milestones and batch synchronization.
 * @module @atlas/routes/events
 * @see {@link docs/superpowers/plans/2026-11-15-issue-9-strict-eslint-restoration-routes.md}
 */

import { FastifyPluginAsync, FastifyReply, FastifyRequest } from "fastify";
import { authMiddleware } from "../middleware/auth.js";
import {
  issueSseTicket,
  verifySseTicket,
  SSE_TICKET_TTL_SECONDS,
} from "../lib/sse-ticket.js";
import EventEmitter from "events";
import { logger } from "../config/logger.js";
import crypto from "crypto";
import {
  OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
  OPENAPI_SUCCESS_FLAG_SCHEMA,
  buildErrorResponses,
} from "./openapi.schemas.js";

const EVENTS_TAG = ["Real-Time Events & Streaming"] as const;

// ============================================================================
// TYPE DEFINITIONS
// ============================================================================

export interface OperationalEvent {
  id?: string;
  type: string;
  message?: string;
  timestamp?: string;
  metadata?: Record<string, unknown>;
  workItemId?: string;
  shipmentId?: string;
  unlockedWorkItems?: unknown[];
  [key: string]: unknown;
}

interface WebSocketClient {
  readyState: number;
  send: (data: string) => void;
  on: (event: string, cb: (msg: { toString: () => string }) => void) => void;
}

interface SyncBatchBody {
  source?: string;
  entities?: unknown[];
  batchId?: string;
}

// ============================================================================
// EVENT EMITTER
// ============================================================================

const emitter = new EventEmitter();
const MAX_CLIENTS = 100;

export const broadcastEvent = (event: OperationalEvent) => {
  emitter.emit("newEvent", event);
};

// ============================================================================
// ROUTE PLUGIN
// ============================================================================

export const handleNotificationsWebSocket = (
  rawSocket: unknown,
  _req: FastifyRequest,
): void => {
  const socket = rawSocket as WebSocketClient;
  logger.info("New WebSocket connection established");

  // Broadcast function wrapper
  const onEvent = (data: unknown) => {
    if (socket.readyState === 1 /* OPEN */) {
      socket.send(JSON.stringify(data));
    }
  };

  // Listen to global emitter
  emitter.on("newEvent", onEvent);

  // Keepalive ping interval every 25 seconds to prevent proxy idle drop
  const keepAliveTimer = setInterval(() => {
    if (socket.readyState === 1 /* OPEN */) {
      try {
        socket.send(JSON.stringify({ type: "HEARTBEAT" }));
      } catch {}
    }
  }, 25000);

  // Welcome handshake confirmation
  if (socket.readyState === 1 /* OPEN */) {
    socket.send(
      JSON.stringify({
        type: "CONNECTED",
        message: "WebSocket ready for alerts",
      }),
    );
  }

  socket.on("message", (message) => {
    try {
      const raw = message.toString();
      const parsed = JSON.parse(raw);
      if (parsed.type === "PING" && socket.readyState === 1) {
        socket.send(JSON.stringify({ type: "PONG" }));
      }
    } catch {}
  });

  socket.on("close", () => {
    clearInterval(keepAliveTimer);
    logger.info("WebSocket connection closed");
    emitter.off("newEvent", onEvent);
  });
};

/**
 * /api/events is outside the global auth hook so that EventSource can reach it;
 * it accepts a short-lived `?ticket=` (see POST /api/events/ticket) or a session.
 */
async function requireSseAuth(
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<FastifyReply | void> {
  const ticket = (request.query as { ticket?: unknown } | undefined)?.ticket;
  if (ticket !== undefined) {
    const subject = verifySseTicket(ticket);
    if (subject) {
      request.user = {
        id: subject.id,
        role: subject.role,
        companyId: subject.companyId,
      };
      return;
    }
    return reply.code(401).send({ error: "Invalid or expired SSE ticket" });
  }
  return authMiddleware(request, reply);
}

const eventsRoutes: FastifyPluginAsync = async (fastify, _opts) => {
  // Exchange an authenticated session for a short-lived SSE ticket.
  fastify.post(
    "/events/ticket",
    {
      schema: {
        tags: [...EVENTS_TAG],
        summary: "Issue a short-lived ticket for the SSE event stream",
        response: {
          200: {
            type: "object",
            properties: {
              ticket: { type: "string" },
              expiresIn: { type: "number" },
            },
          },
          ...buildErrorResponses([401, 500]),
        },
      },
    },
    async (request, reply) => {
      const user = request.user;
      if (!user?.id) {
        return reply.code(401).send({ error: "Missing Authentication." });
      }
      return reply.send({
        ticket: issueSseTicket({
          id: user.id,
          role: user.role,
          companyId: (user.companyId as string | null | undefined) ?? null,
        }),
        expiresIn: SSE_TICKET_TTL_SECONDS,
      });
    },
  );

  // SSE operational event stream
  fastify.get(
    "/events",
    {
      preHandler: [requireSseAuth],
      schema: {
        tags: [...EVENTS_TAG],
        summary:
          "Subscribe to Server-Sent Events (SSE) operational event stream",
        response: {
          ...buildErrorResponses([401, 403, 429, 500]),
        },
      },
    },
    (request, reply) => {
      if (emitter.listenerCount("newEvent") >= MAX_CLIENTS) {
        reply.code(429).send({ error: "Too many active connections" });
        return;
      }

      reply.raw.setHeader("Content-Type", "text/event-stream");
      reply.raw.setHeader("Cache-Control", "no-cache");
      reply.raw.setHeader("Connection", "keep-alive");

      const onEvent = (data: unknown) => {
        reply.raw.write(`data: ${JSON.stringify(data)}\n\n`);
      };

      emitter.on("newEvent", onEvent);

      request.raw.on("close", () => {
        emitter.off("newEvent", onEvent);
      });
    },
  );

  // WebSocket route for notifications (Demurrage, etc)
  fastify.get(
    "/ws/notifications",
    {
      websocket: true,
      schema: {
        tags: [...EVENTS_TAG],
        summary:
          "WebSocket stream for real-time operational alerts and notifications",
        response: {
          ...buildErrorResponses([401, 403, 500]),
        },
      },
    },
    handleNotificationsWebSocket,
  );

  fastify.post(
    "/demo/trigger-alert",
    {
      schema: {
        tags: [...EVENTS_TAG],
        summary: "Broadcast a diagnostic operational delay alert event",
        response: {
          200: OPENAPI_SUCCESS_FLAG_SCHEMA,
          ...buildErrorResponses([401, 403, 500]),
        },
      },
    },
    async (_request, _reply) => {
      broadcastEvent({
        id: crypto.randomUUID(),
        type: "ALERT",
        message: "Custom delay in Singapore Hub detected.",
        timestamp: new Date().toISOString(),
        metadata: { location: "SGSIN" },
      });
      return { success: true };
    },
  );

  fastify.post(
    "/demo/trigger-milestone",
    {
      schema: {
        tags: [...EVENTS_TAG],
        summary: "Broadcast a diagnostic vessel departure milestone event",
        response: {
          200: OPENAPI_SUCCESS_FLAG_SCHEMA,
          ...buildErrorResponses([401, 403, 500]),
        },
      },
    },
    async (_request, _reply) => {
      broadcastEvent({
        id: crypto.randomUUID(),
        type: "MILESTONE",
        message: "Vessel CMA CGM TITAN has departed Port of Shanghai",
        timestamp: new Date().toISOString(),
        metadata: { milestone: "DEPARTURE", vessel: "CMA CGM TITAN" },
      });
      return { success: true };
    },
  );

  fastify.post<{ Body: SyncBatchBody }>(
    "/sync/batch",
    {
      schema: {
        tags: [...EVENTS_TAG],
        summary: "Ingest a synchronized entity batch event payload",
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 401, 403, 500]),
        },
      },
    },
    async (request, reply) => {
      try {
        const { source, entities = [], batchId } = request.body || {};
        logger.info(
          `Received sync batch ${batchId} from ${source} with ${entities.length} entities.`,
        );
        return { success: true, processedCount: entities.length, batchId };
      } catch (error: unknown) {
        logger.error({ err: error }, "Sync batch error");
        const message =
          error instanceof Error ? error.message : "Internal Server Error";
        return reply.code(500).send({ success: false, error: message });
      }
    },
  );
  const vesselSimInterval = setInterval(() => {
    if (emitter.listenerCount("newEvent") > 0) {
      vesselPositions.forEach((v) => {
        // Small random movement
        v.lat += (Math.random() - 0.5) * 0.05;
        v.lng += (Math.random() - 0.5) * 0.05;
        broadcastEvent({
          id: crypto.randomUUID(),
          type: "VESSEL_LOCATION_UPDATE",
          message: "Vessel position updated",
          timestamp: new Date().toISOString(),
          metadata: {
            vesselId: v.id,
            name: v.name,
            lat: v.lat,
            lng: v.lng,
            heading: v.heading,
          },
        });
      });
    }
  }, 5000);
  vesselSimInterval.unref();

  fastify.addHook("onClose", async () => {
    clearInterval(vesselSimInterval);
  });
};

// Background simulator for live vessel tracking
const vesselPositions = [
  {
    id: "v-1",
    name: "Maersk Emden",
    lat: 31.2304,
    lng: 121.4737,
    heading: 120,
  }, // Leaving Shanghai
  { id: "v-2", name: "MSC Zoe", lat: 39.4699, lng: -0.3763, heading: 85 }, // Leaving Valencia
];

export default eventsRoutes;
