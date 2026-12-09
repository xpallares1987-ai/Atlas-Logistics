/**
 * @file events.routes.ts
 * @description Real-time operational event broadcasting via Server-Sent Events (SSE) and WebSockets, including telemetry milestones and batch synchronization.
 * @module @atlas/routes/events
 * @see {@link docs/superpowers/plans/2026-11-15-issue-9-strict-eslint-restoration-routes.md}
 */

import { FastifyPluginAsync, FastifyRequest } from "fastify";
import { issueSseTicket, SSE_TICKET_TTL_SECONDS } from "../lib/sse-ticket.js";
import EventEmitter from "events";
import { logger } from "../config/logger.js";
import {
  applyOfflineSyncBatch,
  MAX_SYNC_BATCH_JOBS,
  type OfflineSyncJob,
} from "../services/sync/offline-sync-batch.js";
import crypto from "crypto";
import { TENANT_RESOURCE_OWNERS } from "../lib/tenancy/tenant-guard.js";
import {
  resolveTenantFromRequest,
  type TenantContext,
} from "../lib/tenancy/tenancy-context.js";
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
  /** Company that owns the event. Resolved from `shipmentId` when left out. */
  companyId?: string | null;
  /** Non-tenant data (e.g. demo vessel positions) that every subscriber may see. */
  global?: boolean;
  [key: string]: unknown;
}

interface WebSocketClient {
  readyState: number;
  send: (data: string) => void;
  on: (event: string, cb: (msg: { toString: () => string }) => void) => void;
}

interface SyncBatchBody {
  jobs?: OfflineSyncJob[];
}

// ============================================================================
// EVENT EMITTER
// ============================================================================

const emitter = new EventEmitter();
const MAX_CLIENTS = 100;

interface RoutedEvent {
  event: OperationalEvent;
  companyId: string | null;
  global: boolean;
}

async function resolveEventCompany(
  event: OperationalEvent,
): Promise<string | null> {
  if (typeof event.companyId === "string" && event.companyId) {
    return event.companyId;
  }
  if (typeof event.shipmentId === "string" && event.shipmentId) {
    return (await TENANT_RESOURCE_OWNERS.shipment(event.shipmentId)) ?? null;
  }
  return null;
}

/**
 * Publishes an event to live subscribers. Delivery is tenant-scoped: a
 * subscriber sees an event only when it belongs to their company, the event
 * is marked `global`, or they are a super admin / operator-company member.
 * Events with no resolvable owner reach super admins only (fail closed).
 */
export const broadcastEvent = (event: OperationalEvent): void => {
  const { companyId: _companyId, global, ...payload } = event;
  void resolveEventCompany(event)
    .then((companyId) => {
      emitter.emit("newEvent", {
        event: payload,
        companyId,
        global: global === true,
      } satisfies RoutedEvent);
    })
    .catch((err: unknown) => {
      logger.warn({ err }, "Dropped live event: owner lookup failed");
    });
};

/** Whether a subscriber bound to `tenant` may receive `routed`. */
export function canReceiveEvent(
  tenant: TenantContext,
  routed: Pick<RoutedEvent, "companyId" | "global">,
): boolean {
  if (routed.global || tenant.isSuperAdmin) return true;
  return (
    Boolean(routed.companyId) && routed.companyId === tenant.organizationId
  );
}

/** Builds an emitter listener that forwards only the events `request` may see. */
function tenantScopedListener(
  request: FastifyRequest,
  deliver: (event: OperationalEvent) => void,
): (routed: RoutedEvent) => void {
  const tenant = resolveTenantFromRequest(request);
  return (routed) => {
    if (canReceiveEvent(tenant, routed)) deliver(routed.event);
  };
}

// ============================================================================
// ROUTE PLUGIN
// ============================================================================

export const handleNotificationsWebSocket = (
  rawSocket: unknown,
  req: FastifyRequest,
): void => {
  const socket = rawSocket as WebSocketClient;
  logger.info("New WebSocket connection established");

  const onEvent = tenantScopedListener(req, (data) => {
    if (socket.readyState === 1 /* OPEN */) {
      socket.send(JSON.stringify(data));
    }
  });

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
      // Authenticated by the global hook with requireStreamAuth (?ticket= or session).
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

      const onEvent = tenantScopedListener(request, (data) => {
        reply.raw.write(`data: ${JSON.stringify(data)}\n\n`);
      });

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

  // Demo broadcasts and the vessel simulator are fake data (ADR-0010): never
  // registered in production, where any user could push alerts to everyone.
  if (process.env.NODE_ENV !== "production") {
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
          global: true,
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
          global: true,
        });
        return { success: true };
      },
    );
  }

  fastify.post<{ Body: SyncBatchBody }>(
    "/sync/batch",
    {
      schema: {
        tags: [...EVENTS_TAG],
        summary:
          "Apply queued offline mutations through their live endpoints and report one result per job",
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 401, 403, 500]),
        },
      },
    },
    async (request, reply) => {
      // No body (or {}) is an empty queue. A body that carries something
      // other than a jobs array, such as the old { entities } shape, is
      // refused so queued work is never dropped silently.
      const body = request.body;
      const isEmptyBody =
        body == null ||
        (typeof body === "object" && Object.keys(body).length === 0);
      const jobs = isEmptyBody ? [] : body?.jobs;
      if (!Array.isArray(jobs)) {
        return reply
          .code(400)
          .send({ success: false, error: "Body must contain a jobs array" });
      }
      if (jobs.length > MAX_SYNC_BATCH_JOBS) {
        return reply.code(400).send({
          success: false,
          error: `At most ${MAX_SYNC_BATCH_JOBS} jobs per batch`,
        });
      }
      try {
        const results = await applyOfflineSyncBatch(fastify, request, jobs);
        const completed = results.filter(
          (r) => r.status === "COMPLETED",
        ).length;
        return {
          success: completed === results.length,
          processedCount: completed,
          failedCount: results.length - completed,
          results,
        };
      } catch (error: unknown) {
        logger.error({ err: error }, "Sync batch error");
        return reply
          .code(500)
          .send({ success: false, error: "Failed to apply sync batch" });
      }
    },
  );
  if (process.env.NODE_ENV === "production") return;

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
          global: true,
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
