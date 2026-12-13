/**
 * @file ArCollections.tsx
 * @description ADR 0085 Order-to-Cash (O2C) AR Collections, Aging Buckets,
 * Automated Dunning Escalation, and Soft-Gate Credit-Hold Workbench tab.
 * Zero mocks — 100% live SQLite/Fastify binding with SSE cache invalidation.
 * @module @atlas/frontend/components/Invoicing/Tab/ArCollections
 * @see {@link docs/adr/0085-order-to-cash-ar-collections-dunning-and-credit-hold.md}
 */

import React, { useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  CreditCard,
  RefreshCw,
  ShieldAlert,
  Send,
} from "lucide-react";
import { Button } from "@atlas/ui";
import {
  apiFetch,
  useApiQuery,
  useQueryClient,
} from "../../../hooks/useApiQuery";
import { notify } from "../../../store/useUiFeedbackStore";
import { RecordReceiptModal } from "../Modal/RecordReceipt";
import { CreditHoldOverrideModal } from "../Modal/CreditHoldOverride";
import {
  formatMinorUnits,
  type AgingInvoiceAssessment,
  type ArAgingReport,
  type CompanyAgingSummary,
  type DunningLevel,
  type RunArDunningResponse,
} from "../types";

const BUCKET_META = [
  { key: "CURRENT", label: "Current (Not Due)", accent: "text-emerald-300" },
  { key: "DAYS_1_30", label: "1–30 Days", accent: "text-sky-300" },
  { key: "DAYS_31_60", label: "31–60 Days", accent: "text-amber-300" },
  { key: "DAYS_61_90", label: "61–90 Days", accent: "text-orange-300" },
  { key: "DAYS_90_PLUS", label: "90+ Days", accent: "text-rose-300" },
] as const;

function dunningBadgeClass(level: DunningLevel): string {
  if (level >= 3) {
    return "bg-rose-500/20 text-rose-200 border-rose-500/40";
  }
  if (level === 2) {
    return "bg-amber-500/20 text-amber-200 border-amber-500/40";
  }
  if (level === 1) {
    return "bg-sky-500/20 text-sky-200 border-sky-500/40";
  }
  return "bg-emerald-500/15 text-emerald-200 border-emerald-500/30";
}

function dunningLabel(level: DunningLevel): string {
  if (level === 3) return "L3 Final (60+d)";
  if (level === 2) return "L2 Demand (30+d)";
  if (level === 1) return "L1 Reminder (15+d)";
  return "Current";
}

export const ArCollectionsTab: React.FC = () => {
  const queryClient = useQueryClient();
  const [receiptTarget, setReceiptTarget] =
    useState<AgingInvoiceAssessment | null>(null);
  const [overrideTarget, setOverrideTarget] =
    useState<CompanyAgingSummary | null>(null);
  const [runningDunning, setRunningDunning] = useState<boolean>(false);
  const [lastDunningSummary, setLastDunningSummary] = useState<string | null>(
    null,
  );

  const {
    data: aging,
    isLoading,
    isFetching,
    error,
    refetch,
  } = useApiQuery<ArAgingReport>(["o2c-aging"], "/finance/o2c/aging");

  const invalidateO2cQueries = () => {
    void queryClient.invalidateQueries({ queryKey: ["o2c-aging"] });
    void queryClient.invalidateQueries({ queryKey: ["o2c-credit-hold"] });
    void queryClient.invalidateQueries({ queryKey: ["invoices"] });
  };

  const handleRunDunning = async (dryRun: boolean) => {
    try {
      setRunningDunning(true);
      const res = await apiFetch<RunArDunningResponse>(
        "/finance/o2c/dunning/run",
        {
          method: "POST",
          body: JSON.stringify({ dryRun }),
        },
      );
      const prefix = dryRun ? "Dunning Dry-Run" : "Dunning Cycle Executed";
      const summary = `${prefix}: ${res.noticesIssued.length} notice(s) ${dryRun ? "eligible" : "issued"}, ${res.skippedDuplicates} already sent, ${res.creditHoldsTriggered.length} credit hold(s) triggered.`;
      setLastDunningSummary(summary);
      notify.success(summary, "AR Collections (O2C)");
      if (!dryRun) {
        invalidateO2cQueries();
      }
    } catch (err: unknown) {
      notify.error(
        err instanceof Error ? err.message : "Failed to run dunning cycle.",
        "AR Collections (O2C)",
      );
    } finally {
      setRunningDunning(false);
    }
  };

  const primaryCurrency = aging?.byCompany?.[0]?.currency || "EUR";

  return (
    <div className="space-y-6" data-testid="o2c-ar-collections-tab">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-white/5 border border-white/10 p-4">
        <div>
          <h2 className="text-base font-bold text-white">
            AR Collections, Aging &amp; Automated Dunning (ADR 0085)
          </h2>
          <p className="text-xs text-slate-400">
            Live integer-cent receivables exposure, 3-tier dunning escalation
            (15d / 30d / 60d), ISO 20022 CRDT receipts, and soft-gate credit
            holds.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="outline"
            disabled={isFetching}
            onClick={() => void refetch()}
            className="text-xs border-white/15 text-slate-200"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 mr-1.5 ${isFetching ? "animate-spin" : ""}`}
            />
            Refresh
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={runningDunning}
            onClick={() => void handleRunDunning(true)}
            className="text-xs border-amber-500/40 text-amber-200 hover:bg-amber-500/10"
          >
            <Clock className="w-3.5 h-3.5 mr-1.5" />
            Preview Dunning (Dry-Run)
          </Button>
          <Button
            type="button"
            disabled={runningDunning}
            onClick={() => void handleRunDunning(false)}
            className="text-xs bg-indigo-600 hover:bg-indigo-500 text-white"
          >
            <Send className="w-3.5 h-3.5 mr-1.5" />
            {runningDunning ? "Running..." : "Run Dunning Cycle"}
          </Button>
        </div>
      </div>

      {lastDunningSummary && (
        <div
          role="status"
          className="rounded-2xl bg-emerald-500/10 border border-emerald-500/30 px-4 py-3 text-xs text-emerald-200 flex items-center justify-between gap-3"
        >
          <span className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            {lastDunningSummary}
          </span>
          <button
            type="button"
            onClick={() => setLastDunningSummary(null)}
            className="underline text-emerald-300 hover:text-white"
          >
            Dismiss
          </button>
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="rounded-2xl bg-rose-500/10 border border-rose-500/30 px-4 py-3 text-xs text-rose-200 flex items-center gap-2"
        >
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>Failed to load AR aging summary: {error.message}</span>
        </div>
      )}

      {/* 5 Aging Bucket KPI Cards + Total */}
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
        <div className="rounded-2xl bg-white/5 border border-white/10 p-4">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            Total Open AR
          </p>
          <p
            data-testid="o2c-total-outstanding"
            className="text-xl font-bold text-white mt-1"
          >
            {isLoading
              ? "..."
              : formatMinorUnits(
                  aging?.totalOutstandingCents ?? 0,
                  primaryCurrency,
                )}
          </p>
          <p className="text-[11px] text-slate-400 mt-0.5">
            {aging?.totalInvoices ?? 0} open invoice(s)
          </p>
        </div>
        {BUCKET_META.map((b) => (
          <div
            key={b.key}
            data-testid={`o2c-bucket-${b.key}`}
            className="rounded-2xl bg-white/5 border border-white/10 p-4"
          >
            <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              {b.label}
            </p>
            <p className={`text-lg font-bold mt-1 ${b.accent}`}>
              {isLoading
                ? "..."
                : formatMinorUnits(
                    aging?.buckets?.[b.key] ?? 0,
                    primaryCurrency,
                  )}
            </p>
          </div>
        ))}
      </div>

      {/* Per-Company Exposure & Credit-Hold Table */}
      <div className="rounded-2xl bg-white/5 border border-white/10 overflow-hidden">
        <div className="px-4 py-3 border-b border-white/10 flex items-center justify-between">
          <h3 className="text-sm font-bold text-white">
            Customer AR Exposure &amp; Credit-Hold Governance
          </h3>
          <span className="text-xs text-slate-400">
            {aging?.byCompany?.length ?? 0} customer(s) with open balance
          </span>
        </div>
        <div
          role="region"
          aria-label="Customer AR exposure table"
          className="overflow-x-auto"
        >
          <table className="w-full text-left text-xs">
            <thead className="bg-white/5 text-slate-300 uppercase text-[11px]">
              <tr>
                <th className="px-4 py-3">Customer</th>
                <th className="px-4 py-3">Open Invoices</th>
                <th className="px-4 py-3">Total Exposure</th>
                <th className="px-4 py-3">Max Overdue</th>
                <th className="px-4 py-3">Dunning Tier</th>
                <th className="px-4 py-3 text-right">Credit Governance</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/10 text-slate-200">
              {!aging || aging.byCompany.length === 0 ? (
                <tr>
                  <td
                    colSpan={6}
                    className="px-4 py-6 text-center text-slate-400"
                  >
                    No open AR balances across customer accounts.
                  </td>
                </tr>
              ) : (
                aging.byCompany.map((comp) => (
                  <tr key={comp.companyId} className="hover:bg-white/5">
                    <td className="px-4 py-3 font-semibold text-white">
                      {comp.companyName}
                    </td>
                    <td className="px-4 py-3">{comp.invoiceCount}</td>
                    <td className="px-4 py-3 font-mono font-semibold text-white">
                      {formatMinorUnits(
                        comp.totalOutstandingCents,
                        comp.currency,
                      )}
                    </td>
                    <td className="px-4 py-3">
                      {comp.maxOverdueDays > 0
                        ? `${comp.maxOverdueDays}d`
                        : "On time"}
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold border ${dunningBadgeClass(comp.maxDunningLevel)}`}
                      >
                        {dunningLabel(comp.maxDunningLevel)}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-right">
                      <Button
                        type="button"
                        variant="outline"
                        onClick={() => setOverrideTarget(comp)}
                        className="text-xs h-7 px-2.5 border-amber-500/40 text-amber-200 hover:bg-amber-500/15"
                      >
                        <ShieldAlert className="w-3.5 h-3.5 mr-1" />
                        Override Hold
                      </Button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Open AR Invoices Assessment Table */}
      <div className="rounded-2xl bg-white/5 border border-white/10 overflow-hidden">
        <div className="px-4 py-3 border-b border-white/10 flex items-center justify-between">
          <h3 className="text-sm font-bold text-white">
            Open AR Invoices — CRDT Receipt Settlement
          </h3>
          <span className="text-xs text-slate-400">
            {aging?.assessments?.length ?? 0} invoice(s)
          </span>
        </div>
        <div
          role="region"
          aria-label="Open AR invoices table"
          className="overflow-x-auto"
        >
          <table className="w-full text-left text-xs">
            <thead className="bg-white/5 text-slate-300 uppercase text-[11px]">
              <tr>
                <th className="px-4 py-3">Invoice #</th>
                <th className="px-4 py-3">Total</th>
                <th className="px-4 py-3">Paid</th>
                <th className="px-4 py-3">Outstanding</th>
                <th className="px-4 py-3">Overdue</th>
                <th className="px-4 py-3">Dunning</th>
                <th className="px-4 py-3 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/10 text-slate-200">
              {!aging || aging.assessments.length === 0 ? (
                <tr>
                  <td
                    colSpan={7}
                    className="px-4 py-6 text-center text-slate-400"
                  >
                    All AR invoices are settled.
                  </td>
                </tr>
              ) : (
                aging.assessments.map((inv) => (
                  <tr key={inv.invoiceId} className="hover:bg-white/5">
                    <td className="px-4 py-3 font-mono font-semibold text-white">
                      {inv.invoiceNumber}
                    </td>
                    <td className="px-4 py-3 font-mono">
                      {formatMinorUnits(inv.amountCents, inv.currency)}
                    </td>
                    <td className="px-4 py-3 font-mono text-emerald-300">
                      {formatMinorUnits(inv.paidCents, inv.currency)}
                    </td>
                    <td className="px-4 py-3 font-mono font-semibold text-white">
                      {formatMinorUnits(inv.outstandingCents, inv.currency)}
                    </td>
                    <td className="px-4 py-3">
                      {inv.overdueDays > 0 ? `${inv.overdueDays}d` : "0d"}
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold border ${dunningBadgeClass(inv.dunningLevel)}`}
                      >
                        {dunningLabel(inv.dunningLevel)}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-right">
                      <Button
                        type="button"
                        onClick={() => setReceiptTarget(inv)}
                        className="text-xs h-7 px-2.5 bg-emerald-600 hover:bg-emerald-500 text-white"
                      >
                        <CreditCard className="w-3.5 h-3.5 mr-1" />
                        Record Receipt
                      </Button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {receiptTarget && (
        <RecordReceiptModal
          invoice={receiptTarget}
          onClose={() => setReceiptTarget(null)}
          onSuccess={(res) => {
            setReceiptTarget(null);
            notify.success(
              `Applied ${formatMinorUnits(res.allocation.appliedCents, res.glJournal.currency)} (GL ${res.glJournal.debitAccount}/${res.glJournal.creditAccount}) — Invoice now ${res.allocation.nextInvoiceStatus}.`,
              "AR Collections (O2C)",
            );
            invalidateO2cQueries();
          }}
        />
      )}

      {overrideTarget && (
        <CreditHoldOverrideModal
          company={overrideTarget}
          onClose={() => setOverrideTarget(null)}
          onSuccess={(message) => {
            setOverrideTarget(null);
            notify.success(message, "Credit Hold Override");
            invalidateO2cQueries();
          }}
        />
      )}
    </div>
  );
};
