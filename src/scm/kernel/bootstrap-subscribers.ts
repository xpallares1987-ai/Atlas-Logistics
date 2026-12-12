/**
 * @file bootstrap-subscribers.ts
 * @description Single idempotent bootstrap entrypoint that registers all SCM CQRS projectors,
 * control/automation subscribers, and the tenant-scoped wildcard SSE outbox bridge on startup.
 * @module @atlas/scm/kernel/bootstrap-subscribers
 * @see {@link docs/adr/0082-unified-operational-cohesion-event-backbone.md}
 */

import { registerOperationalSubscribers } from "../contexts/operational-core/operational-core.context.js";
import { registerShipment360Projectors } from "../contexts/operational-intelligence/shipment360.projector.js";
import { registerOperationalBffSubscribers } from "../contexts/operational-intelligence/operations-cockpit-bff.context.js";
import { registerSseOutboxBridge } from "./sse-outbox-bridge.js";
import { registerBookingConfirmedDraftSubscriber } from "../../services/lifecycle/booking-confirmed-draft.subscriber.js";
import { registerExceptionLoopSubscribers } from "../../services/lifecycle/exception-loop.subscribers.js";
import { registerPortalProjectionSubscriber } from "../../services/lifecycle/portal-projection.subscriber.js";
import { registerPodInvoicingSubscriber } from "../../services/lifecycle/pod-invoicing.subscriber.js";
import { registerApMatchingSubscriber } from "../../services/lifecycle/ap-matching.subscriber.js";
import { outboxBus } from "./outbox-bus.js";
import { logger } from "../../config/logger.js";

/**
 * Registers every operational outbox subscriber deterministically (idempotent).
 * Safe to invoke on server boot and in integration test setup.
 */
export function bootstrapOperationalSubscribers(): number {
  registerOperationalSubscribers();
  registerShipment360Projectors();
  registerOperationalBffSubscribers();
  registerBookingConfirmedDraftSubscriber();
  registerExceptionLoopSubscribers();
  registerPortalProjectionSubscriber();
  registerPodInvoicingSubscriber();
  registerApMatchingSubscriber();
  registerSseOutboxBridge();

  const count = outboxBus.getSubscriberCount();
  logger.info(
    { registeredSubscribersCount: count },
    "Operational outbox subscribers bootstrapped (ADR 0082)",
  );
  return count;
}
