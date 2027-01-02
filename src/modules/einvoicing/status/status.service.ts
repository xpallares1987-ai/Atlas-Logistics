/**
 * @file status.service.ts
 * @description Append-only B2B e-invoice status & payment service (#291). Handles explicit transitions, out-of-order inbound message buffering, idempotent externalEventId ingestion, calendar-gated outbox reporting, and replacement invoice linking after REJECTED.
 * @module @atlas/modules/einvoicing/status/status-service
 * @see docs/superpowers/specs/2026-12-26-b2b-einvoicing-phase-4-status-design.md
 */
import crypto from "node:crypto";
import { and, asc, eq, isNull } from "drizzle-orm";
import { db } from "../../../db/index.js";
import {
  einvoicingDocuments,
  einvoicingOutbox,
  einvoicingProfiles,
  einvoicingStatusEvents,
  type EinvoicingStatusEventRow,
} from "../../../db/schema/einvoicing.js";
import { assertTenantAccess } from "../../../lib/tenancy/tenancy-context.js";
import { logger } from "../../../utils/logger.js";
import type { EntityKind } from "../applicability.js";
import type { EinvoicingChannelMode } from "../exemptions.js";
import {
  evaluateStatusReportingObligation,
  replayStatusEvents,
  validateStatusTransition,
  type EinvoicingLifecycleState,
  type EinvoicingStatusEventType,
  type EinvoicingStatusSource,
  type ReplayedInvoiceStatus,
} from "./state-machine.js";
import {
  buildStatusMessageXml,
  parseStatusMessageXml,
} from "./status-message.ubl.js";

// ==== 1. ERRORS & TYPES ====

export type StatusErrorCode =
  | "DOCUMENT_NOT_FOUND"
  | "INVALID_TRANSITION"
  | "INVALID_STATUS_MESSAGE"
  | "REPLACEMENT_NOT_ALLOWED";

export class EinvoicingStatusError extends Error {
  constructor(
    public readonly code: StatusErrorCode,
    message: string,
    public readonly statusCode: 400 | 404 | 409 | 422,
  ) {
    super(message);
    this.name = "EinvoicingStatusError";
  }
}

export interface StatusCaller {
  userId: string;
  companyId: string;
}

export interface RecordStatusInput {
  eventType: EinvoicingStatusEventType;
  effectiveDate: string;
  dueDate?: string | null;
  reason?: string | null;
  source?: EinvoicingStatusSource;
  externalEventId?: string | null;
  sequenceNo?: number | null;
}

export interface DocumentStatusView {
  documentId: string;
  uniqueInvoiceCode: string;
  direction: string;
  replacesInvoiceCode: string | null;
  replacementDocuments: Array<{ id: string; uniqueInvoiceCode: string }>;
  state: ReplayedInvoiceStatus;
  reporting: {
    statusReportingFrom: string | null;
    statusReportingRequired: boolean;
    applicabilityStatus: "DETERMINED" | "INCOMPLETE";
  };
  events: EinvoicingStatusEventRow[];
}

export interface IngestStatusInput {
  uniqueInvoiceCode?: string;
  eventType?: Exclude<EinvoicingStatusEventType, "ISSUED">;
  effectiveDate?: string;
  dueDate?: string | null;
  reason?: string | null;
  externalEventId?: string;
  sequenceNo?: number | null;
  xml?: string;
}

export interface IngestStatusResult {
  event: EinvoicingStatusEventRow;
  idempotentReplay: boolean;
  bufferedOutOfOrder: boolean;
  appliedBufferedCount: number;
  currentState: EinvoicingLifecycleState;
}

// ==== 2. SERIALIZATION & HELPERS ====

let statusQueue: Promise<void> = Promise.resolve();

async function runSerializedStatus<T>(fn: () => Promise<T>): Promise<T> {
  const prev = statusQueue;
  let release!: () => void;
  statusQueue = new Promise<void>((resolve) => {
    release = resolve;
  });
  await prev;
  try {
    return await fn();
  } finally {
    release();
  }
}

function isSqliteBusyError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const e = err as {
    code?: unknown;
    cause?: { code?: unknown };
    message?: unknown;
  };
  return (
    e.code === "SQLITE_BUSY" ||
    e.cause?.code === "SQLITE_BUSY" ||
    (typeof e.message === "string" && e.message.includes("SQLITE_BUSY"))
  );
}

async function withBusyRetry<T>(
  fn: () => Promise<T>,
  maxRetries = 5,
): Promise<T> {
  let attempt = 0;
  while (true) {
    try {
      return await fn();
    } catch (err) {
      attempt += 1;
      if (!isSqliteBusyError(err) || attempt > maxRetries) throw err;
      await new Promise((r) => setTimeout(r, 15 * attempt));
    }
  }
}

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

function mapEventToOutboxKind(
  eventType: EinvoicingStatusEventType,
): "STATUS_REPORT" | "PAYMENT_REPORT" | null {
  if (eventType === "PAID_IN_FULL") return "PAYMENT_REPORT";
  if (
    eventType === "ACCEPTED" ||
    eventType === "REJECTED" ||
    eventType === "DUE_DATE_SET"
  ) {
    return "STATUS_REPORT";
  }
  return null;
}

// ==== 3. PUBLIC API ====

/** Returns current derived state, reporting applicability, replacement links, and append-only event history. */
export async function getDocumentStatus(
  caller: StatusCaller,
  documentId: string,
  referenceDate: string = todayIso(),
): Promise<DocumentStatusView> {
  assertTenantAccess(caller.companyId);
  const [doc] = await db
    .select()
    .from(einvoicingDocuments)
    .where(
      and(
        eq(einvoicingDocuments.id, documentId),
        eq(einvoicingDocuments.companyId, caller.companyId),
        isNull(einvoicingDocuments.deletedAt),
      ),
    )
    .limit(1);

  if (!doc) {
    throw new EinvoicingStatusError(
      "DOCUMENT_NOT_FOUND",
      "E-invoicing document not found.",
      404,
    );
  }

  const events = await db
    .select()
    .from(einvoicingStatusEvents)
    .where(
      and(
        eq(einvoicingStatusEvents.companyId, caller.companyId),
        eq(einvoicingStatusEvents.documentId, doc.id),
      ),
    )
    .orderBy(
      asc(einvoicingStatusEvents.createdAt),
      asc(einvoicingStatusEvents.id),
    );

  const [profile] = await db
    .select()
    .from(einvoicingProfiles)
    .where(eq(einvoicingProfiles.companyId, caller.companyId))
    .limit(1);

  const replacements = await db
    .select({
      id: einvoicingDocuments.id,
      uniqueInvoiceCode: einvoicingDocuments.uniqueInvoiceCode,
    })
    .from(einvoicingDocuments)
    .where(
      and(
        eq(einvoicingDocuments.companyId, caller.companyId),
        eq(einvoicingDocuments.replacesInvoiceCode, doc.uniqueInvoiceCode),
        isNull(einvoicingDocuments.deletedAt),
      ),
    );

  const state = replayStatusEvents(
    events.map((e) => ({
      eventType: e.eventType as EinvoicingStatusEventType,
      effectiveDate: e.effectiveDate,
      dueDate: e.dueDate,
      reason: e.reason,
      source: e.source as EinvoicingStatusSource,
      sequenceNo: e.sequenceNo,
      applied: e.applied,
      createdAt: e.createdAt,
    })),
  );

  const reporting = evaluateStatusReportingObligation(
    {
      priorYearVatTurnoverEur: profile?.priorYearVatTurnoverEur ?? null,
      entityKind: (profile?.entityKind ?? null) as EntityKind | null,
    },
    referenceDate,
  );

  return {
    documentId: doc.id,
    uniqueInvoiceCode: doc.uniqueInvoiceCode,
    direction: doc.direction,
    replacesInvoiceCode: doc.replacesInvoiceCode,
    replacementDocuments: replacements,
    state,
    reporting,
    events,
  };
}

/**
 * Records an explicit status transition in the append-only event log and, when
 * legally required by the 2027/2028/2029 calendar and channel_mode is configured,
 * enqueues a STATUS_REPORT or PAYMENT_REPORT outbox entry.
 */
export async function recordStatusTransition(
  caller: StatusCaller,
  documentId: string,
  input: RecordStatusInput,
): Promise<{
  event: EinvoicingStatusEventRow;
  currentState: EinvoicingLifecycleState;
  outboxQueued: boolean;
  statusReportingRequired: boolean;
}> {
  assertTenantAccess(caller.companyId);
  return runSerializedStatus(() =>
    withBusyRetry(() =>
      db.transaction(async (tx) => {
        const [doc] = await tx
          .select()
          .from(einvoicingDocuments)
          .where(
            and(
              eq(einvoicingDocuments.id, documentId),
              eq(einvoicingDocuments.companyId, caller.companyId),
              isNull(einvoicingDocuments.deletedAt),
            ),
          )
          .limit(1);

        if (!doc) {
          throw new EinvoicingStatusError(
            "DOCUMENT_NOT_FOUND",
            "E-invoicing document not found.",
            404,
          );
        }

        const existingEvents = await tx
          .select()
          .from(einvoicingStatusEvents)
          .where(
            and(
              eq(einvoicingStatusEvents.companyId, caller.companyId),
              eq(einvoicingStatusEvents.documentId, doc.id),
            ),
          )
          .orderBy(
            asc(einvoicingStatusEvents.createdAt),
            asc(einvoicingStatusEvents.id),
          );

        const replayed = replayStatusEvents(
          existingEvents.map((e) => ({
            eventType: e.eventType as EinvoicingStatusEventType,
            effectiveDate: e.effectiveDate,
            dueDate: e.dueDate,
            reason: e.reason,
            source: e.source as EinvoicingStatusSource,
            sequenceNo: e.sequenceNo,
            applied: e.applied,
            createdAt: e.createdAt,
          })),
        );

        const check = validateStatusTransition(
          replayed.currentState,
          input.eventType,
          input.effectiveDate,
          { dueDate: input.dueDate, reason: input.reason },
        );
        if (!check.ok) {
          throw new EinvoicingStatusError(
            "INVALID_TRANSITION",
            check.message,
            check.code === "REJECTED_IS_TERMINAL" ||
              check.code === "ALREADY_PAID" ||
              check.code === "DUPLICATE_TRANSITION"
              ? 409
              : 422,
          );
        }

        const nowIso = new Date().toISOString();
        const source: EinvoicingStatusSource = input.source ?? "USER";
        const [event] = await tx
          .insert(einvoicingStatusEvents)
          .values({
            id: crypto.randomUUID(),
            companyId: caller.companyId,
            documentId: doc.id,
            uniqueInvoiceCode: doc.uniqueInvoiceCode,
            eventType: input.eventType,
            effectiveDate: input.effectiveDate,
            dueDate: input.dueDate ?? null,
            reason: input.reason?.trim() || null,
            source,
            actorUserId: source === "USER" ? caller.userId : null,
            externalEventId: input.externalEventId ?? null,
            sequenceNo: input.sequenceNo ?? null,
            applied: true,
            createdAt: nowIso,
          })
          .returning();

        const [profile] = await tx
          .select()
          .from(einvoicingProfiles)
          .where(eq(einvoicingProfiles.companyId, caller.companyId))
          .limit(1);

        const reporting = evaluateStatusReportingObligation(
          {
            priorYearVatTurnoverEur: profile?.priorYearVatTurnoverEur ?? null,
            entityKind: (profile?.entityKind ?? null) as EntityKind | null,
          },
          input.effectiveDate,
        );

        let outboxQueued = false;
        const messageKind = mapEventToOutboxKind(input.eventType);
        const channelMode = (profile?.channelMode ??
          null) as EinvoicingChannelMode | null;

        if (
          reporting.statusReportingRequired &&
          messageKind &&
          channelMode &&
          source !== "MESSAGE"
        ) {
          const channel =
            channelMode === "PRIVATE_PLATFORM" ? "PRIVATE_PLATFORM" : "SPFE";
          const statusXml = buildStatusMessageXml({
            uniqueInvoiceCode: doc.uniqueInvoiceCode,
            eventType: input.eventType as Exclude<
              EinvoicingStatusEventType,
              "ISSUED"
            >,
            effectiveDate: input.effectiveDate,
            dueDate: input.dueDate ?? null,
            reason: input.reason?.trim() || null,
            externalEventId: event!.id,
            sequenceNo: input.sequenceNo ?? null,
          });
          const inserted = await tx
            .insert(einvoicingOutbox)
            .values({
              id: crypto.randomUUID(),
              companyId: caller.companyId,
              documentId: doc.id,
              uniqueInvoiceCode: doc.uniqueInvoiceCode,
              messageKind,
              channel,
              status: "PENDING",
              attempts: 0,
              maxAttempts: 8,
              nextAttemptAt: nowIso,
              externalMessageId: null,
              ackPayload: {
                statusEventId: event!.id,
                eventType: input.eventType,
                effectiveDate: input.effectiveDate,
                dueDate: input.dueDate ?? null,
                reason: input.reason?.trim() || null,
                statusXmlByteLength: Buffer.byteLength(statusXml, "utf8"),
              },
              lastError: null,
              createdAt: nowIso,
              updatedAt: nowIso,
            })
            .onConflictDoNothing({
              target: [
                einvoicingOutbox.companyId,
                einvoicingOutbox.uniqueInvoiceCode,
                einvoicingOutbox.messageKind,
              ],
            })
            .returning({ id: einvoicingOutbox.id });
          outboxQueued = inserted.length > 0;
        }

        logger.info(
          {
            event: "einvoicing.status.recorded",
            companyId: caller.companyId,
            documentId: doc.id,
            uniqueInvoiceCode: doc.uniqueInvoiceCode,
            eventType: input.eventType,
            source,
            nextState: check.nextState,
            outboxQueued,
          },
          "Recorded append-only e-invoice status event",
        );

        return {
          event: event!,
          currentState: check.nextState,
          outboxQueued,
          statusReportingRequired: reporting.statusReportingRequired,
        };
      }),
    ),
  );
}

/**
 * Ingests an inbound status message (structured or raw UBL Annex II XML).
 * Idempotent by (companyId, externalEventId). If sequenceNo arrives out of order
 * (ahead of expected next sequence), stores with applied=false and promotes
 * consecutive buffered events automatically once the predecessor arrives.
 */
export async function ingestInboundStatusMessage(
  caller: StatusCaller,
  input: IngestStatusInput,
): Promise<IngestStatusResult> {
  assertTenantAccess(caller.companyId);

  let payload: {
    uniqueInvoiceCode: string;
    eventType: Exclude<EinvoicingStatusEventType, "ISSUED">;
    effectiveDate: string;
    dueDate: string | null;
    reason: string | null;
    externalEventId: string;
    sequenceNo: number | null;
  };

  if (input.xml !== undefined) {
    const parsed = parseStatusMessageXml(input.xml);
    if (!parsed.ok) {
      throw new EinvoicingStatusError(
        "INVALID_STATUS_MESSAGE",
        parsed.error,
        422,
      );
    }
    payload = {
      uniqueInvoiceCode: parsed.message.uniqueInvoiceCode,
      eventType: parsed.message.eventType,
      effectiveDate: parsed.message.effectiveDate,
      dueDate: parsed.message.dueDate ?? null,
      reason: parsed.message.reason ?? null,
      externalEventId: parsed.message.externalEventId,
      sequenceNo: parsed.message.sequenceNo ?? null,
    };
  } else {
    if (
      !input.uniqueInvoiceCode ||
      !input.eventType ||
      !input.effectiveDate ||
      !input.externalEventId
    ) {
      throw new EinvoicingStatusError(
        "INVALID_STATUS_MESSAGE",
        "Structured status ingest requires uniqueInvoiceCode, eventType, effectiveDate, and externalEventId.",
        400,
      );
    }
    payload = {
      uniqueInvoiceCode: input.uniqueInvoiceCode,
      eventType: input.eventType,
      effectiveDate: input.effectiveDate,
      dueDate: input.dueDate ?? null,
      reason: input.reason ?? null,
      externalEventId: input.externalEventId,
      sequenceNo: input.sequenceNo ?? null,
    };
  }

  return runSerializedStatus(() =>
    withBusyRetry(() =>
      db.transaction(async (tx) => {
        const [existing] = await tx
          .select()
          .from(einvoicingStatusEvents)
          .where(
            and(
              eq(einvoicingStatusEvents.companyId, caller.companyId),
              eq(
                einvoicingStatusEvents.externalEventId,
                payload.externalEventId,
              ),
            ),
          )
          .limit(1);

        if (existing) {
          const allEvents = await tx
            .select()
            .from(einvoicingStatusEvents)
            .where(
              and(
                eq(einvoicingStatusEvents.companyId, caller.companyId),
                eq(einvoicingStatusEvents.documentId, existing.documentId),
              ),
            );
          const replayed = replayStatusEvents(
            allEvents.map((e) => ({
              eventType: e.eventType as EinvoicingStatusEventType,
              effectiveDate: e.effectiveDate,
              dueDate: e.dueDate,
              reason: e.reason,
              source: e.source as EinvoicingStatusSource,
              sequenceNo: e.sequenceNo,
              applied: e.applied,
              createdAt: e.createdAt,
            })),
          );
          return {
            event: existing,
            idempotentReplay: true,
            bufferedOutOfOrder: !existing.applied,
            appliedBufferedCount: 0,
            currentState: replayed.currentState,
          };
        }

        const [doc] = await tx
          .select()
          .from(einvoicingDocuments)
          .where(
            and(
              eq(einvoicingDocuments.companyId, caller.companyId),
              eq(
                einvoicingDocuments.uniqueInvoiceCode,
                payload.uniqueInvoiceCode,
              ),
              isNull(einvoicingDocuments.deletedAt),
            ),
          )
          .limit(1);

        if (!doc) {
          throw new EinvoicingStatusError(
            "DOCUMENT_NOT_FOUND",
            `Document '${payload.uniqueInvoiceCode}' not found for this company.`,
            404,
          );
        }

        const existingEvents = await tx
          .select()
          .from(einvoicingStatusEvents)
          .where(
            and(
              eq(einvoicingStatusEvents.companyId, caller.companyId),
              eq(einvoicingStatusEvents.documentId, doc.id),
            ),
          )
          .orderBy(
            asc(einvoicingStatusEvents.createdAt),
            asc(einvoicingStatusEvents.id),
          );

        const replayedBefore = replayStatusEvents(
          existingEvents.map((e) => ({
            eventType: e.eventType as EinvoicingStatusEventType,
            effectiveDate: e.effectiveDate,
            dueDate: e.dueDate,
            reason: e.reason,
            source: e.source as EinvoicingStatusSource,
            sequenceNo: e.sequenceNo,
            applied: e.applied,
            createdAt: e.createdAt,
          })),
        );

        const expectedNextSeq = replayedBefore.lastAppliedSequenceNo + 1;
        const isOutOfOrder =
          payload.sequenceNo !== null && payload.sequenceNo > expectedNextSeq;

        if (!isOutOfOrder) {
          const check = validateStatusTransition(
            replayedBefore.currentState,
            payload.eventType,
            payload.effectiveDate,
            { dueDate: payload.dueDate, reason: payload.reason },
          );
          if (!check.ok) {
            throw new EinvoicingStatusError(
              "INVALID_TRANSITION",
              check.message,
              check.code === "REJECTED_IS_TERMINAL" ||
                check.code === "ALREADY_PAID" ||
                check.code === "DUPLICATE_TRANSITION"
                ? 409
                : 422,
            );
          }
        }

        const nowIso = new Date().toISOString();
        const [inserted] = await tx
          .insert(einvoicingStatusEvents)
          .values({
            id: crypto.randomUUID(),
            companyId: caller.companyId,
            documentId: doc.id,
            uniqueInvoiceCode: doc.uniqueInvoiceCode,
            eventType: payload.eventType,
            effectiveDate: payload.effectiveDate,
            dueDate: payload.dueDate,
            reason: payload.reason?.trim() || null,
            source: "MESSAGE",
            actorUserId: null,
            externalEventId: payload.externalEventId,
            sequenceNo: payload.sequenceNo,
            applied: !isOutOfOrder,
            createdAt: nowIso,
          })
          .returning();

        let appliedBufferedCount = 0;
        let currentState = replayedBefore.currentState;
        if (!isOutOfOrder) {
          const postFirst = replayStatusEvents([
            ...existingEvents.map((e) => ({
              eventType: e.eventType as EinvoicingStatusEventType,
              effectiveDate: e.effectiveDate,
              dueDate: e.dueDate,
              reason: e.reason,
              source: e.source as EinvoicingStatusSource,
              sequenceNo: e.sequenceNo,
              applied: e.applied,
              createdAt: e.createdAt,
            })),
            {
              eventType: inserted!.eventType as EinvoicingStatusEventType,
              effectiveDate: inserted!.effectiveDate,
              dueDate: inserted!.dueDate,
              reason: inserted!.reason,
              source: "MESSAGE",
              sequenceNo: inserted!.sequenceNo,
              applied: true,
              createdAt: inserted!.createdAt,
            },
          ]);
          currentState = postFirst.currentState;
          let nextSeq = postFirst.lastAppliedSequenceNo + 1;

          // Promote consecutive buffered out-of-order events once predecessors arrive.
          const buffered = existingEvents
            .filter((e) => !e.applied && e.sequenceNo !== null)
            .sort((a, b) => (a.sequenceNo ?? 0) - (b.sequenceNo ?? 0));

          for (const candidate of buffered) {
            if (candidate.sequenceNo !== nextSeq) break;
            const check = validateStatusTransition(
              currentState,
              candidate.eventType as EinvoicingStatusEventType,
              candidate.effectiveDate,
              { dueDate: candidate.dueDate, reason: candidate.reason },
            );
            if (!check.ok) break;

            await tx
              .update(einvoicingStatusEvents)
              .set({ applied: true })
              .where(eq(einvoicingStatusEvents.id, candidate.id));
            currentState = check.nextState;
            nextSeq += 1;
            appliedBufferedCount += 1;
          }
        }

        return {
          event: inserted!,
          idempotentReplay: false,
          bufferedOutOfOrder: isOutOfOrder,
          appliedBufferedCount,
          currentState,
        };
      }),
    ),
  );
}

/**
 * Links a new replacement invoice to a REJECTED original invoice without ever
 * mutating the rejected original document or its append-only events.
 */
export async function createReplacementInvoiceLink(
  caller: StatusCaller,
  rejectedDocumentId: string,
  replacementDocumentId: string,
) {
  assertTenantAccess(caller.companyId);
  const status = await getDocumentStatus(caller, rejectedDocumentId);
  if (status.state.currentState !== "REJECTED") {
    throw new EinvoicingStatusError(
      "REPLACEMENT_NOT_ALLOWED",
      "Only REJECTED invoices can be linked to a replacement invoice.",
      409,
    );
  }

  const [replacement] = await db
    .select()
    .from(einvoicingDocuments)
    .where(
      and(
        eq(einvoicingDocuments.id, replacementDocumentId),
        eq(einvoicingDocuments.companyId, caller.companyId),
        isNull(einvoicingDocuments.deletedAt),
      ),
    )
    .limit(1);

  if (!replacement) {
    throw new EinvoicingStatusError(
      "DOCUMENT_NOT_FOUND",
      "Replacement invoice document not found.",
      404,
    );
  }
  if (replacement.uniqueInvoiceCode === status.uniqueInvoiceCode) {
    throw new EinvoicingStatusError(
      "REPLACEMENT_NOT_ALLOWED",
      "Replacement invoice must have a new unique invoice code.",
      422,
    );
  }

  const [updated] = await db
    .update(einvoicingDocuments)
    .set({ replacesInvoiceCode: status.uniqueInvoiceCode })
    .where(
      and(
        eq(einvoicingDocuments.id, replacement.id),
        eq(einvoicingDocuments.companyId, caller.companyId),
      ),
    )
    .returning();

  return updated!;
}
