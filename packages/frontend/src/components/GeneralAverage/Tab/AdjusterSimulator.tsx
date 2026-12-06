/**
 * @file AdjusterSimulator.tsx
 * @description York-Antwerp Rules 2016 general average adjuster simulator tab (sacrifices, refuge expenses, salvage award, contributory values and apportionment).
 * @module @atlas/frontend/components/GeneralAverage/Tab
 * @see {@link docs/adr/0020-frontend-modular-decomposition.md}
 */

import { Download, Play } from "lucide-react";
import { Card, CardHeader, CardTitle, CardContent } from "../../ui/Card";
import { Button } from "../../ui/Button";
import type { AdjusterSimulatorState } from "../hooks/useAdjusterSimulator";
import type { GaCaseRecord } from "../types";

interface AdjusterSimulatorProps {
  sim: AdjusterSimulatorState;
  selectedCase: GaCaseRecord;
}

export function AdjusterSimulator({
  sim,
  selectedCase,
}: AdjusterSimulatorProps) {
  const {
    simVesselSoundValue,
    setSimVesselSoundValue,
    simVesselPartDamage,
    setSimVesselPartDamage,
    simVesselMadeGood,
    setSimVesselMadeGood,
    simFreightAtRisk,
    setSimFreightAtRisk,
    simCargoSoundValue,
    setSimCargoSoundValue,
    simCargoMadeGood,
    setSimCargoMadeGood,
    simShipSacrifice,
    setSimShipSacrifice,
    simCargoSacrifice,
    setSimCargoSacrifice,
    simRefugeExpenses,
    setSimRefugeExpenses,
    simSalvageAward,
    setSimSalvageAward,
    simCmiInterestDays,
    setSimCmiInterestDays,
    vesselCv,
    freightCv,
    cargoCv,
    totalContributoryValue,
    totalAllowances,
    rateOfContribution,
    vesselGrossContribution,
    vesselNetBalance,
    freightGrossContribution,
    cargoGrossContribution,
    cargoNetBalance,
    recommendedCashDeposit,
  } = sim;

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
      <div className="lg:col-span-5 space-y-4">
        <Card className="bg-slate-900/50 border-slate-800">
          <CardHeader className="pb-3 border-b border-slate-800">
            <CardTitle className="text-sm text-slate-200 flex items-center gap-2">
              <Play className="w-4 h-4 text-rose-400" />
              Liquidación de Masa Activa & Pasiva (YAR 2016)
            </CardTitle>
          </CardHeader>
          <CardContent className="p-4 space-y-3.5 text-xs">
            <div className="p-3 bg-slate-950/80 rounded-xl border border-slate-800 space-y-2.5">
              <span className="font-semibold text-rose-400 block text-xs">
                1. Masa Activa Admisible (Sacrificios & Gastos):
              </span>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="text-slate-400 block text-[11px] mb-1">
                    Sacrificios Buque ($)
                  </label>
                  <input
                    type="number"
                    value={simShipSacrifice}
                    onChange={(e) =>
                      setSimShipSacrifice(Number(e.target.value))
                    }
                    className="w-full px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-800 text-xs text-slate-100"
                  />
                </div>
                <div>
                  <label className="text-slate-400 block text-[11px] mb-1">
                    Sacrificios Carga ($)
                  </label>
                  <input
                    type="number"
                    value={simCargoSacrifice}
                    onChange={(e) =>
                      setSimCargoSacrifice(Number(e.target.value))
                    }
                    className="w-full px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-800 text-xs text-slate-100"
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="text-slate-400 block text-[11px] mb-1">
                    Gastos Puerto Refugio ($)
                  </label>
                  <input
                    type="number"
                    value={simRefugeExpenses}
                    onChange={(e) =>
                      setSimRefugeExpenses(Number(e.target.value))
                    }
                    className="w-full px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-800 text-xs text-slate-100"
                  />
                </div>
                <div>
                  <label className="text-slate-400 block text-[11px] mb-1">
                    Salvamento LOF ($)
                  </label>
                  <input
                    type="number"
                    value={simSalvageAward}
                    onChange={(e) => setSimSalvageAward(Number(e.target.value))}
                    className="w-full px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-800 text-xs text-slate-100"
                  />
                </div>
              </div>
              <div>
                <label className="text-slate-400 block text-[11px] mb-1">
                  Días hasta Liquidación (Intereses CMI 6%)
                </label>
                <input
                  type="number"
                  value={simCmiInterestDays}
                  onChange={(e) =>
                    setSimCmiInterestDays(Number(e.target.value))
                  }
                  className="w-full px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-800 text-xs text-slate-100"
                />
              </div>
            </div>

            <div className="p-3 bg-slate-950/80 rounded-xl border border-slate-800 space-y-2.5">
              <span className="font-semibold text-indigo-400 block text-xs">
                2. Masa Pasiva Contributoria en Destino:
              </span>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="text-slate-400 block text-[11px] mb-1">
                    Valor Sano Buque ($)
                  </label>
                  <input
                    type="number"
                    value={simVesselSoundValue}
                    onChange={(e) =>
                      setSimVesselSoundValue(Number(e.target.value))
                    }
                    className="w-full px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-800 text-xs text-slate-100"
                  />
                </div>
                <div>
                  <label className="text-slate-400 block text-[11px] mb-1">
                    Daño Particular Buque ($)
                  </label>
                  <input
                    type="number"
                    value={simVesselPartDamage}
                    onChange={(e) =>
                      setSimVesselPartDamage(Number(e.target.value))
                    }
                    className="w-full px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-800 text-xs text-slate-100"
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="text-slate-400 block text-[11px] mb-1">
                    Flete al Riesgo ($)
                  </label>
                  <input
                    type="number"
                    value={simFreightAtRisk}
                    onChange={(e) =>
                      setSimFreightAtRisk(Number(e.target.value))
                    }
                    className="w-full px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-800 text-xs text-slate-100"
                  />
                </div>
                <div>
                  <label className="text-slate-400 block text-[11px] mb-1">
                    Valor Carga CIF en Destino ($)
                  </label>
                  <input
                    type="number"
                    value={simCargoSoundValue}
                    onChange={(e) =>
                      setSimCargoSoundValue(Number(e.target.value))
                    }
                    className="w-full px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-800 text-xs text-slate-100"
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="text-slate-400 block text-[11px] mb-1">
                    Made Good Buque ($)
                  </label>
                  <input
                    type="number"
                    value={simVesselMadeGood}
                    onChange={(e) =>
                      setSimVesselMadeGood(Number(e.target.value))
                    }
                    className="w-full px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-800 text-xs text-slate-100"
                  />
                </div>
                <div>
                  <label className="text-slate-400 block text-[11px] mb-1">
                    Made Good Carga ($)
                  </label>
                  <input
                    type="number"
                    value={simCargoMadeGood}
                    onChange={(e) =>
                      setSimCargoMadeGood(Number(e.target.value))
                    }
                    className="w-full px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-800 text-xs text-slate-100"
                  />
                </div>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      <div className="lg:col-span-7 space-y-4">
        <Card className="bg-slate-900/50 border-slate-800">
          <CardHeader className="pb-3 border-b border-slate-800">
            <CardTitle className="text-sm text-slate-200 flex items-center justify-between">
              <span>Resultado del Ajuste & Cuota de Contribución</span>
              <span className="text-xs px-2 py-0.5 rounded-full font-semibold bg-rose-500/10 text-rose-400 border border-rose-500/20">
                TASA GA: {rateOfContribution.toFixed(4)}%
              </span>
            </CardTitle>
          </CardHeader>
          <CardContent className="p-5 space-y-4">
            <div className="grid grid-cols-3 gap-3 text-center">
              <div className="p-3 bg-slate-950/60 rounded-xl border border-slate-800">
                <span className="text-slate-500 block text-xs">
                  Masa Activa Total
                </span>
                <span className="text-base font-bold text-rose-400">
                  $
                  {totalAllowances.toLocaleString("en-US", {
                    maximumFractionDigits: 0,
                  })}{" "}
                  USD
                </span>
                <span className="text-[10px] text-slate-400 block">
                  incl. 2.5% comisión + CMI
                </span>
              </div>
              <div className="p-3 bg-slate-950/60 rounded-xl border border-slate-800">
                <span className="text-slate-500 block text-xs">
                  Masa Pasiva Total
                </span>
                <span className="text-base font-bold text-indigo-400">
                  $
                  {totalContributoryValue.toLocaleString("en-US", {
                    maximumFractionDigits: 0,
                  })}{" "}
                  USD
                </span>
                <span className="text-[10px] text-slate-400 block">
                  Valores Contributivos
                </span>
              </div>
              <div className="p-3 bg-slate-950/60 rounded-xl border border-slate-800">
                <span className="text-slate-500 block text-xs">
                  Depósito Recomendado
                </span>
                <span className="text-base font-bold text-amber-400">
                  $
                  {recommendedCashDeposit.toLocaleString("en-US", {
                    maximumFractionDigits: 0,
                  })}{" "}
                  USD
                </span>
                <span className="text-[10px] text-slate-400 block">
                  (Tasa + 10% margen)
                </span>
              </div>
            </div>

            <div className="space-y-2">
              <span className="text-xs font-semibold text-slate-300 block">
                Cuadro de Prorrateo por Intereses:
              </span>
              <div className="space-y-1.5 text-xs">
                <div className="p-2.5 rounded-lg bg-slate-950 border border-slate-800 flex justify-between items-center">
                  <div>
                    <span className="font-semibold text-slate-200 block">
                      Buque (Shipowner)
                    </span>
                    <span className="text-[11px] text-slate-400">
                      CV: ${vesselCv.toLocaleString()} USD (Made Good: $
                      {simVesselMadeGood.toLocaleString()})
                    </span>
                  </div>
                  <div className="text-right">
                    <span className="font-bold text-rose-400 block">
                      Cuota: $
                      {vesselGrossContribution.toLocaleString("en-US", {
                        maximumFractionDigits: 0,
                      })}{" "}
                      USD
                    </span>
                    <span className="text-[10px] text-slate-400">
                      Saldo Neto: $
                      {vesselNetBalance.toLocaleString("en-US", {
                        maximumFractionDigits: 0,
                      })}{" "}
                      USD
                    </span>
                  </div>
                </div>

                <div className="p-2.5 rounded-lg bg-slate-950 border border-slate-800 flex justify-between items-center">
                  <div>
                    <span className="font-semibold text-slate-200 block">
                      Flete al Riesgo (Freight at Risk)
                    </span>
                    <span className="text-[11px] text-slate-400">
                      CV: ${freightCv.toLocaleString()} USD
                    </span>
                  </div>
                  <div className="text-right">
                    <span className="font-bold text-rose-400 block">
                      Cuota: $
                      {freightGrossContribution.toLocaleString("en-US", {
                        maximumFractionDigits: 0,
                      })}{" "}
                      USD
                    </span>
                  </div>
                </div>

                <div className="p-2.5 rounded-lg bg-slate-950 border border-slate-800 flex justify-between items-center">
                  <div>
                    <span className="font-semibold text-slate-200 block">
                      Cargamento Comercial (Cargo Interests)
                    </span>
                    <span className="text-[11px] text-slate-400">
                      CV: ${cargoCv.toLocaleString()} USD (Made Good: $
                      {simCargoMadeGood.toLocaleString()})
                    </span>
                  </div>
                  <div className="text-right">
                    <span className="font-bold text-rose-400 block">
                      Cuota: $
                      {cargoGrossContribution.toLocaleString("en-US", {
                        maximumFractionDigits: 0,
                      })}{" "}
                      USD
                    </span>
                    <span className="text-[10px] text-slate-400">
                      Saldo Neto: $
                      {cargoNetBalance.toLocaleString("en-US", {
                        maximumFractionDigits: 0,
                      })}{" "}
                      USD
                    </span>
                  </div>
                </div>
              </div>
            </div>

            <div className="flex gap-3 pt-2">
              <Button
                onClick={() =>
                  window.open(
                    `/api/general-average/cases/${selectedCase.id}/adjustment-statement-pdf`,
                    "_blank",
                  )
                }
                className="bg-indigo-600 hover:bg-indigo-500 text-white text-xs flex items-center gap-1.5"
              >
                <Download className="w-3.5 h-3.5" />
                Descargar Cuadro de Liquidación de Avería Gruesa PDF
              </Button>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
