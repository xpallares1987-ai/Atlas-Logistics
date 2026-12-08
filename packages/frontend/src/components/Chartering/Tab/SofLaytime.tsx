/**
 * @file SofLaytime.tsx
 * @description Statement of Facts (SOF) & laytime demurrage/despatch computation simulator tab.
 * @module @atlas/frontend/components/Chartering/Tab
 * @see {@link docs/adr/0020-modular-frontend-decomposition-and-naming-standards.md}
 */

import { Play, Download } from "lucide-react";
import { Card, CardHeader, CardTitle, CardContent } from "../../ui/Card";
import { Button } from "../../ui/Button";

export interface SofLaytimeProps {
  simCargoMt: number;
  setSimCargoMt: (val: number) => void;
  simRateMtPerDay: number;
  setSimRateMtPerDay: (val: number) => void;
  simLaytimeTerms: string;
  setSimLaytimeTerms: (val: string) => void;
  simDemurrageRate: number;
  setSimDemurrageRate: (val: number) => void;
  simDespatchRate: number;
  setSimDespatchRate: (val: number) => void;
  simRainHours: number;
  setSimRainHours: (val: number) => void;
  simSundayHours: number;
  setSimSundayHours: (val: number) => void;
  simCraneBreakdownHours: number;
  setSimCraneBreakdownHours: (val: number) => void;
  simGrossOperationHours: number;
  setSimGrossOperationHours: (val: number) => void;
  allowedHours: number;
  allowedDays: number;
  totalDeductionsHours: number;
  netUsedHours: number;
  netUsedDays: number;
  diffHours: number;
  isDemurrage: boolean;
  diffDays: number;
  demurragePayableUsd: number;
  despatchDueUsd: number;
}

export function SofLaytime({
  simCargoMt,
  setSimCargoMt,
  simRateMtPerDay,
  setSimRateMtPerDay,
  simLaytimeTerms,
  setSimLaytimeTerms,
  simDemurrageRate,
  setSimDemurrageRate,
  simDespatchRate,
  setSimDespatchRate,
  simRainHours,
  setSimRainHours,
  simSundayHours,
  setSimSundayHours,
  simCraneBreakdownHours,
  setSimCraneBreakdownHours,
  simGrossOperationHours,
  setSimGrossOperationHours,
  allowedHours,
  allowedDays,
  totalDeductionsHours,
  netUsedHours,
  netUsedDays,
  diffHours,
  isDemurrage,
  diffDays,
  demurragePayableUsd,
  despatchDueUsd,
}: SofLaytimeProps) {
  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
      <div className="lg:col-span-5 space-y-4">
        <Card className="bg-slate-900/50 border-slate-800">
          <CardHeader className="pb-3 border-b border-slate-800">
            <CardTitle className="text-sm text-slate-200 flex items-center gap-2">
              <Play className="w-4 h-4 text-sky-400" />
              Cómputo de Plancha, Lluvia y Demoras
            </CardTitle>
          </CardHeader>
          <CardContent className="p-4 space-y-3.5 text-xs">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-slate-400 block mb-1">
                  Cantidad Carga (MT)
                </label>
                <input
                  type="number"
                  value={simCargoMt}
                  onChange={(e) => setSimCargoMt(Number(e.target.value))}
                  className="w-full px-3 py-1.5 rounded-lg bg-slate-950 border border-slate-800 text-xs text-slate-100"
                />
              </div>
              <div>
                <label className="text-slate-400 block mb-1">
                  Ritmo Carga (MT/día)
                </label>
                <input
                  type="number"
                  value={simRateMtPerDay}
                  onChange={(e) => setSimRateMtPerDay(Number(e.target.value))}
                  className="w-full px-3 py-1.5 rounded-lg bg-slate-950 border border-slate-800 text-xs text-slate-100"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-slate-400 block mb-1">
                  Término de Plancha
                </label>
                <select
                  value={simLaytimeTerms}
                  onChange={(e) => setSimLaytimeTerms(e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-800 text-xs text-slate-200"
                >
                  <option value="SHEX_EIU">SHEX Even If Used</option>
                  <option value="SHEX_UU">SHEX Unless Used</option>
                  <option value="SHINC">SHINC (Sundays Included)</option>
                  <option value="FHEX">FHEX (Fridays Excluded)</option>
                </select>
              </div>
              <div>
                <label className="text-slate-400 block mb-1">
                  Tiempo Bruto Operación (h)
                </label>
                <input
                  type="number"
                  value={simGrossOperationHours}
                  onChange={(e) =>
                    setSimGrossOperationHours(Number(e.target.value))
                  }
                  className="w-full px-3 py-1.5 rounded-lg bg-slate-950 border border-slate-800 text-xs text-slate-100"
                />
              </div>
            </div>

            <div className="p-3 bg-slate-950/80 rounded-xl border border-slate-800 space-y-2.5">
              <span className="font-semibold text-slate-300 block text-xs">
                Deducciones e Interrupciones SOF:
              </span>
              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="text-slate-400 block text-[11px] mb-1">
                    Lluvia WWD (h)
                  </label>
                  <input
                    type="number"
                    value={simRainHours}
                    onChange={(e) => setSimRainHours(Number(e.target.value))}
                    className="w-full px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-800 text-xs text-slate-100"
                  />
                </div>
                <div>
                  <label className="text-slate-400 block text-[11px] mb-1">
                    Domingo SHEX (h)
                  </label>
                  <input
                    type="number"
                    value={simSundayHours}
                    onChange={(e) => setSimSundayHours(Number(e.target.value))}
                    className="w-full px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-800 text-xs text-slate-100"
                  />
                </div>
                <div>
                  <label className="text-slate-400 block text-[11px] mb-1">
                    Avería Buque (h)
                  </label>
                  <input
                    type="number"
                    value={simCraneBreakdownHours}
                    onChange={(e) =>
                      setSimCraneBreakdownHours(Number(e.target.value))
                    }
                    className="w-full px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-800 text-xs text-slate-100"
                  />
                </div>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-slate-400 block mb-1">
                  Demurrage Rate ($/d)
                </label>
                <input
                  type="number"
                  value={simDemurrageRate}
                  onChange={(e) => setSimDemurrageRate(Number(e.target.value))}
                  className="w-full px-3 py-1.5 rounded-lg bg-slate-950 border border-slate-800 text-xs text-slate-100"
                />
              </div>
              <div>
                <label className="text-slate-400 block mb-1">
                  Despatch Rate ($/d)
                </label>
                <input
                  type="number"
                  value={simDespatchRate}
                  onChange={(e) => setSimDespatchRate(Number(e.target.value))}
                  className="w-full px-3 py-1.5 rounded-lg bg-slate-950 border border-slate-800 text-xs text-slate-100"
                />
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      <div className="lg:col-span-7 space-y-4">
        <Card className="bg-slate-900/50 border-slate-800">
          <CardHeader className="pb-3 border-b border-slate-800">
            <CardTitle className="text-sm text-slate-200 flex items-center justify-between">
              <span>
                Resultado del Cómputo de Plancha & Dictamen Financiero
              </span>
              <span
                className={`text-xs px-2 py-0.5 rounded-full font-semibold ${
                  isDemurrage
                    ? "bg-rose-500/10 text-rose-400 border border-rose-500/20"
                    : "bg-emerald-500/10 text-emerald-400 border border-emerald-500/20"
                }`}
              >
                {isDemurrage ? "DEMURRAGE INCURRED" : "DESPATCH EARNED (ATS)"}
              </span>
            </CardTitle>
          </CardHeader>
          <CardContent className="p-5 space-y-4">
            <div className="grid grid-cols-3 gap-3 text-center">
              <div className="p-3 bg-slate-950/60 rounded-xl border border-slate-800">
                <span className="text-slate-500 block text-xs">
                  Plancha Permitida
                </span>
                <span className="text-base font-bold text-slate-200">
                  {allowedDays.toFixed(2)} días
                </span>
                <span className="text-[10px] text-slate-400 block">
                  ({allowedHours.toFixed(1)} horas)
                </span>
              </div>
              <div className="p-3 bg-slate-950/60 rounded-xl border border-slate-800">
                <span className="text-slate-500 block text-xs">
                  Deducciones SOF
                </span>
                <span className="text-base font-bold text-amber-400">
                  -{totalDeductionsHours.toFixed(1)} h
                </span>
                <span className="text-[10px] text-slate-400 block">
                  Lluvia + SHEX + Avería
                </span>
              </div>
              <div className="p-3 bg-slate-950/60 rounded-xl border border-slate-800">
                <span className="text-slate-500 block text-xs">
                  Plancha Neta Utilizada
                </span>
                <span className="text-base font-bold text-slate-200">
                  {netUsedDays.toFixed(2)} días
                </span>
                <span className="text-[10px] text-slate-400 block">
                  ({netUsedHours.toFixed(1)} horas)
                </span>
              </div>
            </div>

            <div
              className={`p-4 rounded-xl border ${
                isDemurrage
                  ? "bg-rose-500/5 border-rose-500/30 text-rose-300"
                  : "bg-emerald-500/5 border-emerald-500/30 text-emerald-300"
              }`}
            >
              <div className="flex justify-between items-center">
                <div>
                  <span className="text-xs uppercase tracking-wider font-semibold block">
                    {isDemurrage
                      ? "Importe de Demoras a Pagar por Fletador"
                      : "Pronto Despacho (Despatch) a Favor de Fletador"}
                  </span>
                  <p className="text-xl font-bold mt-1">
                    $
                    {isDemurrage
                      ? demurragePayableUsd.toLocaleString("en-US", {
                          minimumFractionDigits: 2,
                        })
                      : despatchDueUsd.toLocaleString("en-US", {
                          minimumFractionDigits: 2,
                        })}{" "}
                    USD
                  </p>
                </div>
                <div className="text-right text-xs">
                  <span className="block font-medium">
                    Diferencia: {diffDays.toFixed(2)} días (
                    {Math.abs(diffHours).toFixed(1)} horas)
                  </span>
                  <span className="text-[11px] text-slate-400">
                    {isDemurrage
                      ? "Exceso sobre plancha"
                      : "Tiempo neto ahorrado"}
                  </span>
                </div>
              </div>
            </div>

            <div className="flex gap-3 pt-2">
              <Button
                onClick={() =>
                  window.open(
                    "/api/chartering/sofs/sof_sdr_load_01/sof-pdf",
                    "_blank",
                  )
                }
                className="bg-slate-800 hover:bg-slate-700 text-white text-xs flex items-center gap-1.5 border border-slate-700"
              >
                <Download className="w-3.5 h-3.5" />
                Descargar Statement of Facts (SOF PDF)
              </Button>
              <Button
                onClick={() =>
                  window.open(
                    "/api/chartering/laytime/lay_calc_sdr_01/calculation-pdf",
                    "_blank",
                  )
                }
                className="bg-emerald-600 hover:bg-emerald-500 text-white text-xs flex items-center gap-1.5"
              >
                <Download className="w-3.5 h-3.5" />
                Descargar Hoja de Liquidación de Planchas PDF
              </Button>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
