/**
 * @file camt053-ar-reconciliation.ts
 * @description ADR 0082 Wave 4 Tier-4 ISO 20022 `camt.053` bank statement reconciliation helper.
 * Matches incoming bank credit references against open Issued AR invoices (`invoices.invoiceNumber`),
 * atomically transitions `status -> "Paid"` + records a `payments` row, and emits `invoice.settled`
 * on `outboxBus`.
 * @module @atlas/services/lifecycle/camt053-ar-reconciliation
 * @see {@link docs/adr/0082-unified-operational-cohesion-event-backbone.md}
 */

import crypto from "node:crypto";
import { and, eq } from "drizzle-orm";
import { db } from "../../db/index.js";
import { invoices, payments } from "../../db/schema/finance.js";
import { outboxBus } from "../../scm/kernel/outbox-bus.js";
import { DEFAULT_OPERATOR_ACTOR } from "../../scm/kernel/primitives.js";
import { fromCents } from "../../lib/money.js";

const SETTLABLE_AR_STATUSES = new Set(["ISSUED", "PENDING", "OVERDUE"]);

export interface Camt053ArMatchInput {
  candidateRef: string;
  entryId: string;
  entryAmount: number;
  statementId: string;
  endToEndId?: string | null;
}

export interface Camt053ArMatchResult {
  matched: boolean;
  invoiceId?: string;
}

/**
 * Attempts Tier-4 reconciliation of a `camt.053` bank statement reference against open
 * Issued/Pending/Overdue AR invoices (`invoices.invoiceNumber`). Never settles `Draft`
 * or already `Paid` invoices.
 */
export async function reconcileCamt053ArInvoice(
  input: Camt053ArMatchInput,
): Promise<Camt053ArMatchResult> {
  const candidates = Array.from(
    new Set(
      [
        input.candidateRef.trim(),
        ...(input.candidateRef.match(/\bINV-[A-Za-z0-9_-]+\b/g) ?? []),
      ].filter((token) => token.length > 0),
    ),
  );

  let matchedArInvoice: typeof invoices.$inferSelect | undefined;
  for (const invRef of candidates) {
    const [found] = await db
      .select()
      .from(invoices)
      .where(and(eq(invoices.invoiceNumber, invRef), eq(invoices.type, "AR")))
      .limit(1);
    if (found) {
      matchedArInvoice = found;
      break;
    }
  }

  if (!matchedArInvoice) {
    return { matched: false };
  }

  const currentUpper = (matchedArInvoice.status || "").trim().toUpperCase();
  if (!SETTLABLE_AR_STATUSES.has(currentUpper)) {
    return { matched: false };
  }

  const settledAt = new Date();
  await db.transaction(async (tx) => {
    await tx
      .update(invoices)
      .set({
        status: "Paid",
        paidDate: settledAt,
        updatedAt: settledAt,
      })
      .where(eq(invoices.id, matchedArInvoice.id));

    await tx.insert(payments).values({
      id: `pay_camt_${crypto.randomUUID().slice(0, 12)}`,
      invoiceId: matchedArInvoice.id,
      amount:
        input.entryAmount > 0
          ? input.entryAmount
          : fromCents(matchedArInvoice.amountCents),
      paymentDate: settledAt,
      reference:
        input.endToEndId || input.statementId || matchedArInvoice.invoiceNumber,
      createdAt: settledAt,
      updatedAt: settledAt,
    });
  });

  await outboxBus.publish({
    eventType: "invoice.settled",
    producerContext: "swift-iso20022",
    aggregateType: "Invoice",
    aggregateId: matchedArInvoice.id,
    correlationId:
      matchedArInvoice.shipmentId || matchedArInvoice.invoiceNumber,
    causationId: input.entryId,
    actor: {
      ...DEFAULT_OPERATOR_ACTOR,
      organizationId: matchedArInvoice.companyId,
    },
    payload: {
      invoiceId: matchedArInvoice.id,
      invoiceNumber: matchedArInvoice.invoiceNumber,
      shipmentId: matchedArInvoice.shipmentId,
      companyId: matchedArInvoice.companyId,
      type: matchedArInvoice.type,
      status: "Paid",
      amountCents: matchedArInvoice.amountCents,
      currency: matchedArInvoice.currency,
      paidDate: settledAt.toISOString(),
      source: "camt053-reconciliation",
      statementId: input.statementId,
      endToEndId: input.endToEndId ?? null,
    },
  });

  return { matched: true, invoiceId: matchedArInvoice.id };
}
