/**
 * @file warehouse-cfs-accrual.service.ts
 * @description ADR 0083 Phase 2B WMS / CFS & LCL Operational Cost Accrual Service.
 * Persists idempotent safe-draft `costs` rows (`WMS_STORAGE` / `CFS_HANDLING`,
 * `sourceType = "WMS_CFS"`) using integer-cents math and publishes `warehouse.cargo_received`
 * and `warehouse.cfs_stuffed` onto `outboxBus` for Job P&L, AP 3-way matching, and
 * Zero-Leak Customer Portal PO projections.
 * @module @atlas/services/lifecycle/warehouse-cfs-accrual
 * @see {@link docs/adr/0083-procure-to-pay-financial-closure-and-execution-cohesion.md}
 */

import crypto from "node:crypto";
import { and, eq } from "drizzle-orm";
import { db } from "../../db/index.js";
import { costs } from "../../db/schema/finance.js";
import { shipments } from "../../db/schema/operations.js";
import { outboxBus } from "../../scm/kernel/outbox-bus.js";
import {
  DEFAULT_OPERATOR_ACTOR,
  type SecurityActorContext,
} from "../../scm/kernel/primitives.js";
import { fromCents, toCents } from "../../lib/money.js";

// ============================================================================
// 1. DEFAULT TARIFF CONSTANTS (INTEGER CENTS) & CONTRACTS
// ============================================================================

/** Default inbound WMS receiving / storage handling accrual per pallet/unit (25.00 EUR). */
export const DEFAULT_WMS_STORAGE_RATE_CENTS_PER_UNIT = 2_500;

/** Default CFS container stuffing / consolidation handling accrual per cargo unit (45.00 EUR). */
export const DEFAULT_CFS_HANDLING_RATE_CENTS_PER_UNIT = 4_500;

export interface RecordWarehouseCargoReceivedInput {
  shipmentId: string;
  sourceEntityId: string;
  containerNumber?: string | null;
  warehouseRef?: string | null;
  unitsCount?: number;
  amountCents?: number;
  currency?: string;
  description?: string;
  actor?: Partial<SecurityActorContext>;
}

export interface RecordCfsCargoStuffedInput {
  shipmentId: string;
  sourceEntityId: string;
  containerId: string;
  containerNumber?: string | null;
  cargoItemIds: readonly string[];
  amountCents?: number;
  currency?: string;
  description?: string;
  actor?: Partial<SecurityActorContext>;
}

export interface WarehouseCfsAccrualResult {
  persisted: boolean;
  idempotent: boolean;
  costId: string | null;
  sourceEntityId: string;
  costCategory: "WMS_STORAGE" | "CFS_HANDLING";
  amountCents: number;
  currency: string;
  companyId: string | null;
}

// ============================================================================
// 2. WMS CARGO RECEIVED ACCRUAL & OUTBOX EVENT
// ============================================================================

/**
 * Idempotently persists a `WMS_STORAGE` safe-draft cost accrual (`sourceType = "WMS_CFS"`)
 * for a verified shipment and emits `warehouse.cargo_received` on `outboxBus`.
 * Gracefully skips persistence if `shipmentId` does not exist in `shipments`.
 */
export async function recordWarehouseCargoReceived(
  input: RecordWarehouseCargoReceivedInput,
): Promise<WarehouseCfsAccrualResult> {
  const currency = (input.currency || "EUR").trim().toUpperCase();
  const units = Math.max(1, Math.round(input.unitsCount ?? 1));
  const computedCents =
    typeof input.amountCents === "number"
      ? Math.max(0, Math.round(input.amountCents))
      : units * DEFAULT_WMS_STORAGE_RATE_CENTS_PER_UNIT;

  const [shipmentRow] = await db
    .select({ id: shipments.id, companyId: shipments.companyId })
    .from(shipments)
    .where(eq(shipments.id, input.shipmentId))
    .limit(1);

  if (!shipmentRow) {
    return {
      persisted: false,
      idempotent: false,
      costId: null,
      sourceEntityId: input.sourceEntityId,
      costCategory: "WMS_STORAGE",
      amountCents: computedCents,
      currency,
      companyId: null,
    };
  }

  const [existing] = await db
    .select()
    .from(costs)
    .where(
      and(
        eq(costs.shipmentId, input.shipmentId),
        eq(costs.sourceType, "WMS_CFS"),
        eq(costs.sourceEntityId, input.sourceEntityId),
      ),
    )
    .limit(1);

  if (existing) {
    return {
      persisted: true,
      idempotent: true,
      costId: existing.id,
      sourceEntityId: input.sourceEntityId,
      costCategory: "WMS_STORAGE",
      amountCents: toCents(existing.amount),
      currency: existing.currency,
      companyId: shipmentRow.companyId,
    };
  }

  const costId = `cost_wms_${crypto.randomUUID().slice(0, 12)}`;
  const now = new Date();
  const description =
    input.description ||
    `[WMS Cargo Received] ${input.containerNumber || input.warehouseRef || input.shipmentId} (${units} unit${units === 1 ? "" : "s"})`;

  await db.insert(costs).values({
    id: costId,
    shipmentId: input.shipmentId,
    amount: fromCents(computedCents),
    currency,
    description,
    costCategory: "WMS_STORAGE",
    sourceType: "WMS_CFS",
    sourceEntityId: input.sourceEntityId,
    reconciledApInvoiceId: null,
    createdAt: now,
  });

  const actor: SecurityActorContext = {
    ...DEFAULT_OPERATOR_ACTOR,
    ...input.actor,
    organizationId: input.actor?.organizationId || shipmentRow.companyId,
  };

  await outboxBus.publish({
    eventType: "warehouse.cargo_received",
    producerContext: "warehouse-cfs",
    aggregateType: "Shipment",
    aggregateId: input.shipmentId,
    correlationId: input.shipmentId,
    causationId: costId,
    actor,
    payload: {
      costId,
      shipmentId: input.shipmentId,
      companyId: shipmentRow.companyId,
      containerNumber: input.containerNumber ?? null,
      warehouseRef: input.warehouseRef ?? null,
      unitsCount: units,
      costCategory: "WMS_STORAGE",
      sourceType: "WMS_CFS",
      sourceEntityId: input.sourceEntityId,
      amountCents: computedCents,
      currency,
      receivedAt: now.toISOString(),
    },
  });

  return {
    persisted: true,
    idempotent: false,
    costId,
    sourceEntityId: input.sourceEntityId,
    costCategory: "WMS_STORAGE",
    amountCents: computedCents,
    currency,
    companyId: shipmentRow.companyId,
  };
}

// ============================================================================
// 3. CFS CARGO STUFFED ACCRUAL & OUTBOX EVENT
// ============================================================================

/**
 * Idempotently persists a `CFS_HANDLING` safe-draft cost accrual (`sourceType = "WMS_CFS"`)
 * when LCL/CFS cargo is stuffed into a consolidation container, and emits `warehouse.cfs_stuffed`.
 */
export async function recordCfsCargoStuffed(
  input: RecordCfsCargoStuffedInput,
): Promise<WarehouseCfsAccrualResult> {
  const currency = (input.currency || "EUR").trim().toUpperCase();
  const itemCount = Math.max(1, input.cargoItemIds.length);
  const computedCents =
    typeof input.amountCents === "number"
      ? Math.max(0, Math.round(input.amountCents))
      : itemCount * DEFAULT_CFS_HANDLING_RATE_CENTS_PER_UNIT;

  const [shipmentRow] = await db
    .select({ id: shipments.id, companyId: shipments.companyId })
    .from(shipments)
    .where(eq(shipments.id, input.shipmentId))
    .limit(1);

  if (!shipmentRow) {
    return {
      persisted: false,
      idempotent: false,
      costId: null,
      sourceEntityId: input.sourceEntityId,
      costCategory: "CFS_HANDLING",
      amountCents: computedCents,
      currency,
      companyId: null,
    };
  }

  const [existing] = await db
    .select()
    .from(costs)
    .where(
      and(
        eq(costs.shipmentId, input.shipmentId),
        eq(costs.sourceType, "WMS_CFS"),
        eq(costs.sourceEntityId, input.sourceEntityId),
      ),
    )
    .limit(1);

  if (existing) {
    return {
      persisted: true,
      idempotent: true,
      costId: existing.id,
      sourceEntityId: input.sourceEntityId,
      costCategory: "CFS_HANDLING",
      amountCents: toCents(existing.amount),
      currency: existing.currency,
      companyId: shipmentRow.companyId,
    };
  }

  const costId = `cost_cfs_${crypto.randomUUID().slice(0, 12)}`;
  const now = new Date();
  const description =
    input.description ||
    `[CFS Consolidation Stuffing] Container ${input.containerNumber || input.containerId} (${itemCount} item${itemCount === 1 ? "" : "s"})`;

  await db.insert(costs).values({
    id: costId,
    shipmentId: input.shipmentId,
    amount: fromCents(computedCents),
    currency,
    description,
    costCategory: "CFS_HANDLING",
    sourceType: "WMS_CFS",
    sourceEntityId: input.sourceEntityId,
    reconciledApInvoiceId: null,
    createdAt: now,
  });

  const actor: SecurityActorContext = {
    ...DEFAULT_OPERATOR_ACTOR,
    ...input.actor,
    organizationId: input.actor?.organizationId || shipmentRow.companyId,
  };

  await outboxBus.publish({
    eventType: "warehouse.cfs_stuffed",
    producerContext: "warehouse-cfs",
    aggregateType: "Shipment",
    aggregateId: input.shipmentId,
    correlationId: input.shipmentId,
    causationId: costId,
    actor,
    payload: {
      costId,
      shipmentId: input.shipmentId,
      companyId: shipmentRow.companyId,
      containerId: input.containerId,
      containerNumber: input.containerNumber ?? null,
      cargoItemIds: [...input.cargoItemIds],
      costCategory: "CFS_HANDLING",
      sourceType: "WMS_CFS",
      sourceEntityId: input.sourceEntityId,
      amountCents: computedCents,
      currency,
      stuffedAt: now.toISOString(),
    },
  });

  return {
    persisted: true,
    idempotent: false,
    costId,
    sourceEntityId: input.sourceEntityId,
    costCategory: "CFS_HANDLING",
    amountCents: computedCents,
    currency,
    companyId: shipmentRow.companyId,
  };
}
