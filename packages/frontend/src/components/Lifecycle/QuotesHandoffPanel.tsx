/**
 * @file QuotesHandoffPanel.tsx
 * @description Live commercial quotes table for DynamicPricingModule enabling 1-click
 * ADR 0082 safe-draft Quote -> Booking handoffs via `ConvertToBookingModal`.
 * @module @atlas/frontend/components/Lifecycle/QuotesHandoffPanel
 * @see {@link docs/adr/0082-unified-operational-cohesion-event-backbone.md}
 */

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import {
  ArrowRight,
  CheckCircle2,
  FileSpreadsheet,
  Lock,
  RefreshCw,
} from "lucide-react";
import { authFetch } from "../../lib/api";
import {
  ConvertToBookingModal,
  type ConvertibleQuoteSummary,
} from "./Modal/ConvertToBooking";

export function QuotesHandoffPanel() {
  const navigate = useNavigate();
  const { t } = useTranslation();
  const [selectedQuote, setSelectedQuote] =
    useState<ConvertibleQuoteSummary | null>(null);

  const {
    data: quotesList = [],
    isLoading,
    refetch,
  } = useQuery<ConvertibleQuoteSummary[]>({
    queryKey: ["quotes"],
    staleTime: 15_000,
    queryFn: async () => {
      const res = await authFetch("/api/quotes");
      if (!res.ok) return [];
      const payload = await res.json();
      return Array.isArray(payload) ? payload : [];
    },
  });

  return (
    <section
      aria-label={t("lifecycle.quotesPanel.title", {
        defaultValue: "Commercial Quotes to Booking Handoff",
      })}
      className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 pt-6"
    >
      <div className="rounded-2xl border border-slate-200 bg-white shadow-sm overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-3.5 bg-slate-900 text-slate-100">
          <div className="flex items-center gap-2.5">
            <FileSpreadsheet
              className="w-5 h-5 text-indigo-400"
              aria-hidden="true"
            />
            <div>
              <h2 className="text-sm font-bold text-white">
                {t("lifecycle.quotesPanel.title", {
                  defaultValue: "Saved Commercial Quotes → Booking Handoff",
                })}
              </h2>
              <p className="text-xs text-slate-400">
                {t("lifecycle.quotesPanel.subtitle", {
                  defaultValue:
                    "Lock quote rates and hand off to Operations as a PENDING booking (ADR 0082)",
                })}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void refetch()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-semibold text-slate-200 hover:bg-slate-700 transition-colors"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 ${isLoading ? "animate-spin" : ""}`}
              aria-hidden="true"
            />
            <span>{t("common.refresh", { defaultValue: "Refresh" })}</span>
          </button>
        </div>

        {quotesList.length === 0 ? (
          <div className="px-5 py-6 text-center text-xs text-slate-500">
            {isLoading
              ? t("lifecycle.quotesPanel.loading", {
                  defaultValue: "Loading persisted quotes...",
                })
              : t("lifecycle.quotesPanel.empty", {
                  defaultValue:
                    "No persisted commercial quotes yet. Generate a quote below to unlock 1-click booking conversion.",
                })}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-[11px] uppercase tracking-wider text-slate-600">
                  <th className="px-4 py-2.5">Quote</th>
                  <th className="px-4 py-2.5">Equipment</th>
                  <th className="px-4 py-2.5">Sell Rate</th>
                  <th className="px-4 py-2.5">Valid Until</th>
                  <th className="px-4 py-2.5">Status</th>
                  <th className="px-4 py-2.5 text-right">Handoff Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {quotesList.slice(0, 8).map((q) => {
                  const isConverted = Boolean(q.convertedBookingId);
                  const isExpired =
                    !isConverted && new Date(q.validTo).getTime() < Date.now();
                  return (
                    <tr key={q.id} className="hover:bg-slate-50/80">
                      <td className="px-4 py-2.5 font-mono font-semibold text-slate-900">
                        {q.quoteNumber}
                      </td>
                      <td className="px-4 py-2.5 font-mono text-slate-700">
                        {q.equipment}
                      </td>
                      <td className="px-4 py-2.5 font-mono font-semibold text-emerald-700">
                        USD {Number(q.sellRateTotal).toLocaleString()}
                      </td>
                      <td className="px-4 py-2.5 font-mono text-slate-600">
                        {new Date(q.validTo).toLocaleDateString()}
                      </td>
                      <td className="px-4 py-2.5">
                        <span
                          className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase ${
                            isConverted
                              ? "bg-emerald-100 text-emerald-800"
                              : isExpired
                                ? "bg-rose-100 text-rose-800"
                                : "bg-indigo-100 text-indigo-800"
                          }`}
                        >
                          {isConverted && (
                            <CheckCircle2
                              className="w-3 h-3"
                              aria-hidden="true"
                            />
                          )}
                          {isExpired ? "EXPIRED" : q.status}
                        </span>
                      </td>
                      <td className="px-4 py-2.5 text-right">
                        {isConverted ? (
                          <button
                            type="button"
                            onClick={() => navigate("/bookings")}
                            className="inline-flex items-center gap-1 rounded-lg border border-emerald-300 bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-800 hover:bg-emerald-100"
                          >
                            <span>Open Booking</span>
                            <ArrowRight
                              className="w-3.5 h-3.5"
                              aria-hidden="true"
                            />
                          </button>
                        ) : (
                          <button
                            type="button"
                            disabled={isExpired}
                            onClick={() => setSelectedQuote(q)}
                            className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-500 disabled:opacity-45 disabled:cursor-not-allowed"
                          >
                            <Lock className="w-3 h-3" aria-hidden="true" />
                            <span>
                              {t("lifecycle.quotesPanel.convertCta", {
                                defaultValue: "Convert to Booking",
                              })}
                            </span>
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <ConvertToBookingModal
        quote={selectedQuote}
        isOpen={Boolean(selectedQuote)}
        onClose={() => setSelectedQuote(null)}
        onConverted={() => void refetch()}
      />
    </section>
  );
}
