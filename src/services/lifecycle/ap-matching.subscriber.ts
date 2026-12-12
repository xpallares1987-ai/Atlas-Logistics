/**
 * @file ap-matching.subscriber.ts
 * @description Idempotent TransactionalOutboxBus subscriber for ADR 0083 Phase 1A.
 * Listens for `ap.invoice.ingested` events and automatically executes safe-draft AP 3-way match
 * (`<= 2%` or `<= $25` -> `MATCHED_PENDING_APPROVAL`; over-tolerance -> `VARIANCE_DISPUTED`
 * + blocking exception + dispute draft).
 * @module @atlas/services/lifecycle/ap-matching-subscriber
 * @see {@link docs/adr/0083-procure-to-pay-financial-closure-and-execution-cohesion.md}
 */

import { eq } from "drizzle-orm";
import { db } from "../../db/index.js";
import { invoices } from "../../db/schema/finance.js";
import { outboxBus } from "../../scm/kernel/outbox-bus.js";
import type { DomainEventEnvelope } from "../../scm/kernel/primitives.js";
import {
  executeSafeDraftApThreeWayMatch,
  type ExecuteApThreeWayMatchResult,
} from "../accounting/three-way-match.service.js";
import { logger } from "../../config/logger.js";

export const AP_THREE_WAY_MATCH_CONSUMER = "ap-three-way-match-subscriber";

export interface ApInvoiceIngestedPayload {
  apInvoiceId?: string;
  extractionId?: string;
  shipmentId?: string;
  maxToleranceCents?: number;
  maxTolerancePercent?: number;
}

const ALREADY_RECONCILED_STATUSES = new Set([
  "MATCHED_PENDING_APPROVAL",
  "APPROVED_FOR_PAYMENT",
  "PAID",
]);

/**
 * Handles `ap.invoice.ingested` idempotently, skipping invoices already matched or paid.
 */
export async function handleApInvoiceIngested(
  event: DomainEventEnvelope<unknown>,
): Promise<ExecuteApThreeWayMatchResult | null> {
  const payload = (event.payload ?? {}) as ApInvoiceIngestedPayload;
  const apInvoiceId = payload.apInvoiceId || event.aggregateId;

  if (apInvoiceId) {
    const [existing] = await db
      .select({ id: invoices.id, matchStatus: invoices.matchStatus })
      .from(invoices)
      .where(eq(invoices.id, apInvoiceId))
      .limit(1);

    if (
      existing?.matchStatus &&
      ALREADY_RECONCILED_STATUSES.has(existing.matchStatus.toUpperCase())
    ) {
      logger.info(
        { apInvoiceId, matchStatus: existing.matchStatus },
        "ApMatchingSubscriber: AP invoice already reconciled, skipping replay",
      );
      return null;
    }
  }

  return executeSafeDraftApThreeWayMatch({
    apInvoiceId: payload.apInvoiceId,
    extractionId: payload.extractionId,
    shipmentId: payload.shipmentId,
    maxToleranceCents: payload.maxToleranceCents,
    maxTolerancePercent: payload.maxTolerancePercent,
    actor: event.actor,
  });
}

let isRegistered = false;

/**
 * Registers the ADR 0083 AP 3-way match outbox subscriber deterministically (idempotent).
 */
export function registerApMatchingSubscriber(): void {
  if (isRegistered) return;
  outboxBus.subscribe(
    "ap.invoice.ingested",
    AP_THREE_WAY_MATCH_CONSUMER,
    async (event) => {
      await handleApInvoiceIngested(event);
    },
  );
  isRegistered = true;
}
