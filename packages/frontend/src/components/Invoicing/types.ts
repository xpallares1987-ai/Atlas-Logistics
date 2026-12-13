/**
 * @file types.ts
 * @description Shared TypeScript contracts and currency helpers for ADR 0085
 * Order-to-Cash (O2C) AR Collections, Dunning, and Credit-Hold Workbench UI.
 * @module @atlas/frontend/components/Invoicing/types
 * @see {@link docs/adr/0085-order-to-cash-ar-collections-dunning-and-credit-hold.md}
 */

export type AgingBucketKey =
  "CURRENT" | "DAYS_1_30" | "DAYS_31_60" | "DAYS_61_90" | "DAYS_90_PLUS";

export type DunningLevel = 0 | 1 | 2 | 3;

export type CreditHoldStatus = "CLEAR" | "ON_HOLD" | "OVERRIDE";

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

export interface CreditHoldStatusResponse {
  companyId: string;
  status: CreditHoldStatus;
  blocked: boolean;
  reason: string | null;
  openExposureCents: number;
  creditLimitCents: number | null;
  utilizationPercent: number | null;
  overrideActive: boolean;
}

export interface RunArDunningResponse {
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

export interface ApplyArReceiptResponse {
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
  creditHold: {
    status: CreditHoldStatus;
    blocked: boolean;
  };
}

/**
 * Formats integer minor units (cents) into a localized currency string without float drift.
 */
export function formatMinorUnits(
  cents: number,
  currency: string = "EUR",
): string {
  const safeCents = Number.isFinite(cents) ? Math.trunc(cents) : 0;
  const amount = safeCents / 100;
  try {
    return new Intl.NumberFormat("en-US", {
      style: "currency",
      currency: currency || "EUR",
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(amount);
  } catch {
    return `${currency || "EUR"} ${amount.toFixed(2)}`;
  }
}
