/**
 * @file o2c-collections.service.ts
 * @description ADR 0085 Order-to-Cash (O2C) AR Collections, Automated Dunning,
 * ISO 20022 CRDT Receipt Application, GL 101000/120000 Sync, and Soft-Gate
 * Credit-Hold Orchestrator.
 * @module @atlas/services/accounting/o2c-collections
 * @see {@link docs/adr/0085-order-to-cash-ar-collections-dunning-and-credit-hold.md}
 */

import { and, eq, ne } from "drizzle-orm";
import { v4 as uuidv4 } from "uuid";
import { db } from "../../db/index.js";
import { companies } from "../../db/schema/core.js";
import {
  arDunningNotices,
  invoices,
  payments,
} from "../../db/schema/finance.js";
import { fromCents, toCents } from "../../lib/money.js";
import {
  allocateReceiptToInvoice,
  computeArAgingReport,
  evaluateCreditHold,
  type ArAgingReport,
  type CreditHoldEvaluation,
  type CreditHoldStatus,
  type DunningLevel,
  type O2CInvoiceInput,
} from "../../scm/engines/o2c-collections.engine.js";
import { outboxBus } from "../../scm/kernel/outbox-bus.js";
import {
  DEFAULT_OPERATOR_ACTOR,
  type SecurityActorContext,
} from "../../scm/kernel/primitives.js";
import { GlSyncService } from "./gl-sync.service.js";

// ==== 1. ERROR & RESULT CONTRACTS ====

export class O2cCollectionsError extends Error {
  public readonly statusCode: number;
  public readonly code: string;

  constructor(message: string, statusCode: number, code: string) {
    super(message);
    this.name = "O2cCollectionsError";
    this.statusCode = statusCode;
    this.code = code;
  }
}

export class CreditHoldBlockedError extends O2cCollectionsError {
  public readonly companyId: string;
  public readonly evaluation: CreditHoldEvaluation;

  constructor(companyId: string, evaluation: CreditHoldEvaluation) {
    super(
      `Company "${companyId}" is on credit hold: ${evaluation.reason || "Credit policy violation"}`,
      409,
      "CREDIT_HOLD_ACTIVE",
    );
    this.name = "CreditHoldBlockedError";
    this.companyId = companyId;
    this.evaluation = evaluation;
  }
}

export interface ApplyArReceiptInput {
  invoiceId: string;
  amountCents: number;
  reference?: string;
  iso20022Ref?: string;
  paymentDate?: Date;
  actor?: Partial<SecurityActorContext>;
}

export interface ApplyArReceiptResult {
  payment: typeof payments.$inferSelect;
  invoice: typeof invoices.$inferSelect;
  allocation: {
    appliedCents: number;
    newPaidTotalCents: number;
    remainingCents: number;
    nextInvoiceStatus: "PARTIAL" | "PAID";
  };
  glJournal: {
    debitAccount: "101000";
    creditAccount: "120000";
    amountCents: number;
    currency: string;
    glSyncJobId: string | null;
  };
  creditHold: CreditHoldEvaluation;
}

export interface RunArDunningInput {
  companyId?: string;
  asOfMs?: number;
  dryRun?: boolean;
  actor?: Partial<SecurityActorContext>;
}

export interface RunArDunningResult {
  asOfIso: string;
  dryRun: boolean;
  evaluatedInvoices: number;
  noticesIssued: Array<{
    id: string;
    invoiceId: string;
    invoiceNumber: string;
    companyId: string;
    dunningLevel: DunningLevel;
    overdueDays: number;
    outstandingCents: number;
    currency: string;
  }>;
  skippedDuplicates: number;
  creditHoldsTriggered: string[];
}

export interface OverrideCreditHoldInput {
  companyId: string;
  reason: string;
  expiresInHours: number;
  actor?: Partial<SecurityActorContext>;
}

function buildActor(
  actor?: Partial<SecurityActorContext>,
): SecurityActorContext {
  return {
    ...DEFAULT_OPERATOR_ACTOR,
    ...(actor || {}),
    userId: actor?.userId || DEFAULT_OPERATOR_ACTOR.userId,
    organizationId:
      actor?.organizationId || DEFAULT_OPERATOR_ACTOR.organizationId,
    legalEntityId: actor?.legalEntityId || DEFAULT_OPERATOR_ACTOR.legalEntityId,
    branchId: actor?.branchId || DEFAULT_OPERATOR_ACTOR.branchId,
    teamIds: actor?.teamIds || DEFAULT_OPERATOR_ACTOR.teamIds,
    roles: actor?.roles || DEFAULT_OPERATOR_ACTOR.roles,
  };
}

function resolvePaymentCents(p: typeof payments.$inferSelect): number {
  if (typeof p.amountCents === "number" && Number.isFinite(p.amountCents)) {
    return Math.max(0, Math.trunc(p.amountCents));
  }
  return Math.max(0, toCents(Number(p.amount) || 0));
}

// ==== 2. AR AGING & EXPOSURE LOADING ====

async function loadOpenArInvoiceInputs(
  companyId?: string,
): Promise<O2CInvoiceInput[]> {
  const arConditions = [eq(invoices.type, "AR")];
  if (companyId) {
    arConditions.push(eq(invoices.companyId, companyId));
  }

  const arInvoices = await db
    .select()
    .from(invoices)
    .where(and(...arConditions));

  if (arInvoices.length === 0) {
    return [];
  }

  const allCompanies = await db.select().from(companies);
  const companyNameMap = new Map(allCompanies.map((c) => [c.id, c.name]));

  const appliedPayments = await db
    .select()
    .from(payments)
    .where(ne(payments.reconciliationStatus, "REVERSED"));

  const paidByInvoice = new Map<string, number>();
  for (const p of appliedPayments) {
    const prev = paidByInvoice.get(p.invoiceId) ?? 0;
    paidByInvoice.set(p.invoiceId, prev + resolvePaymentCents(p));
  }

  return arInvoices.map((inv) => ({
    id: inv.id,
    invoiceNumber: inv.invoiceNumber,
    companyId: inv.companyId,
    companyName: companyNameMap.get(inv.companyId) || inv.companyId,
    amountCents: inv.amountCents,
    paidCents: paidByInvoice.get(inv.id) ?? 0,
    currency: inv.currency,
    status: inv.status,
    dueDateMs: inv.dueDate instanceof Date ? inv.dueDate.getTime() : null,
  }));
}

export async function getArAgingSummary(
  options: {
    companyId?: string;
    asOfMs?: number;
  } = {},
): Promise<ArAgingReport> {
  const inputs = await loadOpenArInvoiceInputs(options.companyId);
  return computeArAgingReport(inputs, options.asOfMs ?? Date.now());
}

// ==== 3. CREDIT-HOLD EVALUATION, PERSISTENCE & SOFT-GATE ====

export async function recomputeCompanyCreditHold(
  companyId: string,
  actor?: Partial<SecurityActorContext>,
  asOfMs: number = Date.now(),
): Promise<CreditHoldEvaluation> {
  const [company] = await db
    .select()
    .from(companies)
    .where(eq(companies.id, companyId))
    .limit(1);

  if (!company) {
    throw new O2cCollectionsError(
      `Company "${companyId}" not found.`,
      404,
      "COMPANY_NOT_FOUND",
    );
  }

  const aging = await getArAgingSummary({ companyId, asOfMs });
  const companySummary = aging.byCompany[0];
  const openExposureCents = companySummary?.totalOutstandingCents ?? 0;
  const maxDunningLevel: DunningLevel = companySummary?.maxDunningLevel ?? 0;
  const creditLimitCents =
    typeof company.creditLimit === "number" &&
    Number.isFinite(company.creditLimit) &&
    company.creditLimit > 0
      ? toCents(company.creditLimit)
      : null;

  const evaluation = evaluateCreditHold({
    openExposureCents,
    creditLimitCents,
    maxDunningLevel,
    existingOverrideUntilMs:
      company.creditHoldOverrideUntil instanceof Date
        ? company.creditHoldOverrideUntil.getTime()
        : null,
    existingOverrideBy: company.creditHoldOverrideBy ?? null,
    asOfMs,
  });

  const previousStatus = (company.creditHoldStatus ||
    "CLEAR") as CreditHoldStatus;
  if (
    previousStatus !== evaluation.status ||
    (company.creditHoldReason ?? null) !== evaluation.reason
  ) {
    await db
      .update(companies)
      .set({
        creditHoldStatus: evaluation.status,
        creditHoldReason: evaluation.reason,
        updatedAt: new Date(asOfMs),
      })
      .where(eq(companies.id, companyId));

    if (previousStatus !== evaluation.status) {
      await outboxBus.publish({
        eventType: "o2c.credit_hold_changed",
        aggregateType: "company",
        aggregateId: companyId,
        actor: buildActor(actor),
        payload: {
          companyId,
          previousStatus,
          nextStatus: evaluation.status,
          blocked: evaluation.blocked,
          reason: evaluation.reason,
          openExposureCents: evaluation.openExposureCents,
          creditLimitCents: evaluation.creditLimitCents,
        },
      });
    }
  }

  return evaluation;
}

export async function getCompanyCreditHoldStatus(
  companyId: string,
  asOfMs: number = Date.now(),
): Promise<CreditHoldEvaluation> {
  return recomputeCompanyCreditHold(companyId, undefined, asOfMs);
}

/**
 * Operational soft-gate helper: throws `CreditHoldBlockedError` (HTTP 409)
 * when the company is actively on credit hold without a valid Finance override.
 */
export async function assertCompanyNotOnCreditHold(
  companyId: string,
  asOfMs: number = Date.now(),
): Promise<CreditHoldEvaluation> {
  const evaluation = await recomputeCompanyCreditHold(
    companyId,
    undefined,
    asOfMs,
  );
  if (evaluation.blocked) {
    throw new CreditHoldBlockedError(companyId, evaluation);
  }
  return evaluation;
}

export async function overrideCompanyCreditHold(
  input: OverrideCreditHoldInput,
): Promise<{
  companyId: string;
  creditHoldStatus: CreditHoldStatus;
  overrideBy: string;
  overrideUntil: string;
  reason: string;
  evaluation: CreditHoldEvaluation;
}> {
  const [company] = await db
    .select()
    .from(companies)
    .where(eq(companies.id, input.companyId))
    .limit(1);

  if (!company) {
    throw new O2cCollectionsError(
      `Company "${input.companyId}" not found.`,
      404,
      "COMPANY_NOT_FOUND",
    );
  }

  const cleanReason = input.reason.trim();
  if (!cleanReason) {
    throw new O2cCollectionsError(
      "An audit reason is required to override a credit hold.",
      400,
      "OVERRIDE_REASON_REQUIRED",
    );
  }

  const ttlHours = Math.min(720, Math.max(1, Math.trunc(input.expiresInHours)));
  const now = new Date();
  const overrideUntil = new Date(now.getTime() + ttlHours * 3_600_000);
  const fullActor = buildActor(input.actor);

  await db
    .update(companies)
    .set({
      creditHoldStatus: "OVERRIDE",
      creditHoldReason: cleanReason,
      creditHoldOverrideBy: fullActor.userId,
      creditHoldOverrideUntil: overrideUntil,
      updatedAt: now,
    })
    .where(eq(companies.id, input.companyId));

  const evaluation = await recomputeCompanyCreditHold(
    input.companyId,
    fullActor,
    now.getTime(),
  );

  await outboxBus.publish({
    eventType: "o2c.credit_hold_changed",
    aggregateType: "company",
    aggregateId: input.companyId,
    actor: fullActor,
    payload: {
      companyId: input.companyId,
      previousStatus: company.creditHoldStatus || "CLEAR",
      nextStatus: "OVERRIDE",
      overrideBy: fullActor.userId,
      overrideUntil: overrideUntil.toISOString(),
      reason: cleanReason,
    },
  });

  return {
    companyId: input.companyId,
    creditHoldStatus: evaluation.status,
    overrideBy: fullActor.userId,
    overrideUntil: overrideUntil.toISOString(),
    reason: cleanReason,
    evaluation,
  };
}

// ==== 4. ISO 20022 CRDT RECEIPT APPLICATION & GL 101000/120000 SYNC ====

export async function applyArReceipt(
  input: ApplyArReceiptInput,
): Promise<ApplyArReceiptResult> {
  const [invoice] = await db
    .select()
    .from(invoices)
    .where(eq(invoices.id, input.invoiceId))
    .limit(1);

  if (!invoice) {
    throw new O2cCollectionsError(
      `AR invoice "${input.invoiceId}" not found.`,
      404,
      "INVOICE_NOT_FOUND",
    );
  }

  if (String(invoice.type || "").toUpperCase() !== "AR") {
    throw new O2cCollectionsError(
      `Invoice "${invoice.invoiceNumber}" has type "${invoice.type}". O2C receipts only apply to AR invoices.`,
      409,
      "AR_TYPE_REQUIRED",
    );
  }

  const existingPayments = await db
    .select()
    .from(payments)
    .where(
      and(
        eq(payments.invoiceId, invoice.id),
        ne(payments.reconciliationStatus, "REVERSED"),
      ),
    );

  const alreadyPaidCents = existingPayments.reduce(
    (sum, p) => sum + resolvePaymentCents(p),
    0,
  );

  const allocation = allocateReceiptToInvoice({
    invoiceAmountCents: invoice.amountCents,
    alreadyPaidCents,
    receiptCents: input.amountCents,
  });

  if (!allocation.valid) {
    const statusCode =
      allocation.errorCode === "INVALID_RECEIPT_AMOUNT" ? 400 : 409;
    throw new O2cCollectionsError(
      allocation.errorMessage || "Invalid AR receipt allocation.",
      statusCode,
      allocation.errorCode || "RECEIPT_ALLOCATION_FAILED",
    );
  }

  const now = new Date();
  const paymentDate =
    input.paymentDate instanceof Date ? input.paymentDate : now;
  const paymentId = `pay_o2c_${uuidv4().slice(0, 12)}`;
  const fullActor = buildActor(input.actor);

  const [createdPayment] = await db
    .insert(payments)
    .values({
      id: paymentId,
      invoiceId: invoice.id,
      amount: fromCents(allocation.appliedCents),
      amountCents: allocation.appliedCents,
      paymentDate,
      reference: input.reference?.trim() || `CRDT-${invoice.invoiceNumber}`,
      iso20022Ref: input.iso20022Ref?.trim() || null,
      reconciliationStatus: "APPLIED",
      createdAt: now,
      updatedAt: now,
    })
    .returning();

  const [updatedInvoice] = await db
    .update(invoices)
    .set({
      status: allocation.nextInvoiceStatus,
      paidDate:
        allocation.nextInvoiceStatus === "PAID"
          ? paymentDate
          : invoice.paidDate,
      updatedAt: now,
    })
    .where(eq(invoices.id, invoice.id))
    .returning();

  if (allocation.nextInvoiceStatus === "PAID") {
    await db
      .update(arDunningNotices)
      .set({ status: "RESOLVED", updatedAt: now })
      .where(
        and(
          eq(arDunningNotices.invoiceId, invoice.id),
          eq(arDunningNotices.status, "SENT"),
        ),
      );
  }

  let glSyncJobId: string | null = null;
  try {
    const glPayload = await GlSyncService.enqueueInvoiceGlSync({
      invoiceId: invoice.id,
    });
    glSyncJobId = glPayload?.syncJobId ?? null;
  } catch {
    // Non-blocking: receipt & invoice state remain persisted even if ERP queue is offline
  }

  const creditHold = await recomputeCompanyCreditHold(
    invoice.companyId,
    fullActor,
    now.getTime(),
  );

  await outboxBus.publish({
    eventType: "o2c.receipt_applied",
    aggregateType: "invoice",
    aggregateId: invoice.id,
    actor: fullActor,
    payload: {
      paymentId: createdPayment.id,
      invoiceId: invoice.id,
      invoiceNumber: invoice.invoiceNumber,
      companyId: invoice.companyId,
      appliedCents: allocation.appliedCents,
      remainingCents: allocation.remainingCents,
      nextInvoiceStatus: allocation.nextInvoiceStatus,
      iso20022Ref: createdPayment.iso20022Ref,
      glDebitAccount: "101000",
      glCreditAccount: "120000",
      glSyncJobId,
    },
  });

  return {
    payment: createdPayment,
    invoice: updatedInvoice,
    allocation: {
      appliedCents: allocation.appliedCents,
      newPaidTotalCents: allocation.newPaidTotalCents,
      remainingCents: allocation.remainingCents,
      nextInvoiceStatus: allocation.nextInvoiceStatus,
    },
    glJournal: {
      debitAccount: "101000",
      creditAccount: "120000",
      amountCents: allocation.appliedCents,
      currency: invoice.currency,
      glSyncJobId,
    },
    creditHold,
  };
}

// ==== 5. AUTOMATED DUNNING ESCALATION CYCLE ====

export async function runArDunningCycle(
  input: RunArDunningInput = {},
): Promise<RunArDunningResult> {
  const asOfMs = input.asOfMs ?? Date.now();
  const dryRun = Boolean(input.dryRun);
  const fullActor = buildActor(input.actor);

  const aging = await getArAgingSummary({ companyId: input.companyId, asOfMs });
  const existingNotices = await db.select().from(arDunningNotices);
  const existingKeySet = new Set(
    existingNotices.map((n) => `${n.invoiceId}:L${n.dunningLevel}`),
  );

  const noticesIssued: RunArDunningResult["noticesIssued"] = [];
  let skippedDuplicates = 0;
  const affectedCompanies = new Set<string>();
  const now = new Date(asOfMs);

  for (const assessment of aging.assessments) {
    if (assessment.dunningLevel < 1) {
      continue;
    }

    const dedupeKey = `${assessment.invoiceId}:L${assessment.dunningLevel}`;
    if (existingKeySet.has(dedupeKey)) {
      skippedDuplicates += 1;
      continue;
    }

    const noticeId = `dun_${uuidv4().slice(0, 12)}`;
    if (!dryRun) {
      await db.insert(arDunningNotices).values({
        id: noticeId,
        invoiceId: assessment.invoiceId,
        companyId: assessment.companyId,
        dunningLevel: assessment.dunningLevel,
        overdueDays: assessment.overdueDays,
        outstandingCents: assessment.outstandingCents,
        currency: assessment.currency,
        status: "SENT",
        sentAt: now,
        createdBy: null,
        createdAt: now,
        updatedAt: now,
      });

      await db
        .update(invoices)
        .set({ status: "OVERDUE", updatedAt: now })
        .where(
          and(
            eq(invoices.id, assessment.invoiceId),
            eq(invoices.status, "ISSUED"),
          ),
        );

      await outboxBus.publish({
        eventType: "o2c.dunning_escalated",
        aggregateType: "invoice",
        aggregateId: assessment.invoiceId,
        actor: fullActor,
        payload: {
          noticeId,
          invoiceId: assessment.invoiceId,
          invoiceNumber: assessment.invoiceNumber,
          companyId: assessment.companyId,
          dunningLevel: assessment.dunningLevel,
          overdueDays: assessment.overdueDays,
          outstandingCents: assessment.outstandingCents,
          currency: assessment.currency,
        },
      });
    }

    existingKeySet.add(dedupeKey);
    affectedCompanies.add(assessment.companyId);
    noticesIssued.push({
      id: noticeId,
      invoiceId: assessment.invoiceId,
      invoiceNumber: assessment.invoiceNumber,
      companyId: assessment.companyId,
      dunningLevel: assessment.dunningLevel,
      overdueDays: assessment.overdueDays,
      outstandingCents: assessment.outstandingCents,
      currency: assessment.currency,
    });
  }

  const creditHoldsTriggered: string[] = [];
  if (!dryRun) {
    for (const cid of affectedCompanies) {
      const evaluation = await recomputeCompanyCreditHold(
        cid,
        fullActor,
        asOfMs,
      );
      if (evaluation.blocked) {
        creditHoldsTriggered.push(cid);
      }
    }
  }

  return {
    asOfIso: aging.asOfIso,
    dryRun,
    evaluatedInvoices: aging.totalInvoices,
    noticesIssued,
    skippedDuplicates,
    creditHoldsTriggered,
  };
}
