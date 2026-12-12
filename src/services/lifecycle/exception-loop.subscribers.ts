/**
 * @file exception-loop.subscribers.ts
 * @description Idempotent TransactionalOutboxBus subscribers for ADR 0082 Wave 3
 * Exception-to-Resolution loop. Listens to `customs.status.changed` (HOLD / RED channel)
 * and `shipment.milestone.recorded` (DELAY / HOLD / EXCURSION / ROLLED), automatically
 * opens an `OPEN` operational exception with SLA visibility, synthesizes strictly
 * `PROPOSED` (non-executing) autonomous mitigation plans when linked to a PO, and emits
 * `exception.opened` for live SSE Cockpit & Portal reactivity.
 * @module @atlas/services/lifecycle/exception-loop-subscribers
 * @see {@link docs/adr/0082-unified-operational-cohesion-event-backbone.md}
 */

import { randomUUID } from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import { db } from "../../db/index.js";
import { scmOperationalExceptionsV2 } from "../../db/schema/scm_operational_intelligence_sqlite.js";
import { supplyChainExceptions } from "../../db/schema/supply_chain_visibility.js";
import { bookings, shipments } from "../../db/schema/operations.js";
import { poLineItems, purchaseOrders } from "../../db/schema/po.js";
import { outboxBus } from "../../scm/kernel/outbox-bus.js";
import {
  DEFAULT_OPERATOR_ACTOR,
  type DomainEventEnvelope,
} from "../../scm/kernel/primitives.js";
import { synthesizeResolutionPlansForException } from "../autonomous-resolution.service.js";
import { sanitizeCustomerPortalAlert } from "./portal-projection.subscriber.js";
import { logger } from "../../config/logger.js";

// ============================================================================
// 1. CONSTANTS & PAYLOAD CONTRACTS
// ============================================================================

export const EXCEPTION_LOOP_CUSTOMS_CONSUMER =
  "exception-loop-customs-subscriber";
export const EXCEPTION_LOOP_MILESTONE_CONSUMER =
  "exception-loop-milestone-subscriber";
export const EXCEPTION_LOOP_ETA_SLIP_CONSUMER =
  "exception-loop-eta-slip-subscriber";

export interface ShipmentEtaSlippedPayload {
  shipmentId?: string | null;
  companyId?: string | null;
  source?: string | null;
  eventCode?: string | null;
  location?: string | null;
  slipHours?: number | null;
  severity?: "CRITICAL" | "MAJOR" | "NONE" | null;
  reason?: string | null;
  poId?: string | null;
}

export interface CustomsStatusChangedPayload {
  clearanceId?: string;
  clearanceNumber?: string | null;
  mrn?: string | null;
  shipmentId?: string | null;
  shipmentIds?: string[] | null;
  companyId?: string | null;
  status?: string | null;
  routingChannel?: string | null;
  semanticStatus?: string | null;
  reason?: string | null;
}

export interface ShipmentMilestoneRecordedPayload {
  shipmentId?: string | null;
  companyId?: string | null;
  status?: string | null;
  eventCode?: string | null;
  location?: string | null;
  delayHours?: number | null;
  reason?: string | null;
  poId?: string | null;
}

const CUSTOMS_HOLD_TOKENS = new Set([
  "HOLD",
  "ON_HOLD",
  "HELD",
  "INSPECTION_HOLD",
  "CUSTOMS_HOLD",
  "DETAINED",
]);

const MILESTONE_DISRUPTION_PATTERNS: ReadonlyArray<{
  pattern: RegExp;
  category:
    | "CUSTOMS_HOLD"
    | "WEATHER_DELAY"
    | "CARRIER_ROLL"
    | "TERMINAL_CONGESTION"
    | "EQUIPMENT_DEFECT"
    | "ROUTE_DEVIATION";
  severity: "CRITICAL" | "MAJOR";
  defaultDelayHours: number;
}> = [
  {
    pattern: /CUSTOMS_HOLD|INSPECTION_HOLD|DETAINED/i,
    category: "CUSTOMS_HOLD",
    severity: "CRITICAL",
    defaultDelayHours: 48,
  },
  {
    pattern: /EXCURSION|TEMP_BREACH|REEFER_FAULT|EQUIPMENT_DEFECT/i,
    category: "EQUIPMENT_DEFECT",
    severity: "CRITICAL",
    defaultDelayHours: 24,
  },
  {
    pattern: /ROLL|ROLLED|BLANK_SAILING|OMITTED/i,
    category: "CARRIER_ROLL",
    severity: "MAJOR",
    defaultDelayHours: 72,
  },
  {
    pattern: /CONGESTION|PORT_HOLD|BERTH_DELAY/i,
    category: "TERMINAL_CONGESTION",
    severity: "MAJOR",
    defaultDelayHours: 36,
  },
  {
    pattern: /DELAY|DELAYED|HOLD|WEATHER|DISRUPTION/i,
    category: "WEATHER_DELAY",
    severity: "MAJOR",
    defaultDelayHours: 24,
  },
];

// ============================================================================
// 2. PURE CLASSIFIERS
// ============================================================================

export function isCustomsHoldEvent(
  payload: CustomsStatusChangedPayload | null | undefined,
): boolean {
  if (!payload) return false;
  const semantic = (payload.semanticStatus || "").trim().toUpperCase();
  const status = (payload.status || "").trim().toUpperCase();
  const channel = (payload.routingChannel || "").trim().toUpperCase();

  return (
    CUSTOMS_HOLD_TOKENS.has(semantic) ||
    CUSTOMS_HOLD_TOKENS.has(status) ||
    channel === "RED"
  );
}

export function classifyMilestoneDisruption(
  payload: ShipmentMilestoneRecordedPayload | null | undefined,
): {
  category:
    | "CUSTOMS_HOLD"
    | "WEATHER_DELAY"
    | "CARRIER_ROLL"
    | "TERMINAL_CONGESTION"
    | "EQUIPMENT_DEFECT"
    | "ROUTE_DEVIATION";
  severity: "CRITICAL" | "MAJOR";
  delayHours: number;
} | null {
  if (!payload) return null;
  const signal = `${payload.status || ""} ${payload.eventCode || ""}`.trim();
  if (!signal) return null;

  for (const rule of MILESTONE_DISRUPTION_PATTERNS) {
    if (rule.pattern.test(signal)) {
      const explicitDelay =
        typeof payload.delayHours === "number" &&
        Number.isFinite(payload.delayHours) &&
        payload.delayHours > 0
          ? Math.round(payload.delayHours)
          : rule.defaultDelayHours;
      return {
        category: rule.category,
        severity: rule.severity,
        delayHours: explicitDelay,
      };
    }
  }

  return null;
}

// ============================================================================
// 3. IDEMPOTENT EXCEPTION OPENING & SAFE-DRAFT MITIGATION SYNTHESIS
// ============================================================================

interface OpenDisruptionInput {
  shipmentId: string;
  companyId: string | null;
  category:
    | "CUSTOMS_HOLD"
    | "WEATHER_DELAY"
    | "CARRIER_ROLL"
    | "TERMINAL_CONGESTION"
    | "EQUIPMENT_DEFECT"
    | "ROUTE_DEVIATION";
  severity: "CRITICAL" | "MAJOR";
  title: string;
  description: string;
  rootCause: string;
  assignedTeam: string;
  delayHours: number;
  poIdHint?: string | null;
  correlationId: string;
  causationId: string;
}

async function resolveShipmentContext(
  shipmentId: string,
  companyIdHint: string | null,
  poIdHint?: string | null,
): Promise<{
  companyId: string | null;
  bookingId: string | null;
  poId: string | null;
  poTenantId: string;
}> {
  let companyId = companyIdHint;
  if (!companyId) {
    const [sh] = await db
      .select({ companyId: shipments.companyId })
      .from(shipments)
      .where(eq(shipments.id, shipmentId))
      .limit(1);
    companyId = sh?.companyId ?? null;
  }

  const [bk] = await db
    .select({ id: bookings.id, customerId: bookings.customerId })
    .from(bookings)
    .where(eq(bookings.shipmentId, shipmentId))
    .limit(1);

  if (!companyId && bk?.customerId) {
    companyId = bk.customerId;
  }

  let poId: string | null = poIdHint?.trim() || null;
  if (!poId && bk?.id) {
    const [line] = await db
      .select({ poId: poLineItems.poId })
      .from(poLineItems)
      .where(eq(poLineItems.bookingId, bk.id))
      .limit(1);
    poId = line?.poId ?? null;
  }

  let poTenantId = "tenant_default";
  if (poId) {
    const [po] = await db
      .select({ tenantId: purchaseOrders.tenantId })
      .from(purchaseOrders)
      .where(eq(purchaseOrders.id, poId))
      .limit(1);
    if (po?.tenantId) {
      poTenantId = po.tenantId;
    } else {
      poId = null;
    }
  }

  return { companyId, bookingId: bk?.id ?? null, poId, poTenantId };
}

/**
 * Idempotently opens an `OPEN` operational exception and synthesizes strictly `PROPOSED`
 * (non-executing) mitigation plans under ADR 0082 §5 Safe-Draft Automation boundaries.
 */
export async function openDisruptionExceptionWithProposal(
  input: OpenDisruptionInput,
): Promise<{
  exceptionId: string;
  created: boolean;
  supplyChainExceptionId: string | null;
  proposedPlansCount: number;
}> {
  const now = new Date();
  const ctx = await resolveShipmentContext(
    input.shipmentId,
    input.companyId,
    input.poIdHint,
  );

  // 1. Idempotency check: reuse existing OPEN/IN_REVIEW exception for same (shipmentId, category)
  const existingRows = await db
    .select()
    .from(scmOperationalExceptionsV2)
    .where(
      and(
        eq(scmOperationalExceptionsV2.shipmentId, input.shipmentId),
        eq(scmOperationalExceptionsV2.category, input.category),
        inArray(scmOperationalExceptionsV2.status, ["OPEN", "IN_REVIEW"]),
      ),
    )
    .limit(1);

  let exceptionId: string;
  let created = false;

  if (existingRows.length > 0) {
    exceptionId = existingRows[0].exceptionId;
  } else {
    exceptionId = `exc_op_${randomUUID().replace(/-/g, "").slice(0, 16)}`;
    await db.insert(scmOperationalExceptionsV2).values({
      exceptionId,
      shipmentId: input.shipmentId,
      category: input.category,
      severity: input.severity,
      status: "OPEN",
      isBlocking: 1,
      title: input.title,
      description: input.description,
      rootCause: input.rootCause,
      assignedTeam: input.assignedTeam,
      createdAt: now,
      updatedAt: now,
    });
    created = true;
  }

  // 2. If linked to a PO, ensure a supply_chain_exceptions row and synthesize PROPOSED plans
  let supplyChainExceptionId: string | null = null;
  let proposedPlansCount = 0;

  if (ctx.poId) {
    const scCategory =
      input.category === "CUSTOMS_HOLD"
        ? "CUSTOMS_HOLD"
        : input.category === "EQUIPMENT_DEFECT"
          ? "TRANSSHIPMENT_DWELL"
          : "CARRIER_DELAY";

    const existingScExc = await db
      .select()
      .from(supplyChainExceptions)
      .where(
        and(
          eq(supplyChainExceptions.poId, ctx.poId),
          eq(supplyChainExceptions.tenantId, ctx.poTenantId),
          eq(supplyChainExceptions.exceptionCategory, scCategory),
          eq(supplyChainExceptions.status, "OPEN"),
        ),
      )
      .limit(1);

    if (existingScExc.length > 0) {
      supplyChainExceptionId = existingScExc[0].id;
    } else {
      supplyChainExceptionId = `exc_sc_${randomUUID().replace(/-/g, "").slice(0, 16)}`;
      await db.insert(supplyChainExceptions).values({
        id: supplyChainExceptionId,
        tenantId: ctx.poTenantId,
        poId: ctx.poId,
        bookingId: ctx.bookingId,
        shipmentId: input.shipmentId,
        exceptionCode: `EXC_${input.category}`,
        exceptionCategory: scCategory,
        severity: input.severity === "CRITICAL" ? "CRITICAL" : "HIGH",
        status: "OPEN",
        title: input.title,
        description: input.description,
        delayEstimateHours: input.delayHours,
        financialRiskAmount: "2500.00",
        financialRiskCurrency: "USD",
        createdAt: now,
        updatedAt: now,
      });
    }

    try {
      const plans = await synthesizeResolutionPlansForException(
        {
          exceptionId: supplyChainExceptionId,
          tenantId: ctx.poTenantId,
          // ADR 0082 §5: Safe-Draft Automation ONLY — never auto-execute reroutes
          allowAutoExecute: false,
        },
        {
          ...DEFAULT_OPERATOR_ACTOR,
          organizationId:
            ctx.companyId || DEFAULT_OPERATOR_ACTOR.organizationId,
        },
      );
      proposedPlansCount = plans.length;
    } catch (err: unknown) {
      logger.warn(
        { err, supplyChainExceptionId, shipmentId: input.shipmentId },
        "Autonomous mitigation proposal synthesis skipped",
      );
    }
  }

  // 3. Emit `exception.opened` on unified outbox when newly created
  if (created) {
    const sanitizedAlert = sanitizeCustomerPortalAlert({
      exceptionId,
      category: input.category,
      severity: input.severity,
      status: "OPEN",
      createdAt: now,
    });

    await outboxBus.publish({
      eventType: "exception.opened",
      producerContext: "exception-loop",
      aggregateType: "OperationalException",
      aggregateId: exceptionId,
      correlationId: input.correlationId,
      causationId: input.causationId,
      actor: {
        ...DEFAULT_OPERATOR_ACTOR,
        organizationId: ctx.companyId || DEFAULT_OPERATOR_ACTOR.organizationId,
      },
      payload: {
        exceptionId,
        supplyChainExceptionId,
        shipmentId: input.shipmentId,
        bookingId: ctx.bookingId,
        poId: ctx.poId,
        companyId: ctx.companyId,
        category: input.category,
        severity: input.severity,
        status: "OPEN",
        isBlocking: true,
        proposedPlansCount,
        customerSafeSummary: sanitizedAlert.customerMessage,
        openedAt: now.toISOString(),
      },
    });
  }

  return {
    exceptionId,
    created,
    supplyChainExceptionId,
    proposedPlansCount,
  };
}

// ============================================================================
// 4. OUTBOX SUBSCRIBER REGISTRATION
// ============================================================================

export async function handleCustomsStatusChangedException(
  envelope: DomainEventEnvelope<CustomsStatusChangedPayload>,
): Promise<void> {
  const payload = envelope.payload;
  if (!isCustomsHoldEvent(payload)) {
    return;
  }

  const targetShipments = new Set<string>();
  if (typeof payload.shipmentId === "string" && payload.shipmentId.trim()) {
    targetShipments.add(payload.shipmentId.trim());
  }
  if (Array.isArray(payload.shipmentIds)) {
    for (const id of payload.shipmentIds) {
      if (typeof id === "string" && id.trim()) targetShipments.add(id.trim());
    }
  }

  for (const shipmentId of targetShipments) {
    const refLabel =
      payload.mrn || payload.clearanceNumber || payload.clearanceId || "DUA";
    await openDisruptionExceptionWithProposal({
      shipmentId,
      companyId: payload.companyId ?? null,
      category: "CUSTOMS_HOLD",
      severity: "CRITICAL",
      title: `Customs Hold on ${refLabel}`,
      description:
        payload.reason ||
        `Customs clearance ${refLabel} entered ${payload.status || "HOLD"} (channel: ${payload.routingChannel || "RED"}).`,
      rootCause:
        payload.reason ||
        `Customs channel ${payload.routingChannel || "RED"} hold`,
      assignedTeam: "CUSTOMS_DESK",
      delayHours: 48,
      correlationId: envelope.correlationId,
      causationId: envelope.eventId,
    });
  }
}

export async function handleShipmentMilestoneException(
  envelope: DomainEventEnvelope<ShipmentMilestoneRecordedPayload>,
): Promise<void> {
  const payload = envelope.payload;
  if (!payload?.shipmentId) {
    return;
  }

  const classified = classifyMilestoneDisruption(payload);
  if (!classified) {
    return;
  }

  const signal = (payload.status || payload.eventCode || "DISRUPTION").trim();
  await openDisruptionExceptionWithProposal({
    shipmentId: payload.shipmentId,
    companyId: payload.companyId ?? null,
    category: classified.category,
    severity: classified.severity,
    title: `Milestone Disruption (${signal}) on ${payload.shipmentId}`,
    description:
      payload.reason ||
      `Carrier/tracking milestone reported ${signal}${payload.location ? ` at ${payload.location}` : ""}.`,
    rootCause: payload.reason || `Milestone event ${signal}`,
    assignedTeam:
      classified.category === "CUSTOMS_HOLD"
        ? "CUSTOMS_DESK"
        : "OPERATIONS_DESK",
    delayHours: classified.delayHours,
    poIdHint: payload.poId,
    correlationId: envelope.correlationId,
    causationId: envelope.eventId,
  });
}

export async function handleShipmentEtaSlippedException(
  envelope: DomainEventEnvelope<ShipmentEtaSlippedPayload>,
): Promise<void> {
  const payload = envelope.payload;
  if (!payload?.shipmentId) return;
  const slipHours =
    typeof payload.slipHours === "number" && Number.isFinite(payload.slipHours)
      ? payload.slipHours
      : 24;
  if (slipHours < 12) return;

  const isRoll =
    (payload.eventCode || "").toUpperCase() === "ROLL" ||
    (payload.eventCode || "").toUpperCase() === "RL";

  await openDisruptionExceptionWithProposal({
    shipmentId: payload.shipmentId,
    companyId: payload.companyId ?? null,
    category: isRoll ? "CARRIER_ROLL" : "WEATHER_DELAY",
    severity: slipHours >= 48 ? "CRITICAL" : "MAJOR",
    title: `ETA Slip Detected (+${slipHours}h) via ${payload.source || "CARRIER"}`,
    description:
      payload.reason ||
      `Carrier telemetry reported +${slipHours}h arrival slip${payload.location ? ` at ${payload.location}` : ""}.`,
    rootCause:
      payload.reason ||
      `Carrier ETA slip (+${slipHours}h) from ${payload.source || "webhook"}`,
    assignedTeam: "CARRIER_OPERATIONS",
    delayHours: Math.round(slipHours),
    poIdHint: payload.poId,
    correlationId: envelope.correlationId,
    causationId: envelope.eventId,
  });
}

/**
 * Registers Wave 3 Exception-to-Resolution outbox subscribers (idempotent).
 */
export function registerExceptionLoopSubscribers(): void {
  outboxBus.subscribe<CustomsStatusChangedPayload>(
    "customs.status.changed",
    EXCEPTION_LOOP_CUSTOMS_CONSUMER,
    handleCustomsStatusChangedException,
  );

  outboxBus.subscribe<ShipmentMilestoneRecordedPayload>(
    "shipment.milestone.recorded",
    EXCEPTION_LOOP_MILESTONE_CONSUMER,
    handleShipmentMilestoneException,
  );

  outboxBus.subscribe<ShipmentEtaSlippedPayload>(
    "shipment.eta_slipped",
    EXCEPTION_LOOP_ETA_SLIP_CONSUMER,
    handleShipmentEtaSlippedException,
  );
}
