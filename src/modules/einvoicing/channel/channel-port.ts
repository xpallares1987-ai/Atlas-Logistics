/**
 * @file channel-port.ts
 * @description Provider-neutral exchange channel contract (SPFE or private platform) decoupling the e-invoicing domain from transport specifics.
 * @module @atlas/modules/einvoicing/channel/channel-port
 * @see docs/superpowers/specs/2026-12-26-b2b-einvoicing-phase-3-issuance-design.md
 */
import type { TenantChannelCredentials } from "./tenant-credentials.port.js";

// ==== 1. CONSTANTS & ENUMS ====

export const MESSAGE_KINDS = [
  "ISSUE",
  "FAITHFUL_COPY",
  "STATUS_REPORT",
  "PAYMENT_REPORT",
] as const;
export type EinvoicingMessageKind = (typeof MESSAGE_KINDS)[number];

export const CHANNELS = ["SPFE", "PRIVATE_PLATFORM"] as const;
export type EinvoicingChannel = (typeof CHANNELS)[number];

export const OUTBOX_STATUSES = [
  "PENDING",
  "SENDING",
  "ACKED",
  "REJECTED",
  "FAILED_PERMANENT",
] as const;
export type EinvoicingOutboxStatus = (typeof OUTBOX_STATUSES)[number];

// ==== 2. TRANSPORT CONTRACTS ====

export interface ChannelRequestContext {
  companyId: string;
  idempotencyKey: string;
  credentials: TenantChannelCredentials | null;
}

export interface SendInvoicePayload {
  uniqueInvoiceCode: string;
  documentType: "INVOICE" | "CREDIT_NOTE";
  syntax: "UBL_2_1";
  sha256: string;
  xmlBytes: Buffer;
  replacesInvoiceCode?: string | null;
}

export interface SendStatusPayload {
  uniqueInvoiceCode: string;
  eventType: "ACCEPTED" | "REJECTED" | "DUE_DATE_SET" | "PAID_IN_FULL";
  effectiveDate: string;
  dueDate?: string | null;
  reason?: string | null;
  xmlBytes?: Buffer | null;
}

export type ChannelSendOutcome =
  | {
      outcome: "ACKED";
      externalMessageId: string;
      receivedAt: string;
      ackPayload?: Record<string, unknown>;
    }
  | {
      outcome: "REJECTED";
      externalMessageId?: string;
      errorCode: string;
      reason: string;
      ackPayload?: Record<string, unknown>;
    }
  | {
      outcome: "TRANSIENT_ERROR";
      errorCode: string;
      reason: string;
    };

export interface ChannelInboundMessage {
  externalMessageId: string;
  uniqueInvoiceCode: string;
  sha256: string;
  xmlBytes: Buffer;
  receivedAt: string;
}

export interface ChannelRepositoryRecord {
  uniqueInvoiceCode: string;
  messageKind: EinvoicingMessageKind;
  externalMessageId: string;
  sha256: string;
  status: "ACKED" | "REJECTED";
  receivedAt: string;
}

export interface EinvoicingChannelPort {
  readonly channel: EinvoicingChannel;
  readonly adapterName: string;

  sendInvoice(
    ctx: ChannelRequestContext,
    payload: SendInvoicePayload,
  ): Promise<ChannelSendOutcome>;

  sendFaithfulCopy(
    ctx: ChannelRequestContext,
    payload: SendInvoicePayload,
  ): Promise<ChannelSendOutcome>;

  sendStatus(
    ctx: ChannelRequestContext,
    payload: SendStatusPayload,
  ): Promise<ChannelSendOutcome>;

  fetchInbound(
    ctx: ChannelRequestContext,
    options?: { since?: string; limit?: number },
  ): Promise<ChannelInboundMessage[]>;

  queryInvoiceByCode(
    ctx: ChannelRequestContext,
    uniqueInvoiceCode: string,
  ): Promise<ChannelRepositoryRecord[]>;

  downloadDocument(
    ctx: ChannelRequestContext,
    externalMessageId: string,
  ): Promise<{ sha256: string; bytes: Buffer } | null>;
}

// ==== 3. LOG SANITIZATION ====

const SECRET_PATTERN =
  /\b(Bearer\s+[A-Za-z0-9._~+/=-]+|eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+|-----BEGIN [A-Z ]+-----)/gi;

/** Ensures error strings and external rejection reasons never leak credentials or tokens. */
export function sanitizeChannelText(input: string, maxLength = 500): string {
  const redacted = input.replace(SECRET_PATTERN, "[REDACTED]");
  return redacted.length > maxLength
    ? `${redacted.slice(0, maxLength)}...`
    : redacted;
}
