/**
 * @file FxExposure.tsx
 * @description FX risk & treasury monitor tab: spot/forward rate matrix, 30/60/90-day cash-flow forecast and per-currency net exposure.
 * @module @atlas/frontend/components/Treasury/Tab/FxExposure
 * @see {@link docs/adr/0020-frontend-modular-decomposition.md}
 */

import { TrendingUp, ShieldCheck, Percent } from "lucide-react";
import type { TreasurySettlementsState } from "../hooks/useTreasurySettlements";
import type {
  FxRateRecord,
  FxEvaluationRecord,
  CashFlowForecastRecord,
} from "../types";

interface FxExposureProps {
  treasury: TreasurySettlementsState;
}

export function FxExposure({ treasury }: FxExposureProps) {
  const { fxData, cashFlowData } = treasury;

  return (
    <div className="flex-1 px-4 md:px-8 pb-8 space-y-6 overflow-y-auto z-10 relative">
      {/* FX Rates Matrix */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
        <div className="md:col-span-2 p-6 rounded-3xl bg-white/5 backdrop-blur-xl border border-white/10 space-y-4">
          <div className="flex justify-between items-center">
            <h3 className="text-base font-black text-white flex items-center gap-2">
              <TrendingUp size={18} className="text-emerald-400" />
              Matriz de Tipos de Cambio Oficiales (Base EUR)
            </h3>
            <span className="text-xs text-slate-400">
              Fuente: BCE / Bancos Centrales
            </span>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
            {(fxData?.rates || []).map((r: FxRateRecord) => (
              <div
                key={r.id}
                className="p-3 rounded-2xl bg-white/5 border border-white/10 space-y-1"
              >
                <span className="text-[10px] text-slate-400 font-bold block">
                  EUR / {r.toCurrency}
                </span>
                <p className="text-lg font-black text-white">{r.spotRate}</p>
                <span className="text-[9px] text-emerald-400 block">
                  Fwd 90d: {r.forward90Rate || r.spotRate}
                </span>
              </div>
            ))}
          </div>
        </div>

        {/* Cash Flow Forecast Card */}
        <div className="p-6 rounded-3xl bg-white/5 backdrop-blur-xl border border-white/10 space-y-4">
          <h3 className="text-base font-black text-white flex items-center gap-2">
            <ShieldCheck size={18} className="text-sky-400" />
            Proyección de Flujo de Caja
          </h3>

          <div className="space-y-3">
            {(cashFlowData?.forecasts || []).map(
              (fc: CashFlowForecastRecord) => (
                <div
                  key={fc.periodDays}
                  className="p-3 rounded-xl bg-slate-900/60 border border-white/5 flex justify-between items-center text-xs"
                >
                  <div>
                    <span className="font-bold text-white">
                      {fc.periodDays} Días
                    </span>
                    <p className="text-[10px] text-slate-400">
                      Cobros: {fc.projectedReceivablesEur?.toLocaleString()} € |
                      Pagos: {fc.projectedPayablesEur?.toLocaleString()} €
                    </p>
                  </div>
                  <span className="text-sm font-black text-emerald-400">
                    +{fc.netCashFlowEur?.toLocaleString()} €
                  </span>
                </div>
              ),
            )}
          </div>
        </div>
      </div>

      {/* Currency Exposure Table */}
      <div className="p-6 rounded-3xl bg-white/5 backdrop-blur-xl border border-white/10 space-y-4">
        <h3 className="text-base font-black text-white flex items-center gap-2">
          <Percent size={18} className="text-amber-400" />
          Posiciones de Divisas & Ganancias/Pérdidas Latentes
        </h3>

        <div className="rounded-2xl border border-white/10 overflow-hidden">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-900/80 text-slate-400 border-b border-white/10">
              <tr>
                <th className="p-3">Moneda</th>
                <th className="p-3 text-right">Cobros Pendientes</th>
                <th className="p-3 text-right">Pagos Pendientes</th>
                <th className="p-3 text-right">Exposición Neta</th>
                <th className="p-3 text-right">Importe Cobertura</th>
                <th className="p-3 text-right">G/P No Realizada (EUR)</th>
                <th className="p-3 text-center">Nivel de Riesgo</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/5">
              {(fxData?.evaluations || []).map((ev: FxEvaluationRecord) => (
                <tr
                  key={ev.currency}
                  className="hover:bg-white/5 transition-colors"
                >
                  <td className="p-3 font-black text-white">{ev.currency}</td>
                  <td className="p-3 text-right text-emerald-400 font-medium">
                    +{ev.receivablesAmount?.toLocaleString()} {ev.currency}
                  </td>
                  <td className="p-3 text-right text-rose-400 font-medium">
                    -{ev.payablesAmount?.toLocaleString()} {ev.currency}
                  </td>
                  <td className="p-3 text-right font-bold text-white">
                    {ev.netExposure?.toLocaleString()} {ev.currency}
                  </td>
                  <td className="p-3 text-right text-slate-400">
                    {ev.hedgedAmount?.toLocaleString()} {ev.currency}
                  </td>
                  <td
                    className={`p-3 text-right font-bold ${
                      ev.unrealizedGainLossEur >= 0
                        ? "text-emerald-400"
                        : "text-rose-400"
                    }`}
                  >
                    {ev.unrealizedGainLossEur >= 0 ? "+" : ""}
                    {ev.unrealizedGainLossEur?.toLocaleString()} €
                  </td>
                  <td className="p-3 text-center">
                    <span
                      className={`text-[10px] px-2 py-0.5 rounded-full font-bold ${
                        ev.riskLevel === "LOW"
                          ? "bg-emerald-500/20 text-emerald-300 border border-emerald-500/30"
                          : ev.riskLevel === "MODERATE"
                            ? "bg-amber-500/20 text-amber-300 border border-amber-500/30"
                            : "bg-rose-500/20 text-rose-300 border border-rose-500/30"
                      }`}
                    >
                      {ev.riskLevel}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
