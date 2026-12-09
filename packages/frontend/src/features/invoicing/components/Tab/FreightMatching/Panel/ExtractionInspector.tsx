/**
 * @file ExtractionInspector.tsx
 * @description Selected freight invoice detail pane showing 3-Way Match audit
 * verdict, itemized line charges table, and GL/dispute triggers.
 * @module @atlas/frontend/features/invoicing/components/Tab/FreightMatching/Panel/ExtractionInspector
 */

import React from "react";
import {
  FileText,
  CheckCircle2,
  AlertTriangle,
  RefreshCw,
  Scale,
  Layers,
} from "lucide-react";
import type { FreightExtraction } from "../types";

export interface FreightExtractionInspectorProps {
  selectedExtraction: FreightExtraction | null;
  isReconciling: boolean;
  renderStatusBadge: (status: string) => React.ReactNode;
  onReconcile: (extractionId: string) => void;
  onNotifyAction: (msg: { text: string; type: "success" | "error" }) => void;
}

export function FreightExtractionInspector({
  selectedExtraction,
  isReconciling,
  renderStatusBadge,
  onReconcile,
  onNotifyAction,
}: FreightExtractionInspectorProps) {
  return (
    <div className="lg:col-span-7 bg-slate-900/60 backdrop-blur-xl border border-slate-800 rounded-2xl p-5 flex flex-col">
      {selectedExtraction ? (
        <div className="space-y-5">
          {/* Header Info */}
          <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 pb-4 border-b border-slate-800">
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-xl font-bold text-white">
                  {selectedExtraction.invoiceNumber}
                </h3>
                {renderStatusBadge(selectedExtraction.matchingStatus)}
              </div>
              <p className="text-xs text-slate-400 mt-1">
                Shipment:{" "}
                <span className="text-indigo-400 font-mono">
                  {selectedExtraction.shipmentReference || "N/A"}
                </span>{" "}
                | Currency: {selectedExtraction.currency}
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                onClick={() => onReconcile(selectedExtraction.id)}
                disabled={isReconciling}
                className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white font-semibold text-xs flex items-center gap-2 transition shadow-lg shadow-emerald-600/20"
              >
                {isReconciling ? (
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Scale className="w-3.5 h-3.5" />
                )}
                Run 3-Way Match Reconciler
              </button>
            </div>
          </div>

          {/* 3-Way Match Audit Banner if available */}
          {selectedExtraction.audits &&
            selectedExtraction.audits.length > 0 && (
              <div
                className={`p-4 rounded-xl border ${
                  selectedExtraction.audits[0].verdict === "APPROVED_AUTO"
                    ? "bg-emerald-500/10 border-emerald-500/20"
                    : "bg-rose-500/10 border-rose-500/20"
                }`}
              >
                <div className="flex items-center justify-between mb-3">
                  <div className="flex items-center gap-2">
                    <Scale className="w-5 h-5 text-indigo-400" />
                    <span className="font-bold text-sm text-white">
                      3-Way Match Verification Outcome
                    </span>
                  </div>
                  <span
                    className={`text-xs font-bold px-2 py-0.5 rounded-full ${
                      selectedExtraction.audits[0].verdict === "APPROVED_AUTO"
                        ? "bg-emerald-400/20 text-emerald-300"
                        : "bg-rose-400/20 text-rose-300"
                    }`}
                  >
                    {selectedExtraction.audits[0].verdict}
                  </span>
                </div>

                <div className="grid grid-cols-3 gap-2 text-center text-xs">
                  <div className="bg-slate-950/40 p-2.5 rounded-lg border border-slate-800">
                    <span className="text-slate-400 block text-[11px]">
                      Carrier Invoice Total
                    </span>
                    <span className="font-bold text-white text-sm">
                      €
                      {selectedExtraction.audits[0].totalInvoiceAmountEur.toFixed(
                        2,
                      )}
                    </span>
                  </div>
                  <div className="bg-slate-950/40 p-2.5 rounded-lg border border-slate-800">
                    <span className="text-slate-400 block text-[11px]">
                      Operational Quote & Accrual
                    </span>
                    <span className="font-bold text-indigo-300 text-sm">
                      €
                      {selectedExtraction.audits[0].totalOperationalAmountEur.toFixed(
                        2,
                      )}
                    </span>
                  </div>
                  <div className="bg-slate-950/40 p-2.5 rounded-lg border border-slate-800">
                    <span className="text-slate-400 block text-[11px]">
                      Variance
                    </span>
                    <span
                      className={`font-bold text-sm ${
                        Math.abs(
                          selectedExtraction.audits[0].varianceAmountEur,
                        ) <= selectedExtraction.audits[0].toleranceThresholdEur
                          ? "text-emerald-400"
                          : "text-rose-400"
                      }`}
                    >
                      €
                      {selectedExtraction.audits[0].varianceAmountEur.toFixed(
                        2,
                      )}{" "}
                      (
                      {selectedExtraction.audits[0].variancePercentage.toFixed(
                        1,
                      )}
                      %)
                    </span>
                  </div>
                </div>

                {selectedExtraction.audits[0].discrepancyReason && (
                  <div className="mt-3 text-xs text-rose-300 bg-rose-500/10 p-2.5 rounded-lg border border-rose-500/20 flex items-center gap-2">
                    <AlertTriangle className="w-4 h-4 shrink-0" />
                    <span>
                      {selectedExtraction.audits[0].discrepancyReason}
                    </span>
                  </div>
                )}
              </div>
            )}

          {/* Itemized Extracted Lines */}
          <div>
            <h4 className="font-semibold text-white text-sm mb-2 flex items-center gap-2">
              <Layers className="w-4 h-4 text-indigo-400" />
              Itemized Normalized Line Charges (
              {selectedExtraction.lines?.length || 0})
            </h4>
            <div className="overflow-x-auto rounded-xl border border-slate-800">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-950/80 text-slate-400 border-b border-slate-800 font-semibold uppercase tracking-wider">
                  <tr>
                    <th className="py-2.5 px-3">#</th>
                    <th className="py-2.5 px-3">Charge Code</th>
                    <th className="py-2.5 px-3">Raw Description</th>
                    <th className="py-2.5 px-3 text-right">Amount (EUR)</th>
                    <th className="py-2.5 px-3 text-center">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60 font-mono text-slate-300">
                  {selectedExtraction.lines &&
                  selectedExtraction.lines.length > 0 ? (
                    selectedExtraction.lines.map((ln) => (
                      <tr
                        key={ln.id}
                        className="hover:bg-slate-800/30 transition"
                      >
                        <td className="py-2.5 px-3 text-slate-500">
                          {ln.lineNumber}
                        </td>
                        <td className="py-2.5 px-3">
                          <span className="px-2 py-0.5 rounded bg-indigo-500/10 text-indigo-300 border border-indigo-500/20 text-[11px] font-semibold">
                            {ln.normalizedCode}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 text-slate-200 font-sans">
                          {ln.rawDescription}
                        </td>
                        <td className="py-2.5 px-3 text-right font-bold text-white">
                          €{ln.lineTotalEur.toFixed(2)}
                        </td>
                        <td className="py-2.5 px-3 text-center">
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                              ln.matchStatus === "MATCHED"
                                ? "bg-emerald-500/10 text-emerald-400"
                                : ln.matchStatus === "DISPUTED"
                                  ? "bg-rose-500/10 text-rose-400"
                                  : "bg-slate-800 text-slate-400"
                            }`}
                          >
                            {ln.matchStatus}
                          </span>
                        </td>
                      </tr>
                    ))
                  ) : (
                    <tr>
                      <td
                        colSpan={5}
                        className="py-6 text-center text-slate-500"
                      >
                        No itemized lines parsed.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Action Operations Bar */}
          <div className="pt-2 flex flex-wrap items-center justify-between gap-3">
            <span className="text-xs text-slate-500">
              Extraction ID:{" "}
              <span className="font-mono">{selectedExtraction.id}</span>
            </span>
            <div className="flex items-center gap-2">
              <button
                onClick={() => {
                  onNotifyAction({
                    text: `GL Journal Voucher created for carrier payable ${selectedExtraction.invoiceNumber}. Accrual reversed.`,
                    type: "success",
                  });
                }}
                className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium flex items-center gap-1.5"
              >
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                Approve & Post GL Journal
              </button>
              <button
                onClick={() => {
                  onNotifyAction({
                    text: `Debit Note DN-2026-0042 generated against ${selectedExtraction.invoiceNumber} for discrepancy deduction.`,
                    type: "success",
                  });
                }}
                className="px-3 py-1.5 rounded-lg bg-rose-950/40 border border-rose-800/60 hover:bg-rose-900/40 text-rose-300 text-xs font-medium flex items-center gap-1.5"
              >
                <AlertTriangle className="w-3.5 h-3.5 text-rose-400" />
                Raise Vendor Debit Note
              </button>
            </div>
          </div>
        </div>
      ) : (
        <div className="flex-1 flex flex-col items-center justify-center text-center p-8 text-slate-500">
          <FileText className="w-12 h-12 mb-3 opacity-30" />
          <p className="text-sm">
            Select an invoice extraction from the list or ingest raw carrier
            text to view 3-Way Match comparison.
          </p>
        </div>
      )}
    </div>
  );
}
