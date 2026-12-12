/**
 * @file iso20022-ap-settlement.service.ts
 * @description ADR 0083 Phase 2A ISO 20022 AP Vendor Disbursement (`pain.001.001.09`) and
 * Tier-4B `camt.053` `DBIT` Bank Statement Auto-Reconciliation Service.
 * Enforces strict AP approval gating (`matchStatus === "APPROVED_FOR_PAYMENT"`),
 * idempotent transmission generation (`invoices.payoutTransmissionId`), and atomic
 * bank-statement settlement (`status = "Paid"`, `matchStatus = "PAID"`, `ap.invoice.settled`).
 * @module @atlas/services/financial/iso20022-ap-settlement
 * @see {@link docs/adr/0083-procure-to-pay-financial-closure-and-execution-cohesion.md}
 */

import crypto from "node:crypto";
import { and, eq, or } from "drizzle-orm";
import { db } from "../../db/index.js";
import { companies } from "../../db/schema/core.js";
import { invoices, payments } from "../../db/schema/finance.js";
import { bankingTransmissions } from "../../db/schema/financial_clearing.js";
import { outboxBus } from "../../scm/kernel/outbox-bus.js";
import {
  DEFAULT_OPERATOR_ACTOR,
  type SecurityActorContext,
} from "../../scm/kernel/primitives.js";
import {
  buildBusinessApplicationHeaderXml,
  translateMt103ToPain001Xml,
  type ParsedMt103,
} from "../../scm/engines/swift-iso20022.engine.js";
import { fromCents } from "../../lib/money.js";

// ============================================================================
// 1. ERROR & IO CONTRACTS
// ============================================================================

export class Iso20022ApPayoutError extends Error {
  public readonly statusCode: number;
  public readonly code: string;

  constructor(message: string, statusCode: number, code: string) {
    super(message);
    this.name = "Iso20022ApPayoutError";
    this.statusCode = statusCode;
    this.code = code;
  }
}

export interface GenerateApVendorPayoutInput {
  invoiceId: string;
  tenantId?: string;
  debtorName?: string;
  debtorIban?: string;
  debtorBic?: string;
  creditorName?: string;
  creditorIban?: string;
  creditorBic?: string;
  actor?: Partial<SecurityActorContext>;
}

export interface GenerateApVendorPayoutResult {
  payment: typeof bankingTransmissions.$inferSelect;
  invoiceId: string;
  invoiceNumber: string;
  payoutTransmissionId: string;
  idempotent: boolean;
}

export interface Camt053ApMatchInput {
  candidateRef: string;
  entryId: string;
  entryAmount: number;
  statementId: string;
  endToEndId?: string | null;
}

export interface Camt053ApMatchResult {
  matched: boolean;
  invoiceId?: string;
  transmissionId?: string | null;
}

type BankingCurrency =
  "USD" | "EUR" | "GBP" | "JPY" | "CHF" | "CAD" | "AUD" | "CNY";

const SUPPORTED_BANKING_CURRENCIES: ReadonlySet<string> = new Set([
  "USD",
  "EUR",
  "GBP",
  "JPY",
  "CHF",
  "CAD",
  "AUD",
  "CNY",
]);

function normalizeBankingCurrency(
  raw: string | null | undefined,
): BankingCurrency {
  const upper = (raw || "EUR").trim().toUpperCase();
  return SUPPORTED_BANKING_CURRENCIES.has(upper)
    ? (upper as BankingCurrency)
    : "EUR";
}

// ============================================================================
// 2. ISO 20022 pain.001 AP VENDOR DISBURSEMENT
// ============================================================================

/**
 * Generates an ISO 20022 `pain.001.001.09` vendor payout XML for an approved AP invoice.
 *
 * Guardrails:
 * - Hard-blocks non-AP invoices (`409 AP_TYPE_REQUIRED`).
 * - Idempotent when `invoices.payoutTransmissionId` already references a transmission.
 * - Hard-blocks unapproved, disputed, or already paid AP invoices (`409`).
 * - Atomically inserts `banking_transmissions` and links `invoices.payoutTransmissionId`.
 * - Publishes `ap.payment.initiated` on `outboxBus`.
 */
export async function generateApVendorPayout(
  input: GenerateApVendorPayoutInput,
): Promise<GenerateApVendorPayoutResult> {
  const tenantId = input.tenantId || "tenant-default";

  const [invoice] = await db
    .select()
    .from(invoices)
    .where(eq(invoices.id, input.invoiceId))
    .limit(1);

  if (!invoice) {
    throw new Iso20022ApPayoutError(
      `AP invoice '${input.invoiceId}' not found`,
      404,
      "INVOICE_NOT_FOUND",
    );
  }

  if ((invoice.type || "").toUpperCase() !== "AP") {
    throw new Iso20022ApPayoutError(
      `Invoice '${invoice.invoiceNumber}' is type '${invoice.type}'; pain.001 AP disbursement only accepts AP invoices`,
      409,
      "AP_TYPE_REQUIRED",
    );
  }

  // Idempotent replay when payout transmission already exists
  if (invoice.payoutTransmissionId) {
    const [existingTx] = await db
      .select()
      .from(bankingTransmissions)
      .where(eq(bankingTransmissions.id, invoice.payoutTransmissionId))
      .limit(1);

    if (existingTx) {
      return {
        payment: existingTx,
        invoiceId: invoice.id,
        invoiceNumber: invoice.invoiceNumber,
        payoutTransmissionId: existingTx.id,
        idempotent: true,
      };
    }
  }

  const currentMatch = (invoice.matchStatus || "").toUpperCase();
  if (
    currentMatch === "PAID" ||
    (invoice.status || "").toUpperCase() === "PAID"
  ) {
    throw new Iso20022ApPayoutError(
      `AP invoice '${invoice.invoiceNumber}' is already PAID`,
      409,
      "AP_ALREADY_PAID",
    );
  }

  if (currentMatch !== "APPROVED_FOR_PAYMENT") {
    throw new Iso20022ApPayoutError(
      `AP invoice '${invoice.invoiceNumber}' has matchStatus '${invoice.matchStatus ?? "UNMATCHED"}'; must be APPROVED_FOR_PAYMENT before generating ISO 20022 pain.001 disbursement`,
      409,
      "AP_APPROVAL_REQUIRED",
    );
  }

  const [vendor] = await db
    .select({ name: companies.name })
    .from(companies)
    .where(eq(companies.id, invoice.companyId))
    .limit(1);

  const debtorName =
    input.debtorName?.trim() || "Atlas Logistics Operating Entity";
  const debtorIban = input.debtorIban?.trim() || "ES1221000418450200051332";
  const debtorBic = input.debtorBic?.trim() || "ATLAESMMXXX";
  const creditorName =
    input.creditorName?.trim() || vendor?.name || `Vendor ${invoice.companyId}`;
  const creditorIban = input.creditorIban?.trim() || "DE89370400440532013000";
  const creditorBic = input.creditorBic?.trim() || "COBADEFFXXX";

  const transmissionId = `bt_ap_${crypto.randomUUID().slice(0, 12)}`;
  const transmissionNumber = `TRX-ISO-AP-${Date.now()}-${crypto.randomBytes(3).toString("hex").toUpperCase()}`;
  const bahMessageId = `BAH-${transmissionNumber}`;
  const today = new Date().toISOString().slice(0, 10);
  const currency = normalizeBankingCurrency(invoice.currency);
  const instructedAmount = fromCents(invoice.amountCents);

  const syntheticMt103: ParsedMt103 = {
    senderReference: invoice.invoiceNumber,
    bankOperationCode: "CRED",
    valueDate: today,
    currency,
    instructedAmount,
    orderingCustomer: {
      name: debtorName,
      addressLines: ["Atlas Logistics Treasury HQ", "Barcelona, Spain"],
      accountOrIban: debtorIban,
      bic: debtorBic,
    },
    orderingInstitutionBic: debtorBic,
    accountWithInstitutionBic: creditorBic,
    beneficiaryCustomer: {
      name: creditorName,
      addressLines: ["Carrier / Vendor Settlement Account"],
      accountOrIban: creditorIban,
      bic: creditorBic,
    },
    remittanceInformation: `AP Vendor Payout ${invoice.invoiceNumber} Shipment ${invoice.shipmentId || "UNLINKED"} Ref ${transmissionNumber}`,
    chargeDetails: "SHA",
  };

  const bahXml = buildBusinessApplicationHeaderXml({
    businessMessageIdentifier: bahMessageId,
    messageDefinitionIdentifier: "pain.001.001.09",
    senderBic: debtorBic,
    receiverBic: creditorBic,
  });

  const docXml = translateMt103ToPain001Xml(syntheticMt103, transmissionNumber);
  const fullPayloadXml = `${bahXml}\n${docXml}`;
  const payloadHashSha256 = crypto
    .createHash("sha256")
    .update(fullPayloadXml, "utf8")
    .digest("hex");

  const now = new Date();
  const nowIso = now.toISOString();

  const transmissionRecord: typeof bankingTransmissions.$inferSelect = {
    id: transmissionId,
    tenantId,
    transmissionNumber,
    nettingCycleId: null,
    messageType: "PAIN_001",
    bahMessageId,
    senderBic: debtorBic,
    receiverBic: creditorBic,
    totalAmount: instructedAmount,
    currency,
    payloadXml: fullPayloadXml,
    payloadHashSha256,
    status: "TRANSMITTED",
    failureReason: null,
    transmittedAt: nowIso,
    ackReceivedAt: null,
    metadata: {
      payoutKind: "AP_VENDOR_DISBURSEMENT",
      invoiceId: invoice.id,
      invoiceNumber: invoice.invoiceNumber,
      shipmentId: invoice.shipmentId,
      vendorCompanyId: invoice.companyId,
      amountCents: invoice.amountCents,
    },
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  await db.transaction(async (tx) => {
    await tx.insert(bankingTransmissions).values(transmissionRecord);
    await tx
      .update(invoices)
      .set({
        payoutTransmissionId: transmissionId,
        updatedAt: now,
      })
      .where(eq(invoices.id, invoice.id));
  });

  const actor: SecurityActorContext = {
    ...DEFAULT_OPERATOR_ACTOR,
    ...input.actor,
    organizationId: input.actor?.organizationId || invoice.companyId,
  };

  await outboxBus.publish({
    eventType: "ap.payment.initiated",
    producerContext: "swift-iso20022",
    aggregateType: "Invoice",
    aggregateId: invoice.id,
    correlationId: invoice.shipmentId || invoice.invoiceNumber,
    causationId: transmissionId,
    actor,
    payload: {
      invoiceId: invoice.id,
      invoiceNumber: invoice.invoiceNumber,
      shipmentId: invoice.shipmentId,
      companyId: invoice.companyId,
      transmissionId,
      transmissionNumber,
      amountCents: invoice.amountCents,
      currency,
      payloadHashSha256,
      initiatedAt: nowIso,
    },
  });

  return {
    payment: transmissionRecord,
    invoiceId: invoice.id,
    invoiceNumber: invoice.invoiceNumber,
    payoutTransmissionId: transmissionId,
    idempotent: false,
  };
}

// ============================================================================
// 3. TIER 4B camt.053 DBIT AP AUTO-RECONCILIATION
// ============================================================================

const SETTLABLE_AP_MATCH_STATUSES = new Set(["APPROVED_FOR_PAYMENT"]);

/**
 * Attempts Tier-4B reconciliation of an outbound `camt.053` `DBIT` bank statement entry
 * against approved AP invoices by `invoiceNumber`, `payoutTransmissionId`, or
 * `bankingTransmissions.transmissionNumber`.
 *
 * Never settles `VARIANCE_DISPUTED`, `UNMATCHED`, `MATCHED_PENDING_APPROVAL`, or already `PAID` bills.
 */
export async function reconcileCamt053ApInvoice(
  input: Camt053ApMatchInput,
): Promise<Camt053ApMatchResult> {
  const rawTokens = [
    input.candidateRef.trim(),
    (input.endToEndId || "").trim(),
    ...(input.candidateRef.match(/\b(?:AP|INV)-[A-Za-z0-9_-]+\b/g) ?? []),
    ...(input.candidateRef.match(/\bTRX-ISO-[A-Za-z0-9_-]+\b/g) ?? []),
    ...(input.candidateRef.match(/\bbt_ap_[A-Za-z0-9_-]+\b/g) ?? []),
  ].filter((t) => t.length > 0);

  const candidates = Array.from(new Set(rawTokens));
  let matchedApInvoice: typeof invoices.$inferSelect | undefined;

  for (const token of candidates) {
    // 1. Direct match by invoiceNumber or payoutTransmissionId
    const [direct] = await db
      .select()
      .from(invoices)
      .where(
        and(
          eq(invoices.type, "AP"),
          or(
            eq(invoices.invoiceNumber, token),
            eq(invoices.payoutTransmissionId, token),
          ),
        ),
      )
      .limit(1);

    if (direct) {
      matchedApInvoice = direct;
      break;
    }

    // 2. Indirect match via bankingTransmissions.transmissionNumber -> invoices.payoutTransmissionId
    const [txMatch] = await db
      .select({ id: bankingTransmissions.id })
      .from(bankingTransmissions)
      .where(eq(bankingTransmissions.transmissionNumber, token))
      .limit(1);

    if (txMatch) {
      const [byTx] = await db
        .select()
        .from(invoices)
        .where(
          and(
            eq(invoices.type, "AP"),
            eq(invoices.payoutTransmissionId, txMatch.id),
          ),
        )
        .limit(1);

      if (byTx) {
        matchedApInvoice = byTx;
        break;
      }
    }
  }

  if (!matchedApInvoice) {
    return { matched: false };
  }

  const currentMatchUpper = (matchedApInvoice.matchStatus || "")
    .trim()
    .toUpperCase();
  const currentStatusUpper = (matchedApInvoice.status || "")
    .trim()
    .toUpperCase();

  if (
    currentStatusUpper === "PAID" ||
    currentMatchUpper === "PAID" ||
    !SETTLABLE_AP_MATCH_STATUSES.has(currentMatchUpper)
  ) {
    return { matched: false };
  }

  const settledAt = new Date();

  await db.transaction(async (tx) => {
    await tx
      .update(invoices)
      .set({
        status: "Paid",
        matchStatus: "PAID",
        paidDate: settledAt,
        updatedAt: settledAt,
      })
      .where(eq(invoices.id, matchedApInvoice.id));

    await tx.insert(payments).values({
      id: `pay_camt_ap_${crypto.randomUUID().slice(0, 12)}`,
      invoiceId: matchedApInvoice.id,
      amount:
        input.entryAmount > 0
          ? input.entryAmount
          : fromCents(matchedApInvoice.amountCents),
      paymentDate: settledAt,
      reference:
        input.endToEndId || input.statementId || matchedApInvoice.invoiceNumber,
      createdAt: settledAt,
      updatedAt: settledAt,
    });

    if (matchedApInvoice.payoutTransmissionId) {
      await tx
        .update(bankingTransmissions)
        .set({
          status: "ACKED",
          ackReceivedAt: settledAt.toISOString(),
          updatedAt: settledAt.toISOString(),
        })
        .where(
          eq(bankingTransmissions.id, matchedApInvoice.payoutTransmissionId),
        );
    }
  });

  await outboxBus.publish({
    eventType: "ap.invoice.settled",
    producerContext: "swift-iso20022",
    aggregateType: "Invoice",
    aggregateId: matchedApInvoice.id,
    correlationId:
      matchedApInvoice.shipmentId || matchedApInvoice.invoiceNumber,
    causationId: input.entryId,
    actor: {
      ...DEFAULT_OPERATOR_ACTOR,
      organizationId: matchedApInvoice.companyId,
    },
    payload: {
      invoiceId: matchedApInvoice.id,
      invoiceNumber: matchedApInvoice.invoiceNumber,
      shipmentId: matchedApInvoice.shipmentId,
      companyId: matchedApInvoice.companyId,
      type: matchedApInvoice.type,
      status: "Paid",
      matchStatus: "PAID",
      amountCents: matchedApInvoice.amountCents,
      currency: matchedApInvoice.currency,
      paidDate: settledAt.toISOString(),
      payoutTransmissionId: matchedApInvoice.payoutTransmissionId,
      source: "camt053-ap-reconciliation",
      statementId: input.statementId,
      endToEndId: input.endToEndId ?? null,
    },
  });

  return {
    matched: true,
    invoiceId: matchedApInvoice.id,
    transmissionId: matchedApInvoice.payoutTransmissionId,
  };
}
