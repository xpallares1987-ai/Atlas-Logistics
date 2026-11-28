/**
 * @file EtsGreenBaf.tsx
 * @description Tab 2: EU ETS Allowance Surrender & Green BAF Container Surcharge Simulator.
 * @module @atlas/frontend/components/FuelEu/Tab
 * @see {@link docs/adr/0020-modular-decomposition-guardrails.md}
 */

import {
  Calculator,
  Scale,
  Zap,
  FileText,
  CheckCircle2,
  DollarSign,
} from "lucide-react";
import { Input } from "@atlas/ui";
import { useState } from "react";
import type {
  EtsGreenBafTabProps,
  FuelEuGeographicScope,
} from "../../../types/fueleu.types";

export function EtsGreenBaf({
  simScope,
  setSimScope,
  simCo2Tonnes,
  setSimCo2Tonnes,
  simCh4Tonnes,
  setSimCh4Tonnes,
  simN2oTonnes,
  setSimN2oTonnes,
  simEuaPrice,
  setSimEuaPrice,
  simCarriedTeus,
  setSimCarriedTeus,
  simFueleuImpact,
  setSimFueleuImpact,
  etsSimResult,
  onRunEtsCalc,
  surcharges = [],
  onSettleShipmentGreenBaf,
  onAttachInvoice,
}: EtsGreenBafTabProps) {
  const [selectedShipment, setSelectedShipment] = useState("sh_demo_01");
  const [selectedVoyage, setSelectedVoyage] = useState("voy_2026_01");
  const [settleTeus, setSettleTeus] = useState(2);
  const [isSettling, setIsSettling] = useState(false);
  const [attachInvoiceId, setAttachInvoiceId] = useState("");
  const [selectedSurchargeId, setSelectedSurchargeId] = useState<string | null>(
    null,
  );

  const handleSettle = async () => {
    if (!onSettleShipmentGreenBaf) return;
    setIsSettling(true);
    try {
      await onSettleShipmentGreenBaf({
        shipmentId: selectedShipment,
        voyageId: selectedVoyage,
        teuCount: settleTeus,
      });
    } finally {
      setIsSettling(false);
    }
  };

  const handleAttach = async (surchargeId: string) => {
    if (!onAttachInvoice || !attachInvoiceId) return;
    await onAttachInvoice(surchargeId, attachInvoiceId);
    setAttachInvoiceId("");
    setSelectedSurchargeId(null);
  };
  return (
    <div className="flex-1 px-4 md:px-8 pb-8 space-y-6 overflow-y-auto z-10 relative">
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Simulator Inputs */}
        <div className="p-6 rounded-3xl bg-white/5 backdrop-blur-xl border border-white/10 space-y-4">
          <h3 className="text-base font-black text-white flex items-center gap-2">
            <Calculator size={18} className="text-cyan-400" />
            Cálculo EU ETS & Recargo Green BAF
          </h3>
          <p className="text-xs text-slate-400">
            Calcula la entrega de derechos EUA y el recargo ecológico
            repercutible por contenedor (TEU / FEU).
          </p>

          <div className="space-y-3 text-xs">
            <div>
              <label
                htmlFor="fueleu-sim-scope"
                className="text-slate-300 block mb-1"
              >
                Ámbito Geográfico
              </label>
              <select
                id="fueleu-sim-scope"
                name="simScope"
                value={simScope}
                onChange={(e) =>
                  setSimScope(e.target.value as FuelEuGeographicScope)
                }
                className="w-full bg-slate-800/80 border border-white/10 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-cyan-500"
              >
                <option value="INTRA_EU_100">
                  Intra-UE / Puertos EEA (100% Cobertura)
                </option>
                <option value="EXTRA_EU_50">
                  Extra-UE / Terceros Países (50% Cobertura)
                </option>
                <option value="BERTH_PORT_EU_100">
                  Atraque en Puerto UE (100% Cobertura)
                </option>
              </select>
            </div>

            <div className="grid grid-cols-3 gap-2">
              <div>
                <label
                  htmlFor="fueleu-sim-co2"
                  className="text-slate-400 block mb-1"
                >
                  CO2 (t)
                </label>
                <Input
                  id="fueleu-sim-co2"
                  name="simCo2Tonnes"
                  type="number"
                  value={simCo2Tonnes}
                  onChange={(e) => setSimCo2Tonnes(Number(e.target.value))}
                />
              </div>
              <div>
                <label
                  htmlFor="fueleu-sim-ch4"
                  className="text-slate-400 block mb-1"
                >
                  CH4 (t)
                </label>
                <Input
                  id="fueleu-sim-ch4"
                  name="simCh4Tonnes"
                  type="number"
                  step="0.01"
                  value={simCh4Tonnes}
                  onChange={(e) => setSimCh4Tonnes(Number(e.target.value))}
                />
              </div>
              <div>
                <label
                  htmlFor="fueleu-sim-n2o"
                  className="text-slate-400 block mb-1"
                >
                  N2O (t)
                </label>
                <Input
                  id="fueleu-sim-n2o"
                  name="simN2oTonnes"
                  type="number"
                  step="0.01"
                  value={simN2oTonnes}
                  onChange={(e) => setSimN2oTonnes(Number(e.target.value))}
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label
                  htmlFor="fueleu-sim-eua-price"
                  className="text-slate-400 block mb-1"
                >
                  Precio EUA (€/t)
                </label>
                <Input
                  id="fueleu-sim-eua-price"
                  name="simEuaPrice"
                  type="number"
                  value={simEuaPrice}
                  onChange={(e) => setSimEuaPrice(Number(e.target.value))}
                />
              </div>
              <div>
                <label
                  htmlFor="fueleu-sim-teus"
                  className="text-slate-400 block mb-1"
                >
                  TEUs Transportados
                </label>
                <Input
                  id="fueleu-sim-teus"
                  name="simCarriedTeus"
                  type="number"
                  value={simCarriedTeus}
                  onChange={(e) => setSimCarriedTeus(Number(e.target.value))}
                />
              </div>
            </div>

            <div>
              <label
                htmlFor="fueleu-sim-impact"
                className="text-slate-400 block mb-1"
              >
                Impacto/Penalización FuelEU (€)
              </label>
              <Input
                id="fueleu-sim-impact"
                name="simFueleuImpact"
                type="number"
                value={simFueleuImpact}
                onChange={(e) => setSimFueleuImpact(Number(e.target.value))}
              />
            </div>

            <button
              onClick={onRunEtsCalc}
              className="w-full py-2 bg-cyan-600 hover:bg-cyan-500 text-white font-bold rounded-xl transition-all shadow-md shadow-cyan-600/20"
            >
              Calcular Derechos ETS & Green BAF
            </button>
          </div>
        </div>

        {/* Simulator Output */}
        <div className="p-6 rounded-3xl bg-white/5 backdrop-blur-xl border border-white/10 space-y-4 lg:col-span-2">
          <h3 className="text-base font-black text-white flex items-center gap-2">
            <Scale size={18} className="text-amber-400" />
            Resultados de Liquidación de Derechos & Tarifas Ecológicas
          </h3>

          {etsSimResult ? (
            <div className="space-y-4 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="p-4 rounded-2xl bg-slate-900/80 border border-white/10">
                  <span className="text-slate-400 block">
                    Emisiones Brutas GEI
                  </span>
                  <p className="text-xl font-black text-white mt-1">
                    {etsSimResult.etsLiability.totalGrossGhgTco2eq.toFixed(2)}{" "}
                    tCO2e
                  </p>
                  <span className="text-[10px] text-slate-400">
                    Incluye CH4 (x28) y N2O (x265)
                  </span>
                </div>

                <div className="p-4 rounded-2xl bg-slate-900/80 border border-white/10">
                  <span className="text-slate-400 block">
                    Derechos Exigibles EU ETS
                  </span>
                  <p className="text-xl font-black text-amber-400 mt-1">
                    {etsSimResult.etsLiability.applicableScopeEmissionsTco2eq.toFixed(
                      2,
                    )}{" "}
                    EUA
                  </p>
                  <span className="text-[10px] text-slate-400">
                    Factor de ámbito: x{etsSimResult.etsLiability.scopeFactor}
                  </span>
                </div>

                <div className="p-4 rounded-2xl bg-slate-900/80 border border-white/10">
                  <span className="text-slate-400 block">
                    Obligación Financiera Total
                  </span>
                  <p className="text-xl font-black text-emerald-400 mt-1">
                    {etsSimResult.etsLiability.totalEtsFinancialLiabilityEur.toLocaleString(
                      "es-ES",
                      { minimumFractionDigits: 2 },
                    )}{" "}
                    €
                  </p>
                  <span className="text-[10px] text-slate-400">
                    @ {etsSimResult.etsLiability.euaPriceEurPerTonne} €/EUA
                  </span>
                </div>
              </div>

              <div className="p-4 rounded-2xl bg-slate-900/80 border border-cyan-500/30 space-y-3">
                <div className="flex justify-between items-center border-b border-white/10 pb-2">
                  <span className="font-bold text-white text-sm flex items-center gap-2">
                    <Zap size={14} className="text-cyan-400" />
                    Desglose de Recargo Verde (Green BAF)
                  </span>
                  <span className="text-xs text-cyan-300 font-bold">
                    Base: {etsSimResult.greenBaf.carriedTeus} TEUs
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <span className="text-slate-400 block">
                      Impacto FuelEU por TEU:
                    </span>
                    <p className="text-base font-bold text-white mt-0.5">
                      {etsSimResult.greenBaf.fueleuImpactPerTeuEur.toFixed(2)} €
                      / TEU
                    </p>
                  </div>
                  <div>
                    <span className="text-slate-400 block">
                      Coste EU ETS por TEU:
                    </span>
                    <p className="text-base font-bold text-white mt-0.5">
                      {etsSimResult.greenBaf.etsImpactPerTeuEur.toFixed(2)} € /
                      TEU
                    </p>
                  </div>
                  <div>
                    <span className="text-slate-400 block font-bold text-cyan-300">
                      Recargo Total Green BAF:
                    </span>
                    <p className="text-lg font-black text-cyan-400 mt-0.5">
                      {etsSimResult.greenBaf.totalGreenBafSurchargePerTeuEur.toFixed(
                        2,
                      )}{" "}
                      € / TEU
                    </p>
                  </div>
                </div>

                <div className="pt-2 border-t border-white/10 flex justify-between items-center">
                  <span className="text-slate-300 font-medium">
                    Recargo Total para Contenedor 40ft (FEU / 2 TEUs):
                  </span>
                  <span className="font-black text-emerald-400 text-base">
                    {etsSimResult.greenBaf.totalGreenSurchargeFor40FtContainerEur.toFixed(
                      2,
                    )}{" "}
                    €
                  </span>
                </div>
              </div>
            </div>
          ) : (
            <div className="text-center py-16 text-slate-500 text-sm">
              Configure los parámetros de travesía y ejecute el cálculo para
              visualizar la liquidación EU ETS y los recargos por TEU.
            </div>
          )}
        </div>
      </div>

      {/* Settle Green BAF to Shipment & Invoicing Table */}
      <div className="p-6 rounded-3xl bg-white/5 backdrop-blur-xl border border-white/10 space-y-4">
        <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 border-b border-white/10 pb-4">
          <div>
            <h3 className="text-base font-black text-white flex items-center gap-2">
              <DollarSign size={18} className="text-emerald-400" />
              Liquidación Directa de Recargos Green BAF por Embarque (B/L)
            </h3>
            <p className="text-xs text-slate-400">
              Imputa y repercute las obligaciones EU ETS y FuelEU como recargos
              en factura comercial o conocimiento de embarque.
            </p>
          </div>
          <div className="flex items-center gap-3">
            <select
              value={selectedShipment}
              onChange={(e) => setSelectedShipment(e.target.value)}
              className="bg-slate-800 border border-white/10 rounded-xl px-3 py-1.5 text-xs text-white"
            >
              <option value="sh_demo_01">sh_demo_01 (BK-2026-67116)</option>
            </select>
            <select
              value={selectedVoyage}
              onChange={(e) => setSelectedVoyage(e.target.value)}
              className="bg-slate-800 border border-white/10 rounded-xl px-3 py-1.5 text-xs text-white"
            >
              <option value="voy_2026_01">
                voy_2026_01 (Valencia - Génova)
              </option>
            </select>
            <div className="w-20">
              <Input
                type="number"
                min={1}
                value={settleTeus}
                onChange={(e) => setSettleTeus(Number(e.target.value))}
                className="py-1 text-xs"
              />
            </div>
            <button
              onClick={handleSettle}
              disabled={isSettling}
              className="px-4 py-1.5 bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs rounded-xl transition-all shadow-md shadow-emerald-600/20 disabled:opacity-50"
            >
              {isSettling ? "Liquidando..." : "Liquidar Green BAF"}
            </button>
          </div>
        </div>

        {/* Existing Surcharges List */}
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-white/10 text-slate-400 font-semibold">
                <th className="py-2 px-3">Referencia Auditoría</th>
                <th className="py-2 px-3">Embarque / B/L</th>
                <th className="py-2 px-3">Travesía</th>
                <th className="py-2 px-3 text-center">TEUs</th>
                <th className="py-2 px-3 text-right">Recargo / TEU</th>
                <th className="py-2 px-3 text-right">Total Recargo</th>
                <th className="py-2 px-3 text-center">Estado</th>
                <th className="py-2 px-3 text-center">Facturación AR</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/5">
              {surcharges.length > 0 ? (
                surcharges.map((s) => (
                  <tr key={s.id} className="hover:bg-white/5">
                    <td className="py-2.5 px-3 font-mono text-[11px] text-cyan-400">
                      {s.auditReference}
                    </td>
                    <td className="py-2.5 px-3">
                      <span className="font-bold text-white block">
                        {s.shipmentId}
                      </span>
                      <span className="text-[10px] text-slate-400">
                        {s.bblNumber || "N/A"}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 text-slate-300">{s.voyageId}</td>
                    <td className="py-2.5 px-3 text-center font-bold text-white">
                      {s.teuCount}
                    </td>
                    <td className="py-2.5 px-3 text-right font-medium text-slate-200">
                      {s.totalGreenBafPerTeuEur.toFixed(2)} €
                    </td>
                    <td className="py-2.5 px-3 text-right font-black text-emerald-400">
                      {s.totalSurchargeEur.toFixed(2)} €
                    </td>
                    <td className="py-2.5 px-3 text-center">
                      <span
                        className={`inline-block px-2 py-0.5 rounded-full text-[10px] font-bold ${
                          s.settlementStatus === "INVOICED_SETTLED"
                            ? "bg-emerald-500/20 text-emerald-300 border border-emerald-500/30"
                            : "bg-amber-500/20 text-amber-300 border border-amber-500/30"
                        }`}
                      >
                        {s.settlementStatus}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 text-center">
                      {s.invoiceId ? (
                        <span className="inline-flex items-center gap-1 text-[11px] text-cyan-300 font-mono">
                          <CheckCircle2
                            size={12}
                            className="text-emerald-400"
                          />
                          {s.invoiceId}
                        </span>
                      ) : (
                        <div className="flex items-center justify-center gap-2">
                          {selectedSurchargeId === s.id ? (
                            <div className="flex items-center gap-1">
                              <input
                                type="text"
                                placeholder="ID Factura (ej. inv_demo_01)"
                                value={attachInvoiceId}
                                onChange={(e) =>
                                  setAttachInvoiceId(e.target.value)
                                }
                                className="bg-slate-800 border border-white/20 rounded px-2 py-0.5 text-[10px] text-white w-28"
                              />
                              <button
                                onClick={() => handleAttach(s.id)}
                                className="px-2 py-0.5 bg-cyan-600 hover:bg-cyan-500 text-white rounded text-[10px] font-bold"
                              >
                                Imputar
                              </button>
                            </div>
                          ) : (
                            <button
                              onClick={() => {
                                setSelectedSurchargeId(s.id);
                                setAttachInvoiceId("inv_demo_01");
                              }}
                              className="inline-flex items-center gap-1 text-[11px] text-cyan-400 hover:text-cyan-300"
                            >
                              <FileText size={12} /> Imputar Factura
                            </button>
                          )}
                        </div>
                      )}
                    </td>
                  </tr>
                ))
              ) : (
                <tr>
                  <td colSpan={8} className="text-center py-6 text-slate-500">
                    No hay liquidaciones Green BAF registradas todavía.
                    Seleccione una travesía y ejecute la liquidación.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
