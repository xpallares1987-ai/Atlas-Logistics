import { and, eq, desc, sql } from "drizzle-orm";
import { db } from "../../db/index.js";
import {
  scmOutboxMessages,
  scmInboxProcessedMessages,
  scmCommandIdempotency,
} from "../../db/schema/scm_foundation.js";
import { v4 as uuidv4 } from "uuid";
import {
  DomainEventEnvelope,
  DEFAULT_OPERATOR_ACTOR,
  SecurityActorContext,
} from "./primitives.js";
import { traceSpan } from "../../observability/tracer.js";

type DbTransaction = Parameters<Parameters<typeof db.transaction>[0]>[0];
export type DbOrTx = typeof db | DbTransaction;

export type DomainEventHandler<TPayload = unknown> = (
  event: DomainEventEnvelope<TPayload>,
) => Promise<void>;

interface RegisteredSubscriber {
  eventType: string;
  consumerName: string;
  handler: DomainEventHandler<unknown>;
}

const RETRY_AFTER_PREFIX = "[RETRY_AFTER:";

/**
 * Computes deterministic exponential backoff delay (in milliseconds).
 * Formula: delayMs = min(maxMs, baseMs * 2^(retryCount - 1))
 */
export function computeBackoffDelay(
  retryCount: number,
  baseMs: number,
  maxMs: number,
): number {
  if (retryCount <= 0 || baseMs <= 0) return 0;
  const factor = Math.pow(2, Math.min(retryCount - 1, 30));
  return Math.min(maxMs, Math.max(0, Math.floor(baseMs * factor)));
}

/**
 * Encodes next retry timestamp into the lastError string without DDL schema drift.
 */
export function encodeLastError(
  errorMessage: string,
  nextRetryAtMs: number,
): string {
  return `${RETRY_AFTER_PREFIX} ${nextRetryAtMs}] ${errorMessage}`;
}

/**
 * Parses next retry timestamp from lastError string if present.
 */
export function parseRetryAfter(
  lastError: string | null | undefined,
): number | null {
  if (!lastError || !lastError.startsWith(RETRY_AFTER_PREFIX)) {
    return null;
  }
  const endIdx = lastError.indexOf("]");
  if (endIdx === -1) return null;
  const tsStr = lastError.substring(RETRY_AFTER_PREFIX.length, endIdx).trim();
  const ts = Number(tsStr);
  return Number.isFinite(ts) ? ts : null;
}

export interface TransactionalOutboxBusOptions {
  maxRetries?: number;
  baseBackoffMs?: number;
  maxBackoffMs?: number;
}

export class TransactionalOutboxBus {
  private subscribers: RegisteredSubscriber[] = [];
  private enqueueListeners: Set<() => void> = new Set();
  private maxRetries: number;
  private baseBackoffMs: number;
  private maxBackoffMs: number;

  constructor(options?: TransactionalOutboxBusOptions) {
    this.maxRetries = options?.maxRetries ?? 3;
    this.baseBackoffMs = options?.baseBackoffMs ?? 0;
    this.maxBackoffMs = options?.maxBackoffMs ?? 60_000;
  }

  public setMaxRetries(retries: number): void {
    this.maxRetries = retries;
  }

  public clearSubscribers(): void {
    this.subscribers = [];
  }

  public getSubscriberCount(): number {
    return this.subscribers.length;
  }

  /**
   * Registers a non-blocking callback invoked whenever events are enqueued into the outbox.
   * Returns an unsubscribe function.
   */
  public registerEnqueueListener(listener: () => void): () => void {
    this.enqueueListeners.add(listener);
    return () => {
      this.enqueueListeners.delete(listener);
    };
  }

  private notifyEnqueueListeners(): void {
    for (const listener of this.enqueueListeners) {
      try {
        listener();
      } catch {
        // Listener notification must never abort a domain write
      }
    }
  }

  public subscribe<TPayload = unknown>(
    eventType: string,
    consumerName: string,
    handler: DomainEventHandler<TPayload>,
  ): void {
    const exists = this.subscribers.some(
      (s) => s.eventType === eventType && s.consumerName === consumerName,
    );
    if (!exists) {
      this.subscribers.push({
        eventType,
        consumerName,
        handler: (event) => handler(event as DomainEventEnvelope<TPayload>),
      });
    }
  }

  public async enqueueEvents(
    events: DomainEventEnvelope[],
    tx?: DbOrTx,
  ): Promise<void> {
    if (events.length === 0) return;

    const clientToUse = tx || db;
    for (const evt of events) {
      await clientToUse
        .insert(scmOutboxMessages)
        .values({
          eventId: evt.eventId,
          eventType: evt.eventType,
          schemaVersion: evt.schemaVersion,
          producerContext: evt.producerContext,
          aggregateType: evt.aggregateType,
          aggregateId: evt.aggregateId,
          aggregateVersion: evt.aggregateVersion,
          correlationId: evt.correlationId,
          causationId: evt.causationId,
          actorContextJson: JSON.stringify(evt.actor),
          payloadJson: JSON.stringify(evt.payload),
          status: "PENDING",
          retryCount: 0,
          occurredAt: new Date(evt.occurredAt),
        })
        .onConflictDoNothing();
    }

    this.notifyEnqueueListeners();
  }

  /**
   * Convinience method to publish a single domain event into the transactional outbox.
   */
  public async publish(
    event: {
      eventId?: string;
      eventType: string;
      schemaVersion?: number;
      producerContext?: string;
      aggregateType: string;
      aggregateId: string;
      aggregateVersion?: number;
      correlationId?: string;
      causationId?: string;
      actor?: SecurityActorContext;
      occurredAt?: string;
      payload: unknown;
    },
    tx?: DbOrTx,
  ): Promise<void> {
    const envelope: DomainEventEnvelope = {
      eventId: event.eventId || uuidv4(),
      eventType: event.eventType,
      schemaVersion: event.schemaVersion || 1,
      producerContext: event.producerContext || "GeneralKernel",
      aggregateType: event.aggregateType,
      aggregateId: event.aggregateId,
      aggregateVersion: event.aggregateVersion || 1,
      correlationId: event.correlationId || uuidv4(),
      causationId: event.causationId || uuidv4(),
      actor: event.actor || DEFAULT_OPERATOR_ACTOR,
      occurredAt: event.occurredAt || new Date().toISOString(),
      payload: event.payload,
    };

    await traceSpan(
      "outbox.publish",
      {
        "event.type": envelope.eventType,
        "aggregate.type": envelope.aggregateType,
        "aggregate.id": envelope.aggregateId,
        "event.id": envelope.eventId,
      },
      async () => {
        await this.enqueueEvents([envelope], tx);
      },
    );
  }

  /**
   * Relays all PENDING outbox messages to registered subscribers with
   * strict Consumer Inbox idempotency (each consumer processes a given eventId at most once).
   * Loops up to 8 passes so cascading domain events settle deterministically.
   *
   * Outbox lifecycle:
   * PENDING -> PROCESSING -> PROCESSED (on success)
   *                       -> PENDING (retry on failure if retryCount < maxRetries)
   *                       -> FAILED (Dead Letter Queue if retryCount >= maxRetries)
   */
  public async relayPendingEvents(): Promise<{
    relayedEventsCount: number;
    consumerDeliveriesCount: number;
    failedEventsCount: number;
  }> {
    return await traceSpan(
      "outbox.relay",
      {
        "outbox.operation": "relay_pending_events",
      },
      async (span) => {
        let relayedEventsCount = 0;
        let consumerDeliveriesCount = 0;
        let failedEventsCount = 0;
        const failedInThisInvocation = new Set<string>();

        for (let pass = 0; pass < 8; pass++) {
          const pendingRows = await db
            .select()
            .from(scmOutboxMessages)
            .where(eq(scmOutboxMessages.status, "PENDING"));

          const nowMs = Date.now();
          const eligibleRows = pendingRows.filter((r) => {
            if (failedInThisInvocation.has(r.eventId)) return false;
            const retryAfter = parseRetryAfter(r.lastError);
            if (retryAfter !== null && retryAfter > nowMs) return false;
            return true;
          });

          if (eligibleRows.length === 0) break;

          for (const row of eligibleRows) {
            // Atomic claim: only one worker/caller can transition PENDING -> PROCESSING
            const claimed = await db
              .update(scmOutboxMessages)
              .set({ status: "PROCESSING" })
              .where(
                and(
                  eq(scmOutboxMessages.eventId, row.eventId),
                  eq(scmOutboxMessages.status, "PENDING"),
                ),
              )
              .returning({ eventId: scmOutboxMessages.eventId });
            if (claimed.length === 0) {
              continue;
            }

            const envelope: DomainEventEnvelope = {
              eventId: row.eventId,
              eventType: row.eventType,
              schemaVersion: row.schemaVersion,
              producerContext: row.producerContext,
              aggregateType: row.aggregateType,
              aggregateId: row.aggregateId,
              aggregateVersion: row.aggregateVersion,
              correlationId: row.correlationId,
              causationId: row.causationId,
              actor: JSON.parse(row.actorContextJson),
              occurredAt: row.occurredAt.toISOString(),
              payload: JSON.parse(row.payloadJson),
            };

            const matchingSubscribers = this.subscribers.filter(
              (s) => s.eventType === row.eventType || s.eventType === "*",
            );

            try {
              for (const sub of matchingSubscribers) {
                const delivered = await this.deliverIdempotently(sub, envelope);
                if (delivered) {
                  consumerDeliveriesCount += 1;
                }
              }

              // Transition PROCESSING -> PROCESSED
              await db
                .update(scmOutboxMessages)
                .set({
                  status: "PROCESSED",
                  publishedAt: new Date(),
                })
                .where(eq(scmOutboxMessages.eventId, row.eventId));

              relayedEventsCount += 1;
            } catch (err: unknown) {
              failedInThisInvocation.add(row.eventId);
              const nextRetry = row.retryCount + 1;
              const isDeadLetter = nextRetry >= this.maxRetries;
              const rawError = err instanceof Error ? err.message : String(err);
              const backoffDelayMs =
                !isDeadLetter && this.baseBackoffMs > 0
                  ? computeBackoffDelay(
                      nextRetry,
                      this.baseBackoffMs,
                      this.maxBackoffMs,
                    )
                  : 0;
              const persistedError =
                backoffDelayMs > 0
                  ? encodeLastError(rawError, Date.now() + backoffDelayMs)
                  : rawError;

              await db
                .update(scmOutboxMessages)
                .set({
                  status: isDeadLetter ? "FAILED" : "PENDING",
                  retryCount: nextRetry,
                  lastError: persistedError,
                })
                .where(eq(scmOutboxMessages.eventId, row.eventId));

              if (isDeadLetter) {
                failedEventsCount += 1;
              }
            }
          }
        }

        span.setAttribute("outbox.relayed_events_count", relayedEventsCount);
        span.setAttribute(
          "outbox.consumer_deliveries_count",
          consumerDeliveriesCount,
        );
        span.setAttribute("outbox.failed_events_count", failedEventsCount);

        return {
          relayedEventsCount,
          consumerDeliveriesCount,
          failedEventsCount,
        };
      },
    );
  }

  /**
   * Returns aggregate counts of outbox messages grouped by status along with subscriber count.
   */
  public async getOutboxSummary(): Promise<{
    pending: number;
    processing: number;
    processed: number;
    failed: number;
    total: number;
    registeredSubscribersCount: number;
  }> {
    const rows = await db
      .select({
        status: scmOutboxMessages.status,
        count: sql<number>`count(*)`,
      })
      .from(scmOutboxMessages)
      .groupBy(scmOutboxMessages.status);

    let pending = 0;
    let processing = 0;
    let processed = 0;
    let failed = 0;

    for (const row of rows) {
      const count = Number(row.count) || 0;
      if (row.status === "PENDING") pending = count;
      else if (row.status === "PROCESSING") processing = count;
      else if (row.status === "PROCESSED") processed = count;
      else if (row.status === "FAILED") failed = count;
    }

    return {
      pending,
      processing,
      processed,
      failed,
      total: pending + processing + processed + failed,
      registeredSubscribersCount: this.subscribers.length,
    };
  }

  /**
   * Retrieves messages that have permanently failed processing and are held in the Dead Letter Queue (DLQ).
   */
  public async getDeadLetterQueue(options?: {
    limit?: number;
    offset?: number;
  }): Promise<
    Array<{
      eventId: string;
      eventType: string;
      producerContext: string;
      aggregateId: string;
      aggregateType: string;
      correlationId: string;
      retryCount: number;
      lastError: string | null;
      occurredAt: Date;
      payload: unknown;
    }>
  > {
    const baseQuery = db
      .select()
      .from(scmOutboxMessages)
      .where(eq(scmOutboxMessages.status, "FAILED"))
      .orderBy(desc(scmOutboxMessages.occurredAt));

    const limit =
      typeof options?.limit === "number" && options.limit > 0
        ? Math.min(options.limit, 200)
        : undefined;
    const offset =
      typeof options?.offset === "number" && options.offset >= 0
        ? options.offset
        : undefined;

    const rows =
      limit !== undefined && offset !== undefined
        ? await baseQuery.limit(limit).offset(offset)
        : limit !== undefined
          ? await baseQuery.limit(limit)
          : offset !== undefined
            ? await baseQuery.offset(offset)
            : await baseQuery;

    return rows.map((r) => {
      let parsedPayload: unknown = r.payloadJson;
      try {
        parsedPayload = JSON.parse(r.payloadJson);
      } catch {
        parsedPayload = { raw: r.payloadJson };
      }

      return {
        eventId: r.eventId,
        eventType: r.eventType,
        producerContext: r.producerContext,
        aggregateId: r.aggregateId,
        aggregateType: r.aggregateType,
        correlationId: r.correlationId,
        retryCount: r.retryCount,
        lastError: r.lastError,
        occurredAt: r.occurredAt,
        payload: parsedPayload,
      };
    });
  }

  /**
   * Replays a dead-lettered message from DLQ by resetting its status to PENDING and triggering relay.
   */
  public async replayDeadLetterMessage(eventId: string): Promise<boolean> {
    const existing = await db
      .select()
      .from(scmOutboxMessages)
      .where(eq(scmOutboxMessages.eventId, eventId))
      .limit(1);

    if (existing.length === 0 || existing[0].status !== "FAILED") {
      return false;
    }

    await db
      .update(scmOutboxMessages)
      .set({
        status: "PENDING",
        retryCount: 0,
        lastError: null,
      })
      .where(eq(scmOutboxMessages.eventId, eventId));

    await this.relayPendingEvents();
    return true;
  }

  /**
   * Public method to test or replay a specific DomainEventEnvelope against a subscriber
   * while enforcing the Consumer Inbox idempotency check.
   */
  public async deliverIdempotently(
    sub: RegisteredSubscriber,
    envelope: DomainEventEnvelope,
  ): Promise<boolean> {
    return await traceSpan(
      "outbox.deliver",
      {
        "consumer.name": sub.consumerName,
        "event.type": envelope.eventType,
        "event.id": envelope.eventId,
        "aggregate.id": envelope.aggregateId,
      },
      async (span) => {
        const inboxKey = `${sub.consumerName}:${envelope.eventId}`;

        const alreadyProcessed = await db
          .select({ id: scmInboxProcessedMessages.id })
          .from(scmInboxProcessedMessages)
          .where(eq(scmInboxProcessedMessages.id, inboxKey))
          .limit(1);

        if (alreadyProcessed.length > 0) {
          span.setAttribute("outbox.skipped_duplicate", true);
          return false; // Duplicate delivery skipped idempotently!
        }

        await sub.handler(envelope);

        await db
          .insert(scmInboxProcessedMessages)
          .values({
            id: inboxKey,
            consumerName: sub.consumerName,
            eventId: envelope.eventId,
            eventType: envelope.eventType,
            processedAt: new Date(),
          })
          .onConflictDoNothing();

        span.setAttribute("outbox.delivered", true);
        return true;
      },
    );
  }
}

export const outboxBus = new TransactionalOutboxBus();

/**
 * Executes an application command with idempotent guarantee.
 * If commandKey is provided and was already processed, returns the previous result without re-executing.
 */
export async function executeWithIdempotency<T>(
  commandKey: string | undefined,
  commandName: string,
  executor: (tx?: DbOrTx) => Promise<{ result: T; entityId?: string }>,
  tx?: DbOrTx,
): Promise<T> {
  if (!commandKey || !commandKey.trim()) {
    const res = await executor(tx);
    return res.result;
  }

  const dbClient = tx || db;

  const existing = await dbClient
    .select()
    .from(scmCommandIdempotency)
    .where(eq(scmCommandIdempotency.commandKey, commandKey))
    .limit(1);

  if (existing.length > 0) {
    return JSON.parse(existing[0].resultJson) as T;
  }

  const { result, entityId } = await executor(tx);

  await dbClient
    .insert(scmCommandIdempotency)
    .values({
      commandKey,
      commandName,
      entityId: entityId || null,
      resultJson: JSON.stringify(result),
      createdAt: new Date(),
    })
    .onConflictDoNothing();

  return result;
}
