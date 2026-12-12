/**
 * @file tracking.routes.ts
 * @description Public and authenticated cargo tracking routes, AIS vessel location webhooks, and milestone history.
 * @module @atlas/api/routes/tracking
 * @see {@link docs/adr/0019-centralized-correlation-and-distributed-tracing.md}
 */

import {
  assertFeedStatusChange,
  ShipmentStatusError,
} from "../lib/shipment-status.js";
import { FastifyPluginAsync } from "fastify";
import crypto from "node:crypto";
import { logger } from "../config/logger.js";
import { broadcastEvent } from "./events.routes.js";
import { db } from "../db/index.js";
import {
  shipments,
  bookings,
  shipmentContainers,
  shipmentEventLogs,
  scmOperationalExceptionsV2,
} from "../db/schema/index.js";
import { desc, eq, inArray, or } from "drizzle-orm";
import { scopeByTenant } from "../lib/tenancy/index.js";
import { outboxBus } from "../scm/kernel/outbox-bus.js";
import { DEFAULT_OPERATOR_ACTOR } from "../scm/kernel/primitives.js";
import { sanitizeCustomerPortalAlert } from "../services/lifecycle/portal-projection.subscriber.js";
import { recordShipmentPodDelivery } from "../services/lifecycle/shipment-pod.service.js";
import { processCarrierMilestone } from "../services/lifecycle/carrier-telemetry-ingestion.service.js";
import { LifecycleTransitionError } from "../services/lifecycle/operational-lifecycle-guard.js";
import {
  OPENAPI_FLEXIBLE_ARRAY_SCHEMA,
  OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
  OPENAPI_SUCCESS_FLAG_SCHEMA,
  buildErrorResponses,
  buildParamSchema,
} from "./openapi.schemas.js";

const TRACKING_TAG = ["Cargo Tracking"] as const;

interface AISWebhookPayload {
  trackingNumber: string;
  imoNumber: string;
  latitude: number;
  longitude: number;
  status: string;
  eta?: string;
}

interface CreateShipmentPayload {
  origin?: string;
  destination?: string;
  type?: string;
}

const trackingRoutes: FastifyPluginAsync = async (fastify, _opts) => {
  fastify.post<{
    Body: AISWebhookPayload;
  }>(
    "/webhook/ais",
    {
      schema: {
        tags: [...TRACKING_TAG],
        summary:
          "Ingest AIS vessel position and shipment status webhook update",
        body: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
        response: {
          200: OPENAPI_SUCCESS_FLAG_SCHEMA,
          ...buildErrorResponses([400, 401, 404, 422, 500, 503]),
        },
      },
    },
    async (request, reply) => {
      // 1. Validate configured webhook API key with constant-time comparison
      const configuredSecret = process.env.AIS_WEBHOOK_SECRET;
      if (!configuredSecret) {
        logger.error("AIS_WEBHOOK_SECRET is not configured");
        return reply
          .code(503)
          .send({ error: "AIS webhook authentication is not configured" });
      }

      const rawApiKey = request.headers["x-api-key"];
      const apiKey = typeof rawApiKey === "string" ? rawApiKey : "";
      const providedBuf = Buffer.from(apiKey, "utf8");
      const expectedBuf = Buffer.from(configuredSecret, "utf8");
      const isValidKey =
        providedBuf.length === expectedBuf.length &&
        crypto.timingSafeEqual(providedBuf, expectedBuf);

      if (!isValidKey) {
        logger.warn("Unauthorized access attempt to AIS Webhook");
        return reply.code(401).send({ error: "Unauthorized" });
      }

      try {
        const payload = request.body;

        if (!payload.trackingNumber || !payload.status) {
          return reply
            .code(400)
            .send({ error: "Missing required fields: trackingNumber, status" });
        }

        logger.info(
          `Received AIS Webhook for tracking number: ${payload.trackingNumber}`,
        );

        const shipmentRes = await db
          .select()
          .from(shipments)
          .where(
            or(
              eq(shipments.id, payload.trackingNumber),
              eq(shipments.trackingNumber, payload.trackingNumber),
            ),
          )
          .limit(1);

        if (shipmentRes.length === 0) {
          logger.warn(
            `Shipment with tracking number ${payload.trackingNumber} not found.`,
          );
          return reply.code(404).send({ error: "Shipment not found" });
        }

        const shipment = shipmentRes[0];
        let newStatus: string;
        try {
          newStatus = assertFeedStatusChange(shipment.status, payload.status);
        } catch (err) {
          if (err instanceof ShipmentStatusError) {
            return reply.code(422).send({ error: err.message });
          }
          throw err;
        }

        // Update the shipment
        await db
          .update(shipments)
          .set({
            status: newStatus,
            currentLat: payload.latitude,
            currentLng: payload.longitude,
          })
          .where(eq(shipments.id, shipment.id));

        broadcastEvent({
          id: crypto.randomUUID(),
          type: "AIS_UPDATE",
          companyId: shipment.companyId,
          message: `Shipment ${payload.trackingNumber} is now ${newStatus}`,
          timestamp: new Date().toISOString(),
          metadata: {
            trackingNumber: payload.trackingNumber,
            shipmentId: shipment.id,
            status: newStatus,
            location: { lat: payload.latitude, lng: payload.longitude },
          },
        });

        await outboxBus.publish({
          eventType: "shipment.milestone.recorded",
          producerContext: "tracking-ais",
          aggregateType: "Shipment",
          aggregateId: shipment.id,
          correlationId: shipment.trackingNumber || shipment.id,
          causationId: `ais_${shipment.id}_${Date.now()}`,
          actor: {
            ...DEFAULT_OPERATOR_ACTOR,
            organizationId:
              shipment.companyId || DEFAULT_OPERATOR_ACTOR.organizationId,
          },
          payload: {
            shipmentId: shipment.id,
            trackingNumber: payload.trackingNumber,
            companyId: shipment.companyId,
            status: newStatus,
            eventCode: newStatus,
            location: `${payload.latitude},${payload.longitude}`,
            eta: payload.eta ?? null,
            recordedAt: new Date().toISOString(),
          },
        });

        await processCarrierMilestone({
          source: "AIS",
          sourceEventId: `ais_${shipment.id}_${newStatus}_${payload.eta || Date.now()}`,
          shipmentId: shipment.id,
          trackingNumber: shipment.trackingNumber,
          eventCode: newStatus,
          statusLabel: newStatus,
          location: `${payload.latitude},${payload.longitude}`,
          vesselName: shipment.vesselName,
          estimatedArrival: payload.eta ?? null,
          latitude: payload.latitude,
          longitude: payload.longitude,
        }).catch(() => undefined);

        if (newStatus === "DELIVERED") {
          try {
            await recordShipmentPodDelivery({
              shipmentId: shipment.id,
              location: `${payload.latitude},${payload.longitude}`,
              podReference: `AIS-${payload.imoNumber || shipment.id}`,
              wasAlreadyMarkedDeliveredByCaller: true,
              source: "tracking-ais",
            });
          } catch (podErr: unknown) {
            if (podErr instanceof LifecycleTransitionError) {
              logger.warn(
                {
                  shipmentId: shipment.id,
                  code: podErr.code,
                  message: podErr.message,
                },
                "AIS DELIVERED webhook skipped POD outbox emission due to active hold/exception",
              );
            } else {
              throw podErr;
            }
          }
        }

        logger.info(
          `Shipment ${payload.trackingNumber} updated successfully via AIS Webhook.`,
        );
        return reply
          .code(200)
          .send({ success: true, message: "Tracking updated" });
      } catch (error: unknown) {
        logger.error({ err: error }, "Error processing AIS Webhook:");
        const message =
          error instanceof Error
            ? error.message
            : "Internal error processing AIS webhook";
        return reply.code(500).send({ success: false, error: message });
      }
    },
  );

  fastify.get(
    "/my-shipments",
    {
      schema: {
        tags: [...TRACKING_TAG],
        summary:
          "List customer portal shipments enriched with milestone events",
        response: {
          200: OPENAPI_FLEXIBLE_ARRAY_SCHEMA,
          ...buildErrorResponses([401, 403, 500]),
        },
      },
    },
    async (request, reply) => {
      reply.header("Cache-Control", "private, no-store");
      try {
        const user = request.user;
        if (!user || !user.id) {
          return reply.code(401).send({ error: "Unauthorized" });
        }
        const baseQuery = db
          .select({
            id: shipments.id,
            referenceNumber: shipments.trackingNumber,
            origin: shipments.origin,
            destination: shipments.destination,
            status: shipments.status,
            createdAt: shipments.createdAt,
          })
          .from(shipments);

        // Operator staff and admins see every company; others see their own.
        const clientShipments = await baseQuery
          .where(scopeByTenant(shipments.companyId))
          .orderBy(desc(shipments.createdAt))
          .limit(50);

        const shipmentIds = clientShipments.map((s) => s.id);
        const allEvents =
          shipmentIds.length > 0
            ? await db
                .select()
                .from(shipmentEventLogs)
                .where(inArray(shipmentEventLogs.shipmentId, shipmentIds))
            : [];
        const eventsByShipment = new Map<
          string,
          (typeof shipmentEventLogs.$inferSelect)[]
        >();
        for (const evt of allEvents) {
          const list = eventsByShipment.get(evt.shipmentId) || [];
          list.push(evt);
          eventsByShipment.set(evt.shipmentId, list);
        }

        // Fetch operational exceptions and project strictly sanitized customer-safe alerts (ADR 0082 §6)
        const rawExceptions =
          shipmentIds.length > 0
            ? await db
                .select({
                  exceptionId: scmOperationalExceptionsV2.exceptionId,
                  shipmentId: scmOperationalExceptionsV2.shipmentId,
                  category: scmOperationalExceptionsV2.category,
                  severity: scmOperationalExceptionsV2.severity,
                  status: scmOperationalExceptionsV2.status,
                  createdAt: scmOperationalExceptionsV2.createdAt,
                })
                .from(scmOperationalExceptionsV2)
                .where(
                  inArray(scmOperationalExceptionsV2.shipmentId, shipmentIds),
                )
            : [];
        const alertsByShipment = new Map<
          string,
          ReturnType<typeof sanitizeCustomerPortalAlert>[]
        >();
        for (const exc of rawExceptions) {
          const list = alertsByShipment.get(exc.shipmentId) || [];
          list.push(sanitizeCustomerPortalAlert(exc));
          alertsByShipment.set(exc.shipmentId, list);
        }

        const enrichedShipments = clientShipments.map((shipment) => {
          const events = eventsByShipment.get(shipment.id) || [];
          const activeAlerts = alertsByShipment.get(shipment.id) || [];
          return {
            ...shipment,
            referenceNumber: shipment.referenceNumber || shipment.id,
            events: events.map((e) => ({
              status: e.status,
              location: e.location,
              date: e.recordedAt,
            })),
            activeAlerts,
          };
        });

        return reply.send(enrichedShipments);
      } catch (error: unknown) {
        const message =
          error instanceof Error ? error.message : "Failed to fetch shipments";
        return reply.code(500).send({ error: message });
      }
    },
  );

  fastify.post<{
    Body: CreateShipmentPayload;
  }>(
    "/my-shipments",
    {
      schema: {
        tags: [...TRACKING_TAG],
        summary: "Create a quick tracked shipment from the customer portal",
        body: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 401, 403, 500]),
        },
      },
    },
    async (request, reply) => {
      reply.header("Cache-Control", "private, no-store");
      try {
        const user = request.user;
        if (!user || !user.id || !user.companyId) {
          return reply
            .code(401)
            .send({ error: "Unauthorized: valid tenant user required" });
        }

        const data = request.body;
        const shipmentId = crypto.randomUUID();

        await db.insert(shipments).values({
          id: shipmentId,
          trackingNumber: `TRK-${shipmentId.substring(0, 8).toUpperCase()}`,
          status: "PENDING",
          companyId: user.companyId,
          origin: data.origin,
          destination: data.destination,
          serviceType: data.type,
        });

        return reply.send({ success: true, shipmentId });
      } catch (error: unknown) {
        logger.error(
          { err: error },
          "Error creating customer portal shipment:",
        );
        return reply.code(500).send({ error: "Failed to create shipment" });
      }
    },
  );

  fastify.get<{
    Params: { ref: string };
  }>(
    "/:ref",
    {
      config: {
        rateLimit: {
          max: 60,
          timeWindow: "1 minute",
        },
      },
      schema: {
        tags: [...TRACKING_TAG],
        summary: "Track a shipment, container, or booking by reference number",
        params: buildParamSchema(
          "ref",
          "Tracking number, shipment ID, container number, or booking reference.",
        ),
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 404, 500]),
        },
      },
    },
    async (request, reply) => {
      reply.header("Cache-Control", "private, no-store");
      try {
        const { ref } = request.params;
        if (!ref) {
          return reply
            .code(400)
            .send({ error: "Missing tracking reference parameter" });
        }

        const cleanRef = decodeURIComponent(ref).trim();

        // 1. Search in shipments
        const shipmentMatches = await db
          .select()
          .from(shipments)
          .where(
            or(
              eq(shipments.id, cleanRef),
              eq(shipments.trackingNumber, cleanRef),
            ),
          )
          .limit(1);

        let shipment = shipmentMatches.length > 0 ? shipmentMatches[0] : null;

        // 2. If not found, check container numbers
        if (!shipment) {
          const containerMatches = await db
            .select({ shipmentId: shipmentContainers.shipmentId })
            .from(shipmentContainers)
            .where(eq(shipmentContainers.containerNumber, cleanRef))
            .limit(1);

          if (containerMatches.length > 0) {
            const matchedShipment = await db
              .select()
              .from(shipments)
              .where(eq(shipments.id, containerMatches[0].shipmentId))
              .limit(1);
            if (matchedShipment.length > 0) {
              shipment = matchedShipment[0];
            }
          }
        }

        // 3. If found shipment, retrieve or build events
        if (shipment) {
          const logs = await db
            .select()
            .from(shipmentEventLogs)
            .where(eq(shipmentEventLogs.shipmentId, shipment.id));

          const events: Array<{
            id: string;
            description: string;
            milestoneDate: string;
          }> =
            // Only recorded milestones are shown: a shipment with no event
            // log has an empty timeline rather than invented dates.
            logs.map((log) => ({
              id: log.id,
              description: `${log.status} - ${log.location}`,
              milestoneDate: log.recordedAt
                ? new Date(log.recordedAt).toISOString()
                : new Date().toISOString(),
            }));

          return reply.send({
            referenceNumber: shipment.trackingNumber || shipment.id,
            status: shipment.status,
            origin: shipment.origin || "Origin Terminal",
            destination: shipment.destination || "Destination Terminal",
            vesselName: shipment.vesselName,
            voyageNumber: shipment.voyageNumber,
            events,
          });
        }

        // 4. Check bookings if not found in shipments
        const bookingMatches = await db
          .select()
          .from(bookings)
          .where(
            or(
              eq(bookings.id, cleanRef),
              eq(bookings.referenceNumber, cleanRef),
            ),
          )
          .limit(1);

        if (bookingMatches.length > 0) {
          const booking = bookingMatches[0];
          const baseDate = booking.createdAt
            ? new Date(booking.createdAt)
            : new Date();
          return reply.send({
            referenceNumber: booking.referenceNumber || booking.id,
            status: booking.status,
            origin: booking.origin || "Origin",
            destination: booking.destination || "Destination",
            vesselName: booking.vessel,
            voyageNumber: booking.voyage,
            events: [
              {
                id: "evt-bkg-1",
                description: "Booking Request Received & Processing",
                milestoneDate: baseDate.toISOString(),
              },
              {
                id: "evt-bkg-2",
                description: `Space & Equipment Allocation Confirmed (${booking.serviceType || "Ocean FCL"})`,
                milestoneDate: new Date(
                  baseDate.getTime() + 3600000,
                ).toISOString(),
              },
            ],
          });
        }

        return reply.code(404).send({
          error:
            "Shipment not found. Please verify the tracking number or booking reference.",
        });
      } catch (error: unknown) {
        logger.error({ err: error }, "Error in public tracking endpoint:");
        return reply
          .code(500)
          .send({ error: "Failed to retrieve tracking info" });
      }
    },
  );
};

export default trackingRoutes;
