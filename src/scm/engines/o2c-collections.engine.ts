/**
 * @file o2c-collections.engine.ts
 * @description Pure domain engine for ADR 0085 Order-to-Cash (O2C) AR Collections,
 * Aging Buckets, 3-Tier Dunning Escalation, Integer-Cent Receipt Allocation,
 * and Soft-Gate Credit-Hold Evaluation.
 *
 * Strictly framework-independent: zero Drizzle, libSQL, or Fastify imports.
 * @module scm/engines/o2c-collections
 * @see docs/adr/0085-order-to-cash-ar-collections-dunning-and-credit-hold.md
 */

// ==== 1. DOMAIN TYPES & CONSTANTS ====

export type AgingBucketKey =
  "CURRENT" | "DAYS_1_30" | "DAYS_31_60" | "DAYS_61_90" | "DAYS_90_PLUS";

export type DunningLevel = 0 | 1 | 2 | 3;

export type CreditHoldStatus = "CLEAR" | "ON_HOLD" | "OVERRIDE";

export const DUNNING_THRESHOLDS_DAYS = {
  LEVEL_1: 15,
  LEVEL_2: 30,
  LEVEL_3: 60,
} as const;

const MS_PER_DAY = 86_400_000;

export interface O2CInvoiceInput {
  id: string;
  invoiceNumber: string;
  companyId: string;
  companyName?: string;
  amountCents: number;
  paidCents: number;
  currency: string;
  status: string;
  dueDateMs: number | null;
}

export interface AgingInvoiceAssessment {
  invoiceId: string;
  invoiceNumber: string;
  companyId: string;
  currency: string;
  amountCents: number;
  paidCents: number;
  outstandingCents: number;
  overdueDays: number;
  bucket: AgingBucketKey;
  dunningLevel: DunningLevel;
}

export interface CompanyAgingSummary {
  companyId: string;
  companyName: string;
  currency: string;
  totalOutstandingCents: number;
  invoiceCount: number;
  buckets: Record<AgingBucketKey, number>;
  maxOverdueDays: number;
  maxDunningLevel: DunningLevel;
}

export interface ArAgingReport {
  asOfIso: string;
  totalOutstandingCents: number;
  totalInvoices: number;
  buckets: Record<AgingBucketKey, number>;
  byCompany: CompanyAgingSummary[];
  assessments: AgingInvoiceAssessment[];
}

export interface ReceiptAllocationInput {
  invoiceAmountCents: number;
  alreadyPaidCents: number;
  receiptCents: number;
}

export interface ReceiptAllocationResult {
  valid: boolean;
  errorCode?:
    | "INVALID_RECEIPT_AMOUNT"
    | "INVOICE_ALREADY_PAID"
    | "OVERPAYMENT_EXCEEDS_BALANCE";
  errorMessage?: string;
  appliedCents: number;
  newPaidTotalCents: number;
  remainingCents: number;
  nextInvoiceStatus: "PARTIAL" | "PAID";
}

export interface CreditHoldEvaluationInput {
  openExposureCents: number;
  creditLimitCents: number | null;
  maxDunningLevel: DunningLevel;
  existingOverrideUntilMs: number | null;
  existingOverrideBy: string | null;
  asOfMs?: number;
}

export interface CreditHoldEvaluation {
  status: CreditHoldStatus;
  blocked: boolean;
  reason: string | null;
  openExposureCents: number;
  creditLimitCents: number | null;
  utilizationPercent: number | null;
  overrideActive: boolean;
}

// ==== 2. AGING & DUNNING PURE EVALUATORS ====

function emptyBuckets(): Record<AgingBucketKey, number> {
  return {
    CURRENT: 0,
    DAYS_1_30: 0,
    DAYS_31_60: 0,
    DAYS_61_90: 0,
    DAYS_90_PLUS: 0,
  };
}

/**
 * Computes whole overdue days relative to `asOfMs`. Returns 0 if not yet due or no due date.
 */
export function computeOverdueDays(
  dueDateMs: number | null,
  asOfMs: number,
): number {
  if (dueDateMs === null || !Number.isFinite(dueDateMs)) {
    return 0;
  }
  const diffMs = asOfMs - dueDateMs;
  if (diffMs <= 0) {
    return 0;
  }
  return Math.floor(diffMs / MS_PER_DAY);
}

/**
 * Classifies overdue days into standard AR aging buckets.
 */
export function classifyAgingBucket(overdueDays: number): AgingBucketKey {
  if (overdueDays <= 0) return "CURRENT";
  if (overdueDays <= 30) return "DAYS_1_30";
  if (overdueDays <= 60) return "DAYS_31_60";
  if (overdueDays <= 90) return "DAYS_61_90";
  return "DAYS_90_PLUS";
}

/**
 * Maps overdue days into ADR 0085 3-tier dunning escalation levels:
 * - 0: < 15 days overdue
 * - 1: 15–29 days overdue (Friendly Reminder)
 * - 2: 30–59 days overdue (Formal Demand)
 * - 3: >= 60 days overdue (Final Notice + Auto Credit Hold)
 */
export function evaluateDunningLevel(overdueDays: number): DunningLevel {
  if (overdueDays >= DUNNING_THRESHOLDS_DAYS.LEVEL_3) return 3;
  if (overdueDays >= DUNNING_THRESHOLDS_DAYS.LEVEL_2) return 2;
  if (overdueDays >= DUNNING_THRESHOLDS_DAYS.LEVEL_1) return 1;
  return 0;
}

/**
 * Computes a complete AR aging & dunning assessment report across open AR invoices.
 * Skips PAID, DRAFT, and zero-balance invoices.
 */
export function computeArAgingReport(
  invoices: readonly O2CInvoiceInput[],
  asOfMs: number = Date.now(),
): ArAgingReport {
  const globalBuckets = emptyBuckets();
  const companyMap = new Map<string, CompanyAgingSummary>();
  const assessments: AgingInvoiceAssessment[] = [];
  let totalOutstandingCents = 0;

  for (const inv of invoices) {
    const normalizedStatus = String(inv.status || "").toUpperCase();
    if (
      normalizedStatus === "PAID" ||
      normalizedStatus === "DRAFT" ||
      normalizedStatus === "CANCELLED"
    ) {
      continue;
    }

    const amountCents = Math.max(0, Math.trunc(inv.amountCents));
    const paidCents = Math.max(0, Math.trunc(inv.paidCents));
    const outstandingCents = Math.max(0, amountCents - paidCents);
    if (outstandingCents === 0) {
      continue;
    }

    const overdueDays = computeOverdueDays(inv.dueDateMs, asOfMs);
    const bucket = classifyAgingBucket(overdueDays);
    const dunningLevel = evaluateDunningLevel(overdueDays);

    globalBuckets[bucket] += outstandingCents;
    totalOutstandingCents += outstandingCents;

    assessments.push({
      invoiceId: inv.id,
      invoiceNumber: inv.invoiceNumber,
      companyId: inv.companyId,
      currency: inv.currency,
      amountCents,
      paidCents,
      outstandingCents,
      overdueDays,
      bucket,
      dunningLevel,
    });

    const existing = companyMap.get(inv.companyId);
    if (existing) {
      existing.totalOutstandingCents += outstandingCents;
      existing.invoiceCount += 1;
      existing.buckets[bucket] += outstandingCents;
      if (overdueDays > existing.maxOverdueDays)
        existing.maxOverdueDays = overdueDays;
      if (dunningLevel > existing.maxDunningLevel)
        existing.maxDunningLevel = dunningLevel;
    } else {
      const buckets = emptyBuckets();
      buckets[bucket] = outstandingCents;
      companyMap.set(inv.companyId, {
        companyId: inv.companyId,
        companyName: inv.companyName || inv.companyId,
        currency: inv.currency,
        totalOutstandingCents: outstandingCents,
        invoiceCount: 1,
        buckets,
        maxOverdueDays: overdueDays,
        maxDunningLevel: dunningLevel,
      });
    }
  }

  const byCompany = [...companyMap.values()].sort(
    (a, b) => b.totalOutstandingCents - a.totalOutstandingCents,
  );

  return {
    asOfIso: new Date(asOfMs).toISOString(),
    totalOutstandingCents,
    totalInvoices: assessments.length,
    buckets: globalBuckets,
    byCompany,
    assessments,
  };
}

// ==== 3. INTEGER-CENT RECEIPT ALLOCATION ====

/**
 * Allocates an incoming customer receipt (in minor units / cents) against an AR invoice.
 * Rejects non-positive receipts, already-settled invoices, and overpayments.
 */
export function allocateReceiptToInvoice(
  input: ReceiptAllocationInput,
): ReceiptAllocationResult {
  const invoiceAmountCents = Math.max(0, Math.trunc(input.invoiceAmountCents));
  const alreadyPaidCents = Math.max(0, Math.trunc(input.alreadyPaidCents));
  const receiptCents = Math.trunc(input.receiptCents);

  if (!Number.isFinite(receiptCents) || receiptCents <= 0) {
    return {
      valid: false,
      errorCode: "INVALID_RECEIPT_AMOUNT",
      errorMessage:
        "Receipt amount must be a positive integer in minor units (cents).",
      appliedCents: 0,
      newPaidTotalCents: alreadyPaidCents,
      remainingCents: Math.max(0, invoiceAmountCents - alreadyPaidCents),
      nextInvoiceStatus:
        alreadyPaidCents >= invoiceAmountCents ? "PAID" : "PARTIAL",
    };
  }

  const currentBalance = Math.max(0, invoiceAmountCents - alreadyPaidCents);
  if (currentBalance === 0) {
    return {
      valid: false,
      errorCode: "INVOICE_ALREADY_PAID",
      errorMessage: "AR invoice has zero remaining balance.",
      appliedCents: 0,
      newPaidTotalCents: alreadyPaidCents,
      remainingCents: 0,
      nextInvoiceStatus: "PAID",
    };
  }

  if (receiptCents > currentBalance) {
    return {
      valid: false,
      errorCode: "OVERPAYMENT_EXCEEDS_BALANCE",
      errorMessage: `Receipt (${receiptCents} cents) exceeds remaining AR balance (${currentBalance} cents).`,
      appliedCents: 0,
      newPaidTotalCents: alreadyPaidCents,
      remainingCents: currentBalance,
      nextInvoiceStatus: "PARTIAL",
    };
  }

  const newPaidTotalCents = alreadyPaidCents + receiptCents;
  const remainingCents = invoiceAmountCents - newPaidTotalCents;

  return {
    valid: true,
    appliedCents: receiptCents,
    newPaidTotalCents,
    remainingCents,
    nextInvoiceStatus: remainingCents === 0 ? "PAID" : "PARTIAL",
  };
}

// ==== 4. SOFT-GATE CREDIT-HOLD EVALUATION ====

/**
 * Evaluates a customer's credit-hold status under ADR 0085 policy:
 * - Triggers ON_HOLD when `openExposureCents > creditLimitCents` (if a positive credit limit is set)
 *   OR when `maxDunningLevel >= 3` (60+ days overdue).
 * - Honors an active Finance override (`existingOverrideUntilMs > asOfMs`), returning `status: "OVERRIDE"`
 *   and `blocked: false` until the override expires.
 */
export function evaluateCreditHold(
  input: CreditHoldEvaluationInput,
): CreditHoldEvaluation {
  const asOfMs = input.asOfMs ?? Date.now();
  const openExposureCents = Math.max(0, Math.trunc(input.openExposureCents));
  const creditLimitCents =
    input.creditLimitCents !== null &&
    Number.isFinite(input.creditLimitCents) &&
    input.creditLimitCents > 0
      ? Math.trunc(input.creditLimitCents)
      : null;

  const utilizationPercent =
    creditLimitCents !== null
      ? Math.round((openExposureCents / creditLimitCents) * 10_000) / 100
      : null;

  const limitBreached =
    creditLimitCents !== null && openExposureCents > creditLimitCents;
  const severeOverdue = input.maxDunningLevel >= 3;

  const reasons: string[] = [];
  if (limitBreached) {
    reasons.push(
      `Open AR exposure (${openExposureCents} cents) exceeds credit limit (${creditLimitCents} cents)`,
    );
  }
  if (severeOverdue) {
    reasons.push(
      "Customer has AR invoices at Dunning Level 3 (60+ days overdue)",
    );
  }

  const overrideActive = Boolean(
    input.existingOverrideUntilMs !== null &&
    Number.isFinite(input.existingOverrideUntilMs) &&
    input.existingOverrideUntilMs > asOfMs &&
    input.existingOverrideBy,
  );

  if (reasons.length === 0) {
    return {
      status: "CLEAR",
      blocked: false,
      reason: null,
      openExposureCents,
      creditLimitCents,
      utilizationPercent,
      overrideActive: false,
    };
  }

  const joinedReason = reasons.join("; ");
  if (overrideActive) {
    return {
      status: "OVERRIDE",
      blocked: false,
      reason: `Finance override active (${input.existingOverrideBy}): ${joinedReason}`,
      openExposureCents,
      creditLimitCents,
      utilizationPercent,
      overrideActive: true,
    };
  }

  return {
    status: "ON_HOLD",
    blocked: true,
    reason: joinedReason,
    openExposureCents,
    creditLimitCents,
    utilizationPercent,
    overrideActive: false,
  };
}
