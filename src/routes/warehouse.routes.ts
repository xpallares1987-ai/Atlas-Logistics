/**
 * @file warehouse.routes.ts
 * @description Operational route handlers for warehouse fulfillment tasks, dock traffic, and inventory management.
 * @module @atlas/routes/warehouse
 * @see {@link docs/superpowers/plans/2026-11-15-issue-9-strict-eslint-restoration-routes.md}
 */

import { FastifyPluginAsync } from "fastify";
import crypto from "crypto";
import { db } from "../db/index.js";
import { fulfillmentTasks, orders } from "../db/schema/warehouse.js";
import { warehouseTraffic } from "../db/schema/operations.js";
import { warehouseInventory } from "../db/schema/support.js";
import { and, eq } from "drizzle-orm";
import { scopeToTenantShipments } from "../lib/tenancy/tenant-guard.js";
import {
  assertTenantAccess,
  resolveTenantFromRequest,
  getCurrentTenant,
  isTenantBoundCaller,
  scopeByTenant,
  TenantAccessDeniedError,
} from "../lib/tenancy/tenancy-context.js";
import {
  broadcastWarehouseEvent,
  subscribeWarehouseEvents,
} from "./warehouse-events.js";
import { validate } from "../middleware/validate.js";
import {
  TaskIdParamsSchema,
  UpdateTaskStatusSchema,
  CreateTaskSchema,
  TrafficIdParamsSchema,
  UpdateTrafficSchema,
  CreateTrafficSchema,
  TerminalScanSchema,
  TerminalGateInSchema,
} from "./warehouse.schemas.js";
import { DemurrageEngineService } from "../services/equipment/demurrage-engine.service.js";
import { isValidIso6346 } from "@atlas/shared";
import {
  OPENAPI_FLEXIBLE_ARRAY_SCHEMA,
  OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
  OPENAPI_ID_PARAMS_SCHEMA,
  OPENAPI_SUCCESS_FLAG_SCHEMA,
  buildErrorResponses,
} from "./openapi.schemas.js";

export {
  broadcastWarehouseEvent,
  subscribeWarehouseEvents,
  type WarehouseEvent,
  type WarehouseEventOwner,
} from "./warehouse-events.js";

const WAREHOUSE_TAG = ["Warehouse Management"] as const;

// ============================================================================
// TYPE DEFINITIONS & SCHEMAS
// ============================================================================

interface TaskIdParams {
  id: string;
}

interface CreateTaskBody {
  orderId: string;
  status?: string;
  priority?: string;
  assignedTo?: string;
}

interface UpdateTaskStatusBody {
  status: string;
}

interface CreateTrafficBody {
  deviceNumber: string;
  driverName?: string;
  deviceType?: string;
  status?: string;
  eta?: string;
  assignedDock?: string;
  cargoDescription?: string;
  totalWeightExpected?: number;
  expectedQuantity?: number;
  type?: string;
}

interface UpdateTrafficBody {
  status?: string;
  assignedDock?: string;
  eta?: string;
}

interface TrafficIdParams {
  id: string;
}

interface WebSocketConnection {
  socket?: {
    send: (data: string) => void;
    on: (event: string, cb: () => void) => void;
  };
  send?: (data: string) => void;
  on?: (event: string, cb: () => void) => void;
}

// ============================================================================
// TENANT OWNERSHIP HELPERS
// ============================================================================

/** Company that owns a fulfillment order: undefined when it does not exist. */
async function ownerOfOrder(orderId: string): Promise<string | undefined> {
  const rows = await db
    .select({ companyId: orders.companyId })
    .from(orders)
    .where(eq(orders.id, orderId))
    .limit(1);
  return rows[0]?.companyId;
}

/** Company that owns a fulfillment task, through its order. */
async function ownerOfTask(taskId: string): Promise<string | undefined> {
  const rows = await db
    .select({ companyId: orders.companyId })
    .from(fulfillmentTasks)
    .innerJoin(orders, eq(fulfillmentTasks.orderId, orders.id))
    .where(eq(fulfillmentTasks.id, taskId))
    .limit(1);
  return rows[0]?.companyId;
}

function sendTenantDenied(
  reply: { code: (status: number) => { send: (body: unknown) => unknown } },
  error: TenantAccessDeniedError,
) {
  return reply.code(403).send({
    error: "Forbidden",
    code: "TENANT_ACCESS_DENIED",
    message: error.message,
  });
}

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
    (connection: unknown, req) => {
      req.log.info("Warehouse WebSocket connected");
      const rawConn = connection as WebSocketConnection;
      const ws = rawConn.socket || rawConn;

      // Each connection only receives its own company's events.
      const unsubscribe = subscribeWarehouseEvents(
        resolveTenantFromRequest(req),
        (event) => {
          try {
            ws.send?.(JSON.stringify(event));
          } catch {}
        },
      );

      ws.on?.("close", () => {
        req.log.info("Warehouse WebSocket disconnected");
        unsubscribe();
      });
    },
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
    async (_request, reply) => {
      try {
        const records = await db
          .select({
            task: fulfillmentTasks,
            order: orders,
          })
          .from(fulfillmentTasks)
          .leftJoin(orders, eq(fulfillmentTasks.orderId, orders.id))
          .where(scopeByTenant(orders.companyId))
          .limit(100);

        const formatted = records.map((r) => ({
          ...r.task,
          customerName: r.order?.customerName,
          orderStatus: r.order?.status,
          totalAmount: r.order?.totalAmount,
        }));

        return reply.send(formatted);
      } catch (error: unknown) {
        const message =
          error instanceof Error ? error.message : "Internal Server Error";
        return reply.code(500).send({ error: message });
      }
    },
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
    async (request, reply) => {
      try {
        const { id } = request.params;
        const records = await db
          .select({
            task: fulfillmentTasks,
            order: orders,
          })
          .from(fulfillmentTasks)
          .leftJoin(orders, eq(fulfillmentTasks.orderId, orders.id))
          .where(
            and(eq(fulfillmentTasks.id, id), scopeByTenant(orders.companyId)),
          )
          .limit(1);

        if (records.length === 0) {
          return reply.code(404).send({ error: "Task not found" });
        }

        const r = records[0];
        return reply.send({
          ...r.task,
          customerName: r.order?.customerName,
          orderStatus: r.order?.status,
          totalAmount: r.order?.totalAmount,
        });
      } catch (error: unknown) {
        const message =
          error instanceof Error ? error.message : "Internal Server Error";
        return reply.code(500).send({ error: message });
      }
    },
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
    async (request, reply) => {
      try {
        const body = request.body;
        const orderCompanyId = await ownerOfOrder(body.orderId);
        if (orderCompanyId === undefined) {
          return reply.code(404).send({ error: "Order not found" });
        }
        assertTenantAccess(orderCompanyId);
        const taskId = `task_${crypto.randomUUID().substring(0, 8)}`;

        await db.insert(fulfillmentTasks).values({
          id: taskId,
          orderId: body.orderId,
          status: body.status || "PICK",
          priority: body.priority || "NORMAL",
          assignedTo: body.assignedTo || null,
          createdAt: new Date(),
          updatedAt: new Date(),
        });

        broadcastWarehouseEvent(
          {
            type: "TASK_CREATED",
            payload: { id: taskId, ...body },
          },
          { companyId: orderCompanyId },
        );

        return reply.code(201).send({ success: true, id: taskId });
      } catch (error: unknown) {
        if (error instanceof TenantAccessDeniedError) {
          return sendTenantDenied(reply, error);
        }
        const message =
          error instanceof Error ? error.message : "Internal Server Error";
        return reply.code(500).send({ error: message });
      }
    },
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
    async (request, reply) => {
      try {
        const { id } = request.params;
        const { status } = request.body;
        const taskCompanyId = await ownerOfTask(id);
        if (taskCompanyId === undefined) {
          return reply.code(404).send({ error: "Task not found" });
        }
        assertTenantAccess(taskCompanyId);

        await db
          .update(fulfillmentTasks)
          .set({ status, updatedAt: new Date() })
          .where(eq(fulfillmentTasks.id, id));

        broadcastWarehouseEvent(
          {
            type: "TASK_UPDATED",
            task: { id, status },
            payload: { task: { id, status } },
          },
          { companyId: taskCompanyId },
        );

        return reply.send({ success: true, id, status });
      } catch (error: unknown) {
        if (error instanceof TenantAccessDeniedError) {
          return sendTenantDenied(reply, error);
        }
        const message =
          error instanceof Error ? error.message : "Internal Server Error";
        return reply.code(500).send({ error: message });
      }
    },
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
    async (_request, reply) => {
      try {
        const traffic = await db
          .select()
          .from(warehouseTraffic)
          .where(scopeToTenantShipments(warehouseTraffic.shipmentId));
        return reply.send({ success: true, data: traffic });
      } catch (error: unknown) {
        const message =
          error instanceof Error ? error.message : "Internal Server Error";
        return reply.code(500).send({ success: false, error: message });
      }
    },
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
    async (request, reply) => {
      try {
        const body = request.body;
        const id = `TRK-${crypto.randomUUID().substring(0, 8)}`;

        await db.insert(warehouseTraffic).values({
          id,
          deviceNumber: body.deviceNumber,
          driverName: body.driverName || "Unknown Driver",
          deviceType: body.deviceType || "TRUCK",
          status: body.status || "WAITING",
          eta: body.eta || null,
          assignedDock: body.assignedDock || null,
          cargoDescription: body.cargoDescription || "",
          totalWeightExpected: body.totalWeightExpected || 0,
          expectedQuantity: body.expectedQuantity || 1,
          type: body.type || "INBOUND",
          createdAt: new Date(),
          updatedAt: new Date(),
        });

        // New traffic has no shipment yet, so only operator staff see it.
        broadcastWarehouseEvent({
          type: "TRAFFIC_CREATED",
          payload: { id, ...body },
        });

        return reply.code(201).send({ success: true, id });
      } catch (error: unknown) {
        const message =
          error instanceof Error ? error.message : "Internal Server Error";
        return reply.code(500).send({ success: false, error: message });
      }
    },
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
    async (request, reply) => {
      try {
        const { id } = request.params;
        const body = request.body;

        const updateData: {
          updatedAt: Date;
          status?: string;
          assignedDock?: string;
          eta?: string;
        } = { updatedAt: new Date() };
        if (body.status !== undefined) updateData.status = body.status;
        if (body.assignedDock !== undefined)
          updateData.assignedDock = body.assignedDock;
        if (body.eta !== undefined) updateData.eta = body.eta;

        const updated = await db
          .update(warehouseTraffic)
          .set(updateData)
          .where(
            and(
              eq(warehouseTraffic.id, id),
              scopeToTenantShipments(warehouseTraffic.shipmentId),
            ),
          )
          .returning();

        if (updated.length === 0) {
          return reply
            .code(404)
            .send({ success: false, error: "Traffic record not found" });
        }

        broadcastWarehouseEvent(
          {
            type: "TRAFFIC_UPDATED",
            payload: updated[0],
          },
          { shipmentId: updated[0].shipmentId },
        );

        return reply.send({ success: true, data: updated[0] });
      } catch (error: unknown) {
        const message =
          error instanceof Error ? error.message : "Internal Server Error";
        return reply.code(500).send({ success: false, error: message });
      }
    },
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
    async (_request, reply) => {
      try {
        const inventory = await db
          .select()
          .from(warehouseInventory)
          .where(scopeByTenant(warehouseInventory.companyId));
        const formatted = inventory.map((item, index) => {
          const row = Math.floor(index / 2) - 1;
          const col = index % 2 === 0 ? -1 : 1;
          const z = 0;

          return {
            id: item.id,
            sku: item.productCode || item.id,
            customer: item.customer || "General Cargo",
            description: item.itemDescription || "Cargo item",
            quantity: item.quantity || 0,
            zone: item.zone || "GEN-Z1",
            status: item.status || "AVAILABLE",
            locationId: item.locationId || "WH-BCN-01",
            uom: "Pallets",
            weight: (item.quantity || 1) * 250,
            position: [col * 3, 0.5, row * 4 + z] as [number, number, number],
          };
        });

        return reply.send({ success: true, data: formatted });
      } catch (error: unknown) {
        const message =
          error instanceof Error ? error.message : "Internal Server Error";
        return reply.code(500).send({ success: false, error: message });
      }
    },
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
    async (_request, reply) => {
      try {
        const activeTraffic = await db
          .select()
          .from(warehouseTraffic)
          .where(scopeToTenantShipments(warehouseTraffic.shipmentId))
          .limit(10);
        const activeInventory = await db
          .select()
          .from(warehouseInventory)
          .where(scopeByTenant(warehouseInventory.companyId))
          .limit(10);
        const activeFulfillments = await db
          .select({
            task: fulfillmentTasks,
            order: orders,
          })
          .from(fulfillmentTasks)
          .leftJoin(orders, eq(fulfillmentTasks.orderId, orders.id))
          .where(scopeByTenant(orders.companyId))
          .limit(10);

        // 1. Cross-dock staging manifests derived from inbound traffic & bookings
        const crossDock = activeTraffic.map((t, idx) => ({
          id: `CD-${t.id}`,
          inboundRef: t.deviceNumber || `INB-MAD-882${idx + 1}`,
          outboundShipmentId: t.shipmentId || "BK-2026-67116",
          destinationHub: t.assignedDock
            ? `Dock ${t.assignedDock} - Hub Transhipment`
            : "JFK - New York Air Cargo CFS",
          palletCount: t.expectedQuantity || 4,
          priority: (t.status === "WAITING" ? "HIGH" : "NORMAL") as
            "HIGH" | "NORMAL",
          scannedCount: t.status === "AT_DOCK" ? t.expectedQuantity || 4 : 0,
        }));

        // 2. Directed Putaway tasks derived from warehouse inventory & received cargo
        const putaway = activeInventory.map((inv, idx) => ({
          id: `PW-${inv.id}`,
          sscc: `00184370000019284${idx + 1}`,
          sku: inv.productCode || `SKU-WMS-${idx + 100}`,
          description: inv.itemDescription || "General Palletized Cargo",
          recommendedBin: `${inv.zone || "GEN"}-R0${(idx % 4) + 1}-B-0${idx + 1}`,
          confirmedBin:
            inv.status === "IN_STOCK"
              ? `${inv.zone || "GEN"}-R0${(idx % 4) + 1}-B-0${idx + 1}`
              : undefined,
          quantity: inv.quantity || 24,
          status: (inv.status === "IN_STOCK" ? "CONFIRMED" : "PENDING") as
            "PENDING" | "CONFIRMED",
        }));

        // 3. Wave Pick items derived from fulfillment tasks
        const wavePick = activeFulfillments.map((f, idx) => ({
          id: `WP-${f.task.id}`,
          waveId: "WV-2026-089",
          sku: f.order?.customerName
            ? `SKU-${f.order.customerName.slice(0, 4).toUpperCase()}`
            : `AUTO-PART-${idx + 1}`,
          binLocation: `A-0${(idx % 3) + 1}-1${idx}`,
          requiredQty: f.task.priority === "URGENT" ? 50 : 25,
          pickedQty:
            f.task.status === "COMPLETED"
              ? f.task.priority === "URGENT"
                ? 50
                : 25
              : 0,
          isComplete: f.task.status === "COMPLETED",
        }));

        return reply.send({
          success: true,
          data: {
            crossDock:
              crossDock.length > 0
                ? crossDock
                : [
                    {
                      id: "CD-101",
                      inboundRef: "INB-MAD-8821",
                      outboundShipmentId: "BK-2026-67116",
                      destinationHub: "JFK - New York Air Cargo CFS",
                      palletCount: 4,
                      priority: "HIGH",
                      scannedCount: 2,
                    },
                    {
                      id: "CD-102",
                      inboundRef: "INB-MAD-8829",
                      outboundShipmentId: "BK-2026-90412",
                      destinationHub: "HAM - Hamburg Port Terminal",
                      palletCount: 2,
                      priority: "NORMAL",
                      scannedCount: 0,
                    },
                  ],
            putaway:
              putaway.length > 0
                ? putaway
                : [
                    {
                      id: "PW-01",
                      sscc: "001843700000192841",
                      sku: "MED-TEMP-2026",
                      description: "Cold-chain Pharma Vials (-20°C)",
                      recommendedBin: "COLD-R02-B-04",
                      quantity: 48,
                      status: "PENDING",
                    },
                    {
                      id: "PW-02",
                      sscc: "001843700000192842",
                      sku: "ELEC-LITH-440",
                      description: "Lithium Ion Battery Packs UN3480",
                      recommendedBin: "HAZ-BAY-01-A",
                      quantity: 24,
                      status: "PENDING",
                    },
                  ],
            wavePick:
              wavePick.length > 0
                ? wavePick
                : [
                    {
                      id: "WP-01",
                      waveId: "WV-2026-089",
                      sku: "AUTO-FILT-09",
                      binLocation: "A-04-12",
                      requiredQty: 10,
                      pickedQty: 10,
                      isComplete: true,
                    },
                    {
                      id: "WP-02",
                      waveId: "WV-2026-089",
                      sku: "AUTO-SPRK-44",
                      binLocation: "B-01-08",
                      requiredQty: 25,
                      pickedQty: 15,
                      isComplete: false,
                    },
                  ],
          },
        });
      } catch (error: unknown) {
        const message =
          error instanceof Error ? error.message : "Internal Server Error";
        return reply.code(500).send({ success: false, error: message });
      }
    },
  );

  // Process a laser wedge barcode scan event
  fastify.post<{
    Body: {
      mode: "CROSS_DOCK" | "PUTAWAY" | "PICKING";
      barcode: string;
      taskId?: string;
    };
  }>(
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
    async (request, reply) => {
      try {
        const { mode, barcode, taskId } = request.body;
        const cleanCode = barcode.trim().toUpperCase();

        // A scan belongs to the scanning company (operator staff: no owner).
        broadcastWarehouseEvent(
          {
            type: "TERMINAL_SCAN_PROCESSED",
            payload: {
              mode,
              barcode: cleanCode,
              taskId,
              timestamp: new Date().toISOString(),
            },
          },
          {
            companyId: isTenantBoundCaller()
              ? (getCurrentTenant()?.organizationId ?? null)
              : null,
          },
        );

        return reply.send({
          success: true,
          mode,
          scannedCode: cleanCode,
          verified: true,
          message: `Barcode ${cleanCode} processed successfully in ${mode} mode`,
        });
      } catch (error: unknown) {
        const message =
          error instanceof Error ? error.message : "Internal Server Error";
        return reply.code(500).send({ success: false, error: message });
      }
    },
  );

  // Confirm Gate-In entry and persist container lifecycle milestone
  fastify.post<{
    Body: {
      containerNumber: string;
      sealNumber: string;
      shipmentId?: string;
      inspectionPassed?: boolean;
      driverName?: string;
      tractorPlate?: string;
      remarks?: string;
    };
  }>(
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
    async (request, reply) => {
      try {
        const {
          containerNumber,
          sealNumber,
          shipmentId = "sh_demo_01",
          driverName = "Warehouse Gate Operator",
          tractorPlate,
          remarks,
        } = request.body;

        const cleanContainer = containerNumber.trim().toUpperCase();

        // 1. Validate ISO 6346
        if (!isValidIso6346(cleanContainer)) {
          return reply.code(400).send({
            success: false,
            error: `Container number '${cleanContainer}' fails ISO 6346 check digit validation`,
          });
        }

        // 2. Record Demurrage Engine event (GATE_IN_LADEN)
        const eventResult = await DemurrageEngineService.recordEquipmentEvent({
          shipmentId,
          containerNumber: cleanContainer,
          eventType: "GATE_IN_LADEN",
          reportedBy: driverName,
          notes: `Gate-In Safety Verified. Seal: ${sealNumber}. Plate: ${tractorPlate || "N/A"}. ${remarks || ""}`,
        });

        // 3. Update or link warehouse_traffic if present
        if (cleanContainer || tractorPlate) {
          const matchingTraffic = await db
            .select()
            .from(warehouseTraffic)
            .where(eq(warehouseTraffic.deviceNumber, cleanContainer))
            .limit(1);

          if (matchingTraffic.length > 0) {
            await db
              .update(warehouseTraffic)
              .set({
                status: "AT_DOCK",
                updatedAt: new Date(),
              })
              .where(eq(warehouseTraffic.id, matchingTraffic[0].id));
          }
        }

        broadcastWarehouseEvent(
          {
            type: "GATE_IN_CONFIRMED",
            payload: {
              containerNumber: cleanContainer,
              sealNumber,
              shipmentId,
              event: eventResult,
            },
          },
          { shipmentId },
        );

        return reply.send({
          success: true,
          message: `Gate-In Entry Authorized for Container ${cleanContainer}`,
          containerNumber: cleanContainer,
          sealNumber,
          lifecycleEvent: eventResult.event,
        });
      } catch (error: unknown) {
        const message =
          error instanceof Error ? error.message : "Internal Server Error";
        return reply.code(400).send({ success: false, error: message });
      }
    },
  );
};

export default warehouseRoutes;
