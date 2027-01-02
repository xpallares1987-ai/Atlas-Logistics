/**
 * @file issuance-outbox.service.ts
 * @description Transactional idempotent outbox for B2B e-invoice issuance and simultaneous SPFE faithful copy, with exponential backoff worker, tenant scoping, secret-free observability, and reconciliation.
 * @module @atlas/modules/einvoicing/channel/issuance-outbox
 * @see docs/superpowers/specs/2026-12-26-b2b-einvoicing-phase-3-issuance-design.md
 */
import crypto from "node:crypto";
import { and, desc, eq, isNull, lte, sql } from "drizzle-orm";
import { db } from "../../../db/index.js";
import {
  einvoicingDocuments,
  einvoicingOutbox,
  einvoicingProfiles,
  type EinvoicingOutboxRow,
} from "../../../db/schema/einvoicing.js";
import { assertTenantAccess } from "../../../lib/tenancy/tenancy-context.js";
import { logger } from "../../../utils/logger.js";
import type { EinvoicingChannelMode } from "../exemptions.js";
import {
  computeSha256Hex,
  createS3EinvoicingObjectStore,
  type EinvoicingObjectStore,
} from "../formats/document-archive.service.js";
import {
  sanitizeChannelText,
  type EinvoicingChannel,
  type EinvoicingChannelPort,
  type EinvoicingMessageKind,
  type EinvoicingOutboxStatus,
} from "./channel-port.js";
import {
  createEnvTenantCredentialsResolver,
  summarizeCredentialsForLog,
  type TenantCredentialsResolver,
} from "./tenant-credentials.port.js";

// ==== 1. ERRORS & TYPES ====

export type OutboxErrorCode =
  | "DOCUMENT_NOT_FOUND"
  | "DOCUMENT_NOT_OUTBOUND"
  | "DOCUMENT_INVALID"
  | "CHANNEL_NOT_CONFIGURED";

export class EinvoicingOutboxError extends Error {
  constructor(
    public readonly code: OutboxErrorCode,
    message: string,
    public readonly statusCode: 404 | 409 | 422,
  ) {
    super(message);
    this.name = "EinvoicingOutboxError";
  }
}

export interface OutboxCaller {
  userId: string;
  companyId: string;
}

export interface EnqueueIssuanceResult {
  documentId: string;
  uniqueInvoiceCode: string;
  documentSha256: string;
  channelMode: EinvoicingChannelMode;
  faithfulCopyRequired: boolean;
  idempotentReplay: boolean;
  entries: EinvoicingOutboxRow[];
}

export interface OutboxPlanTarget {
  messageKind: "ISSUE" | "FAITHFUL_COPY";
  channel: EinvoicingChannel;
}

export interface ProcessOutboxBatchOptions {
  adapter: EinvoicingChannelPort;
  store?: EinvoicingObjectStore;
  credentialsResolver?: TenantCredentialsResolver;
  limit?: number;
  now?: Date;
  baseBackoffMs?: number;
  maxBackoffMs?: number;
  /** Deterministic RNG hook in [0, 1) for unit tests. */
  random?: () => number;
}

export interface ProcessOutboxBatchResult {
  claimed: number;
  acked: number;
  rejected: number;
  retried: number;
  failedPermanent: number;
  outcomes: Array<{
    outboxId: string;
    uniqueInvoiceCode: string;
    messageKind: string;
    channel: string;
    status: EinvoicingOutboxStatus;
    attempts: number;
    durationMs: number;
  }>;
}

export interface ListOutboxFilter {
  status?: EinvoicingOutboxStatus;
  channel?: EinvoicingChannel;
  messageKind?: EinvoicingMessageKind;
  limit?: number;
  offset?: number;
}

// ==== 2. PURE PLANNING & BACKOFF HELPERS ====

/** Maps tenant channelMode to simultaneous issuance targets (original + faithful copy when not using SPFE). */
export function planIssuanceTargets(
  channelMode: EinvoicingChannelMode,
): OutboxPlanTarget[] {
  if (channelMode === "SPFE") {
    return [{ messageKind: "ISSUE", channel: "SPFE" }];
  }
  return [
    { messageKind: "ISSUE", channel: "PRIVATE_PLATFORM" },
    { messageKind: "FAITHFUL_COPY", channel: "SPFE" },
  ];
}

/** Capped exponential backoff with bounded 0-20% jitter. */
export function computeNextAttemptAt(
  attempts: number,
  now: Date,
  baseBackoffMs = 5_000,
  maxBackoffMs = 3_600_000,
  random: () => number = Math.random,
): string {
  const exp = Math.min(Math.max(attempts - 1, 0), 20);
  const raw = Math.min(baseBackoffMs * 2 ** exp, maxBackoffMs);
  const jitter = Math.floor(
    raw * 0.2 * Math.max(0, Math.min(random(), 0.9999)),
  );
  return new Date(now.getTime() + raw + jitter).toISOString();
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

/**
 * Runs a DB write helper with short async retries on SQLITE_BUSY so concurrent
 * in-process callers on @libsql/client never fail when waiting on the WAL writer.
 */
async function withSqliteBusyRetry<T>(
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

let enqueueQueue: Promise<void> = Promise.resolve();

/**
 * Serializes concurrent in-process enqueue calls so @libsql/client never deadlocks
 * upgrading two simultaneous transactions on the same local SQLite WAL file.
 * Cross-process safety is guaranteed by UNIQUE(company_id, unique_invoice_code, message_kind)
 * + ON CONFLICT DO NOTHING + withSqliteBusyRetry().
 */
async function runSerializedEnqueue<T>(fn: () => Promise<T>): Promise<T> {
  const prev = enqueueQueue;
  let release!: () => void;
  enqueueQueue = new Promise<void>((resolve) => {
    release = resolve;
  });
  await prev;
  try {
    return await fn();
  } finally {
    release();
  }
}

// ==== 3. ENQUEUE (IDEMPOTENT) ====

/**
 * Enqueues issuance (and simultaneous faithful copy for PRIVATE_PLATFORM / BOTH)
 * atomically via the UNIQUE(company_id, unique_invoice_code, message_kind) index
 * and ON CONFLICT DO NOTHING. Repeated or concurrent calls return existing rows
 * without inserting duplicates.
 */
export async function enqueueInvoiceIssuance(
  caller: OutboxCaller,
  documentId: string,
  options: { now?: Date; maxAttempts?: number } = {},
): Promise<EnqueueIssuanceResult> {
  assertTenantAccess(caller.companyId);
  const nowIso = (options.now ?? new Date()).toISOString();
  const maxAttempts = options.maxAttempts ?? 8;

  return runSerializedEnqueue(() =>
    withSqliteBusyRetry(() =>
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
          throw new EinvoicingOutboxError(
            "DOCUMENT_NOT_FOUND",
            "E-invoicing document not found.",
            404,
          );
        }
        if (doc.direction !== "OUTBOUND") {
          throw new EinvoicingOutboxError(
            "DOCUMENT_NOT_OUTBOUND",
            "Only outbound documents can be queued for issuance.",
            422,
          );
        }
        if (doc.validationStatus !== "VALID") {
          throw new EinvoicingOutboxError(
            "DOCUMENT_INVALID",
            "Document failed EN 16931 validation and cannot be issued.",
            422,
          );
        }

        const [profile] = await tx
          .select({ channelMode: einvoicingProfiles.channelMode })
          .from(einvoicingProfiles)
          .where(eq(einvoicingProfiles.companyId, caller.companyId))
          .limit(1);

        const channelMode = (profile?.channelMode ??
          null) as EinvoicingChannelMode | null;
        if (!channelMode) {
          throw new EinvoicingOutboxError(
            "CHANNEL_NOT_CONFIGURED",
            "Company e-invoicing channel_mode must be configured before issuing.",
            409,
          );
        }

        const targets = planIssuanceTargets(channelMode);
        let insertedAny = false;

        for (const target of targets) {
          const inserted = await tx
            .insert(einvoicingOutbox)
            .values({
              id: crypto.randomUUID(),
              companyId: caller.companyId,
              documentId: doc.id,
              uniqueInvoiceCode: doc.uniqueInvoiceCode,
              messageKind: target.messageKind,
              channel: target.channel,
              status: "PENDING",
              attempts: 0,
              maxAttempts,
              nextAttemptAt: nowIso,
              externalMessageId: null,
              ackPayload: null,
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

          if (inserted.length > 0) insertedAny = true;
        }

        const entries = await tx
          .select()
          .from(einvoicingOutbox)
          .where(
            and(
              eq(einvoicingOutbox.companyId, caller.companyId),
              eq(einvoicingOutbox.uniqueInvoiceCode, doc.uniqueInvoiceCode),
            ),
          )
          .orderBy(einvoicingOutbox.messageKind);

        const issuanceEntries = entries.filter(
          (e) => e.messageKind === "ISSUE" || e.messageKind === "FAITHFUL_COPY",
        );

        logger.info(
          {
            event: "einvoicing.outbox.enqueued",
            companyId: caller.companyId,
            documentId: doc.id,
            uniqueInvoiceCode: doc.uniqueInvoiceCode,
            documentSha256: doc.sha256,
            channelMode,
            idempotentReplay: !insertedAny,
            targetCount: targets.length,
          },
          "Enqueued e-invoice issuance outbox entries",
        );

        return {
          documentId: doc.id,
          uniqueInvoiceCode: doc.uniqueInvoiceCode,
          documentSha256: doc.sha256,
          channelMode,
          faithfulCopyRequired: channelMode !== "SPFE",
          idempotentReplay: !insertedAny,
          entries: issuanceEntries,
        };
      }),
    ),
  );
}

// ==== 4. WORKER BATCH PROCESSOR ====

/**
 * Claims and dispatches due PENDING outbox rows targeting the provided adapter's channel.
 * Verifies archived XML SHA-256 before transmission, records ACKs/rejections,
 * applies capped exponential backoff on transient failures, and logs zero secrets.
 */
export async function processPendingOutboxBatch(
  options: ProcessOutboxBatchOptions,
): Promise<ProcessOutboxBatchResult> {
  const {
    adapter,
    store = createS3EinvoicingObjectStore(),
    credentialsResolver = createEnvTenantCredentialsResolver(),
    limit = 20,
    now = new Date(),
    baseBackoffMs = 5_000,
    maxBackoffMs = 3_600_000,
    random = Math.random,
  } = options;

  const nowIso = now.toISOString();
  const candidates = await db
    .select()
    .from(einvoicingOutbox)
    .where(
      and(
        eq(einvoicingOutbox.channel, adapter.channel),
        eq(einvoicingOutbox.status, "PENDING"),
        lte(einvoicingOutbox.nextAttemptAt, nowIso),
      ),
    )
    .orderBy(einvoicingOutbox.nextAttemptAt, einvoicingOutbox.createdAt)
    .limit(limit);

  const result: ProcessOutboxBatchResult = {
    claimed: 0,
    acked: 0,
    rejected: 0,
    retried: 0,
    failedPermanent: 0,
    outcomes: [],
  };

  for (const row of candidates) {
    const claimedRows = await db
      .update(einvoicingOutbox)
      .set({
        status: "SENDING",
        attempts: sql`${einvoicingOutbox.attempts} + 1`,
        updatedAt: nowIso,
      })
      .where(
        and(
          eq(einvoicingOutbox.id, row.id),
          eq(einvoicingOutbox.status, "PENDING"),
        ),
      )
      .returning();

    const claimed = claimedRows[0];
    if (!claimed) continue;
    result.claimed += 1;

    const startedAt = Date.now();
    let finalStatus: EinvoicingOutboxStatus = "PENDING";
    let documentSha256: string | null = null;
    let credentialsSummary = null;

    try {
      const [doc] = await db
        .select()
        .from(einvoicingDocuments)
        .where(
          and(
            eq(einvoicingDocuments.id, claimed.documentId),
            eq(einvoicingDocuments.companyId, claimed.companyId),
          ),
        )
        .limit(1);

      if (!doc) {
        finalStatus = "FAILED_PERMANENT";
        await db
          .update(einvoicingOutbox)
          .set({
            status: finalStatus,
            lastError: "ARCHIVED_DOCUMENT_NOT_FOUND",
            updatedAt: new Date().toISOString(),
          })
          .where(eq(einvoicingOutbox.id, claimed.id));
        result.failedPermanent += 1;
      } else {
        documentSha256 = doc.sha256;
        const xmlBytes = await store.getObject(doc.objectKey);
        const actualSha = computeSha256Hex(xmlBytes);
        if (actualSha !== doc.sha256) {
          finalStatus = "FAILED_PERMANENT";
          await db
            .update(einvoicingOutbox)
            .set({
              status: finalStatus,
              lastError: "INTEGRITY_MISMATCH",
              updatedAt: new Date().toISOString(),
            })
            .where(eq(einvoicingOutbox.id, claimed.id));
          result.failedPermanent += 1;
        } else {
          const credentials = await credentialsResolver.resolve(
            claimed.companyId,
            claimed.channel as EinvoicingChannel,
          );
          credentialsSummary = summarizeCredentialsForLog(credentials);

          const ctx = {
            companyId: claimed.companyId,
            idempotencyKey: `${claimed.companyId}:${claimed.uniqueInvoiceCode}:${claimed.messageKind}`,
            credentials,
          };

          const payload = {
            uniqueInvoiceCode: doc.uniqueInvoiceCode,
            documentType: doc.documentType as "INVOICE" | "CREDIT_NOTE",
            syntax: "UBL_2_1" as const,
            sha256: doc.sha256,
            xmlBytes,
            replacesInvoiceCode: doc.replacesInvoiceCode,
          };

          const isStatusMsg =
            claimed.messageKind === "STATUS_REPORT" ||
            claimed.messageKind === "PAYMENT_REPORT";

          const outcome = isStatusMsg
            ? await adapter.sendStatus(ctx, {
                uniqueInvoiceCode: doc.uniqueInvoiceCode,
                eventType:
                  (claimed.ackPayload?.eventType as
                    | "ACCEPTED"
                    | "REJECTED"
                    | "DUE_DATE_SET"
                    | "PAID_IN_FULL") ??
                  (claimed.messageKind === "PAYMENT_REPORT"
                    ? "PAID_IN_FULL"
                    : "ACCEPTED"),
                effectiveDate:
                  typeof claimed.ackPayload?.effectiveDate === "string"
                    ? claimed.ackPayload.effectiveDate
                    : new Date().toISOString().slice(0, 10),
                dueDate:
                  typeof claimed.ackPayload?.dueDate === "string"
                    ? claimed.ackPayload.dueDate
                    : null,
                reason:
                  typeof claimed.ackPayload?.reason === "string"
                    ? claimed.ackPayload.reason
                    : null,
              })
            : claimed.messageKind === "FAITHFUL_COPY"
              ? await adapter.sendFaithfulCopy(ctx, payload)
              : await adapter.sendInvoice(ctx, payload);

          const finishedIso = new Date().toISOString();
          if (outcome.outcome === "ACKED") {
            finalStatus = "ACKED";
            await db
              .update(einvoicingOutbox)
              .set({
                status: finalStatus,
                externalMessageId: outcome.externalMessageId,
                ackPayload: {
                  ...(outcome.ackPayload ?? {}),
                  documentSha256: doc.sha256,
                  receivedAt: outcome.receivedAt,
                },
                lastError: null,
                updatedAt: finishedIso,
              })
              .where(eq(einvoicingOutbox.id, claimed.id));
            result.acked += 1;
          } else if (outcome.outcome === "REJECTED") {
            finalStatus = "REJECTED";
            await db
              .update(einvoicingOutbox)
              .set({
                status: finalStatus,
                externalMessageId: outcome.externalMessageId ?? null,
                ackPayload: {
                  ...(outcome.ackPayload ?? {}),
                  errorCode: outcome.errorCode,
                },
                lastError: sanitizeChannelText(
                  `${outcome.errorCode}: ${outcome.reason}`,
                ),
                updatedAt: finishedIso,
              })
              .where(eq(einvoicingOutbox.id, claimed.id));
            result.rejected += 1;
          } else {
            const safeErr = sanitizeChannelText(
              `${outcome.errorCode}: ${outcome.reason}`,
            );
            if (claimed.attempts >= claimed.maxAttempts) {
              finalStatus = "FAILED_PERMANENT";
              await db
                .update(einvoicingOutbox)
                .set({
                  status: finalStatus,
                  lastError: safeErr,
                  updatedAt: finishedIso,
                })
                .where(eq(einvoicingOutbox.id, claimed.id));
              result.failedPermanent += 1;
            } else {
              finalStatus = "PENDING";
              await db
                .update(einvoicingOutbox)
                .set({
                  status: finalStatus,
                  nextAttemptAt: computeNextAttemptAt(
                    claimed.attempts,
                    now,
                    baseBackoffMs,
                    maxBackoffMs,
                    random,
                  ),
                  lastError: safeErr,
                  updatedAt: finishedIso,
                })
                .where(eq(einvoicingOutbox.id, claimed.id));
              result.retried += 1;
            }
          }
        }
      }
    } catch (err) {
      const msg = sanitizeChannelText(
        err instanceof Error ? err.message : String(err),
      );
      const finishedIso = new Date().toISOString();
      if (claimed.attempts >= claimed.maxAttempts) {
        finalStatus = "FAILED_PERMANENT";
        await db
          .update(einvoicingOutbox)
          .set({
            status: finalStatus,
            lastError: msg,
            updatedAt: finishedIso,
          })
          .where(eq(einvoicingOutbox.id, claimed.id));
        result.failedPermanent += 1;
      } else {
        finalStatus = "PENDING";
        await db
          .update(einvoicingOutbox)
          .set({
            status: finalStatus,
            nextAttemptAt: computeNextAttemptAt(
              claimed.attempts,
              now,
              baseBackoffMs,
              maxBackoffMs,
              random,
            ),
            lastError: msg,
            updatedAt: finishedIso,
          })
          .where(eq(einvoicingOutbox.id, claimed.id));
        result.retried += 1;
      }
    }

    const durationMs = Date.now() - startedAt;
    const logPayload = {
      event: "einvoicing.outbox.dispatched",
      adapter: adapter.adapterName,
      companyId: claimed.companyId,
      outboxId: claimed.id,
      uniqueInvoiceCode: claimed.uniqueInvoiceCode,
      messageKind: claimed.messageKind,
      channel: claimed.channel,
      documentSha256,
      attempt: claimed.attempts,
      outcome: finalStatus,
      durationMs,
      credentials: credentialsSummary,
    };
    if (finalStatus === "ACKED") {
      logger.info(logPayload, "E-invoice outbox dispatch acknowledged");
    } else {
      logger.warn(logPayload, "E-invoice outbox dispatch did not succeed");
    }

    result.outcomes.push({
      outboxId: claimed.id,
      uniqueInvoiceCode: claimed.uniqueInvoiceCode,
      messageKind: claimed.messageKind,
      channel: claimed.channel,
      status: finalStatus,
      attempts: claimed.attempts,
      durationMs,
    });
  }

  return result;
}

// ==== 5. QUERIES & RECONCILIATION ====

/** Lists paginated outbox entries strictly scoped to the caller's companyId. */
export async function listOutboxEntries(
  caller: OutboxCaller,
  filter: ListOutboxFilter = {},
): Promise<{
  items: EinvoicingOutboxRow[];
  total: number;
  limit: number;
  offset: number;
}> {
  assertTenantAccess(caller.companyId);
  const limit = Math.min(Math.max(filter.limit ?? 50, 1), 100);
  const offset = Math.max(filter.offset ?? 0, 0);

  const conditions = [eq(einvoicingOutbox.companyId, caller.companyId)];
  if (filter.status)
    conditions.push(eq(einvoicingOutbox.status, filter.status));
  if (filter.channel)
    conditions.push(eq(einvoicingOutbox.channel, filter.channel));
  if (filter.messageKind)
    conditions.push(eq(einvoicingOutbox.messageKind, filter.messageKind));

  const whereExpr = and(...conditions);
  const items = await db
    .select()
    .from(einvoicingOutbox)
    .where(whereExpr)
    .orderBy(desc(einvoicingOutbox.createdAt), einvoicingOutbox.id)
    .limit(limit)
    .offset(offset);

  const [countRow] = await db
    .select({ total: sql<number>`count(*)` })
    .from(einvoicingOutbox)
    .where(whereExpr);

  return {
    items,
    total: Number(countRow?.total ?? 0),
    limit,
    offset,
  };
}

/** Correlates an archived document with its ISSUE, FAITHFUL_COPY, and SPFE ACK records. */
export async function getDocumentReconciliation(
  caller: OutboxCaller,
  documentId: string,
  options: {
    spfeAdapter?: EinvoicingChannelPort;
    credentialsResolver?: TenantCredentialsResolver;
  } = {},
) {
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
    throw new EinvoicingOutboxError(
      "DOCUMENT_NOT_FOUND",
      "E-invoicing document not found.",
      404,
    );
  }

  const outboxEntries = await db
    .select()
    .from(einvoicingOutbox)
    .where(
      and(
        eq(einvoicingOutbox.companyId, caller.companyId),
        eq(einvoicingOutbox.documentId, doc.id),
      ),
    )
    .orderBy(einvoicingOutbox.messageKind);

  const issueEntry =
    outboxEntries.find((e) => e.messageKind === "ISSUE") ?? null;
  const faithfulCopyEntry =
    outboxEntries.find((e) => e.messageKind === "FAITHFUL_COPY") ?? null;

  const faithfulCopyShaMatch = faithfulCopyEntry?.ackPayload
    ? faithfulCopyEntry.ackPayload.documentSha256 === undefined ||
      faithfulCopyEntry.ackPayload.documentSha256 === doc.sha256
    : null;

  let spfeRecords = null;
  if (options.spfeAdapter) {
    const resolver =
      options.credentialsResolver ?? createEnvTenantCredentialsResolver();
    const credentials = await resolver.resolve(caller.companyId, "SPFE");
    spfeRecords = await options.spfeAdapter.queryInvoiceByCode(
      {
        companyId: caller.companyId,
        idempotencyKey: `reconcile:${caller.companyId}:${doc.uniqueInvoiceCode}`,
        credentials,
      },
      doc.uniqueInvoiceCode,
    );
  }

  const issueAcked = issueEntry?.status === "ACKED";
  const copySatisfied =
    faithfulCopyEntry === null
      ? issueEntry?.channel === "SPFE"
      : faithfulCopyEntry.status === "ACKED" && faithfulCopyShaMatch === true;

  return {
    document: {
      id: doc.id,
      direction: doc.direction,
      uniqueInvoiceCode: doc.uniqueInvoiceCode,
      replacesInvoiceCode: doc.replacesInvoiceCode,
      sha256: doc.sha256,
      validationStatus: doc.validationStatus,
    },
    outboxEntries,
    reconciled: Boolean(issueAcked && copySatisfied),
    faithfulCopyRequired: faithfulCopyEntry !== null,
    faithfulCopyShaMatch,
    spfeRecords,
  };
}
