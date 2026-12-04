/**
 * @file warehouse-events.ts
 * @description Tenant-scoped live event bus for the warehouse WebSocket feed:
 * every event carries its owner company and reaches only that company,
 * operator staff and admins (ADR 0076).
 * @module @atlas/routes/warehouse-events
 * @see {@link docs/adr/0076-central-tenant-isolation-guard.md}
 */

import EventEmitter from "events";
import { randomUUID } from "node:crypto";
import { redis } from "../config/redis.js";
import { TENANT_RESOURCE_OWNERS } from "../lib/tenancy/tenant-guard.js";
import type { TenantContext } from "../lib/tenancy/tenancy-context.js";
import { canReceiveEvent } from "./events.routes.js";

export interface WarehouseEvent {
  type: string;
  payload?: unknown;
  task?: { id: string; status: string };
  [key: string]: unknown;
}

// ============================================================================
// EVENT EMITTER & EVENT BUS
// ============================================================================

const warehouseEmitter = new EventEmitter();
warehouseEmitter.setMaxListeners(100);

const REDIS_CHANNEL = "warehouse:events";
/** Marks this process's own Redis messages, which it has already emitted. */
const PROCESS_ORIGIN = randomUUID();

// Setup Redis subscriber if not in standalone mock mode
try {
  if (redis && typeof redis.duplicate === "function") {
    const sub = redis.duplicate();
    sub.subscribe(REDIS_CHANNEL, (err) => {
      if (err) {
        // Silently continue with in-memory EventEmitter
      }
    });
    sub.on("message", (channel, message) => {
      if (channel === REDIS_CHANNEL) {
        try {
          const parsed = JSON.parse(
            message,
          ) as Partial<RoutedWarehouseEvent> & {
            origin?: string;
          };
          if (parsed?.origin === PROCESS_ORIGIN) return;
          // Only routed envelopes carry an owner; anything else is dropped
          // rather than delivered to every company.
          if (parsed && typeof parsed.event === "object" && parsed.event) {
            warehouseEmitter.emit("warehouseEvent", {
              event: parsed.event,
              companyId:
                typeof parsed.companyId === "string" ? parsed.companyId : null,
            } satisfies RoutedWarehouseEvent);
          }
        } catch {}
      }
    });
  }
} catch {
  // Standalone fallback
}

/** A warehouse event with the company that owns it (null: operator only). */
interface RoutedWarehouseEvent {
  event: WarehouseEvent;
  companyId: string | null;
}

/** What a warehouse event belongs to: a company, or a shipment's company. */
export interface WarehouseEventOwner {
  companyId?: string | null;
  shipmentId?: string | null;
}

async function resolveWarehouseEventCompany(
  owner: WarehouseEventOwner,
): Promise<string | null> {
  if (owner.companyId) return owner.companyId;
  if (owner.shipmentId) {
    return (await TENANT_RESOURCE_OWNERS.shipment(owner.shipmentId)) ?? null;
  }
  return null;
}

/**
 * Publishes a warehouse event to live subscribers. Delivery is tenant-scoped
 * like the operational event stream (ADR 0076): a subscriber sees an event
 * only when it belongs to their company, or they are operator staff or an
 * admin. Events with no resolvable owner reach operator staff only.
 */
export function broadcastWarehouseEvent(
  event: WarehouseEvent,
  owner: WarehouseEventOwner = {},
) {
  void resolveWarehouseEventCompany(owner)
    .then((companyId) => {
      const routed: RoutedWarehouseEvent = { event, companyId };
      warehouseEmitter.emit("warehouseEvent", routed);
      try {
        if (redis && typeof redis.publish === "function") {
          redis
            .publish(
              REDIS_CHANNEL,
              JSON.stringify({ ...routed, origin: PROCESS_ORIGIN }),
            )
            .catch(() => {});
        }
      } catch {}
    })
    .catch(() => {
      // Owner lookup failed: drop the event rather than deliver it unscoped.
    });
}

/**
 * Subscribes `deliver` to the warehouse events `tenant` may see. Returns the
 * unsubscribe function.
 */
export function subscribeWarehouseEvents(
  tenant: TenantContext,
  deliver: (event: WarehouseEvent) => void,
): () => void {
  const listener = (routed: RoutedWarehouseEvent) => {
    if (
      canReceiveEvent(tenant, { companyId: routed.companyId, global: false })
    ) {
      deliver(routed.event);
    }
  };
  warehouseEmitter.on("warehouseEvent", listener);
  return () => warehouseEmitter.off("warehouseEvent", listener);
}
