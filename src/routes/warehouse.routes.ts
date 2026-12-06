/**
 * @file warehouse.routes.ts
 * @description Operational route handlers for warehouse fulfillment tasks, dock traffic, and inventory management.
 * @module @atlas/routes/warehouse
 * @see {@link docs/superpowers/plans/2026-11-15-issue-9-strict-eslint-restoration-routes.md}
 */

import type { FastifyPluginAsync } from "fastify";
import { warehouseTraffic } from "../db/schema/operations.js";
import { warehouseInventory } from "../db/schema/support.js";
import { orders } from "../db/schema/warehouse.js";
import { scopeToTenantShipments } from "../lib/tenancy/tenant-guard.js";
import { scopeByTenant } from "../lib/tenancy/tenancy-context.js";
import { validate } from "../middleware/validate.js";
import {
  CreateTaskSchema,
  CreateTrafficSchema,
  TaskIdParamsSchema,
  TerminalGateInSchema,
  TerminalScanSchema,
  TrafficIdParamsSchema,
  UpdateTaskStatusSchema,
  UpdateTrafficSchema,
} from "./warehouse.schemas.js";
import {
  OPENAPI_FLEXIBLE_ARRAY_SCHEMA,
  OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
  OPENAPI_ID_PARAMS_SCHEMA,
  OPENAPI_SUCCESS_FLAG_SCHEMA,
  buildErrorResponses,
} from "./openapi.schemas.js";
import {
  handleCreateWarehouseTask,
  handleGetWarehouseTaskById,
  handleListWarehouseTasks,
  handleUpdateWarehouseTaskStatus,
} from "./warehouse/tasks-handlers.js";
import {
  handleCreateWarehouseTraffic,
  handleListWarehouseTraffic,
  handleUpdateWarehouseTraffic,
  handleWarehouseWebSocket,
} from "./warehouse/traffic-handlers.js";
import {
  handleGetTerminalTasks,
  handleListWarehouseInventory,
  handleTerminalGateIn,
  handleTerminalScan,
} from "./warehouse/terminal-handlers.js";
import type {
  CreateTaskBody,
  CreateTrafficBody,
  TaskIdParams,
  TerminalGateInBody,
  TerminalScanBody,
  TrafficIdParams,
  UpdateTaskStatusBody,
  UpdateTrafficBody,
} from "./warehouse/types.js";

export {
  broadcastWarehouseEvent,
  subscribeWarehouseEvents,
  type WarehouseEvent,
  type WarehouseEventOwner,
} from "./warehouse-events.js";

const WAREHOUSE_TAG = ["Warehouse Management"] as const;

// ============================================================================
// ROUTE PLUGIN
// ============================================================================

const warehouseRoutes: FastifyPluginAsync = async (fastify, _opts) => {
  // WebSocket live feed for tasks, traffic, and inventory
  fastify.get(
    "/ws",
    {
      websocket: true,
      schema: {
        tags: [...WAREHOUSE_TAG],
        summary:
          "WebSocket live feed for warehouse fulfillment tasks and dock traffic",
        response: {
          ...buildErrorResponses([401, 403, 500]),
        },
      },
    },
    handleWarehouseWebSocket,
  );

  // --- TASKS ENDPOINTS ---

  // Get all active fulfillment tasks
  fastify.get(
    "/tasks",
    {
      schema: {
        tags: [...WAREHOUSE_TAG],
        summary: "List active warehouse fulfillment pick/pack/ship tasks",
        response: {
          200: OPENAPI_FLEXIBLE_ARRAY_SCHEMA,
          ...buildErrorResponses([401, 403, 500]),
        },
      },
    },
    (request, reply) =>
      handleListWarehouseTasks(request, reply, scopeByTenant(orders.companyId)),
  );

  // Get task by ID
  fastify.get<{ Params: TaskIdParams }>(
    "/tasks/:id",
    {
      preHandler: [validate(TaskIdParamsSchema)],
      schema: {
        tags: [...WAREHOUSE_TAG],
        summary: "Retrieve a warehouse fulfillment task with order context",
        params: OPENAPI_ID_PARAMS_SCHEMA,
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 401, 403, 404, 500]),
        },
      },
    },
    (request, reply) =>
      handleGetWarehouseTaskById(
        request,
        reply,
        scopeByTenant(orders.companyId),
      ),
  );

  // Create new task
  fastify.post<{ Body: CreateTaskBody }>(
    "/tasks",
    {
      preHandler: [validate(CreateTaskSchema)],
      schema: {
        tags: [...WAREHOUSE_TAG],
        summary: "Create a new warehouse fulfillment task",
        body: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
        response: {
          201: OPENAPI_SUCCESS_FLAG_SCHEMA,
          ...buildErrorResponses([400, 401, 403, 404, 500]),
        },
      },
    },
    handleCreateWarehouseTask,
  );

  // Update task status (for Kanban drag & drop)
  fastify.put<{ Params: TaskIdParams; Body: UpdateTaskStatusBody }>(
    "/tasks/:id/status",
    {
      preHandler: [
        validate(TaskIdParamsSchema),
        validate(UpdateTaskStatusSchema),
      ],
      schema: {
        tags: [...WAREHOUSE_TAG],
        summary: "Update warehouse fulfillment task status on the Kanban board",
        params: OPENAPI_ID_PARAMS_SCHEMA,
        body: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
        response: {
          200: OPENAPI_SUCCESS_FLAG_SCHEMA,
          ...buildErrorResponses([400, 401, 403, 404, 500]),
        },
      },
    },
    handleUpdateWarehouseTaskStatus,
  );

  // --- TRAFFIC ENDPOINTS ---

  // Get warehouse traffic
  fastify.get(
    "/traffic",
    {
      schema: {
        tags: [...WAREHOUSE_TAG],
        summary:
          "List warehouse dock traffic and inbound/outbound yard entries",
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([401, 403, 500]),
        },
      },
    },
    (request, reply) =>
      handleListWarehouseTraffic(
        request,
        reply,
        scopeToTenantShipments(warehouseTraffic.shipmentId),
      ),
  );

  // Create traffic record
  fastify.post<{ Body: CreateTrafficBody }>(
    "/traffic",
    {
      preHandler: [validate(CreateTrafficSchema)],
      schema: {
        tags: [...WAREHOUSE_TAG],
        summary:
          "Register a new inbound or outbound warehouse truck/yard arrival",
        body: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
        response: {
          201: OPENAPI_SUCCESS_FLAG_SCHEMA,
          ...buildErrorResponses([400, 401, 403, 500]),
        },
      },
    },
    handleCreateWarehouseTraffic,
  );

  // Update warehouse traffic status & dock assignment
  fastify.put<{ Params: TrafficIdParams; Body: UpdateTrafficBody }>(
    "/traffic/:id",
    {
      preHandler: [
        validate(TrafficIdParamsSchema),
        validate(UpdateTrafficSchema),
      ],
      schema: {
        tags: [...WAREHOUSE_TAG],
        summary: "Update warehouse traffic status, dock assignment, or ETA",
        params: OPENAPI_ID_PARAMS_SCHEMA,
        body: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 401, 403, 404, 500]),
        },
      },
    },
    (request, reply) =>
      handleUpdateWarehouseTraffic(
        request,
        reply,
        scopeToTenantShipments(warehouseTraffic.shipmentId),
      ),
  );

  // --- INVENTORY ENDPOINTS ---

  // Get warehouse inventory
  fastify.get(
    "/inventory",
    {
      schema: {
        tags: [...WAREHOUSE_TAG],
        summary:
          "List warehouse inventory items with 3D spatial bay coordinates",
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([401, 403, 500]),
        },
      },
    },
    (request, reply) =>
      handleListWarehouseInventory(
        request,
        reply,
        scopeByTenant(warehouseInventory.companyId),
      ),
  );

  // --- RUGGED WMS TERMINAL ENDPOINTS (ADR 0010 / ADR 0041) ---

  // Get active terminal tasks for all 3 scanning modes
  fastify.get(
    "/terminal/tasks",
    {
      schema: {
        tags: [...WAREHOUSE_TAG],
        summary:
          "Retrieve active warehouse terminal tasks for Cross-Dock, Directed Putaway, and Wave Picking",
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([401, 403, 500]),
        },
      },
    },
    (request, reply) =>
      handleGetTerminalTasks(request, reply, {
        trafficScope: scopeToTenantShipments(warehouseTraffic.shipmentId),
        inventoryScope: scopeByTenant(warehouseInventory.companyId),
        orderScope: scopeByTenant(orders.companyId),
      }),
  );

  // Process a laser wedge barcode scan event
  fastify.post<{ Body: TerminalScanBody }>(
    "/terminal/scan",
    {
      preHandler: [validate(TerminalScanSchema)],
      schema: {
        tags: [...WAREHOUSE_TAG],
        summary:
          "Process a hardware laser wedge scan for WMS Cross-Dock, Putaway, or Picking",
        body: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 401, 403, 500]),
        },
      },
    },
    handleTerminalScan,
  );

  // Confirm Gate-In entry and persist container lifecycle milestone
  fastify.post<{ Body: TerminalGateInBody }>(
    "/terminal/gate-in",
    {
      preHandler: [validate(TerminalGateInSchema)],
      schema: {
        tags: [...WAREHOUSE_TAG],
        summary:
          "Confirm Gate-In entry, validate ISO 6346, record GATE_IN_LADEN milestone, and update yard traffic",
        body: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 401, 403, 500]),
        },
      },
    },
    handleTerminalGateIn,
  );
};

export default warehouseRoutes;
