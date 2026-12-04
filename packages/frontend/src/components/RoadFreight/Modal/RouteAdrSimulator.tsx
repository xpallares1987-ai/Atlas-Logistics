/**
 * @file RouteAdrSimulator.tsx
 * @description Modal simulator for Road Route capacity, single-trip EC 561/2006 driving breaks,
 * and ADR 1.1.3.6 1,000-point dangerous goods exemptions extracted from RoadFreightModule.
 * @module @atlas/frontend/components/RoadFreight/Modal/RouteAdrSimulator
 */

import React, { useState, useEffect } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { Calculator, Flame, Truck } from "lucide-react";
import { Input } from "@atlas/ui";
import { authFetch } from "../../../lib/api";

export interface RoadSimRouteResult {
  estimatedDrivingHours?: number;
  requiredRestBreaksCount?: number;
  capacityUtilization?: {
    floorUtilizationPct?: number;
    [key: string]: unknown;
  };
  complianceNotes?: string;
  [key: string]: unknown;
}

export interface RoadSimAdrResult {
  totalPoints?: number;
  complianceSummary?: string;
  [key: string]: unknown;
}

interface RouteAdrSimulatorProps {
  show: boolean;
  onClose: () => void;
}

export const RouteAdrSimulator: React.FC<RouteAdrSimulatorProps> = ({
  show,
  onClose,
}) => {
  const [simOrigin, setSimOrigin] = useState("Madrid (Hub Central)");
  const [simDest, setSimDest] = useState("Lyon (Saint-Exupéry)");
  const [simDistanceKm, setSimDistanceKm] = useState(1180);
  const [simPallets, setSimPallets] = useState(30);
  const [simWeightKg, setSimWeightKg] = useState(19500);
  const [simIsAdr, setSimIsAdr] = useState(true);
  const [simUnCode, setSimUnCode] = useState("UN 1263");
  const [simAdrClass, setSimAdrClass] = useState("3");
  const [simCategory, setSimCategory] = useState<0 | 1 | 2 | 3 | 4>(3);
  const [simAdrQty, setSimAdrQty] = useState(400);

  const [simRouteResult, setSimRouteResult] =
    useState<RoadSimRouteResult | null>(null);
  const [simAdrResult, setSimAdrResult] = useState<RoadSimAdrResult | null>(
    null,
  );
  const [isSimulating, setIsSimulating] = useState(false);

  const runSimulation = async () => {
    try {
      setIsSimulating(true);

      const routeRes = await authFetch("/api/road-freight/calculate-route", {
        method: "POST",
        body: JSON.stringify({
          originCity: simOrigin,
          destinationCity: simDest,
          distanceKm: Number(simDistanceKm),
          totalPallets: Number(simPallets),
          totalGrossWeightKg: Number(simWeightKg),
        }),
      });
      if (routeRes.ok) {
        const data = (await routeRes.json()) as { route?: RoadSimRouteResult };
        setSimRouteResult(data.route ?? null);
      }

      if (simIsAdr) {
        const adrRes = await authFetch("/api/road-freight/calculate-adr", {
          method: "POST",
          body: JSON.stringify({
            items: [
              {
                unCode: simUnCode,
                properShippingName: "PINTURAS INFLAMABLES",
                adrClass: simAdrClass,
                transportCategory: Number(simCategory),
                quantityUnits: Number(simAdrQty),
                tunnelRestrictionCode: "(D/E)",
              },
            ],
          }),
        });
        if (adrRes.ok) {
          const adrData = (await adrRes.json()) as { adr?: RoadSimAdrResult };
          setSimAdrResult(adrData.adr ?? null);
        }
      } else {
        setSimAdrResult(null);
      }
    } catch (err) {
      console.error("Road simulation error:", err);
    } finally {
      setIsSimulating(false);
    }
  };

  useEffect(() => {
    if (show && !simRouteResult) {
      void runSimulation();
    }
  }, [show]);

  return (
    <AnimatePresence>
      {show && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-md">
          <motion.div
            initial={{ opacity: 0, scale: 0.95 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.95 }}
            className="bg-slate-900 border border-white/10 rounded-3xl p-6 shadow-2xl max-w-2xl w-full space-y-5 max-h-[90vh] overflow-y-auto"
          >
            <div className="flex justify-between items-center border-b border-white/10 pb-4">
              <div className="flex items-center gap-3">
                <div className="p-2.5 rounded-2xl bg-amber-500/20 text-amber-400 border border-amber-500/30">
                  <Calculator className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-lg font-black text-white">
                    Planificador de Ruta, Tacógrafo y ADR 1.1.3.6
                  </h3>
                  <p className="text-xs text-slate-400">
                    Cálculo de tiempos al volante, pausas reglamentarias y
                    puntos de exención ADR
                  </p>
                </div>
              </div>
              <button
                onClick={onClose}
                className="text-slate-400 hover:text-white text-sm font-bold px-2.5 py-1 rounded-lg bg-white/5 hover:bg-white/10"
              >
                ✕
              </button>
            </div>

            <div className="grid grid-cols-3 gap-3">
              <div>
                <label className="text-xs font-semibold text-slate-400 block mb-1">
                  Origen
                </label>
                <Input
                  type="text"
                  value={simOrigin}
                  onChange={(e) => setSimOrigin(e.target.value)}
                />
              </div>
              <div>
                <label className="text-xs font-semibold text-slate-400 block mb-1">
                  Destino
                </label>
                <Input
                  type="text"
                  value={simDest}
                  onChange={(e) => setSimDest(e.target.value)}
                />
              </div>
              <div>
                <label className="text-xs font-semibold text-slate-400 block mb-1">
                  Distancia (km)
                </label>
                <Input
                  type="number"
                  value={simDistanceKm}
                  onChange={(e) => setSimDistanceKm(Number(e.target.value))}
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-xs font-semibold text-slate-400 block mb-1">
                  Euro-pallets (Máx 33)
                </label>
                <Input
                  type="number"
                  value={simPallets}
                  onChange={(e) => setSimPallets(Number(e.target.value))}
                />
              </div>
              <div>
                <label className="text-xs font-semibold text-slate-400 block mb-1">
                  Peso Total (kg)
                </label>
                <Input
                  type="number"
                  value={simWeightKg}
                  onChange={(e) => setSimWeightKg(Number(e.target.value))}
                />
              </div>
            </div>

            <div className="p-4 rounded-2xl bg-white/5 border border-white/10 space-y-3">
              <div className="flex justify-between items-center">
                <label className="text-xs font-bold text-amber-300 flex items-center gap-1.5">
                  <Flame size={14} /> Incluir Mercancía Peligrosa ADR
                </label>
                <input
                  type="checkbox"
                  checked={simIsAdr}
                  onChange={(e) => setSimIsAdr(e.target.checked)}
                  className="w-4 h-4 rounded text-amber-500"
                />
              </div>

              {simIsAdr && (
                <div className="grid grid-cols-4 gap-2 pt-2 border-t border-white/5">
                  <div>
                    <label className="text-[10px] text-slate-400 block mb-1">
                      Nº ONU
                    </label>
                    <Input
                      type="text"
                      value={simUnCode}
                      onChange={(e) => setSimUnCode(e.target.value)}
                    />
                  </div>
                  <div>
                    <label className="text-[10px] text-slate-400 block mb-1">
                      Clase ADR
                    </label>
                    <Input
                      type="text"
                      value={simAdrClass}
                      onChange={(e) => setSimAdrClass(e.target.value)}
                    />
                  </div>
                  <div>
                    <label className="text-[10px] text-slate-400 block mb-1">
                      Cat. Transporte
                    </label>
                    <select
                      value={simCategory}
                      onChange={(e) =>
                        setSimCategory(
                          Number(e.target.value) as 0 | 1 | 2 | 3 | 4,
                        )
                      }
                      className="w-full bg-slate-950 border border-white/10 rounded-xl px-2 py-1.5 text-xs text-white"
                    >
                      <option value={1}>Cat. 1 (x50)</option>
                      <option value={2}>Cat. 2 (x3)</option>
                      <option value={3}>Cat. 3 (x1)</option>
                      <option value={4}>Cat. 4 (x0)</option>
                    </select>
                  </div>
                  <div>
                    <label className="text-[10px] text-slate-400 block mb-1">
                      Cantidad (kg/L)
                    </label>
                    <Input
                      type="number"
                      value={simAdrQty}
                      onChange={(e) => setSimAdrQty(Number(e.target.value))}
                    />
                  </div>
                </div>
              )}
            </div>

            <button
              onClick={() => void runSimulation()}
              disabled={isSimulating}
              className="w-full py-3 bg-gradient-to-r from-amber-600 to-emerald-600 hover:from-amber-500 hover:to-emerald-500 text-white font-bold rounded-2xl shadow-lg transition-all flex items-center justify-center gap-2"
            >
              {isSimulating ? (
                <div className="animate-spin rounded-full h-4 w-4 border-b-2 border-white" />
              ) : (
                <>
                  <Truck size={16} />
                  Planificar Ruta y Evaluar Exención 1.1.3.6
                </>
              )}
            </button>

            {simRouteResult && (
              <div className="bg-slate-950 p-4 rounded-2xl border border-white/10 space-y-3 text-xs">
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pb-2 border-b border-white/10">
                  <div>
                    <span className="text-slate-400">Conducción:</span>
                    <p className="text-sm font-bold text-white">
                      {simRouteResult.estimatedDrivingHours} h
                    </p>
                  </div>
                  <div>
                    <span className="text-slate-400">Pausas 45 min:</span>
                    <p className="text-sm font-bold text-amber-400">
                      {simRouteResult.requiredRestBreaksCount} pausas
                    </p>
                  </div>
                  <div>
                    <span className="text-slate-400">Ocupación Trailer:</span>
                    <p className="text-sm font-bold text-emerald-400">
                      {simRouteResult.capacityUtilization
                        ?.floorUtilizationPct ?? 0}
                      %
                    </p>
                  </div>
                  <div>
                    <span className="text-slate-400">Puntos ADR:</span>
                    <p className="text-sm font-bold text-rose-400">
                      {simAdrResult
                        ? `${simAdrResult.totalPoints} pts`
                        : "0 pts"}
                    </p>
                  </div>
                </div>

                <p className="text-[11px] text-slate-300 leading-relaxed">
                  {simRouteResult.complianceNotes}
                </p>
                {simAdrResult && (
                  <p className="text-[11px] text-amber-300 font-medium">
                    {simAdrResult.complianceSummary}
                  </p>
                )}
              </div>
            )}
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
};
