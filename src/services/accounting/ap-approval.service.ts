/**
 * @file ap-approval.service.ts
 * @description ADR 0083 Phase 2A Role-Gated AP Approval Orchestrator.
 * Transitions matched AP vendor invoices from `MATCHED_PENDING_APPROVAL` to
 * `APPROVED_FOR_PAYMENT`, reconciles open shipment cost accruals (`costs.reconciledApInvoiceId`),
 * enqueues General Ledger ERP synchronization (GL `600000` / Suplidos `475000`),
 * and publishes `ap.invoice.approved` on `outboxBus`.
 * @module @atlas/services/accounting/ap-approval
 * @see {@link docs/adr/0083-procure-to-pay-financial-closure-and-execution-cohesion.md}
 */

import { and, eq, isNull, ne, or } from "drizzle-orm";
import { db } from "../../db/index.js";
import { users } from "../../db/schema/core.js";
import { costs, invoices } from "../../db/schema/finance.js";
import { CONSOLIDATION_PRORATE_SOURCE } from "../../scm/engines/shipment-file.vocabulary.js";
import { GlSyncService } from "./gl-sync.service.js";
import { outboxBus } from "../../scm/kernel/outbox-bus.js";
import {
  DEFAULT_OPERATOR_ACTOR,
  type SecurityActorContext,
} from "../../scm/kernel/primitives.js";

// ============================================================================
// 1. ERROR & RESULT CONTRACTS
// ============================================================================

export class ApApprovalError extends Error {
  public readonly statusCode: number;
  public readonly code: string;

  constructor(message: string, statusCode: number, code: string) {
    super(message);
    this.name = "ApApprovalError";
    this.statusCode = statusCode;
    this.code = code;
  }
}

export interface ApproveApInvoiceInput {
  invoiceId: string;
  actor?: Partial<SecurityActorContext>;
}

export interface ApproveApInvoiceResult {
  invoice: typeof invoices.$inferSelect;
  idempotent: boolean;
  reconciledCostIds: string[];
  glSyncJobId: string | null;
}

// ============================================================================
// 2. AP APPROVAL ORCHESTRATION
// ============================================================================

/**
 * Approves a 3-way matched AP vendor invoice for payment disbursement.
 *
 * Guardrails:
 * - Only `type === "AP"` invoices are eligible (`409 AP_TYPE_REQUIRED`).
 * - Idempotent when already `APPROVED_FOR_PAYMENT`.
 * - Hard-blocks `VARIANCE_DISPUTED`, `UNMATCHED`, `PAID`, or null match states (`409`).
 * - Atomically stamps `matchStatus = "APPROVED_FOR_PAYMENT"`, `status = "Issued"`,
 *   `approvedByUserId`, `approvedAt`, and links open shipment `costs.reconciledApInvoiceId`.
 * - Enqueues GL `600000`/`475000` synchronization and emits `ap.invoice.approved`.
 */
export async function approveApInvoice(
  input: ApproveApInvoiceInput,
): Promise<ApproveApInvoiceResult> {
  const [existing] = await db
    .select()
    .from(invoices)
    .where(eq(invoices.id, input.invoiceId))
    .limit(1);

  if (!existing) {
    throw new ApApprovalError(
      `Invoice '${input.invoiceId}' not found`,
      404,
      "INVOICE_NOT_FOUND",
    );
  }

  if ((existing.type || "").toUpperCase() !== "AP") {
    throw new ApApprovalError(
      `Invoice '${existing.invoiceNumber}' is type '${existing.type}'; only AP invoices can be approved via approve-ap`,
      409,
      "AP_TYPE_REQUIRED",
    );
  }

  const currentMatch = (existing.matchStatus || "").toUpperCase();

  if (currentMatch === "APPROVED_FOR_PAYMENT") {
    const existingLinkedCosts = existing.shipmentId
      ? await db
          .select({ id: costs.id })
          .from(costs)
          .where(eq(costs.reconciledApInvoiceId, existing.id))
      : [];

    return {
      invoice: existing,
      idempotent: true,
      reconciledCostIds: existingLinkedCosts.map((c) => c.id),
      glSyncJobId: null,
    };
  }

  if (currentMatch === "PAID") {
    throw new ApApprovalError(
      `AP invoice '${existing.invoiceNumber}' is already PAID and cannot be re-approved`,
      409,
      "AP_ALREADY_PAID",
    );
  }

  if (currentMatch === "VARIANCE_DISPUTED") {
    throw new ApApprovalError(
      `AP invoice '${existing.invoiceNumber}' is VARIANCE_DISPUTED and blocked from approval until the carrier dispute is resolved`,
      409,
      "AP_VARIANCE_DISPUTED",
    );
  }

  if (currentMatch !== "MATCHED_PENDING_APPROVAL") {
    throw new ApApprovalError(
      `AP invoice '${existing.invoiceNumber}' has matchStatus '${existing.matchStatus ?? "UNMATCHED"}'; must be MATCHED_PENDING_APPROVAL before approval`,
      409,
      "AP_NOT_MATCHED",
    );
  }

  const now = new Date();
  const requestedUserId = input.actor?.userId || DEFAULT_OPERATOR_ACTOR.userId;
  const [userRow] = await db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.id, requestedUserId))
    .limit(1);
  const approvedByUserId = userRow?.id ?? null;
  const reconciledCostIds: string[] = [];

  await db.transaction(async (tx) => {
    await tx
      .update(invoices)
      .set({
        matchStatus: "APPROVED_FOR_PAYMENT",
        status: "Issued",
        approvedByUserId,
        approvedAt: now,
        updatedAt: now,
      })
      .where(eq(invoices.id, existing.id));

    if (existing.shipmentId) {
      const openCosts = await tx
        .select({ id: costs.id })
        .from(costs)
        .where(
          and(
            eq(costs.shipmentId, existing.shipmentId),
            isNull(costs.reconciledApInvoiceId),
            // A consolidation share is not this vendor's bill (ADR 0092 D7):
            // the carrier bills the master. NULL sources stay in.
            or(
              isNull(costs.sourceType),
              ne(costs.sourceType, CONSOLIDATION_PRORATE_SOURCE),
            ),
          ),
        );

      for (const cost of openCosts) {
        await tx
          .update(costs)
          .set({ reconciledApInvoiceId: existing.id })
          .where(eq(costs.id, cost.id));
        reconciledCostIds.push(cost.id);
      }
    }
  });

  const glSync = await GlSyncService.enqueueInvoiceGlSync({
    invoiceId: existing.id,
  });

  const [updated] = await db
    .select()
    .from(invoices)
    .where(eq(invoices.id, existing.id))
    .limit(1);

  const actor: SecurityActorContext = {
    ...DEFAULT_OPERATOR_ACTOR,
    ...input.actor,
    userId: requestedUserId,
    organizationId: input.actor?.organizationId || existing.companyId,
  };

  await outboxBus.publish({
    eventType: "ap.invoice.approved",
    producerContext: "financial-invoicing",
    aggregateType: "Invoice",
    aggregateId: existing.id,
    correlationId: existing.shipmentId || existing.invoiceNumber,
    causationId: `ap_approve_${existing.id}`,
    actor,
    payload: {
      invoiceId: existing.id,
      invoiceNumber: existing.invoiceNumber,
      shipmentId: existing.shipmentId,
      companyId: existing.companyId,
      type: existing.type,
      status: "Issued",
      matchStatus: "APPROVED_FOR_PAYMENT",
      amountCents: existing.amountCents,
      expectedAccrualCents: existing.expectedAccrualCents,
      varianceCents: existing.varianceCents,
      currency: existing.currency,
      approvedByUserId,
      approvedAt: now.toISOString(),
      reconciledCostIds,
      glSyncJobId: glSync.syncJobId,
    },
  });

  return {
    invoice: updated ?? {
      ...existing,
      matchStatus: "APPROVED_FOR_PAYMENT",
      status: "Issued",
      approvedByUserId,
      approvedAt: now,
      updatedAt: now,
    },
    idempotent: false,
    reconciledCostIds,
    glSyncJobId: glSync.syncJobId,
  };
}
