/**
 * @file tasks-handlers.ts
 * @description Fastify route handlers and tenant ownership guards for warehouse fulfillment pick/pack/ship tasks.
 * @module @atlas/routes/warehouse/tasks-handlers
 */

import type { FastifyReply, FastifyRequest } from "fastify";
import crypto from "node:crypto";
import { and, eq, type SQL } from "drizzle-orm";
import { db } from "../../db/index.js";
import { fulfillmentTasks, orders } from "../../db/schema/warehouse.js";
import {
  assertTenantAccess,
  TenantAccessDeniedError,
} from "../../lib/tenancy/tenancy-context.js";
import { broadcastWarehouseEvent } from "../warehouse-events.js";
import type {
  CreateTaskBody,
  TaskIdParams,
  UpdateTaskStatusBody,
} from "./types.js";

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

function sendTenantDenied(reply: FastifyReply, error: TenantAccessDeniedError) {
  return reply.code(403).send({
    error: "Forbidden",
    code: "TENANT_ACCESS_DENIED",
    message: error.message,
  });
}

export async function handleListWarehouseTasks(
  _request: FastifyRequest,
  reply: FastifyReply,
  tenantScope?: SQL,
) {
  try {
    const records = await db
      .select({
        task: fulfillmentTasks,
        order: orders,
      })
      .from(fulfillmentTasks)
      .leftJoin(orders, eq(fulfillmentTasks.orderId, orders.id))
      .where(tenantScope)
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
}

export async function handleGetWarehouseTaskById(
  request: FastifyRequest<{ Params: TaskIdParams }>,
  reply: FastifyReply,
  tenantScope?: SQL,
) {
  try {
    const { id } = request.params;
    const records = await db
      .select({
        task: fulfillmentTasks,
        order: orders,
      })
      .from(fulfillmentTasks)
      .leftJoin(orders, eq(fulfillmentTasks.orderId, orders.id))
      .where(and(eq(fulfillmentTasks.id, id), tenantScope))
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
}

export async function handleCreateWarehouseTask(
  request: FastifyRequest<{ Body: CreateTaskBody }>,
  reply: FastifyReply,
) {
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
}

export async function handleUpdateWarehouseTaskStatus(
  request: FastifyRequest<{ Params: TaskIdParams; Body: UpdateTaskStatusBody }>,
  reply: FastifyReply,
) {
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
}
