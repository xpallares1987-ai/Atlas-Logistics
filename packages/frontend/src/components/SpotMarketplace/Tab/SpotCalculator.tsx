/**
 * @file SpotCalculator.tsx
 * @description Interactive instant spot pricing calculator evaluating dynamic layered surcharges, BAF fuel rules, and profit margin simulations.
 * @module @atlas/frontend/components/SpotMarketplace/Tab
 * @see {@link docs/adr/0057-autonomous-multimodal-freight-marketplace-and-dynamic-spot-surcharges.md}
 */

import { useState } from "react";
import { Calculator, Fuel, Layers, ShieldCheck } from "lucide-react";
import { authFetch } from "../../../lib/api";
import {
  useEngineEvaluations,
  type EngineEvaluationRecord,
} from "../../../hooks/useEngineEvaluations";
import { EngineContextBar } from "../../shared/EngineContextBar";

export function SpotCalculator() {
  const [baseRate, setBaseRate] = useState(1850);
  const [equipmentCount, setEquipmentCount] = useState(1);
  const [targetMargin, setTargetMargin] = useState(18);
  const [fuelBaseline, setFuelBaseline] = useState(600);
  const [fuelCurrent, setFuelCurrent] = useState(660);
  const [thcRate, setThcRate] = useState(210);
  const [securityRate, setSecurityRate] = useState(55);
  const [isPersisting, setIsPersisting] = useState(false);

  const {
    shipments,
    loadingShipments,
    selectedShipmentId,
    setSelectedShipmentId,
    activeShipment,
    evaluations,
    loadingHistory,
    refreshHistory,
    updateStatus,
    lastPersistedMeta,
    capturePersistenceMeta,
  } = useEngineEvaluations({ engineDomain: "SPOT_MARKETPLACE" });

  const handleLoadSavedEvaluation = (record: EngineEvaluationRecord) => {
    const inp = record.inputPayload as Record<string, unknown>;
    if (typeof inp.baseFreightRate === "number")
      setBaseRate(inp.baseFreightRate);
    if (typeof inp.equipmentUnits === "number")
      setEquipmentCount(inp.equipmentUnits);
    if (typeof inp.targetMarginPct === "number")
      setTargetMargin(inp.targetMarginPct);
  };

  const handlePersistSimulation = async () => {
    setIsPersisting(true);
    try {
      const response = await authFetch(
        "/api/spot-marketplace/calculate-instant",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            shipmentId: selectedShipmentId,
            baseFreightRate: baseRate,
            equipmentUnits: equipmentCount,
            cargoWeightKg: 18000,
            cargoVolumeCbm: 33,
            currency: "USD",
            targetMarginPct: targetMargin,
            surcharges: [
              {
                chargeCode: "THC",
                chargeName: "Terminal Handling",
                calculationMethod: "PER_CONTAINER",
                rateAmount: thcRate,
                currency: "USD",
              },
              {
                chargeCode: "SEC",
                chargeName: "Carrier Security",
                calculationMethod: "PER_CONTAINER",
                rateAmount: securityRate,
                currency: "USD",
              },
              {
                chargeCode: "BAF",
                chargeName: "Bunker Adjustment Factor",
                calculationMethod: "FLAT",
                rateAmount: Math.max(0, bafTotal),
                currency: "USD",
              },
            ],
          }),
        },
      );
      if (response.ok) {
        const data = await response.json();
        capturePersistenceMeta(data);
      }
    } finally {
      setIsPersisting(false);
    }
  };

  // Calculations
  const baseTotal = baseRate * equipmentCount;
  const thcFee = thcRate * equipmentCount;
  const secFee = securityRate * equipmentCount;

  // BAF formula: ((Current - Base) / Base) * 0.5 * BaseTotal
  const fuelDeltaRatio =
    fuelBaseline > 0 ? (fuelCurrent - fuelBaseline) / fuelBaseline : 0;
  const bafTotal = Math.round(baseTotal * fuelDeltaRatio * 0.5 * 100) / 100;

  const totalBuyCost = baseTotal + thcFee + secFee + bafTotal;
  const marginFraction = targetMargin / 100;
  const divisor = Math.max(0.01, 1 - marginFraction);
  const recommendedSell = Math.round((totalBuyCost / divisor) * 100) / 100;
  const profit = Math.round((recommendedSell - totalBuyCost) * 100) / 100;

  return (
    <div className="space-y-4">
      <EngineContextBar
        engineLabel="ADR 0057 Spot Rate Simulator"
        shipments={shipments}
        loadingShipments={loadingShipments}
        selectedShipmentId={selectedShipmentId}
        onSelectShipmentId={setSelectedShipmentId}
        activeShipment={activeShipment}
        evaluations={evaluations}
        loadingHistory={loadingHistory}
        onRefreshHistory={() => void refreshHistory()}
        onLoadEvaluation={handleLoadSavedEvaluation}
        onUpdateStatus={updateStatus}
        lastPersistedMeta={lastPersistedMeta}
      />

      <div className="flex items-center justify-between border-b border-slate-800 pb-3">
        <div>
          <h2 className="text-sm font-semibold text-white flex items-center gap-2">
            <Calculator className="w-4 h-4 text-indigo-400" />
            Dynamic Spot Rate & Surcharge Simulation
          </h2>
          <p className="text-xs text-slate-400">
            Real-time layered pricing calculation with bunker fuel indexing and
            margin guardrails
          </p>
        </div>
        <button
          onClick={() => void handlePersistSimulation()}
          disabled={isPersisting}
          className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white text-xs font-semibold flex items-center gap-1.5 transition-colors"
        >
          <ShieldCheck className="w-3.5 h-3.5" />
          {isPersisting ? "Saving..." : "Calculate & Save Quote"}
        </button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {/* Input Parameters */}
        <div className="lg:col-span-2 rounded-xl border border-slate-800 bg-slate-900/60 p-4 space-y-4 text-xs">
          <h3 className="font-bold text-slate-200 border-b border-slate-800 pb-2">
            Pricing & Surcharge Parameters
          </h3>

          <div className="grid grid-cols-3 gap-3">
            <div>
              <label className="block text-slate-400 mb-1">
                Base Freight Rate ($)
              </label>
              <input
                type="number"
                value={baseRate}
                onChange={(e) => setBaseRate(Number(e.target.value))}
                className="w-full bg-slate-800 border border-slate-700 rounded px-2.5 py-1.5 text-white font-mono"
              />
            </div>
            <div>
              <label className="block text-slate-400 mb-1">
                Equipment Units
              </label>
              <input
                type="number"
                min="1"
                value={equipmentCount}
                onChange={(e) => setEquipmentCount(Number(e.target.value))}
                className="w-full bg-slate-800 border border-slate-700 rounded px-2.5 py-1.5 text-white font-mono"
              />
            </div>
            <div>
              <label className="block text-slate-400 mb-1">
                Target Margin (%)
              </label>
              <input
                type="number"
                min="1"
                max="90"
                value={targetMargin}
                onChange={(e) => setTargetMargin(Number(e.target.value))}
                className="w-full bg-slate-800 border border-slate-700 rounded px-2.5 py-1.5 text-white font-mono"
              />
            </div>
          </div>

          <h3 className="font-bold text-slate-200 border-b border-slate-800 pb-2 pt-2 flex items-center gap-2">
            <Fuel className="w-3.5 h-3.5 text-amber-400" />
            Dynamic Fuel Index Rules (VLSFO / BAF)
          </h3>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-slate-400 mb-1">
                Benchmark Baseline ($/MT)
              </label>
              <input
                type="number"
                value={fuelBaseline}
                onChange={(e) => setFuelBaseline(Number(e.target.value))}
                className="w-full bg-slate-800 border border-slate-700 rounded px-2.5 py-1.5 text-white font-mono"
              />
            </div>
            <div>
              <label className="block text-slate-400 mb-1">
                Current Fuel Index ($/MT)
              </label>
              <input
                type="number"
                value={fuelCurrent}
                onChange={(e) => setFuelCurrent(Number(e.target.value))}
                className="w-full bg-slate-800 border border-slate-700 rounded px-2.5 py-1.5 text-white font-mono"
              />
            </div>
          </div>

          <h3 className="font-bold text-slate-200 border-b border-slate-800 pb-2 pt-2 flex items-center gap-2">
            <Layers className="w-3.5 h-3.5 text-cyan-400" />
            Terminal & Security Surcharges
          </h3>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-slate-400 mb-1">
                THC per Box ($)
              </label>
              <input
                type="number"
                value={thcRate}
                onChange={(e) => setThcRate(Number(e.target.value))}
                className="w-full bg-slate-800 border border-slate-700 rounded px-2.5 py-1.5 text-white font-mono"
              />
            </div>
            <div>
              <label className="block text-slate-400 mb-1">
                Carrier Security ($)
              </label>
              <input
                type="number"
                value={securityRate}
                onChange={(e) => setSecurityRate(Number(e.target.value))}
                className="w-full bg-slate-800 border border-slate-700 rounded px-2.5 py-1.5 text-white font-mono"
              />
            </div>
          </div>
        </div>

        {/* Calculation Summary Card */}
        <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-4 space-y-4 text-xs flex flex-col justify-between">
          <div className="space-y-3">
            <h3 className="font-bold text-slate-200 border-b border-slate-800 pb-2">
              Quotation Breakdown
            </h3>

            <div className="space-y-2 font-mono">
              <div className="flex justify-between text-slate-400">
                <span>Base Ocean Freight:</span>
                <span className="text-white">${baseTotal.toFixed(2)}</span>
              </div>
              <div className="flex justify-between text-slate-400">
                <span>Terminal Handling (THC):</span>
                <span className="text-white">${thcFee.toFixed(2)}</span>
              </div>
              <div className="flex justify-between text-slate-400">
                <span>Security Surcharge:</span>
                <span className="text-white">${secFee.toFixed(2)}</span>
              </div>
              <div className="flex justify-between text-slate-400">
                <span>Fuel Adjustment (BAF):</span>
                <span className="text-amber-400">+${bafTotal.toFixed(2)}</span>
              </div>
              <div className="border-t border-slate-800 pt-2 flex justify-between font-bold text-slate-200">
                <span>Total Carrier Buy Cost:</span>
                <span className="text-emerald-400">
                  ${totalBuyCost.toFixed(2)}
                </span>
              </div>
            </div>
          </div>

          <div className="border-t border-slate-800 pt-4 space-y-2">
            <div className="p-3 rounded-lg bg-indigo-500/10 border border-indigo-500/20 text-center">
              <span className="text-[10px] text-indigo-300 uppercase block font-semibold">
                Recommended Client Sell Rate
              </span>
              <span className="text-xl font-bold font-mono text-white">
                ${recommendedSell.toFixed(2)}
              </span>
              <span className="text-[10px] text-slate-400 block mt-0.5">
                Expected Profit:{" "}
                <span className="text-emerald-400 font-bold">
                  ${profit.toFixed(2)}
                </span>{" "}
                ({targetMargin}% margin)
              </span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
