/**
 * @file IntermodalDispatch.tsx
 * @description Interactive operations cockpit for Multi-Modal Intermodal Dispatch (Pure Road vs Rail vs Inland Barge),
 * GLEC Framework Scope 3 emissions modeling, Rhine Kaub water gauge draught penalties, and dispatch orders.
 * @module @atlas/frontend/components/RailFreight/Tab
 * @see {@link docs/adr/0046-intermodal-rail-and-barge-corridor-dispatch-engine.md}
 */

import React, { useState, useEffect, useCallback } from "react";
import {
  TrainTrack,
  Ship,
  Truck,
  Leaf,
  Scale,
  Layers,
  CheckCircle2,
  AlertTriangle,
  RefreshCw,
  Send,
  Droplets,
  Zap,
} from "lucide-react";
import {
  CANONICAL_FALLBACK_SHIPMENT_ID,
  formatShipmentOptionLabel,
  resolveDefaultEntityId,
  useShipments,
} from "../../../hooks/useShipments";
import { authFetch } from "../../../lib/api";

export interface WaterDraughtAssessment {
  referenceGauge: string;
  waterLevelMeters: number;
  normalDraughtMeters: number;
  payloadCapacityRatio: number;
  kwzSurchargeEurPerTeu: number;
  isRestricted: boolean;
}

export interface MultimodalLegSegment {
  legIndex: number;
  legType: string;
  originNode: string;
  destinationNode: string;
  distanceKm: number;
  transitHours: number;
  mode: "ROAD" | "RAIL" | "INLAND_WATERWAY";
  costEur: number;
  co2eKg: number;
}

export interface CorridorEvaluationResult {
  corridorType: "PURE_ROAD" | "RAIL_INTERMODAL" | "BARGE_INTERMODAL";
  corridorName: string;
  legs: MultimodalLegSegment[];
  totalDistanceKm: number;
  transitTimeHours: number;
  estimatedCostEur: number;
  co2eEmissionsKg: number;
  co2eSavingsPercentVsRoad: number;
  feasibility: "FEASIBLE" | "LOW_WATER_PENALTY" | "CAPACITY_RESTRICTED";
  feasibilityNotes?: string;
  paretoScore: number;
}

export interface MultiModalComparison {
  request: {
    origin: string;
    destination: string;
    cargoGrossWeightTonnes: number;
    teuCount: number;
    waterGaugeReadingMeters?: number;
  };
  waterDraughtAssessment: WaterDraughtAssessment;
  options: CorridorEvaluationResult[];
  recommendedOption: CorridorEvaluationResult;
}

export interface IntermodalDispatchOrder {
  id: string;
  dispatchOrderNumber: string;
  shipmentReference: string;
  selectedCorridorType: string;
  originLocation: string;
  destinationLocation: string;
  containerNumber: string;
  totalTeu: number;
  cargoGrossWeightKg: number;
  totalTransitTimeHours: number;
  totalFreightCostEur: number;
  totalCo2eEmissionsKg: number;
  co2eSavingsPercentVsRoad: number;
  status: string;
  createdAt: string;
}

export const IntermodalDispatch: React.FC = () => {
  const { data: shipments = [] } = useShipments();
  // Input parameters for evaluation
  const [origin, setOrigin] = useState<string>("Rotterdam ECT Delta Terminal");
  const [destination, setDestination] = useState<string>(
    "Duisburg Gateway Terminal",
  );
  const [cargoTonnes, setCargoTonnes] = useState<number>(22.5);
  const [teuCount, setTeuCount] = useState<number>(1);
  const [waterGauge, setWaterGauge] = useState<number>(2.1);
  const [containerNumber, setContainerNumber] = useState<string>("MSKU9284712");
  const [selectedShipmentId, setSelectedShipmentId] = useState<string>("");
  const [shipmentRef, setShipmentRef] = useState<string>("");

  useEffect(() => {
    const resolvedId = resolveDefaultEntityId(
      shipments,
      selectedShipmentId,
      CANONICAL_FALLBACK_SHIPMENT_ID,
    );
    if (resolvedId && resolvedId !== selectedShipmentId) {
      setSelectedShipmentId(resolvedId);
      const matched = shipments.find((s) => s.id === resolvedId);
      if (matched && !shipmentRef) {
        setShipmentRef(matched.trackingNumber || matched.id);
      }
    }
  }, [shipments, selectedShipmentId, shipmentRef]);

  // State
  const [comparison, setComparison] = useState<MultiModalComparison | null>(
    null,
  );
  const [orders, setOrders] = useState<IntermodalDispatchOrder[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [isDispatching, setIsDispatching] = useState<boolean>(false);
  const [actionMessage, setActionMessage] = useState<{
    text: string;
    type: "success" | "error";
  } | null>(null);

  const fetchOrders = useCallback(async () => {
    try {
      const res = await authFetch("/api/operations/intermodal/dispatch-orders");
      if (res.ok) {
        const json = await res.json();
        setOrders(json.data || []);
      }
    } catch (err) {
      console.error("Failed to load dispatch orders:", err);
    }
  }, []);

  const runEvaluation = useCallback(async () => {
    setIsLoading(true);
    setActionMessage(null);
    try {
      const res = await authFetch(
        "/api/operations/intermodal/evaluate-routing",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            origin,
            destination,
            cargoGrossWeightTonnes: cargoTonnes,
            teuCount,
            waterGaugeReadingMeters: waterGauge,
            corridorDistanceKm: 235.0,
          }),
        },
      );
      if (res.ok) {
        const json = await res.json();
        setComparison(json.data);
      }
    } catch (err) {
      console.error("Failed to evaluate routing:", err);
    } finally {
      setIsLoading(false);
    }
  }, [origin, destination, cargoTonnes, teuCount, waterGauge]);

  useEffect(() => {
    runEvaluation();
    fetchOrders();
  }, [runEvaluation, fetchOrders]);

  const handleBookDispatch = async (option: CorridorEvaluationResult) => {
    setIsDispatching(true);
    setActionMessage(null);
    try {
      const res = await authFetch("/api/operations/intermodal/dispatch-order", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          tenantId: "c-1",
          shipmentId: resolveDefaultEntityId(
            shipments,
            selectedShipmentId,
            CANONICAL_FALLBACK_SHIPMENT_ID,
          ),
          shipmentReference: shipmentRef || selectedShipmentId,
          selectedCorridorType: option.corridorType,
          originLocation: origin,
          destinationLocation: destination,
          containerNumber,
          totalTeu: teuCount,
          cargoGrossWeightKg: cargoTonnes * 1000,
          preCarriageDrayageDistanceKm: 35.0,
          mainHaulDistanceKm: option.totalDistanceKm - 75.0,
          onCarriageDrayageDistanceKm: 40.0,
          totalTransitTimeHours: option.transitTimeHours,
          totalFreightCostEur: option.estimatedCostEur,
          totalCo2eEmissionsKg: option.co2eEmissionsKg,
          co2eSavingsPercentVsRoad: option.co2eSavingsPercentVsRoad,
        }),
      });
      if (res.ok) {
        const json = await res.json();
        setActionMessage({
          text: `Intermodal dispatch order '${json.data.dispatchOrderNumber}' confirmed for ${option.corridorType}.`,
          type: "success",
        });
        await fetchOrders();
      } else {
        const errJson = await res.json();
        setActionMessage({
          text: errJson.message || "Failed to confirm dispatch order.",
          type: "error",
        });
      }
    } catch (err: unknown) {
      setActionMessage({
        text: err instanceof Error ? err.message : String(err),
        type: "error",
      });
    } finally {
      setIsDispatching(false);
    }
  };

  // KPIs
  const totalDispatched = orders.length;
  const railBargeShare =
    totalDispatched > 0
      ? Math.round(
          (orders.filter((o) => o.selectedCorridorType !== "PURE_ROAD").length /
            totalDispatched) *
            100,
        )
      : 100;
  const totalCo2AbatedTonnes =
    orders.reduce((sum, o) => {
      const roadBaseline =
        o.totalCo2eEmissionsKg /
        Math.max(0.1, 1 - o.co2eSavingsPercentVsRoad / 100);
      return sum + Math.max(0, roadBaseline - o.totalCo2eEmissionsKg);
    }, 0) / 1000.0;

  return (
    <div className="p-4 md:p-8 space-y-6 z-10 relative overflow-y-auto max-h-[calc(100vh-210px)]">
      {/* 1. Hero KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="p-4 rounded-2xl bg-white/5 backdrop-blur-xl border border-white/10 shadow-xl">
          <div className="flex justify-between items-start">
            <div>
              <p className="text-xs font-semibold text-slate-400 uppercase tracking-wider">
                Multimodal Shift Ratio
              </p>
              <h3 className="text-2xl font-black text-emerald-400 mt-1">
                {railBargeShare}%
              </h3>
            </div>
            <div className="p-2 rounded-xl bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
              <Leaf className="w-5 h-5" />
            </div>
          </div>
          <p className="text-xs text-slate-400 mt-2">
            Freight volume shifted off road corridors
          </p>
        </div>

        <div className="p-4 rounded-2xl bg-white/5 backdrop-blur-xl border border-white/10 shadow-xl">
          <div className="flex justify-between items-start">
            <div>
              <p className="text-xs font-semibold text-slate-400 uppercase tracking-wider">
                Confirmed Dispatch Orders
              </p>
              <h3 className="text-2xl font-black text-white mt-1">
                {totalDispatched}
              </h3>
            </div>
            <div className="p-2 rounded-xl bg-blue-500/10 text-blue-400 border border-blue-500/20">
              <Layers className="w-5 h-5" />
            </div>
          </div>
          <p className="text-xs text-slate-400 mt-2">
            Active multi-leg corridor reservations
          </p>
        </div>

        <div className="p-4 rounded-2xl bg-white/5 backdrop-blur-xl border border-white/10 shadow-xl">
          <div className="flex justify-between items-start">
            <div>
              <p className="text-xs font-semibold text-slate-400 uppercase tracking-wider">
                Scope 3 CO2e Abated
              </p>
              <h3 className="text-2xl font-black text-emerald-300 mt-1">
                {totalCo2AbatedTonnes.toFixed(2)} t
              </h3>
            </div>
            <div className="p-2 rounded-xl bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
              <Zap className="w-5 h-5" />
            </div>
          </div>
          <p className="text-xs text-slate-400 mt-2">
            GLEC Framework quantified abatement
          </p>
        </div>

        <div className="p-4 rounded-2xl bg-white/5 backdrop-blur-xl border border-white/10 shadow-xl">
          <div className="flex justify-between items-start">
            <div>
              <p className="text-xs font-semibold text-slate-400 uppercase tracking-wider">
                Rhine Kaub River Gauge
              </p>
              <h3
                className={`text-2xl font-black mt-1 ${
                  waterGauge < 1.7 ? "text-rose-400" : "text-blue-400"
                }`}
              >
                {waterGauge.toFixed(2)} m
              </h3>
            </div>
            <div className="p-2 rounded-xl bg-blue-500/10 text-blue-400 border border-blue-500/20">
              <Droplets className="w-5 h-5" />
            </div>
          </div>
          <p className="text-xs text-slate-400 mt-2">
            {waterGauge < 2.5
              ? "Low-water KWZ surcharge active"
              : "Standard navigation draught"}
          </p>
        </div>
      </div>

      {actionMessage && (
        <div
          className={`p-4 rounded-xl border flex items-center justify-between ${
            actionMessage.type === "success"
              ? "bg-emerald-500/10 border-emerald-500/20 text-emerald-300"
              : "bg-rose-500/10 border-rose-500/20 text-rose-300"
          }`}
        >
          <div className="flex items-center gap-2">
            {actionMessage.type === "success" ? (
              <CheckCircle2 className="w-5 h-5" />
            ) : (
              <AlertTriangle className="w-5 h-5" />
            )}
            <span className="text-sm font-medium">{actionMessage.text}</span>
          </div>
          <button
            onClick={() => setActionMessage(null)}
            className="text-xs opacity-70 hover:opacity-100"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* 2. Routing Parameter Controls */}
      <div className="p-6 rounded-2xl bg-white/5 backdrop-blur-xl border border-white/10 shadow-xl space-y-4">
        <div className="flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
          <div>
            <h3 className="text-lg font-bold text-white flex items-center gap-2">
              <Scale className="w-5 h-5 text-blue-400" />
              Multimodal Corridor Evaluator & Trade-Off Matrix
            </h3>
            <p className="text-xs text-slate-400">
              Compare transit velocity, freight cost, and GLEC Scope 3 carbon
              footprints across Road, Rail, and Inland Barge corridors.
            </p>
          </div>
          <button
            onClick={runEvaluation}
            disabled={isLoading}
            className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white font-semibold text-xs flex items-center gap-2 transition shadow-lg shadow-blue-600/25"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 ${isLoading ? "animate-spin" : ""}`}
            />
            Recalculate Routes
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div>
            <label className="block text-xs font-semibold text-slate-300 mb-1">
              Origin Seaport / Hub
            </label>
            <input
              type="text"
              value={origin}
              onChange={(e) => setOrigin(e.target.value)}
              className="w-full bg-slate-900/80 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-blue-500"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-300 mb-1">
              Destination Dry Port / Ramp
            </label>
            <input
              type="text"
              value={destination}
              onChange={(e) => setDestination(e.target.value)}
              className="w-full bg-slate-900/80 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-blue-500"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-300 mb-1">
              Cargo Gross Mass (Tonnes)
            </label>
            <input
              type="number"
              step="0.5"
              value={cargoTonnes}
              onChange={(e) => setCargoTonnes(Number(e.target.value))}
              className="w-full bg-slate-900/80 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-blue-500"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-300 mb-1">
              Rhine Kaub Gauge (Meters)
            </label>
            <input
              type="number"
              step="0.1"
              value={waterGauge}
              onChange={(e) => setWaterGauge(Number(e.target.value))}
              className="w-full bg-slate-900/80 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-blue-500"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-2 border-t border-white/5">
          <div>
            <label className="block text-xs font-semibold text-slate-300 mb-1">
              Container ISO Number
            </label>
            <input
              type="text"
              value={containerNumber}
              onChange={(e) => setContainerNumber(e.target.value)}
              className="w-full bg-slate-900/80 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-blue-500 font-mono"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-300 mb-1">
              Shipment Booking Reference
            </label>
            {shipments.length > 0 ? (
              <select
                value={selectedShipmentId}
                onChange={(e) => {
                  const nextId = e.target.value;
                  setSelectedShipmentId(nextId);
                  const matched = shipments.find((s) => s.id === nextId);
                  setShipmentRef(matched?.trackingNumber || nextId);
                }}
                className="w-full bg-slate-900/80 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-blue-500 font-mono"
              >
                {shipments.map((s) => (
                  <option key={s.id} value={s.id}>
                    {formatShipmentOptionLabel(s)}
                  </option>
                ))}
              </select>
            ) : (
              <input
                type="text"
                value={shipmentRef}
                onChange={(e) => setShipmentRef(e.target.value)}
                placeholder="Booking / Shipment reference"
                className="w-full bg-slate-900/80 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-blue-500 font-mono"
              />
            )}
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-300 mb-1">
              TEU Allocation
            </label>
            <select
              value={teuCount}
              onChange={(e) => setTeuCount(Number(e.target.value))}
              className="w-full bg-slate-900/80 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-blue-500"
            >
              <option value={1}>1 TEU (20ft Container)</option>
              <option value={2}>2 TEU (40ft High Cube / 45ft)</option>
            </select>
          </div>
        </div>
      </div>

      {/* 3. Multimodal Comparison Options */}
      {comparison && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {comparison.options.map((opt) => {
            const isRecommended =
              comparison.recommendedOption.corridorType === opt.corridorType;
            const isRail = opt.corridorType === "RAIL_INTERMODAL";
            const isBarge = opt.corridorType === "BARGE_INTERMODAL";

            return (
              <div
                key={opt.corridorType}
                className={`p-6 rounded-2xl border backdrop-blur-xl transition-all relative flex flex-col justify-between ${
                  isRecommended
                    ? "bg-gradient-to-b from-blue-900/30 to-slate-900/80 border-blue-500/50 shadow-2xl shadow-blue-500/10 ring-1 ring-blue-500/30"
                    : "bg-white/5 border-white/10 hover:border-white/20"
                }`}
              >
                <div>
                  <div className="flex items-center justify-between mb-3">
                    <div className="flex items-center gap-2">
                      <div
                        className={`p-2 rounded-xl border ${
                          isRail
                            ? "bg-blue-500/20 text-blue-400 border-blue-500/30"
                            : isBarge
                              ? "bg-cyan-500/20 text-cyan-400 border-cyan-500/30"
                              : "bg-slate-500/20 text-slate-400 border-slate-500/30"
                        }`}
                      >
                        {isRail ? (
                          <TrainTrack className="w-5 h-5" />
                        ) : isBarge ? (
                          <Ship className="w-5 h-5" />
                        ) : (
                          <Truck className="w-5 h-5" />
                        )}
                      </div>
                      <span className="font-bold text-sm text-white">
                        {opt.corridorType === "RAIL_INTERMODAL"
                          ? "Rail-Drayage Corridor"
                          : opt.corridorType === "BARGE_INTERMODAL"
                            ? "Inland Waterway Barge"
                            : "Direct Road Freight"}
                      </span>
                    </div>

                    {isRecommended && (
                      <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">
                        Pareto Optimal
                      </span>
                    )}
                  </div>

                  <p className="text-xs text-slate-400 mb-4 font-mono">
                    {opt.corridorName}
                  </p>

                  <div className="grid grid-cols-2 gap-2 text-xs mb-4">
                    <div className="p-2.5 rounded-xl bg-slate-900/60 border border-slate-800">
                      <span className="text-slate-500 block text-[10px] uppercase font-semibold">
                        Freight Cost
                      </span>
                      <span className="font-bold text-white text-base">
                        €{opt.estimatedCostEur.toFixed(2)}
                      </span>
                    </div>
                    <div className="p-2.5 rounded-xl bg-slate-900/60 border border-slate-800">
                      <span className="text-slate-500 block text-[10px] uppercase font-semibold">
                        Transit Time
                      </span>
                      <span className="font-bold text-blue-300 text-base">
                        {opt.transitTimeHours} hrs
                      </span>
                    </div>
                    <div className="p-2.5 rounded-xl bg-slate-900/60 border border-slate-800">
                      <span className="text-slate-500 block text-[10px] uppercase font-semibold">
                        Scope 3 CO2e
                      </span>
                      <span className="font-bold text-emerald-400 text-base">
                        {opt.co2eEmissionsKg.toFixed(1)} kg
                      </span>
                    </div>
                    <div className="p-2.5 rounded-xl bg-slate-900/60 border border-slate-800">
                      <span className="text-slate-500 block text-[10px] uppercase font-semibold">
                        CO2 Reduction
                      </span>
                      <span className="font-bold text-emerald-300 text-base">
                        -{opt.co2eSavingsPercentVsRoad}%
                      </span>
                    </div>
                  </div>

                  {opt.feasibilityNotes && (
                    <div
                      className={`p-3 rounded-xl border text-xs mb-4 ${
                        opt.feasibility === "LOW_WATER_PENALTY"
                          ? "bg-amber-500/10 border-amber-500/20 text-amber-300"
                          : "bg-slate-900/40 border-slate-800 text-slate-300"
                      }`}
                    >
                      <span className="font-semibold block mb-0.5">
                        Status / Feasibility:
                      </span>
                      {opt.feasibilityNotes}
                    </div>
                  )}

                  {/* Leg Decompositions */}
                  <div className="space-y-1.5 mb-4">
                    <span className="text-[11px] font-semibold text-slate-400 uppercase tracking-wider block">
                      Leg Decomposition ({opt.legs.length} segments):
                    </span>
                    {opt.legs.map((leg) => (
                      <div
                        key={leg.legIndex}
                        className="flex items-center justify-between text-[11px] p-2 rounded-lg bg-slate-950/40 border border-slate-800/80 text-slate-300"
                      >
                        <div className="flex items-center gap-1.5">
                          <span className="text-slate-500 font-mono">
                            {leg.legIndex}.
                          </span>
                          <span>{leg.legType.replace(/_/g, " ")}</span>
                        </div>
                        <span className="text-slate-400">
                          {leg.distanceKm} km ({leg.transitHours}h)
                        </span>
                      </div>
                    ))}
                  </div>
                </div>

                <button
                  onClick={() => handleBookDispatch(opt)}
                  disabled={isDispatching}
                  className={`w-full py-2.5 rounded-xl text-xs font-bold transition flex items-center justify-center gap-2 ${
                    isRecommended
                      ? "bg-blue-600 hover:bg-blue-500 text-white shadow-lg shadow-blue-600/30"
                      : "bg-slate-800 hover:bg-slate-700 text-slate-200"
                  }`}
                >
                  <Send className="w-3.5 h-3.5" />
                  Confirm {opt.corridorType.replace(/_/g, " ")} Dispatch
                </button>
              </div>
            );
          })}
        </div>
      )}

      {/* 4. Active Intermodal Dispatch Orders Table */}
      <div className="p-6 rounded-2xl bg-white/5 backdrop-blur-xl border border-white/10 shadow-xl space-y-4">
        <div className="flex items-center justify-between">
          <h4 className="font-bold text-white text-base flex items-center gap-2">
            <Layers className="w-4 h-4 text-blue-400" />
            Active Multimodal Dispatch Orders ({orders.length})
          </h4>
          <button
            onClick={fetchOrders}
            className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300"
          >
            <RefreshCw className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="overflow-x-auto rounded-xl border border-white/10">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-950/80 text-slate-400 border-b border-slate-800 font-semibold uppercase tracking-wider">
              <tr>
                <th className="py-2.5 px-3">Order Number</th>
                <th className="py-2.5 px-3">Shipment Ref</th>
                <th className="py-2.5 px-3">Corridor Mode</th>
                <th className="py-2.5 px-3">Route (Origin → Dest)</th>
                <th className="py-2.5 px-3 text-right">Cost (EUR)</th>
                <th className="py-2.5 px-3 text-right">CO2 Savings</th>
                <th className="py-2.5 px-3 text-center">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60 font-mono text-slate-300">
              {orders.length === 0 ? (
                <tr>
                  <td
                    colSpan={7}
                    className="py-8 text-center text-slate-500 font-sans"
                  >
                    No active intermodal dispatch orders found.
                  </td>
                </tr>
              ) : (
                orders.map((ord) => (
                  <tr key={ord.id} className="hover:bg-slate-800/30 transition">
                    <td className="py-2.5 px-3 font-bold text-white">
                      {ord.dispatchOrderNumber}
                    </td>
                    <td className="py-2.5 px-3 text-blue-400">
                      {ord.shipmentReference}
                    </td>
                    <td className="py-2.5 px-3">
                      <span className="px-2 py-0.5 rounded text-[11px] font-semibold bg-blue-500/10 text-blue-300 border border-blue-500/20">
                        {ord.selectedCorridorType}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 text-slate-300 font-sans">
                      {ord.originLocation} → {ord.destinationLocation}
                    </td>
                    <td className="py-2.5 px-3 text-right font-bold text-white">
                      €{ord.totalFreightCostEur.toFixed(2)}
                    </td>
                    <td className="py-2.5 px-3 text-right text-emerald-400 font-bold">
                      -{ord.co2eSavingsPercentVsRoad}%
                    </td>
                    <td className="py-2.5 px-3 text-center">
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
                        {ord.status}
                      </span>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
