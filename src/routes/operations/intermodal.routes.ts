/**
 * @file intermodal.routes.ts
 * @description Fastify OpenAPI REST routes for Multimodal Intermodal Corridors,
 * Inland Waterway Barges, Route Evaluation with GLEC Scope 3 Emissions, and Dispatch Orders.
 * @module @atlas/routes/operations/intermodal
 * @see {@link docs/adr/0046-intermodal-rail-and-barge-corridor-dispatch-engine.md}
 */

import { FastifyInstance, FastifyPluginAsync } from "fastify";
import { intermodalDispatchService } from "../../services/operations/intermodal-dispatch.service.js";
import { intermodalDispatchOrders } from "../../db/schema/index.js";
import { scopeToTenantShipments } from "../../lib/tenancy/tenant-guard.js";
import { RoutingEvaluationRequest } from "../../scm/engines/intermodal-dispatch.engine.js";
import {
  OPENAPI_RESULT_ENVELOPE_SCHEMA,
  buildErrorResponses,
} from "../openapi.schemas.js";

export const intermodalRoutes: FastifyPluginAsync = async (
  app: FastifyInstance,
) => {
  // 1. List Inland Waterway Corridors
  app.get(
    "/corridors",
    {
      schema: {
        summary:
          "List all TEN-T inland waterway corridors and river gauge benchmarks",
        tags: ["Intermodal & Rail Operations"],
        response: {
          200: OPENAPI_RESULT_ENVELOPE_SCHEMA,
          ...buildErrorResponses([401, 403, 500]),
        },
      },
    },
    async (request, reply) => {
      try {
        const corridors = await intermodalDispatchService.listCorridors();
        return reply.send({ data: corridors });
      } catch (err: unknown) {
        request.log.error(err, "Failed to list inland waterway corridors");
        return reply.status(500).send({
          statusCode: 500,
          error: "Internal Server Error",
          message: err instanceof Error ? err.message : String(err),
        });
      }
    },
  );

  // 2. List Inland Barges
  app.get(
    "/barges",
    {
      schema: {
        summary:
          "List all inland container barges with ENI numbers and draught capacities",
        tags: ["Intermodal & Rail Operations"],
        response: {
          200: OPENAPI_RESULT_ENVELOPE_SCHEMA,
          ...buildErrorResponses([401, 403, 500]),
        },
      },
    },
    async (request, reply) => {
      try {
        const barges = await intermodalDispatchService.listBarges();
        return reply.send({ data: barges });
      } catch (err: unknown) {
        request.log.error(err, "Failed to list inland barges");
        return reply.status(500).send({
          statusCode: 500,
          error: "Internal Server Error",
          message: err instanceof Error ? err.message : String(err),
        });
      }
    },
  );

  // 3. List Barge Rotations
  app.get(
    "/rotations",
    {
      schema: {
        summary:
          "List scheduled inland barge voyage rotations and water gauge readings",
        tags: ["Intermodal & Rail Operations"],
        response: {
          200: OPENAPI_RESULT_ENVELOPE_SCHEMA,
          ...buildErrorResponses([401, 403, 500]),
        },
      },
    },
    async (request, reply) => {
      try {
        const rotations = await intermodalDispatchService.listRotations();
        return reply.send({ data: rotations });
      } catch (err: unknown) {
        request.log.error(err, "Failed to list barge rotations");
        return reply.status(500).send({
          statusCode: 500,
          error: "Internal Server Error",
          message: err instanceof Error ? err.message : String(err),
        });
      }
    },
  );

  // 4. Evaluate Multimodal Routes (Pure Engine comparison)
  app.post<{ Body: RoutingEvaluationRequest }>(
    "/evaluate-routing",
    {
      schema: {
        summary:
          "Evaluate and compare Road vs Rail vs Barge multimodal route alternatives",
        tags: ["Intermodal & Rail Operations"],
        response: {
          200: OPENAPI_RESULT_ENVELOPE_SCHEMA,
          ...buildErrorResponses([400, 401, 403, 500]),
        },
      },
    },
    async (request, reply) => {
      try {
        const evaluation = intermodalDispatchService.evaluateRoute(
          request.body,
        );
        return reply.send({ data: evaluation });
      } catch (err: unknown) {
        request.log.error(err, "Failed to evaluate multimodal route options");
        return reply.status(400).send({
          statusCode: 400,
          error: "Bad Request",
          message: err instanceof Error ? err.message : String(err),
        });
      }
    },
  );

  // 5. Create Intermodal Dispatch Order
  app.post<{
    Body: {
      tenantId?: string;
      shipmentId: string;
      shipmentReference: string;
      selectedCorridorType:
        "PURE_ROAD" | "RAIL_INTERMODAL" | "BARGE_INTERMODAL";
      originLocation: string;
      destinationLocation: string;
      containerNumber: string;
      totalTeu?: number;
      cargoGrossWeightKg: number;
      preCarriageDrayageDistanceKm?: number;
      mainHaulDistanceKm: number;
      onCarriageDrayageDistanceKm?: number;
      totalTransitTimeHours: number;
      totalFreightCostEur: number;
      totalCo2eEmissionsKg: number;
      co2eSavingsPercentVsRoad?: number;
      assignedTrainConsistId?: string;
      assignedBargeRotationId?: string;
    };
  }>(
    "/dispatch-order",
    {
      schema: {
        summary:
          "Book and confirm a multimodal dispatch order across selected legs",
        tags: ["Intermodal & Rail Operations"],
        response: {
          201: OPENAPI_RESULT_ENVELOPE_SCHEMA,
          ...buildErrorResponses([400, 401, 403, 500]),
        },
      },
    },
    async (request, reply) => {
      try {
        const order = await intermodalDispatchService.createDispatchOrder(
          request.body,
        );
        return reply.status(201).send({
          message: "Intermodal dispatch order confirmed successfully",
          data: order,
        });
      } catch (err: unknown) {
        request.log.error(err, "Failed to create dispatch order");
        return reply.status(400).send({
          statusCode: 400,
          error: "Bad Request",
          message: err instanceof Error ? err.message : String(err),
        });
      }
    },
  );

  // 6. List Dispatch Orders
  app.get(
    "/dispatch-orders",
    {
      schema: {
        summary: "List all active and completed multimodal dispatch orders",
        tags: ["Intermodal & Rail Operations"],
        response: {
          200: OPENAPI_RESULT_ENVELOPE_SCHEMA,
          ...buildErrorResponses([401, 403, 500]),
        },
      },
    },
    async (request, reply) => {
      try {
        // Tenant-bound callers only see dispatch orders of their shipments.
        const orders = await intermodalDispatchService.listDispatchOrders(
          scopeToTenantShipments(intermodalDispatchOrders.shipmentId),
        );
        return reply.send({ data: orders });
      } catch (err: unknown) {
        request.log.error(err, "Failed to list dispatch orders");
        return reply.status(500).send({
          statusCode: 500,
          error: "Internal Server Error",
          message: err instanceof Error ? err.message : String(err),
        });
      }
    },
  );
};
