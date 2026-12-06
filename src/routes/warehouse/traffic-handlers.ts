/**
 * @file traffic-handlers.ts
 * @description Fastify WebSocket live feed and dock/yard traffic route handlers for warehouse operations.
 * @module @atlas/routes/warehouse/traffic-handlers
 */

import type { FastifyReply, FastifyRequest } from "fastify";
import crypto from "node:crypto";
import { and, eq, type SQL } from "drizzle-orm";
import { db } from "../../db/index.js";
import { warehouseTraffic } from "../../db/schema/operations.js";
import { resolveTenantFromRequest } from "../../lib/tenancy/tenancy-context.js";
import {
  broadcastWarehouseEvent,
  subscribeWarehouseEvents,
} from "../warehouse-events.js";
import type {
  CreateTrafficBody,
  TrafficIdParams,
  UpdateTrafficBody,
  WebSocketConnection,
} from "./types.js";

export function handleWarehouseWebSocket(
  connection: unknown,
  req: FastifyRequest,
) {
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
}

export async function handleListWarehouseTraffic(
  _request: FastifyRequest,
  reply: FastifyReply,
  shipmentScope?: SQL,
) {
  try {
    const traffic = await db
      .select()
      .from(warehouseTraffic)
      .where(shipmentScope);
    return reply.send({ success: true, data: traffic });
  } catch (error: unknown) {
    const message =
      error instanceof Error ? error.message : "Internal Server Error";
    return reply.code(500).send({ success: false, error: message });
  }
}

export async function handleCreateWarehouseTraffic(
  request: FastifyRequest<{ Body: CreateTrafficBody }>,
  reply: FastifyReply,
) {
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
}

export async function handleUpdateWarehouseTraffic(
  request: FastifyRequest<{ Params: TrafficIdParams; Body: UpdateTrafficBody }>,
  reply: FastifyReply,
  shipmentScope?: SQL,
) {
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
      .where(and(eq(warehouseTraffic.id, id), shipmentScope))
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
}
