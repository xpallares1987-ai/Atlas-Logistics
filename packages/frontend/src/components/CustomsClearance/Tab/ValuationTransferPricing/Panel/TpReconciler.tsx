/**
 * @file TpReconciler.tsx
 * @description OECD transfer pricing true-up reconciler sub-tab: entity configuration, historical declarations matrix and reconciliation totals.
 * @module @atlas/frontend/components/CustomsClearance/Tab/ValuationTransferPricing/Panel/TpReconciler
 * @see ../../ValuationTransferPricing.tsx
 */

import { FileText, DollarSign, RefreshCw } from "lucide-react";
import type { ValuationCockpit } from "../useCockpit";

export const TpReconcilerPanel = ({ vtp }: { vtp: ValuationCockpit }) => {
  const {
    fiscalYear,
    setFiscalYear,
    entityTaxId,
    setEntityTaxId,
    entityName,
    setEntityName,
    counterpartyName,
    setCounterpartyName,
    tpMethod,
    setTpMethod,
    targetMargin,
    setTargetMargin,
    actualMargin,
    setActualMargin,
    intercompanyAdj,
    setIntercompanyAdj,
    adjType,
    setAdjType,
    allocationStrategy,
    setAllocationStrategy,
    historicalEntries,
    isReconciling,
    tpResult,
    handleReconcileTp,
  } = vtp;

  return (
    <div className="space-y-6">
      {/* Header Configuration Card */}
      <div className="bg-slate-900/60 border border-slate-800 rounded-2xl p-5 space-y-4">
        <h3 className="text-sm font-bold text-white flex items-center gap-2 border-b border-slate-800 pb-2">
          <DollarSign className="w-4 h-4 text-indigo-400" /> Parámetros del
          Ajuste Compensatorio de Precios de Transferencia (OECD True-Up)
        </h3>

        <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 text-xs">
          <div>
            <label className="block text-slate-400 mb-1">
              Entidad Importadora
            </label>
            <input
              type="text"
              value={entityName}
              onChange={(e) => setEntityName(e.target.value)}
              className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-white"
            />
          </div>
          <div>
            <label className="block text-slate-400 mb-1">NIF / Tax ID</label>
            <input
              type="text"
              value={entityTaxId}
              onChange={(e) => setEntityTaxId(e.target.value)}
              className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-white font-mono"
            />
          </div>
          <div>
            <label className="block text-slate-400 mb-1">
              Entidad Vinculada (Contraparte)
            </label>
            <input
              type="text"
              value={counterpartyName}
              onChange={(e) => setCounterpartyName(e.target.value)}
              className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-white"
            />
          </div>
          <div>
            <label className="block text-slate-400 mb-1">
              Ejercicio Fiscal
            </label>
            <input
              type="number"
              value={fiscalYear}
              onChange={(e) => setFiscalYear(Number(e.target.value))}
              className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-white font-mono"
            />
          </div>

          <div>
            <label className="block text-slate-400 mb-1">Método PT OCDE</label>
            <select
              value={tpMethod}
              onChange={(e) => setTpMethod(e.target.value)}
              className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-white"
            >
              <option value="TNMM">TNMM (Margen Neto Operacional)</option>
              <option value="COST_PLUS">Cost Plus (Coste Incrementado)</option>
              <option value="RESALE_PRICE">
                Resale Price (Precio de Reventa)
              </option>
              <option value="CUP">CUP (Precio Comparable Libre)</option>
              <option value="PROFIT_SPLIT">
                Profit Split (División de Beneficios)
              </option>
            </select>
          </div>

          <div>
            <label className="block text-slate-400 mb-1">
              Margen Objetivo vs Real (%)
            </label>
            <div className="flex gap-2">
              <input
                type="number"
                step="0.1"
                value={targetMargin}
                onChange={(e) => setTargetMargin(Number(e.target.value))}
                className="w-1/2 bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-2 text-emerald-400 font-mono"
                title="Margen Objetivo APA"
              />
              <input
                type="number"
                step="0.1"
                value={actualMargin}
                onChange={(e) => setActualMargin(Number(e.target.value))}
                className="w-1/2 bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-2 text-amber-400 font-mono"
                title="Margen Real Registrado"
              />
            </div>
          </div>

          <div>
            <label className="block text-slate-400 mb-1">
              Monto Ajuste Compensatorio (€)
            </label>
            <input
              type="number"
              value={intercompanyAdj}
              onChange={(e) => setIntercompanyAdj(Number(e.target.value))}
              className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-white font-mono font-bold"
            />
          </div>

          <div>
            <label className="block text-slate-400 mb-1">
              Naturaleza del Ajuste
            </label>
            <select
              value={adjType}
              onChange={(e) =>
                setAdjType(
                  e.target.value as
                    | "DOWNWARD_COMPENSATING_CREDIT"
                    | "UPWARD_COMPENSATING_DEBIT",
                )
              }
              className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-white"
            >
              <option value="DOWNWARD_COMPENSATING_CREDIT">
                Crédito a la Baja (Devolución Arancel)
              </option>
              <option value="UPWARD_COMPENSATING_DEBIT">
                Débito al Alza (Arancel Complementario)
              </option>
            </select>
          </div>

          <div>
            <label className="block text-slate-400 mb-1">
              Criterio de Distribución
            </label>
            <select
              value={allocationStrategy}
              onChange={(e) =>
                setAllocationStrategy(
                  e.target.value as
                    "PRO_RATA_VALUE" | "PRO_RATA_VOLUME" | "EQUAL_WEIGHT",
                )
              }
              className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-white"
            >
              <option value="PRO_RATA_VALUE">
                Pro-Rata por Valor Declarado
              </option>
              <option value="PRO_RATA_VOLUME">
                Pro-Rata por Unidades / Volumen
              </option>
              <option value="EQUAL_WEIGHT">Ponderación Equitativa</option>
            </select>
          </div>
        </div>
      </div>

      {/* Historical Declarations Matrix */}
      <div className="bg-slate-900/60 border border-slate-800 rounded-2xl p-5 space-y-4">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-bold text-white flex items-center gap-2">
            <FileText className="w-4 h-4 text-blue-400" /> Matriz de
            Declaraciones Históricas Importadas ({historicalEntries.length})
          </h3>
          <button
            onClick={handleReconcileTp}
            disabled={isReconciling}
            className="px-4 py-2 bg-indigo-600 hover:bg-indigo-500 font-bold text-white text-xs rounded-xl shadow-lg shadow-indigo-600/30 flex items-center gap-2 transition-all active:scale-95"
          >
            {isReconciling ? (
              <RefreshCw className="w-4 h-4 animate-spin" />
            ) : (
              <RefreshCw className="w-4 h-4" />
            )}
            Ejecutar Reconciliación Comentario 23.1 OMA
          </button>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead>
              <tr className="border-b border-slate-800 text-slate-400 uppercase text-[10px]">
                <th className="py-2.5 px-3">Nº DUA Entrada</th>
                <th className="py-2.5 px-3">Fecha</th>
                <th className="py-2.5 px-3">Partida</th>
                <th className="py-2.5 px-3 text-right">Valor Declarado</th>
                <th className="py-2.5 px-3 text-right">Tipo Arancel</th>
                <th className="py-2.5 px-3 text-right">Arancel Pagado</th>
                {tpResult && (
                  <>
                    <th className="py-2.5 px-3 text-right text-indigo-400">
                      Ajuste Asignado
                    </th>
                    <th className="py-2.5 px-3 text-right text-white">
                      Nuevo Valor Aduana
                    </th>
                    <th className="py-2.5 px-3 text-right text-emerald-400">
                      Arancel Recalculado
                    </th>
                    <th className="py-2.5 px-3 text-right">Delta Arancel</th>
                  </>
                )}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60 font-mono">
              {historicalEntries.map((entry, idx) => {
                const reconciled = tpResult?.reconciledEntries[idx];
                return (
                  <tr key={entry.entryNumber} className="hover:bg-slate-800/30">
                    <td className="py-2.5 px-3 font-semibold text-white">
                      {entry.entryNumber}
                    </td>
                    <td className="py-2.5 px-3 text-slate-400">
                      {entry.entryDate}
                    </td>
                    <td className="py-2.5 px-3 text-slate-400">
                      {entry.hsCode}
                    </td>
                    <td className="py-2.5 px-3 text-right">
                      {entry.originalDeclaredCustomsValue.toLocaleString()} €
                    </td>
                    <td className="py-2.5 px-3 text-right text-slate-400">
                      {entry.effectiveDutyRatePercentage}%
                    </td>
                    <td className="py-2.5 px-3 text-right text-slate-300">
                      {entry.originalDutyPaid.toLocaleString()} €
                    </td>
                    {reconciled && (
                      <>
                        <td className="py-2.5 px-3 text-right text-indigo-300 font-semibold">
                          {reconciled.allocatedAdjustmentAmount.toLocaleString()}{" "}
                          €
                        </td>
                        <td className="py-2.5 px-3 text-right text-white font-bold">
                          {reconciled.adjustedCustomsValue.toLocaleString()} €
                        </td>
                        <td className="py-2.5 px-3 text-right text-emerald-300">
                          {reconciled.recalculatedDutyPayable.toLocaleString()}{" "}
                          €
                        </td>
                        <td className="py-2.5 px-3 text-right font-bold">
                          <span
                            className={`px-2 py-0.5 rounded text-[11px] ${
                              reconciled.dutyVariance < 0
                                ? "bg-emerald-500/20 text-emerald-400 border border-emerald-500/30"
                                : "bg-rose-500/20 text-rose-400 border border-rose-500/30"
                            }`}
                          >
                            {reconciled.dutyVariance > 0 ? "+" : ""}
                            {reconciled.dutyVariance.toLocaleString()} €
                          </span>
                        </td>
                      </>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {/* Reconciliation Totals Banner */}
        {tpResult && (
          <div className="pt-4 border-t border-slate-800 grid grid-cols-1 md:grid-cols-4 gap-4">
            <div className="p-3 bg-slate-950 rounded-xl border border-slate-800">
              <span className="text-[10px] text-slate-400 uppercase font-semibold block">
                Total Ajuste Lump-Sum
              </span>
              <span className="text-base font-black text-white font-mono">
                {tpResult.totalAdjustmentAmount.toLocaleString()} €
              </span>
            </div>
            <div className="p-3 bg-slate-950 rounded-xl border border-slate-800">
              <span className="text-[10px] text-slate-400 uppercase font-semibold block">
                Tipo de Presentación
              </span>
              <span className="text-xs font-bold text-indigo-300 block mt-0.5">
                {tpResult.statutoryFilingType.replace(/_/g, " ")}
              </span>
            </div>
            <div className="p-3 bg-emerald-950/30 rounded-xl border border-emerald-800/40">
              <span className="text-[10px] text-emerald-400 uppercase font-semibold block">
                Devolución Solicitada
              </span>
              <span className="text-base font-black text-emerald-300 font-mono">
                {tpResult.totalRefundEligible.toLocaleString()} €
              </span>
            </div>
            <div className="p-3 bg-rose-950/30 rounded-xl border border-rose-800/40">
              <span className="text-[10px] text-rose-400 uppercase font-semibold block">
                Arancel Complementario
              </span>
              <span className="text-base font-black text-rose-300 font-mono">
                {tpResult.totalSupplementaryDutyPayable.toLocaleString()} €
              </span>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
