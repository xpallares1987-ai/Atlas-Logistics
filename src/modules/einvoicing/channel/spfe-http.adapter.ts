/**
 * @file spfe-http.adapter.ts
 * @description Blocked HTTP skeleton for AEAT's public solution (SPFE). Fails explicitly with SPFE_SPEC_NOT_PUBLISHED until AEAT publishes versioned technical specifications (#292, ADR 0093).
 * @module @atlas/modules/einvoicing/channel/spfe-http
 * @see docs/adr/0093-einvoicing-role-spfe-consumer.md
 */
import type {
  ChannelInboundMessage,
  ChannelRepositoryRecord,
  ChannelRequestContext,
  ChannelSendOutcome,
  EinvoicingChannelPort,
  SendInvoicePayload,
  SendStatusPayload,
} from "./channel-port.js";

export class SpfeSpecNotPublishedError extends Error {
  public readonly code = "SPFE_SPEC_NOT_PUBLISHED" as const;
  public readonly statusCode = 501 as const;

  constructor(operation: string) {
    super(
      `AEAT SPFE HTTP operation '${operation}' is blocked: versioned SPFE technical specification has not been published yet (see ADR 0093 and issue #292).`,
    );
    this.name = "SpfeSpecNotPublishedError";
  }
}

export interface SpfeHttpAdapterConfig {
  baseUrl?: string;
  specVersion?: string | null;
}

/**
 * Placeholder adapter implementing EinvoicingChannelPort for future AEAT SPFE HTTP calls.
 * Intentionally contains zero speculative endpoints, namespaces, or auth payloads.
 */
export class SpfeHttpChannelAdapter implements EinvoicingChannelPort {
  public readonly channel = "SPFE" as const;
  public readonly adapterName = "spfe-http-blocked";

  constructor(public readonly config: SpfeHttpAdapterConfig = {}) {}

  public async sendInvoice(
    _ctx: ChannelRequestContext,
    _payload: SendInvoicePayload,
  ): Promise<ChannelSendOutcome> {
    throw new SpfeSpecNotPublishedError("sendInvoice");
  }

  public async sendFaithfulCopy(
    _ctx: ChannelRequestContext,
    _payload: SendInvoicePayload,
  ): Promise<ChannelSendOutcome> {
    throw new SpfeSpecNotPublishedError("sendFaithfulCopy");
  }

  public async sendStatus(
    _ctx: ChannelRequestContext,
    _payload: SendStatusPayload,
  ): Promise<ChannelSendOutcome> {
    throw new SpfeSpecNotPublishedError("sendStatus");
  }

  public async fetchInbound(
    _ctx: ChannelRequestContext,
    _options?: { since?: string; limit?: number },
  ): Promise<ChannelInboundMessage[]> {
    throw new SpfeSpecNotPublishedError("fetchInbound");
  }

  public async queryInvoiceByCode(
    _ctx: ChannelRequestContext,
    _uniqueInvoiceCode: string,
  ): Promise<ChannelRepositoryRecord[]> {
    throw new SpfeSpecNotPublishedError("queryInvoiceByCode");
  }

  public async downloadDocument(
    _ctx: ChannelRequestContext,
    _externalMessageId: string,
  ): Promise<{ sha256: string; bytes: Buffer } | null> {
    throw new SpfeSpecNotPublishedError("downloadDocument");
  }
}
