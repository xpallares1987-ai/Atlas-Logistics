/**
 * @file demurrage-accrual.service.ts
 * @description ADR 0083 Phase 2B Demurrage & Detention (D&D) Safe-Draft Cost Accrual
 * and Dispute Outbox Publisher. Persists idempotent `costs` rows (`DEMURRAGE` / `DETENTION`,
 * `sourceType = "DEMURRAGE_ALERT"`) using integer-cents math and publishes `demurrage.accrued`
 * and `demurrage.dispute_opened` onto `outboxBus`.
 * Customer-facing projections MUST redact all rates and financial amounts (Zero-Leak).
 * @module @atlas/services/lifecycle/demurrage-accrual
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
// 1. CONTRACTS
// ============================================================================

export type DemurrageChargeCategory = "DEMURRAGE" | "DETENTION";

export interface RecordDemurrageAccrualInput {
  shipmentId: string;
  containerNumber: string;
  chargeType: DemurrageChargeCategory;
  accrualDate: string; // YYYY-MM-DD
  daysExceeded: number;
  dailyRate: number;
  amountCents?: number;
  currency?: string;
  sourceEntityId?: string;
  costId?: string;
  actor?: Partial<SecurityActorContext>;
}

export interface RecordDemurrageAccrualResult {
  costId: string;
  sourceEntityId: string;
  amountCents: number;
  currency: string;
  companyId: string | null;
  idempotent: boolean;
}

export interface EmitDemurrageDisputeOpenedInput {
  disputeId: string;
  invoiceId: string;
  shipmentId?: string | null;
  containerNumber?: string | null;
  fmcRuleClause: string;
  disputedAmountUsd: number;
  revisedPayableUsd: number;
  actor?: Partial<SecurityActorContext>;
}

// ============================================================================
// 2. IDEMPOTENT D&D SAFE-DRAFT ACCRUAL PERSISTENCE
// ============================================================================

/**
 * Idempotently records a safe-draft Demurrage or Detention accrual row in `costs`
 * keyed by `(shipmentId, sourceType = "DEMURRAGE_ALERT", sourceEntityId)` and emits
 * `demurrage.accrued` on `outboxBus` when newly persisted.
 */
export async function recordSafeDraftDemurrageAccrual(
  input: RecordDemurrageAccrualInput,
): Promise<RecordDemurrageAccrualResult> {
  const cleanContainer = input.containerNumber.trim().toUpperCase();
  const currency = (input.currency || "USD").trim().toUpperCase();
  const amountCents =
    typeof input.amountCents === "number"
      ? Math.max(0, Math.round(input.amountCents))
      : Math.max(0, toCents(input.dailyRate));

  const sourceEntityId =
    input.sourceEntityId ||
    `${cleanContainer}:${input.chargeType}:${input.accrualDate}`;

  const [existingCost] = await db
    .select()
    .from(costs)
    .where(
      and(
        eq(costs.shipmentId, input.shipmentId),
        eq(costs.sourceType, "DEMURRAGE_ALERT"),
        eq(costs.sourceEntityId, sourceEntityId),
      ),
    )
    .limit(1);

  const [shipmentRow] = await db
    .select({ id: shipments.id, companyId: shipments.companyId })
    .from(shipments)
    .where(eq(shipments.id, input.shipmentId))
    .limit(1);

  const companyId = shipmentRow?.companyId ?? null;

  if (existingCost) {
    return {
      costId: existingCost.id,
      sourceEntityId,
      amountCents: toCents(existingCost.amount),
      currency: existingCost.currency,
      companyId,
      idempotent: true,
    };
  }

  const costId = input.costId || `cost_dd_${crypto.randomUUID().slice(0, 12)}`;
  const now = new Date();
  const label = input.chargeType === "DEMURRAGE" ? "Demurrage" : "Detention";

  await db.insert(costs).values({
    id: costId,
    shipmentId: input.shipmentId,
    amount: fromCents(amountCents),
    currency,
    description: `[D&D ${label} Accrual] Container ${cleanContainer} on ${input.accrualDate} (Day ${input.daysExceeded} billable)`,
    costCategory: input.chargeType,
    sourceType: "DEMURRAGE_ALERT",
    sourceEntityId,
    reconciledApInvoiceId: null,
    createdAt: now,
  });

  const actor: SecurityActorContext = {
    ...DEFAULT_OPERATOR_ACTOR,
    ...input.actor,
    organizationId:
      input.actor?.organizationId ||
      companyId ||
      DEFAULT_OPERATOR_ACTOR.organizationId,
  };

  await outboxBus.publish({
    eventType: "demurrage.accrued",
    producerContext: "equipment-demurrage",
    aggregateType: "Shipment",
    aggregateId: input.shipmentId,
    correlationId: input.shipmentId,
    causationId: costId,
    actor,
    payload: {
      costId,
      shipmentId: input.shipmentId,
      companyId,
      containerNumber: cleanContainer,
      chargeType: input.chargeType,
      accrualDate: input.accrualDate,
      daysExceeded: input.daysExceeded,
      amountCents,
      currency,
      sourceType: "DEMURRAGE_ALERT",
      sourceEntityId,
      recordedAt: now.toISOString(),
    },
  });

  return {
    costId,
    sourceEntityId,
    amountCents,
    currency,
    companyId,
    idempotent: false,
  };
}

// ============================================================================
// 3. DEMURRAGE DISPUTE OUTBOX EVENT
// ============================================================================

/**
 * Emits `demurrage.dispute_opened` onto `outboxBus` when an FMC / port D&D dispute
 * is filed against a carrier demurrage invoice.
 */
export async function emitDemurrageDisputeOpened(
  input: EmitDemurrageDisputeOpenedInput,
): Promise<void> {
  let companyId: string | null = null;
  if (input.shipmentId) {
    const [shipmentRow] = await db
      .select({ companyId: shipments.companyId })
      .from(shipments)
      .where(eq(shipments.id, input.shipmentId))
      .limit(1);
    companyId = shipmentRow?.companyId ?? null;
  }

  const actor: SecurityActorContext = {
    ...DEFAULT_OPERATOR_ACTOR,
    ...input.actor,
    organizationId:
      input.actor?.organizationId ||
      companyId ||
      DEFAULT_OPERATOR_ACTOR.organizationId,
  };

  await outboxBus.publish({
    eventType: "demurrage.dispute_opened",
    producerContext: "demurrage-dispute",
    aggregateType: "DemurrageDispute",
    aggregateId: input.disputeId,
    correlationId: input.shipmentId || input.invoiceId,
    causationId: input.disputeId,
    actor,
    payload: {
      disputeId: input.disputeId,
      invoiceId: input.invoiceId,
      shipmentId: input.shipmentId ?? null,
      companyId,
      containerNumber: input.containerNumber ?? null,
      fmcRuleClause: input.fmcRuleClause,
      disputedAmountCents: toCents(input.disputedAmountUsd),
      revisedPayableCents: toCents(input.revisedPayableUsd),
      currency: "USD",
      openedAt: new Date().toISOString(),
    },
  });
}
