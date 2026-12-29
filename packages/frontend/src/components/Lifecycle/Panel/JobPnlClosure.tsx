/**
 * @file JobPnlClosure.tsx
 * @description ADR 0083 Phase 3B Unified Accrual-vs-Actual Job P&L & Financial Closure Panel
 * for Shipment 360° (`GET /api/shipments/:id/job-pnl`). Displays GL `700000` AR revenue,
 * categorized operational accruals (Freight, D&D, WMS/CFS), actual GL `600000` AP bills +
 * Suplidos `475000`, net margin, and strict financial closure status with invoice deep-links.
 * @module @atlas/frontend/components/Lifecycle/Panel/JobPnlClosure
 * @see {@link docs/adr/0083-procure-to-pay-financial-closure-and-execution-cohesion.md}
 */

import { useTranslation } from "react-i18next";
import { Link, useNavigate } from "react-router-dom";
import {
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  Clock,
  DollarSign,
  FileSpreadsheet,
  TrendingUp,
} from "lucide-react";
import { useApiQuery } from "../../../hooks/useApiQuery";

// ============================================================================
// TYPES
// ============================================================================

export interface JobPnlInvoiceItem {
  id: string;
  invoiceNumber: string;
  type: string;
  status: string;
  matchStatus: string | null;
  amountCents: number;
  amount: number;
  expectedAccrualCents: number | null;
  varianceCents: number | null;
  payoutTransmissionId: string | null;
  currency: string;
}

export interface ShipmentJobPnlResponse {
  shipmentId: string;
  trackingNumber: string | null;
  companyId: string;
  currency: string;
  revenue: {
    quoteSellBaselineCents: number;
    arBilledTotalCents: number;
    arPaidTotalCents: number;
    gl700000OperationalCents: number;
    gl475000SuplidosCents: number;
    effectiveRevenueCents: number;
    effectiveRevenue: number;
  };
  accruals: {
    freightBuyCents: number;
    demurrageDetentionCents: number;
    wmsCfsCents: number;
    customsDisbursementCents: number;
    otherCents: number;
    totalAccruedCents: number;
    reconciledAccrualCents: number;
    unreconciledAccrualCents: number;
  };
  payables: {
    apBilledTotalCents: number;
    apApprovedTotalCents: number;
    apPaidTotalCents: number;
    gl600000OperationalCents: number;
    gl475000SuplidosCents: number;
    totalVarianceCents: number;
    disputedCount: number;
    pendingApprovalCount: number;
    approvedCount: number;
    paidCount: number;
    unmatchedCount: number;
  };
  profitability: {
    effectiveCostCents: number;
    effectiveCost: number;
    grossMarginCents: number;
    grossMargin: number;
    grossMarginPercent: number;
    accrualVsActualVarianceCents: number;
  };
  closure: {
    allArSettled: boolean;
    allApSettled: boolean;
    isFinanciallyClosed: boolean;
    blockers: string[];
  };
  arInvoices: JobPnlInvoiceItem[];
  apInvoices: JobPnlInvoiceItem[];
  consolidationShares?: {
    costId: string;
    consolidationId: string;
    consolidationNumber: string;
    amount: number;
    currency: string;
  }[];
}

export interface JobPnlClosurePanelProps {
  shipmentId: string | null;
}

function fmtCents(cents: number, currency: string): string {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: currency || "EUR",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(cents / 100);
}

// ============================================================================
// COMPONENT
// ============================================================================

export function JobPnlClosurePanel({ shipmentId }: JobPnlClosurePanelProps) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { data: pnl, isLoading } = useApiQuery<ShipmentJobPnlResponse>(
    ["shipment-job-pnl", shipmentId || "none"],
    `/shipments/${encodeURIComponent(shipmentId || "")}/job-pnl`,
    { enabled: Boolean(shipmentId), retry: false },
  );

  if (!shipmentId || isLoading || !pnl) {
    return null;
  }

  const ccy = pnl.currency || "EUR";
  const closed = pnl.closure.isFinanciallyClosed;
  const marginPositive = pnl.profitability.grossMarginCents >= 0;

  return (
    <section
      data-testid="shipment-job-pnl-panel"
      aria-label="Unified Job P&L and Financial Closure"
      className="rounded-2xl border border-slate-700/80 bg-slate-900/95 p-5 shadow-lg space-y-4"
    >
      {/* Header + Closure Badge */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="p-2 rounded-xl bg-indigo-950 border border-indigo-500/40 text-indigo-200">
            <FileSpreadsheet className="w-4 h-4" aria-hidden="true" />
          </div>
          <div>
            <h3 className="text-sm font-bold text-white">
              Unified Job P&amp;L &amp; Financial Closure (AR + AP)
            </h3>
            <p className="text-xs text-slate-300">
              Accrual-vs-Actual Profitability — GL 700000 Revenue, GL 600000 AP
              Cost &amp; GL 475000 Suplidos
            </p>
          </div>
        </div>

        <span
          data-testid="job-pnl-closure-badge"
          className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold ${
            closed ? "bg-emerald-700 text-white" : "bg-amber-800 text-white"
          }`}
        >
          {closed ? (
            <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
          ) : (
            <Clock className="w-3.5 h-3.5" aria-hidden="true" />
          )}
          {closed ? "Financially Closed" : "Open — Pending Closure"}
        </span>
      </div>

      {/* 4-Column Financial KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="rounded-xl border border-slate-700/80 bg-slate-950/90 p-3.5">
          <div className="flex items-center justify-between text-[11px] uppercase tracking-wider text-slate-300 font-semibold">
            <span>AR Revenue (GL 700000)</span>
            <DollarSign
              className="w-3.5 h-3.5 text-emerald-300"
              aria-hidden="true"
            />
          </div>
          <p
            data-testid="job-pnl-revenue"
            className="mt-1.5 text-lg font-bold text-white font-mono"
          >
            {fmtCents(pnl.revenue.effectiveRevenueCents, ccy)}
          </p>
          <p className="mt-1 text-[11px] text-slate-300">
            Paid: {fmtCents(pnl.revenue.arPaidTotalCents, ccy)}
            {pnl.revenue.gl475000SuplidosCents > 0
              ? ` · Suplidos: ${fmtCents(pnl.revenue.gl475000SuplidosCents, ccy)}`
              : ""}
          </p>
        </div>

        <div className="rounded-xl border border-slate-700/80 bg-slate-950/90 p-3.5">
          <div className="text-[11px] uppercase tracking-wider text-slate-300 font-semibold">
            Accrued Costs (Ops)
          </div>
          <p
            data-testid="job-pnl-accruals"
            className="mt-1.5 text-lg font-bold text-white font-mono"
          >
            {fmtCents(pnl.accruals.totalAccruedCents, ccy)}
          </p>
          <p className="mt-1 text-[11px] text-slate-300">
            Freight: {fmtCents(pnl.accruals.freightBuyCents, ccy)} · D&amp;D:{" "}
            {fmtCents(pnl.accruals.demurrageDetentionCents, ccy)} · WMS/CFS:{" "}
            {fmtCents(pnl.accruals.wmsCfsCents, ccy)}
          </p>
        </div>

        <div className="rounded-xl border border-slate-700/80 bg-slate-950/90 p-3.5">
          <div className="text-[11px] uppercase tracking-wider text-slate-300 font-semibold">
            AP Vendor Actuals (GL 600000)
          </div>
          <p
            data-testid="job-pnl-ap-actuals"
            className="mt-1.5 text-lg font-bold text-white font-mono"
          >
            {fmtCents(pnl.payables.apBilledTotalCents, ccy)}
          </p>
          <p className="mt-1 text-[11px] text-slate-300">
            Paid: {fmtCents(pnl.payables.apPaidTotalCents, ccy)} ·{" "}
            {pnl.payables.paidCount} paid / {pnl.apInvoices.length} bills
          </p>
        </div>

        <div className="rounded-xl border border-slate-700/80 bg-slate-950/90 p-3.5">
          <div className="flex items-center justify-between text-[11px] uppercase tracking-wider text-slate-300 font-semibold">
            <span>Net Job Margin</span>
            <TrendingUp
              className={`w-3.5 h-3.5 ${marginPositive ? "text-emerald-300" : "text-rose-300"}`}
              aria-hidden="true"
            />
          </div>
          <p
            data-testid="job-pnl-margin"
            className={`mt-1.5 text-lg font-bold font-mono ${
              marginPositive ? "text-emerald-300" : "text-rose-300"
            }`}
          >
            {fmtCents(pnl.profitability.grossMarginCents, ccy)} (
            {pnl.profitability.grossMarginPercent.toFixed(1)}%)
          </p>
          <p className="mt-1 text-[11px] text-slate-300">
            Effective Cost:{" "}
            {fmtCents(pnl.profitability.effectiveCostCents, ccy)}
          </p>
        </div>
      </div>

      {/* Closure Blockers (if open) */}
      {!closed && pnl.closure.blockers.length > 0 && (
        <div
          data-testid="job-pnl-blockers"
          className="rounded-xl border border-amber-500/40 bg-amber-950/60 px-3.5 py-2.5 flex flex-wrap items-center gap-2 text-xs text-amber-100"
        >
          <AlertTriangle
            className="w-4 h-4 shrink-0 text-amber-300"
            aria-hidden="true"
          />
          <span className="font-semibold">Closure Blockers:</span>
          {pnl.closure.blockers.map((blocker) => (
            <span
              key={blocker}
              className="px-2 py-0.5 rounded-md bg-slate-900/80 border border-amber-500/40 text-amber-100"
            >
              {blocker}
            </span>
          ))}
        </div>
      )}

      {/* Shares of a consolidation's master cost, counted as open cost */}
      {(pnl.consolidationShares?.length ?? 0) > 0 && (
        <ul className="flex flex-wrap gap-2 text-xs text-slate-200">
          {pnl.consolidationShares?.map((share) => (
            <li
              key={share.costId}
              className="rounded-lg border border-slate-600 bg-slate-800 px-2.5 py-1"
            >
              <Link
                to={`/consolidations/${encodeURIComponent(share.consolidationId)}`}
                className="text-sky-300 underline"
              >
                {t("consolidations.fromConsolidation", {
                  number: share.consolidationNumber,
                })}
              </Link>{" "}
              · {fmtCents(Math.round(share.amount * 100), share.currency)}
            </li>
          ))}
        </ul>
      )}

      {/* Linked AR & AP Invoice Deep-Links */}
      {(pnl.arInvoices.length > 0 || pnl.apInvoices.length > 0) && (
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="text-[11px] font-bold uppercase tracking-wider text-slate-300">
            Linked Ledger Docs:
          </span>
          {[...pnl.arInvoices, ...pnl.apInvoices].map((inv) => (
            <button
              key={inv.id}
              type="button"
              onClick={() =>
                navigate(`/invoices?invoiceId=${encodeURIComponent(inv.id)}`)
              }
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-600 text-slate-100 font-mono transition-colors"
            >
              <span
                className={`text-[10px] font-bold ${
                  inv.type === "AR" ? "text-emerald-300" : "text-amber-300"
                }`}
              >
                {inv.type}
              </span>
              <span>{inv.invoiceNumber}</span>
              <span className="text-slate-300">
                ({inv.matchStatus || inv.status})
              </span>
              <ArrowUpRight
                className="w-3 h-3 text-slate-300"
                aria-hidden="true"
              />
            </button>
          ))}
        </div>
      )}
    </section>
  );
}
