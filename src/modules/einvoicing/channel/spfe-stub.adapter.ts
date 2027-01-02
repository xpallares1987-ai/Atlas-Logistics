/**
 * @file spfe-stub.adapter.ts
 * @description Deterministic in-memory EinvoicingChannelPort adapter for development, CI, and contract tests without requiring live AEAT SPFE infrastructure.
 * @module @atlas/modules/einvoicing/channel/spfe-stub
 * @see docs/superpowers/specs/2026-12-26-b2b-einvoicing-phase-3-issuance-design.md
 */
import crypto from "node:crypto";
import type {
  ChannelInboundMessage,
  ChannelRepositoryRecord,
  ChannelRequestContext,
  ChannelSendOutcome,
  EinvoicingChannel,
  EinvoicingChannelPort,
  EinvoicingMessageKind,
  SendInvoicePayload,
  SendStatusPayload,
} from "./channel-port.js";

export type StubBehavior =
  | { type: "ACK" }
  | { type: "TRANSIENT_ERROR"; errorCode?: string; reason?: string }
  | { type: "REJECTED"; errorCode?: string; reason?: string };

interface StoredStubSubmission {
  companyId: string;
  record: ChannelRepositoryRecord;
  bytes: Buffer;
}

export interface SpfeStubAdapterOptions {
  channel?: EinvoicingChannel;
  adapterName?: string;
}

/**
 * Deterministic in-memory channel adapter implementing dedupe by
 * (companyId, uniqueInvoiceCode, messageKind), faithful copy storage,
 * scripted outcomes (ACK / TRANSIENT_ERROR / REJECTED), and inbound polling.
 */
export class SpfeStubChannelAdapter implements EinvoicingChannelPort {
  public readonly channel: EinvoicingChannel;
  public readonly adapterName: string;

  private readonly submissions = new Map<string, StoredStubSubmission>();
  private readonly byMessageId = new Map<string, StoredStubSubmission>();
  private readonly inboundQueue = new Map<string, ChannelInboundMessage[]>();
  private readonly scriptedBehaviors = new Map<string, StubBehavior[]>();
  private seq = 0;

  constructor(options: SpfeStubAdapterOptions = {}) {
    this.channel = options.channel ?? "SPFE";
    this.adapterName =
      options.adapterName ?? `stub-${this.channel.toLowerCase()}`;
  }

  private submissionKey(
    companyId: string,
    uniqueInvoiceCode: string,
    messageKind: EinvoicingMessageKind,
  ): string {
    return `${companyId}::${uniqueInvoiceCode}::${messageKind}`;
  }

  private nextId(prefix: string): string {
    this.seq += 1;
    return `${prefix}-${String(this.seq).padStart(6, "0")}`;
  }

  private consumeBehavior(
    companyId: string,
    uniqueInvoiceCode: string,
    messageKind: EinvoicingMessageKind,
  ): StubBehavior {
    const key = this.submissionKey(companyId, uniqueInvoiceCode, messageKind);
    const queue = this.scriptedBehaviors.get(key);
    if (queue && queue.length > 0) {
      return queue.shift()!;
    }
    return { type: "ACK" };
  }

  /** Scripts one or more sequential responses for a specific (companyId, code, kind) call. */
  public enqueueBehavior(
    companyId: string,
    uniqueInvoiceCode: string,
    messageKind: EinvoicingMessageKind,
    behaviors: StubBehavior[],
  ): void {
    const key = this.submissionKey(companyId, uniqueInvoiceCode, messageKind);
    const existing = this.scriptedBehaviors.get(key) ?? [];
    existing.push(...behaviors);
    this.scriptedBehaviors.set(key, existing);
  }

  /** Pushes an inbound message to be fetched via fetchInbound(). */
  public pushInbound(companyId: string, message: ChannelInboundMessage): void {
    const existing = this.inboundQueue.get(companyId) ?? [];
    existing.push(message);
    this.inboundQueue.set(companyId, existing);
  }

  /** Exposes stored submissions for assertions in contract/integration tests. */
  public getStoredCount(): number {
    return this.submissions.size;
  }

  private handleSubmission(
    ctx: ChannelRequestContext,
    messageKind: EinvoicingMessageKind,
    uniqueInvoiceCode: string,
    bytes: Buffer,
    declaredSha256: string,
  ): ChannelSendOutcome {
    const actualSha = crypto.createHash("sha256").update(bytes).digest("hex");
    if (actualSha !== declaredSha256) {
      return {
        outcome: "REJECTED",
        errorCode: "SHA256_MISMATCH",
        reason: "Payload bytes do not match declared SHA-256 digest.",
      };
    }

    const key = this.submissionKey(
      ctx.companyId,
      uniqueInvoiceCode,
      messageKind,
    );
    const existing = this.submissions.get(key);
    if (existing) {
      if (existing.record.status === "ACKED") {
        return {
          outcome: "ACKED",
          externalMessageId: existing.record.externalMessageId,
          receivedAt: existing.record.receivedAt,
          ackPayload: {
            deduplicated: true,
            adapter: this.adapterName,
            sha256: existing.record.sha256,
            messageKind,
          },
        };
      }
      return {
        outcome: "REJECTED",
        externalMessageId: existing.record.externalMessageId,
        errorCode: "DUPLICATE_REJECTED",
        reason:
          "Submission was previously rejected under the same invoice code.",
      };
    }

    const behavior = this.consumeBehavior(
      ctx.companyId,
      uniqueInvoiceCode,
      messageKind,
    );
    if (behavior.type === "TRANSIENT_ERROR") {
      return {
        outcome: "TRANSIENT_ERROR",
        errorCode: behavior.errorCode ?? "SPFE_TEMP_UNAVAILABLE",
        reason: behavior.reason ?? "Simulated transient upstream failure.",
      };
    }

    const externalMessageId = this.nextId(this.channel);
    const receivedAt = new Date().toISOString();
    const record: ChannelRepositoryRecord = {
      uniqueInvoiceCode,
      messageKind,
      externalMessageId,
      sha256: actualSha,
      status: behavior.type === "REJECTED" ? "REJECTED" : "ACKED",
      receivedAt,
    };
    const stored: StoredStubSubmission = {
      companyId: ctx.companyId,
      record,
      bytes: Buffer.from(bytes),
    };
    this.submissions.set(key, stored);
    this.byMessageId.set(externalMessageId, stored);

    if (behavior.type === "REJECTED") {
      return {
        outcome: "REJECTED",
        externalMessageId,
        errorCode: behavior.errorCode ?? "SPFE_SCHEMA_REJECTED",
        reason: behavior.reason ?? "Simulated permanent rejection.",
        ackPayload: {
          adapter: this.adapterName,
          messageKind,
          rejected: true,
        },
      };
    }

    return {
      outcome: "ACKED",
      externalMessageId,
      receivedAt,
      ackPayload: {
        adapter: this.adapterName,
        messageKind,
        sha256: actualSha,
        deduplicated: false,
      },
    };
  }

  public async sendInvoice(
    ctx: ChannelRequestContext,
    payload: SendInvoicePayload,
  ): Promise<ChannelSendOutcome> {
    return this.handleSubmission(
      ctx,
      "ISSUE",
      payload.uniqueInvoiceCode,
      payload.xmlBytes,
      payload.sha256,
    );
  }

  public async sendFaithfulCopy(
    ctx: ChannelRequestContext,
    payload: SendInvoicePayload,
  ): Promise<ChannelSendOutcome> {
    return this.handleSubmission(
      ctx,
      "FAITHFUL_COPY",
      payload.uniqueInvoiceCode,
      payload.xmlBytes,
      payload.sha256,
    );
  }

  public async sendStatus(
    ctx: ChannelRequestContext,
    payload: SendStatusPayload,
  ): Promise<ChannelSendOutcome> {
    const messageKind: EinvoicingMessageKind =
      payload.eventType === "PAID_IN_FULL" ? "PAYMENT_REPORT" : "STATUS_REPORT";
    const statusBytes =
      payload.xmlBytes ??
      Buffer.from(
        JSON.stringify({
          uniqueInvoiceCode: payload.uniqueInvoiceCode,
          eventType: payload.eventType,
          effectiveDate: payload.effectiveDate,
          dueDate: payload.dueDate ?? null,
        }),
        "utf8",
      );
    const sha = crypto.createHash("sha256").update(statusBytes).digest("hex");
    return this.handleSubmission(
      ctx,
      messageKind,
      payload.uniqueInvoiceCode,
      statusBytes,
      sha,
    );
  }

  public async fetchInbound(
    ctx: ChannelRequestContext,
    options?: { since?: string; limit?: number },
  ): Promise<ChannelInboundMessage[]> {
    const queue = this.inboundQueue.get(ctx.companyId) ?? [];
    const filtered = options?.since
      ? queue.filter((m) => m.receivedAt >= options.since!)
      : queue;
    const limit = options?.limit ?? filtered.length;
    return filtered.slice(0, limit);
  }

  public async queryInvoiceByCode(
    ctx: ChannelRequestContext,
    uniqueInvoiceCode: string,
  ): Promise<ChannelRepositoryRecord[]> {
    const prefix = `${ctx.companyId}::${uniqueInvoiceCode}::`;
    const results: ChannelRepositoryRecord[] = [];
    for (const [k, v] of this.submissions.entries()) {
      if (k.startsWith(prefix)) {
        results.push({ ...v.record });
      }
    }
    return results;
  }

  public async downloadDocument(
    ctx: ChannelRequestContext,
    externalMessageId: string,
  ): Promise<{ sha256: string; bytes: Buffer } | null> {
    const hit = this.byMessageId.get(externalMessageId);
    if (!hit || hit.companyId !== ctx.companyId) return null;
    return { sha256: hit.record.sha256, bytes: Buffer.from(hit.bytes) };
  }
}
