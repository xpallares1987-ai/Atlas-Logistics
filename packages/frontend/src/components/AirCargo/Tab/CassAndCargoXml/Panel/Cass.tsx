/**
 * @file Cass.tsx
 * @description CASS 3-way billing reconciler panel: audit execution form,
 * historical statement batch feed, and active discrepancy breakdown report.
 * @module @atlas/frontend/components/AirCargo/Tab/CassAndCargoXml/Panel/Cass
 */

import React from "react";
import { RefreshCw, ShieldCheck, Receipt } from "lucide-react";
import type { CassStatementBatch, CassReconciliationReport } from "../types";

export interface CassPanelProps {
  airlineCode: string;
  setAirlineCode: (val: string) => void;
  airlineName: string;
  setAirlineName: (val: string) => void;
  billingPeriod: string;
  setBillingPeriod: (val: string) => void;
  toleranceEur: number;
  setToleranceEur: (val: number) => void;
  isReconciling: boolean;
  loading: boolean;
  cassBatches: CassStatementBatch[];
  reconciliationReport: CassReconciliationReport | null;
  onRunReconciliation: (e: React.FormEvent) => void;
}

export function CassReconcilerView({
  airlineCode,
  setAirlineCode,
  airlineName,
  setAirlineName,
  billingPeriod,
  setBillingPeriod,
  toleranceEur,
  setToleranceEur,
  isReconciling,
  loading,
  cassBatches,
  reconciliationReport,
  onRunReconciliation,
}: CassPanelProps) {
  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
      {/* Left Column: Reconciler Run (5 cols) */}
      <div className="lg:col-span-5 space-y-5">
        <div className="bg-slate-900 border border-slate-800 rounded-xl p-5 shadow-sm space-y-4">
          <h3 className="text-sm font-semibold text-white uppercase tracking-wider flex items-center gap-2">
            <Receipt className="w-4 h-4 text-indigo-400" />
            Execute CASS Statement 3-Way Match
          </h3>
          <p className="text-xs text-slate-400">
            Audit airline billing files against internal shipment financial
            accruals. Auto-flags rate, weight, and surcharge discrepancies
            exceeding tolerance.
          </p>

          <form onSubmit={onRunReconciliation} className="space-y-3 text-xs">
            <div>
              <label className="block text-slate-300 font-medium mb-1">
                Airline IATA Code & Name
              </label>
              <div className="grid grid-cols-3 gap-2">
                <input
                  type="text"
                  required
                  placeholder="074"
                  value={airlineCode}
                  onChange={(e) => setAirlineCode(e.target.value)}
                  className="px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-slate-200 font-mono"
                />
                <input
                  type="text"
                  required
                  placeholder="Iberia Lineas Aereas"
                  value={airlineName}
                  onChange={(e) => setAirlineName(e.target.value)}
                  className="col-span-2 px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-slate-200"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-slate-300 font-medium mb-1">
                  Billing Period
                </label>
                <input
                  type="text"
                  required
                  placeholder="2026-11-B2"
                  value={billingPeriod}
                  onChange={(e) => setBillingPeriod(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-slate-200 font-mono"
                />
              </div>

              <div>
                <label className="block text-slate-300 font-medium mb-1">
                  Tolerance Threshold (€)
                </label>
                <input
                  type="number"
                  step="0.1"
                  required
                  value={toleranceEur}
                  onChange={(e) => setToleranceEur(parseFloat(e.target.value))}
                  className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-slate-200"
                />
              </div>
            </div>

            <div className="p-3 bg-slate-950/60 border border-slate-800 rounded-lg text-slate-400 text-[11px] space-y-1">
              <div className="flex justify-between">
                <span>Validation Rule:</span>
                <span className="text-slate-200 font-mono">
                  IATA Resolution 600a Mod-7
                </span>
              </div>
              <div className="flex justify-between">
                <span>Audit Scope:</span>
                <span className="text-slate-200">
                  Weight + Base Rate + FSC + SCC
                </span>
              </div>
              <div className="flex justify-between">
                <span>Action on Discrepancy:</span>
                <span className="text-amber-400 font-medium">
                  Flag for Airline Dispute
                </span>
              </div>
            </div>

            <button
              type="submit"
              disabled={isReconciling}
              className="w-full py-2.5 bg-indigo-600 hover:bg-indigo-500 text-white rounded-lg font-bold transition flex items-center justify-center gap-2 shadow-md shadow-indigo-500/20 disabled:opacity-50"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${isReconciling ? "animate-spin" : ""}`}
              />
              {isReconciling
                ? "Reconciling CASS Lines..."
                : "Execute 3-Way Match Audit"}
            </button>
          </form>
        </div>

        {/* Historical Batches */}
        <div className="bg-slate-900 border border-slate-800 rounded-xl p-4 shadow-sm">
          <h4 className="text-xs font-semibold text-slate-300 uppercase tracking-wider mb-3">
            Historical Reconciliation Batches ({cassBatches.length})
          </h4>
          {loading ? (
            <div className="py-6 text-center text-slate-500 text-xs">
              Loading batches...
            </div>
          ) : cassBatches.length === 0 ? (
            <div className="py-6 text-center text-slate-500 text-xs">
              Zero historical batches.
            </div>
          ) : (
            <div className="space-y-2 max-h-[300px] overflow-y-auto pr-1">
              {cassBatches.map((b) => (
                <div
                  key={b.id}
                  className="p-3 bg-slate-950/50 border border-slate-800 rounded-lg text-xs space-y-1"
                >
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-white font-mono">
                      {b.airlineName} ({b.airlineCode})
                    </span>
                    <span
                      className={`text-[10px] px-2 py-0.5 rounded-full font-bold uppercase ${
                        b.status === "RECONCILED"
                          ? "bg-emerald-500/20 text-emerald-300 border border-emerald-500/30"
                          : "bg-amber-500/20 text-amber-300 border border-amber-500/30"
                      }`}
                    >
                      {b.status}
                    </span>
                  </div>
                  <div className="flex justify-between text-slate-400">
                    <span>Period: {b.billingPeriod}</span>
                    <span>{b.totalAwbsCount} AWBs</span>
                  </div>
                  <div className="flex justify-between text-[11px] text-slate-500 pt-1 border-t border-slate-900">
                    <span>Billed: €{b.totalAirlineAmount?.toFixed(2)}</span>
                    <span
                      className={
                        b.totalNetVariance !== 0
                          ? "text-amber-400 font-semibold"
                          : "text-emerald-400"
                      }
                    >
                      Variance: €{b.totalNetVariance?.toFixed(2)}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Right Column: Active Reconciliation Report (7 cols) */}
      <div className="lg:col-span-7 space-y-5">
        {reconciliationReport ? (
          <div className="bg-slate-900 border border-slate-800 rounded-xl p-5 shadow-sm space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-slate-800">
              <div>
                <h3 className="text-base font-bold text-white flex items-center gap-2">
                  <ShieldCheck className="w-5 h-5 text-emerald-400" />
                  CASS Statement Reconciliation Report
                </h3>
                <span className="text-xs text-slate-400 font-mono">
                  Period: {billingPeriod} • Carrier: {airlineName}
                </span>
              </div>

              <span
                className={`px-2.5 py-1 rounded-full text-xs font-bold uppercase ${
                  reconciliationReport.discrepancyLines === 0
                    ? "bg-emerald-500/20 text-emerald-300 border border-emerald-500/30"
                    : "bg-amber-500/20 text-amber-300 border border-amber-500/30"
                }`}
              >
                {reconciliationReport.discrepancyLines === 0
                  ? "100% CLEAN MATCH"
                  : "DISPUTE PENDING"}
              </span>
            </div>

            {/* KPI Summary Cards */}
            <div className="grid grid-cols-3 gap-3">
              <div className="p-3 bg-slate-950/60 border border-slate-800 rounded-lg">
                <span className="text-[11px] text-slate-400 block">
                  Total Audited
                </span>
                <span className="text-lg font-bold text-white">
                  {reconciliationReport.totalLines} lines
                </span>
              </div>

              <div className="p-3 bg-slate-950/60 border border-slate-800 rounded-lg">
                <span className="text-[11px] text-emerald-400 block">
                  Clean Matches
                </span>
                <span className="text-lg font-bold text-emerald-300">
                  {reconciliationReport.matchedLines}
                </span>
              </div>

              <div className="p-3 bg-slate-950/60 border border-slate-800 rounded-lg">
                <span className="text-[11px] text-amber-400 block">
                  Net Variance
                </span>
                <span
                  className={`text-lg font-bold font-mono ${
                    reconciliationReport.totalVarianceEur !== 0
                      ? "text-amber-300"
                      : "text-emerald-300"
                  }`}
                >
                  €{reconciliationReport.totalVarianceEur.toFixed(2)}
                </span>
              </div>
            </div>

            {/* Line Item Table */}
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-950/80 text-slate-400 font-semibold border-b border-slate-800">
                  <tr>
                    <th className="p-2.5">AWB Number</th>
                    <th className="p-2.5">Δ Weight (kg)</th>
                    <th className="p-2.5">Δ Rate (€)</th>
                    <th className="p-2.5">Δ Net Amount</th>
                    <th className="p-2.5">Audit Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60 font-mono text-slate-300">
                  {reconciliationReport.results.map((r, i) => (
                    <tr key={i} className="hover:bg-slate-800/30 transition">
                      <td className="p-2.5 font-bold text-white">
                        {r.awbNumber}
                      </td>
                      <td
                        className={`p-2.5 ${r.weightVarianceKg !== 0 ? "text-amber-400" : ""}`}
                      >
                        {r.weightVarianceKg > 0
                          ? `+${r.weightVarianceKg}`
                          : r.weightVarianceKg}
                      </td>
                      <td
                        className={`p-2.5 ${r.rateVariance !== 0 ? "text-amber-400" : ""}`}
                      >
                        {r.rateVariance > 0
                          ? `+${r.rateVariance}`
                          : r.rateVariance}
                      </td>
                      <td
                        className={`p-2.5 font-bold ${r.amountVarianceEur !== 0 ? "text-rose-400" : "text-emerald-400"}`}
                      >
                        {r.amountVarianceEur > 0
                          ? `+€${r.amountVarianceEur.toFixed(2)}`
                          : `€${r.amountVarianceEur.toFixed(2)}`}
                      </td>
                      <td className="p-2.5">
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                            r.status === "EXACT_MATCH"
                              ? "bg-emerald-500/20 text-emerald-300"
                              : "bg-rose-500/20 text-rose-300"
                          }`}
                        >
                          {r.status}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        ) : (
          <div className="bg-slate-900 border border-slate-800 rounded-xl p-12 text-center text-slate-500">
            <Receipt className="w-8 h-8 mx-auto mb-2 text-slate-600" />
            <p className="text-sm">
              Execute a 3-way match audit on the left to inspect CASS variance
              breakdown.
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
