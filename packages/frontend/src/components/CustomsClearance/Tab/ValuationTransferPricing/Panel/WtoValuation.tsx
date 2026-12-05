/**
 * @file WtoValuation.tsx
 * @description WTO valuation determination sub-tab: valuation parameters, related-party test, Article 8 adjustments and the customs value breakdown.
 * @module @atlas/frontend/components/CustomsClearance/Tab/ValuationTransferPricing/Panel/WtoValuation
 * @see ../../ValuationTransferPricing.tsx
 */

import { Scale, AlertTriangle, RefreshCw, Layers } from "lucide-react";
import type { ValuationCockpit } from "../useCockpit";

export const WtoValuationPanel = ({ vtp }: { vtp: ValuationCockpit }) => {
  const {
    declRef,
    setDeclRef,
    importingCountry,
    setImportingCountry,
    valuationBasis,
    setValuationBasis,
    invoicePrice,
    setInvoicePrice,
    currency,
    dutyRate,
    setDutyRate,
    hsCode,
    setHsCode,
    areRelated,
    setAreRelated,
    priceInfluenced,
    setPriceInfluenced,
    testValuePasses,
    setTestValuePasses,
    sellingComms,
    setSellingComms,
    packingCosts,
    setPackingCosts,
    assistValue,
    setAssistValue,
    royalties,
    setRoyalties,
    intlFreight,
    setIntlFreight,
    intlInsurance,
    setIntlInsurance,
    domesticTransport,
    setDomesticTransport,
    buyingComms,
    setBuyingComms,
    isEvaluating,
    valuationResult,
    handleEvaluateValuation,
  } = vtp;

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
      {/* Left Form: Valuation Parameters */}
      <div className="lg:col-span-7 space-y-4 bg-slate-900/60 border border-slate-800 rounded-2xl p-5">
        <h3 className="text-sm font-bold text-white flex items-center gap-2 border-b border-slate-800 pb-2">
          <Layers className="w-4 h-4 text-emerald-400" /> Parámetros de la
          Declaración y Examen de Vinculación
        </h3>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
          <div>
            <label className="block text-slate-400 mb-1">
              Referencia Declaración / DUA
            </label>
            <input
              type="text"
              value={declRef}
              onChange={(e) => setDeclRef(e.target.value)}
              className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-white font-mono"
            />
          </div>
          <div>
            <label className="block text-slate-400 mb-1">
              País de Importación & Base
            </label>
            <div className="flex gap-2">
              <input
                type="text"
                value={importingCountry}
                onChange={(e) =>
                  setImportingCountry(e.target.value.toUpperCase())
                }
                className="w-20 bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-white font-mono uppercase"
              />
              <select
                value={valuationBasis}
                onChange={(e) =>
                  setValuationBasis(e.target.value as "CIF" | "FOB")
                }
                className="flex-1 bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-white"
              >
                <option value="CIF">CIF (UE / España / Mundo)</option>
                <option value="FOB">
                  FOB (Estados Unidos / 19 USC § 1401a)
                </option>
              </select>
            </div>
          </div>

          <div>
            <label className="block text-slate-400 mb-1">
              Precio Comercial Factura ({currency})
            </label>
            <input
              type="number"
              value={invoicePrice}
              onChange={(e) => setInvoicePrice(Number(e.target.value))}
              className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-white font-mono"
            />
          </div>

          <div>
            <label className="block text-slate-400 mb-1">
              Partida Arancelaria (TARIC / HS) & Tipo %
            </label>
            <div className="flex gap-2">
              <input
                type="text"
                value={hsCode}
                onChange={(e) => setHsCode(e.target.value)}
                className="w-32 bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-white font-mono"
              />
              <div className="flex-1 flex items-center bg-slate-950 border border-slate-700 rounded-lg px-3">
                <input
                  type="number"
                  step="0.1"
                  value={dutyRate}
                  onChange={(e) => setDutyRate(Number(e.target.value))}
                  className="w-full bg-transparent text-white font-mono text-xs focus:outline-none"
                />
                <span className="text-slate-500 text-xs">%</span>
              </div>
            </div>
          </div>
        </div>

        {/* Related Parties Box */}
        <div className="p-3 bg-slate-950/70 border border-slate-800 rounded-xl space-y-2 text-xs">
          <span className="font-bold text-slate-300 block">
            Examen de Partes Vinculadas (Art. 1.2 OMC):
          </span>
          <div className="flex flex-wrap items-center gap-4">
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={areRelated}
                onChange={(e) => setAreRelated(e.target.checked)}
                className="rounded bg-slate-800 border-slate-700 text-emerald-500"
              />
              <span>Comprador y vendedor vinculados</span>
            </label>
            {areRelated && (
              <>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={priceInfluenced}
                    onChange={(e) => setPriceInfluenced(e.target.checked)}
                    className="rounded bg-slate-800 border-slate-700 text-rose-500"
                  />
                  <span
                    className={
                      priceInfluenced ? "text-rose-400 font-semibold" : ""
                    }
                  >
                    Vinculación influyó en el precio
                  </span>
                </label>
                {priceInfluenced && (
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={testValuePasses}
                      onChange={(e) => setTestValuePasses(e.target.checked)}
                      className="rounded bg-slate-800 border-slate-700 text-emerald-500"
                    />
                    <span className="text-emerald-400">
                      Cumple Valores Criterio (Test Values)
                    </span>
                  </label>
                )}
              </>
            )}
          </div>
        </div>

        {/* Article 8 Adjustments */}
        <h4 className="text-xs font-bold text-slate-300 uppercase tracking-wider pt-2">
          Ajustes Obligatorios del Artículo 8 del Acuerdo OMC:
        </h4>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
          <div>
            <label className="block text-slate-400 mb-0.5">
              Comisiones de Venta
            </label>
            <input
              type="number"
              value={sellingComms}
              onChange={(e) => setSellingComms(Number(e.target.value))}
              className="w-full bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-white font-mono"
            />
          </div>
          <div>
            <label className="block text-slate-400 mb-0.5">
              Envases y Embalajes
            </label>
            <input
              type="number"
              value={packingCosts}
              onChange={(e) => setPackingCosts(Number(e.target.value))}
              className="w-full bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-white font-mono"
            />
          </div>
          <div>
            <label className="block text-slate-400 mb-0.5">
              Cánones & Royalties
            </label>
            <input
              type="number"
              value={royalties}
              onChange={(e) => setRoyalties(Number(e.target.value))}
              className="w-full bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-white font-mono"
            />
          </div>

          <div>
            <label className="block text-slate-400 mb-0.5">
              Prestaciones / Assists (€)
            </label>
            <input
              type="number"
              value={assistValue}
              onChange={(e) => setAssistValue(Number(e.target.value))}
              className="w-full bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-white font-mono"
            />
          </div>
          <div>
            <label className="block text-slate-400 mb-0.5">
              Flete Int. hasta Aduana
            </label>
            <input
              type="number"
              value={intlFreight}
              onChange={(e) => setIntlFreight(Number(e.target.value))}
              className="w-full bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-white font-mono"
            />
          </div>
          <div>
            <label className="block text-slate-400 mb-0.5">
              Seguro Int. Transporte
            </label>
            <input
              type="number"
              value={intlInsurance}
              onChange={(e) => setIntlInsurance(Number(e.target.value))}
              className="w-full bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-white font-mono"
            />
          </div>

          <div className="sm:col-span-2">
            <label className="block text-slate-400 mb-0.5">
              Deducción: Transporte Interior Post-Importación
            </label>
            <input
              type="number"
              value={domesticTransport}
              onChange={(e) => setDomesticTransport(Number(e.target.value))}
              className="w-full bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-emerald-400 font-mono"
            />
          </div>
          <div>
            <label className="block text-slate-400 mb-0.5">
              Comisión Compra (Exenta)
            </label>
            <input
              type="number"
              value={buyingComms}
              onChange={(e) => setBuyingComms(Number(e.target.value))}
              className="w-full bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-slate-300 font-mono"
            />
          </div>
        </div>

        <button
          onClick={handleEvaluateValuation}
          disabled={isEvaluating}
          className="w-full mt-2 py-2.5 bg-emerald-600 hover:bg-emerald-500 font-bold text-white rounded-xl shadow-lg shadow-emerald-600/30 flex items-center justify-center gap-2 transition-all active:scale-98"
        >
          {isEvaluating ? (
            <RefreshCw className="w-4 h-4 animate-spin" />
          ) : (
            <Scale className="w-4 h-4" />
          )}
          Evaluar Jerarquía OMC y Calcular Valor en Aduana
        </button>
      </div>

      {/* Right Panel: Result and Breakdown */}
      <div className="lg:col-span-5 space-y-4">
        {valuationResult ? (
          <div className="bg-slate-900/60 border border-slate-800 rounded-2xl p-5 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <div>
                <span className="text-[10px] font-bold text-emerald-400 uppercase tracking-wider block">
                  Método Determinado
                </span>
                <span className="text-base font-black text-white">
                  {valuationResult.selectedMethod.replace(/_/g, " ")}
                </span>
              </div>
              <span className="px-2.5 py-1 rounded-full text-xs font-bold bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">
                Paso {valuationResult.hierarchyStep}
              </span>
            </div>

            <p className="text-xs text-slate-300 italic bg-slate-950/60 p-2.5 rounded-lg border border-slate-800/80">
              {valuationResult.methodJustification}
            </p>

            {/* Key Numbers */}
            <div className="grid grid-cols-2 gap-3">
              <div className="p-3 bg-slate-950/80 rounded-xl border border-slate-800">
                <span className="text-[10px] text-slate-400 uppercase font-semibold block">
                  Valor en Aduana Dutiable
                </span>
                <span className="text-lg font-black text-white font-mono">
                  {valuationResult.dutiableCustomsValue.toLocaleString()}{" "}
                  {valuationResult.currency}
                </span>
              </div>
              <div className="p-3 bg-emerald-950/30 rounded-xl border border-emerald-800/40">
                <span className="text-[10px] text-emerald-400 uppercase font-semibold block">
                  Arancel Liquidable ({valuationResult.dutyRatePercentage}%)
                </span>
                <span className="text-lg font-black text-emerald-300 font-mono">
                  {valuationResult.dutyPayable.toLocaleString()}{" "}
                  {valuationResult.currency}
                </span>
              </div>
            </div>

            {/* Breakdown List */}
            <div className="space-y-1.5 text-xs">
              <span className="font-bold text-slate-400 uppercase tracking-wider text-[10px] block">
                Desglose de Ajustes Art. 8:
              </span>
              <div className="max-h-48 overflow-y-auto space-y-1 pr-1">
                {valuationResult.itemizedAdjustments.map((adj, i) => (
                  <div
                    key={i}
                    className="flex items-center justify-between p-2 rounded-lg bg-slate-950 border border-slate-800 text-[11px]"
                  >
                    <div>
                      <span className="font-semibold text-white block">
                        {adj.name}
                      </span>
                      <span className="text-[10px] text-slate-400 font-mono">
                        {adj.legalBasis}
                      </span>
                    </div>
                    <span
                      className={`font-mono font-bold ${
                        adj.category === "ADDITION"
                          ? "text-amber-300"
                          : "text-emerald-400"
                      }`}
                    >
                      {adj.category === "ADDITION" ? "+" : "-"}
                      {adj.amount.toLocaleString()} {valuationResult.currency}
                    </span>
                  </div>
                ))}
              </div>
            </div>

            {valuationResult.complianceWarnings.length > 0 && (
              <div className="p-3 bg-amber-500/10 border border-amber-500/30 rounded-xl space-y-1 text-xs text-amber-300">
                <div className="flex items-center gap-1.5 font-bold">
                  <AlertTriangle className="w-4 h-4 text-amber-400" />{" "}
                  Advertencias Normativas:
                </div>
                {valuationResult.complianceWarnings.map((w, i) => (
                  <p
                    key={i}
                    className="text-[11px] text-amber-200/90 leading-relaxed"
                  >
                    • {w}
                  </p>
                ))}
              </div>
            )}
          </div>
        ) : (
          <div className="h-full min-h-[300px] flex flex-col items-center justify-center p-8 bg-slate-900/40 border border-dashed border-slate-800 rounded-2xl text-center">
            <Scale className="w-12 h-12 text-slate-700 mb-3" />
            <h4 className="text-sm font-bold text-slate-400">
              Sin Evaluación Activa
            </h4>
            <p className="text-xs text-slate-500 max-w-xs mt-1">
              Configure los parámetros de la expedición y haga clic en
              &quot;Evaluar Jerarquía OMC&quot; para auditar el valor imponible.
            </p>
          </div>
        )}
      </div>
    </div>
  );
};
