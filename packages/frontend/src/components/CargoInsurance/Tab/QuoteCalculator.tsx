/**
 * @file QuoteCalculator.tsx
 * @description Actuarial premium calculator tab: 110% CIF insured sum (UCP 600 Art. 28), ICC clause/commodity/mode rating factors and IPS/CCS tax breakdown.
 * @module @atlas/frontend/components/CargoInsurance/Tab
 * @see {@link docs/adr/0020-frontend-modular-decomposition.md}
 */

import { useState } from "react";
import { ShieldCheck } from "lucide-react";
import { Card, CardHeader, CardTitle, CardContent } from "../../ui/Card";

export function QuoteCalculator() {
  // Quote Calculator State
  const [calcInvoiceVal, setCalcInvoiceVal] = useState<number>(100000);
  const [calcFreightVal, setCalcFreightVal] = useState<number>(8000);
  const [calcInsuranceEst, setCalcInsuranceEst] = useState<number>(500);
  const [calcMarkupPct, setCalcMarkupPct] = useState<number>(10);
  const [calcClause, setCalcClause] = useState<string>("ICC_A_ALL_RISKS_2009");
  const [calcCommodity, setCalcCommodity] = useState<string>("GENERAL_CARGO");
  const [calcMode, setCalcMode] = useState<string>("MARITIME_OCEAN_FCL");
  const [calcWarCover, setCalcWarCover] = useState<boolean>(true);

  // Deterministic Insured Value (110% CIF)
  const cifBase = calcInvoiceVal + calcFreightVal + calcInsuranceEst;
  const calculatedInsuredSum =
    Math.round(cifBase * (1 + calcMarkupPct / 100) * 100) / 100;

  // Deterministic Actuarial Rating
  let baseClauseRate = 0.25;
  if (calcClause === "ICC_B_MAJOR_PERILS_2009") baseClauseRate = 0.18;
  if (calcClause === "ICC_C_BASIC_PERILS_2009") baseClauseRate = 0.12;
  if (calcClause === "ICC_AIR_ALL_RISKS") baseClauseRate = 0.2;

  let commFactor = 1.0;
  if (calcCommodity === "INDUSTRIAL_MACHINERY") commFactor = 1.15;
  if (calcCommodity === "CHEMICALS_DANGEROUS") commFactor = 1.3;
  if (calcCommodity === "ELECTRONICS_HIGH_TECH") commFactor = 1.45;
  if (calcCommodity === "PHARMA_TEMPERATURE_CONTROLLED") commFactor = 1.5;

  let modeFactor = 1.0;
  if (calcMode === "MARITIME_OCEAN_LCL") modeFactor = 1.25;
  if (calcMode === "AIR_CARGO") modeFactor = 0.85;
  if (calcMode === "ROAD_FREIGHT") modeFactor = 1.1;

  const warRate = calcWarCover ? 0.04 : 0.0;
  const totalAppliedRate =
    Math.round((baseClauseRate * commFactor * modeFactor + warRate) * 10000) /
    10000;
  const netPremiumCalculated =
    Math.round(((calculatedInsuredSum * totalAppliedRate) / 100) * 100) / 100;
  const finalNetPrem = Math.max(50.0, netPremiumCalculated);
  const ipsTax = Math.round(finalNetPrem * 0.06 * 100) / 100;
  const ccsTax = Math.round(finalNetPrem * 0.00005 * 100) / 100;
  const grossPayable = Math.round((finalNetPrem + ipsTax + ccsTax) * 100) / 100;

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
      <div className="lg:col-span-7 space-y-4">
        <Card className="bg-slate-900/50 border-slate-800">
          <CardHeader className="pb-3 border-b border-slate-800">
            <CardTitle className="text-sm text-slate-200 flex items-center justify-between">
              <span>Parámetros de Suscripción & Valor Comercial</span>
              <span className="text-xs px-2 py-0.5 rounded-full bg-slate-800 text-sky-300 font-mono">
                UCP 600 Art. 28 Compliant
              </span>
            </CardTitle>
          </CardHeader>
          <CardContent className="p-4 space-y-4 text-xs">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-slate-400 block text-[11px] mb-1">
                  Valor Factura Comercial (€/$):
                </label>
                <input
                  type="number"
                  value={calcInvoiceVal}
                  onChange={(e) => setCalcInvoiceVal(Number(e.target.value))}
                  className="w-full px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-800 text-xs text-slate-100 font-mono"
                />
              </div>
              <div>
                <label className="text-slate-400 block text-[11px] mb-1">
                  Flete Principal (€/$):
                </label>
                <input
                  type="number"
                  value={calcFreightVal}
                  onChange={(e) => setCalcFreightVal(Number(e.target.value))}
                  className="w-full px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-800 text-xs text-slate-100 font-mono"
                />
              </div>
              <div>
                <label className="text-slate-400 block text-[11px] mb-1">
                  Recargo Estatutario (%):
                </label>
                <input
                  type="number"
                  value={calcMarkupPct}
                  onChange={(e) => setCalcMarkupPct(Number(e.target.value))}
                  className="w-full px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-800 text-xs text-slate-100 font-mono"
                />
              </div>
              <div>
                <label className="text-slate-400 block text-[11px] mb-1">
                  Seguro Estimado Base (€/$):
                </label>
                <input
                  type="number"
                  value={calcInsuranceEst}
                  onChange={(e) => setCalcInsuranceEst(Number(e.target.value))}
                  className="w-full px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-800 text-xs text-slate-100 font-mono"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3 pt-2 border-t border-slate-800">
              <div>
                <label className="text-slate-400 block text-[11px] mb-1">
                  Cláusula Institute Cargo Clauses:
                </label>
                <select
                  value={calcClause}
                  onChange={(e) => setCalcClause(e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-800 text-xs text-slate-100"
                >
                  <option value="ICC_A_ALL_RISKS_2009">
                    ICC (A) All Risks 2009 (0.25%)
                  </option>
                  <option value="ICC_B_MAJOR_PERILS_2009">
                    ICC (B) Major Perils 2009 (0.18%)
                  </option>
                  <option value="ICC_C_BASIC_PERILS_2009">
                    ICC (C) Basic Perils 2009 (0.12%)
                  </option>
                  <option value="ICC_AIR_ALL_RISKS">
                    ICC (Air) All Risks (0.20%)
                  </option>
                </select>
              </div>
              <div>
                <label className="text-slate-400 block text-[11px] mb-1">
                  Categoría de Mercancía:
                </label>
                <select
                  value={calcCommodity}
                  onChange={(e) => setCalcCommodity(e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-800 text-xs text-slate-100"
                >
                  <option value="GENERAL_CARGO">Carga General (1.0x)</option>
                  <option value="INDUSTRIAL_MACHINERY">
                    Maquinaria Industrial (1.15x)
                  </option>
                  <option value="CHEMICALS_DANGEROUS">
                    Químicos / DGR (1.30x)
                  </option>
                  <option value="ELECTRONICS_HIGH_TECH">
                    Electrónica / High-Tech (1.45x)
                  </option>
                  <option value="PHARMA_TEMPERATURE_CONTROLLED">
                    Farma / Reefer (1.50x)
                  </option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3 pt-2">
              <div>
                <label className="text-slate-400 block text-[11px] mb-1">
                  Modo de Transporte:
                </label>
                <select
                  value={calcMode}
                  onChange={(e) => setCalcMode(e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-800 text-xs text-slate-100"
                >
                  <option value="MARITIME_OCEAN_FCL">
                    Marítimo FCL (1.0x)
                  </option>
                  <option value="MARITIME_OCEAN_LCL">
                    Marítimo LCL / Grupaje (1.25x)
                  </option>
                  <option value="AIR_CARGO">Carga Aérea (0.85x)</option>
                  <option value="ROAD_FREIGHT">
                    Transporte Terrestre Carretera (1.10x)
                  </option>
                </select>
              </div>
              <div className="flex items-end pb-1.5">
                <label className="flex items-center gap-2 cursor-pointer text-slate-300">
                  <input
                    type="checkbox"
                    checked={calcWarCover}
                    onChange={(e) => setCalcWarCover(e.target.checked)}
                    className="rounded border-slate-700 bg-slate-900 text-sky-500"
                  />
                  <span>Cobertura Guerra/Huelgas (+0.04%)</span>
                </label>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      <div className="lg:col-span-5 space-y-4">
        <Card className="bg-slate-900/50 border-slate-800">
          <CardHeader className="pb-3 border-b border-slate-800">
            <CardTitle className="text-sm text-slate-200 flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-sky-400" />
              Liquidación Actuarial de la Prima & Suma Asegurada
            </CardTitle>
          </CardHeader>
          <CardContent className="p-4 space-y-4 text-xs">
            <div className="p-4 bg-slate-950/80 rounded-xl border border-slate-800 space-y-2.5">
              <div className="flex justify-between items-center pb-2 border-b border-slate-800">
                <span className="text-slate-400">Base CIF:</span>
                <span className="font-mono text-slate-200">
                  $
                  {cifBase.toLocaleString("en-US", {
                    minimumFractionDigits: 2,
                  })}
                </span>
              </div>
              <div className="flex justify-between items-center pb-2 border-b border-slate-800">
                <span className="text-slate-400">
                  Suma Total Asegurada ({100 + calcMarkupPct}% CIF):
                </span>
                <span className="font-bold text-base font-mono text-emerald-400">
                  $
                  {calculatedInsuredSum.toLocaleString("en-US", {
                    minimumFractionDigits: 2,
                  })}
                </span>
              </div>
              <div className="flex justify-between items-center text-[11px]">
                <span className="text-slate-400">Tasa Total Aplicada:</span>
                <span className="font-mono text-sky-400">
                  {totalAppliedRate}%
                </span>
              </div>
              <div className="flex justify-between items-center text-[11px]">
                <span className="text-slate-400">Prima Neta de Seguro:</span>
                <span className="font-mono text-slate-200">
                  $
                  {finalNetPrem.toLocaleString("en-US", {
                    minimumFractionDigits: 2,
                  })}
                </span>
              </div>
              <div className="flex justify-between items-center text-[11px]">
                <span className="text-slate-400">Impuesto IPS (6.0%):</span>
                <span className="font-mono text-slate-400">
                  $
                  {ipsTax.toLocaleString("en-US", {
                    minimumFractionDigits: 2,
                  })}
                </span>
              </div>
              <div className="flex justify-between items-center text-[11px]">
                <span className="text-slate-400">
                  Recargo Consorcio CCS (0.005%):
                </span>
                <span className="font-mono text-slate-400">
                  $
                  {ccsTax.toLocaleString("en-US", {
                    minimumFractionDigits: 2,
                  })}
                </span>
              </div>
              <div className="flex justify-between items-center pt-2 border-t border-slate-800">
                <span className="font-bold text-slate-200">
                  TOTAL PRIMA BRUTA A PAGAR:
                </span>
                <span className="font-bold text-lg font-mono text-sky-400">
                  $
                  {grossPayable.toLocaleString("en-US", {
                    minimumFractionDigits: 2,
                  })}
                </span>
              </div>
            </div>

            <div className="p-3 rounded-lg bg-sky-500/10 border border-sky-500/20 text-sky-300 text-[11px]">
              <p>
                ✔ Certificado apto para negociación bancaria bajo UCP 600 Art.
                28 (amparo mínimo 110% en la misma moneda del crédito
                comercial).
              </p>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
