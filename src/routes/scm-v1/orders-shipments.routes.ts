/**
 * @file orders-shipments.routes.ts
 * @description SCM v1 kernel: Orders, shipment execution, route planning, cargo and equipment, tracking events, SLA stop-clock, data quality and macro incidents.
 * Registered only by the scm-v1 plugin (../scm-v1.routes.ts), whose preHandler
 * refuses tenant-bound callers; do not register this module on its own.
 * @module @atlas/routes/scm-v1/orders-shipments
 */

import type { FastifyInstance } from "fastify";
import { actorFromRequest as extractActorFromRequest } from "../../lib/request-actor.js";
import {
  createCustomerOrder,
  confirmCustomerOrder,
  loadOrderAggregate,
  cancelCustomerOrder,
} from "../../scm/contexts/orders/order.context.js";
import {
  createShipmentExecution,
  loadShipmentAggregate,
  markShipmentDeliveredAndClose,
  reopenClosedShipment,
} from "../../scm/contexts/shipment-execution/shipment.context.js";
import { publishShipmentRoutePlan } from "../../scm/contexts/transport-planning/route-plan.context.js";
import {
  declareShipmentCargo,
  assignShipmentEquipment,
} from "../../scm/contexts/cargo-equipment/cargo-equipment.context.js";
import { ingestOperationalTrackingEvent } from "../../scm/contexts/tracking-events/tracking-events.context.js";
import {
  toggleSlaStopClock,
  evaluateShipmentDataQuality,
  promoteExceptionsToMacroIncident,
} from "../../scm/contexts/control-engines/control-engines.context.js";
import {
  OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
  OPENAPI_ID_PARAMS_SCHEMA,
} from "../openapi.schemas.js";
import { SCM_ERROR_RESPONSES, SCM_TAG, handleDomainError } from "./shared.js";

export function registerScmV1OrderAndShipmentRoutes(
  fastify: FastifyInstance,
): void {
  // ==========================================================================
  // 06. ORDERS BOUNDED CONTEXT ENDPOINTS
  // ==========================================================================
  fastify.post(
    "/orders",
    {
      schema: {
        tags: [...SCM_TAG],
        summary: "Create a new SCM customer order aggregate",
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
          (request.body as Parameters<typeof createCustomerOrder>[0]) || {};
        const order = await createCustomerOrder(body, actor);
        return reply.code(201).send(order);
      } catch (err) {
        return handleDomainError(err, reply);
      }
    },
  );

  fastify.post(
    "/orders/:id/confirm",
    {
      schema: {
        tags: [...SCM_TAG],
        summary: "Confirm a customer order and emit confirmation outbox event",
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
        const order = await confirmCustomerOrder(id, actor);
        return reply.send(order);
      } catch (err) {
        return handleDomainError(err, reply);
      }
    },
  );

  fastify.post(
    "/orders/:id/cancel",
    {
      schema: {
        tags: [...SCM_TAG],
        summary: "Cancel a customer order with reason",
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
        const body = (request.body as { reason?: string }) || {};
        const order = await cancelCustomerOrder(
          id,
          body.reason || "Cancelled by operator",
          actor,
        );
        return reply.send(order);
      } catch (err) {
        return handleDomainError(err, reply);
      }
    },
  );

  fastify.get(
    "/orders/:id",
    {
      schema: {
        tags: [...SCM_TAG],
        summary: "Load a customer order aggregate by identifier",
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
        const order = await loadOrderAggregate(id, actor);
        return reply.send(order);
      } catch (err) {
        return handleDomainError(err, reply);
      }
    },
  );

  // ==========================================================================
  // 07. SHIPMENT EXECUTION BOUNDED CONTEXT ENDPOINTS
  // ==========================================================================
  fastify.post(
    "/shipments",
    {
      schema: {
        tags: [...SCM_TAG],
        summary: "Create an SCM shipment execution aggregate",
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
          (request.body as Parameters<typeof createShipmentExecution>[0]) || {};
        const shipment = await createShipmentExecution(body, actor);
        return reply.code(201).send(shipment);
      } catch (err) {
        return handleDomainError(err, reply);
      }
    },
  );

  fastify.get(
    "/shipments/:id",
    {
      schema: {
        tags: [...SCM_TAG],
        summary: "Load an SCM shipment execution aggregate by identifier",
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
        const shipment = await loadShipmentAggregate(id, actor);
        return reply.send(shipment);
      } catch (err) {
        return handleDomainError(err, reply);
      }
    },
  );

  fastify.post(
    "/shipments/:id/close",
    {
      schema: {
        tags: [...SCM_TAG],
        summary: "Mark an SCM shipment as delivered and close execution",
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
        const shipment = await markShipmentDeliveredAndClose(id, actor);
        return reply.send(shipment);
      } catch (err) {
        return handleDomainError(err, reply);
      }
    },
  );

  fastify.post(
    "/shipments/:id/reopen",
    {
      schema: {
        tags: [...SCM_TAG],
        summary: "Reopen a closed SCM shipment with justification",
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
        const body = (request.body as { reason?: string }) || {};
        const shipment = await reopenClosedShipment(
          id,
          body.reason || "",
          actor,
        );
        return reply.send(shipment);
      } catch (err) {
        return handleDomainError(err, reply);
      }
    },
  );

  // ==========================================================================
  // 08. TRANSPORT PLANNING BOUNDED CONTEXT ENDPOINTS
  // ==========================================================================
  fastify.post(
    "/shipments/:id/route-plan",
    {
      schema: {
        tags: [...SCM_TAG],
        summary: "Publish a multimodal route plan for an SCM shipment",
        params: OPENAPI_ID_PARAMS_SCHEMA,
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
        const { id } = request.params as { id: string };
        const body =
          (request.body as {
            changeReason?: string;
            stops?: Parameters<typeof publishShipmentRoutePlan>[0]["stops"];
            legs?: Parameters<typeof publishShipmentRoutePlan>[0]["legs"];
          }) || {};
        const routePlan = await publishShipmentRoutePlan(
          {
            shipmentId: id,
            changeReason: body.changeReason,
            stops: body.stops || [],
            legs: body.legs || [],
          },
          actor,
        );
        return reply.send(routePlan);
      } catch (err) {
        return handleDomainError(err, reply);
      }
    },
  );

  // ==========================================================================
  // 10. CARGO & EQUIPMENT BOUNDED CONTEXT ENDPOINTS
  // ==========================================================================
  fastify.post(
    "/shipments/:id/cargo",
    {
      schema: {
        tags: [...SCM_TAG],
        summary: "Declare cargo line items for an SCM shipment",
        params: OPENAPI_ID_PARAMS_SCHEMA,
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
        const { id } = request.params as { id: string };
        const body =
          (request.body as {
            packages?: Parameters<typeof declareShipmentCargo>[0]["packages"];
          }) || {};
        const cargo = await declareShipmentCargo(
          {
            shipmentId: id,
            packages: body.packages || [],
          },
          actor,
        );
        return reply.code(201).send(cargo);
      } catch (err) {
        return handleDomainError(err, reply);
      }
    },
  );

  fastify.post(
    "/shipments/:id/equipment",
    {
      schema: {
        tags: [...SCM_TAG],
        summary: "Assign ISO container or transport equipment to a shipment",
        params: OPENAPI_ID_PARAMS_SCHEMA,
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
        const { id } = request.params as { id: string };
        const body =
          (request.body as Omit<
            Parameters<typeof assignShipmentEquipment>[0],
            "shipmentId"
          >) || {};
        const equipment = await assignShipmentEquipment(
          {
            ...body,
            shipmentId: id,
          },
          actor,
        );
        return reply.code(201).send(equipment);
      } catch (err) {
        return handleDomainError(err, reply);
      }
    },
  );

  // ==========================================================================
  // 11, 13, 18, 19. SLICE 2 & SLICE 3 ENDPOINTS
  // Tracking Events, SLA Stop-Clock, Contextual Data Quality & Macro Incidents
  // ==========================================================================
  fastify.post(
    "/shipments/:id/events",
    {
      schema: {
        tags: [...SCM_TAG],
        summary:
          "Ingest an operational tracking milestone event for a shipment",
        params: OPENAPI_ID_PARAMS_SCHEMA,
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
        const { id } = request.params as { id: string };
        const body =
          (request.body as Omit<
            Parameters<typeof ingestOperationalTrackingEvent>[0],
            "shipmentId"
          >) || {};
        const result = await ingestOperationalTrackingEvent(
          {
            ...body,
            shipmentId: id,
          },
          actor,
        );
        return reply.code(201).send(result);
      } catch (err) {
        return handleDomainError(err, reply);
      }
    },
  );

  fastify.post(
    "/shipments/:id/sla-stop-clock",
    {
      schema: {
        tags: [...SCM_TAG],
        summary: "Toggle SLA stop-clock suspension for a shipment",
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
            slaCode?: string;
            action?: "PAUSE" | "RESUME";
            reason?: string;
            simulatedPauseMinutes?: number;
          }) || {};
        const result = await toggleSlaStopClock(
          {
            shipmentId: id,
            slaCode: body.slaCode || "SLA_CUSTOMS_RELEASE",
            action: body.action || "PAUSE",
            reason: body.reason || "External Stop-Clock",
            simulatedPauseMinutes: body.simulatedPauseMinutes,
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
    "/shipments/:id/data-quality/evaluate",
    {
      schema: {
        tags: [...SCM_TAG],
        summary: "Evaluate shipment data quality gate rules",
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
            stage?: Parameters<typeof evaluateShipmentDataQuality>[1];
          }) || {};
        const result = await evaluateShipmentDataQuality(id, body.stage, actor);
        return reply.send(result);
      } catch (err) {
        return handleDomainError(err, reply);
      }
    },
  );

  fastify.post(
    "/incidents",
    {
      schema: {
        tags: [...SCM_TAG],
        summary: "Promote operational exceptions into a macro control incident",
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
          (request.body as Parameters<
            typeof promoteExceptionsToMacroIncident
          >[0]) || {};
        const result = await promoteExceptionsToMacroIncident(body, actor);
        return reply.code(201).send(result);
      } catch (err) {
        return handleDomainError(err, reply);
      }
    },
  );
}
