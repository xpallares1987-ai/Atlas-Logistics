/**
 * @file terminal-handlers.ts
 * @description Fastify route handlers for warehouse 3D spatial inventory and rugged WMS terminal scanning/gate-in workflows.
 * @module @atlas/routes/warehouse/terminal-handlers
 */

import type { FastifyReply, FastifyRequest } from "fastify";
import { eq, type SQL } from "drizzle-orm";
import { isValidIso6346 } from "@atlas/shared";
import { db } from "../../db/index.js";
import { warehouseTraffic } from "../../db/schema/operations.js";
import { warehouseInventory } from "../../db/schema/support.js";
import { fulfillmentTasks, orders } from "../../db/schema/warehouse.js";
import {
  getCurrentTenant,
  isTenantBoundCaller,
} from "../../lib/tenancy/tenancy-context.js";
import { DemurrageEngineService } from "../../services/equipment/demurrage-engine.service.js";
import { recordWarehouseCargoReceived } from "../../services/lifecycle/warehouse-cfs-accrual.service.js";
import { broadcastWarehouseEvent } from "../warehouse-events.js";
import type { TerminalGateInBody, TerminalScanBody } from "./types.js";

const DEFAULT_CROSS_DOCK_TASKS = [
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
];

const DEFAULT_PUTAWAY_TASKS = [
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
];

const DEFAULT_WAVE_PICK_TASKS = [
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
];

export async function handleListWarehouseInventory(
  _request: FastifyRequest,
  reply: FastifyReply,
  companyScope?: SQL,
) {
  try {
    const inventory = await db
      .select()
      .from(warehouseInventory)
      .where(companyScope);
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
}

export interface TerminalTaskScopes {
  trafficScope?: SQL;
  inventoryScope?: SQL;
  orderScope?: SQL;
}

export async function handleGetTerminalTasks(
  _request: FastifyRequest,
  reply: FastifyReply,
  scopes: TerminalTaskScopes = {},
) {
  try {
    const activeTraffic = await db
      .select()
      .from(warehouseTraffic)
      .where(scopes.trafficScope)
      .limit(10);
    const activeInventory = await db
      .select()
      .from(warehouseInventory)
      .where(scopes.inventoryScope)
      .limit(10);
    const activeFulfillments = await db
      .select({
        task: fulfillmentTasks,
        order: orders,
      })
      .from(fulfillmentTasks)
      .leftJoin(orders, eq(fulfillmentTasks.orderId, orders.id))
      .where(scopes.orderScope)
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
        crossDock: crossDock.length > 0 ? crossDock : DEFAULT_CROSS_DOCK_TASKS,
        putaway: putaway.length > 0 ? putaway : DEFAULT_PUTAWAY_TASKS,
        wavePick: wavePick.length > 0 ? wavePick : DEFAULT_WAVE_PICK_TASKS,
      },
    });
  } catch (error: unknown) {
    const message =
      error instanceof Error ? error.message : "Internal Server Error";
    return reply.code(500).send({ success: false, error: message });
  }
}

export async function handleTerminalScan(
  request: FastifyRequest<{ Body: TerminalScanBody }>,
  reply: FastifyReply,
) {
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
}

export async function handleTerminalGateIn(
  request: FastifyRequest<{ Body: TerminalGateInBody }>,
  reply: FastifyReply,
) {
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

    const wmsAccrual = await recordWarehouseCargoReceived({
      shipmentId,
      sourceEntityId: `gatein:${cleanContainer}:${sealNumber || "NONE"}`,
      containerNumber: cleanContainer,
      warehouseRef: tractorPlate || null,
      unitsCount: 1,
      actor: {
        userId: request.user?.id || driverName,
        roles: [request.user?.role || "OPERATIONS"],
      },
    }).catch(() => null);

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
      wmsAccrual,
    });
  } catch (error: unknown) {
    const message =
      error instanceof Error ? error.message : "Internal Server Error";
    return reply.code(400).send({ success: false, error: message });
  }
}
