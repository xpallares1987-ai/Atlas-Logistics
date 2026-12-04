/**
 * @file PortCallJit.tsx
 * @description Operational view for Port Call Optimization & Just-In-Time (JIT) Vessel Arrival Engine.
 * Conforms to DCSA Port Call 2.0 standards, displays speed vs fuel consumption curves,
 * berth window countdown, anchorage waiting elimination, and EU ETS carbon savings.
 * @module @atlas/frontend/components/PortCongestion/Tab
 * @see {@link docs/adr/0062-autonomous-port-call-optimization-and-jit-vessel-arrival-engine.md}
 */

import { useState } from "react";
import {
  Anchor,
  Ship,
  Gauge,
  TrendingDown,
  DollarSign,
  Leaf,
  CheckCircle2,
  AlertTriangle,
  Play,
  RotateCcw,
  Calendar,
  Compass,
} from "lucide-react";
import { authFetch } from "../../../lib/api";
import {
  useEngineEvaluations,
  type EngineEvaluationRecord,
} from "../../../hooks/useEngineEvaluations";
import { EngineContextBar } from "../../shared/EngineContextBar";

interface OptimizationFormState {
  vesselId: string;
  vesselName: string;
  vesselImo: string;
  distanceToPbpNm: number;
  designSpeedKnots: number;
  minimumSafeSpeedKnots: number;
  maximumSpeedKnots: number;
  designFuelRateMtPerDay: number;
  fuelPricePerMtUsd: number;
  euEtsCarbonPriceEur: number;
  portUnlocode: string;
  terminalCode: string;
  berthCode: string;
  requestedBerthTimeIso: string;
  departureTimeIso: string;
  plannedSpeedKnots: number;
}

interface JitResultView {
  status: string;
  currentPlannedSpeedKnots: number;
  currentPlannedVoyageHours: number;
  anchorageWaitHours: number;
  jitRecommendedSpeedKnots: number;
  jitRecommendedVoyageHours: number;
  speedReductionKnots: number;
  speedReductionPercent: number;
  totalUnoptimizedFuelMt: number;
  totalJitFuelMt: number;
  fuelSavedMt: number;
  fuelSavedPercent: number;
  monetaryFuelSavingsUsd: number;
  co2ReductionMetricTons: number;
  euEtsSurrenderSavingsEur: number;
  totalFinancialBenefitUsd: number;
  recommendationNarrative: string;
}

export default function PortCallJit() {
  const [form, setForm] = useState<OptimizationFormState>({
    vesselId: "ves_panamax_01",
    vesselName: "Atlas Mediterranean",
    vesselImo: "IMO9482914",
    distanceToPbpNm: 720,
    designSpeedKnots: 18.0,
    minimumSafeSpeedKnots: 11.0,
    maximumSpeedKnots: 21.0,
    designFuelRateMtPerDay: 48.0,
    fuelPricePerMtUsd: 620.0,
    euEtsCarbonPriceEur: 85.0,
    portUnlocode: "ESVLC",
    terminalCode: "NOATUM_VLC",
    berthCode: "BERTH_02",
    requestedBerthTimeIso: new Date(Date.now() + 56 * 3600 * 1000)
      .toISOString()
      .slice(0, 16),
    departureTimeIso: new Date().toISOString().slice(0, 16),
    plannedSpeedKnots: 18.0,
  });

  const [isLoading, setIsLoading] = useState(false);
  const [result, setResult] = useState<JitResultView | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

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
  } = useEngineEvaluations({ engineDomain: "PORT_CALL_JIT" });

  const handleLoadSavedEvaluation = (record: EngineEvaluationRecord) => {
    const inp = record.inputPayload as Record<string, unknown>;
    const vessel = inp.vessel as Record<string, unknown> | undefined;
    if (vessel && typeof vessel.distanceToPbpNm === "number") {
      setForm((prev) => ({
        ...prev,
        vesselId:
          typeof vessel.vesselId === "string" ? vessel.vesselId : prev.vesselId,
        vesselName:
          typeof vessel.vesselName === "string"
            ? vessel.vesselName
            : prev.vesselName,
        distanceToPbpNm: Number(vessel.distanceToPbpNm),
      }));
    }
    const res = record.resultPayload as unknown as JitResultView;
    if (res && typeof res.jitRecommendedSpeedKnots === "number") {
      setResult(res);
    }
  };

  const handleRunOptimization = async () => {
    setIsLoading(true);
    setFeedback(null);
    try {
      const response = await authFetch("/api/maritime/jit/optimize-voyage", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          shipmentId: selectedShipmentId,
          vessel: {
            vesselId: form.vesselId,
            vesselName: form.vesselName,
            vesselImo: form.vesselImo,
            distanceToPbpNm: Number(form.distanceToPbpNm),
            designSpeedKnots: Number(form.designSpeedKnots),
            minimumSafeSpeedKnots: Number(form.minimumSafeSpeedKnots),
            maximumSpeedKnots: Number(form.maximumSpeedKnots),
            designFuelRateMtPerDay: Number(form.designFuelRateMtPerDay),
            fuelPricePerMtUsd: Number(form.fuelPricePerMtUsd),
            euEtsCarbonPriceEur: Number(form.euEtsCarbonPriceEur),
          },
          berth: {
            portUnlocode: form.portUnlocode,
            terminalCode: form.terminalCode,
            berthCode: form.berthCode,
            requestedBerthTimeIso: new Date(
              form.requestedBerthTimeIso,
            ).toISOString(),
            pbpToBerthTransitHours: 2.0,
          },
          departureTimeIso: new Date(form.departureTimeIso).toISOString(),
          plannedSpeedKnots: Number(form.plannedSpeedKnots),
        }),
      });

      if (!response.ok) {
        throw new Error(`HTTP error ${response.status}`);
      }

      const payload = await response.json();
      if (payload.success && payload.data) {
        setResult(payload.data);
        capturePersistenceMeta(payload);
        setFeedback(
          "Cálculo JIT completado con éxito según la curva cúbica de propulsión IMO MEPC.323(74).",
        );
      } else {
        throw new Error(
          payload.error || "Error al procesar la optimización JIT.",
        );
      }
    } catch (err) {
      setFeedback(
        `Fallo en optimización JIT: ${err instanceof Error ? err.message : String(err)}`,
      );
    } finally {
      setIsLoading(false);
    }
  };

  const handleReset = () => {
    setResult(null);
    setFeedback(null);
  };

  return (
    <div className="space-y-6">
      <EngineContextBar
        engineLabel="ADR 0062 Port Call JIT"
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

      {/* Hero Header */}
      <div className="bg-slate-900 border border-slate-800 rounded-xl p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <Ship className="w-5 h-5 text-cyan-400" />
            <h2 className="text-lg font-bold text-slate-100">
              Optimizador de Llegada Just-In-Time (JIT) & Escalas Portuarias
            </h2>
            <span className="text-xs bg-cyan-950 text-cyan-400 border border-cyan-800/60 px-2 py-0.5 rounded font-mono">
              DCSA Port Call 2.0 / IMO JIT
            </span>
          </div>
          <p className="text-xs text-slate-400 mt-1 max-w-3xl">
            Sincronización autónoma de la velocidad de travesía con la ventana
            RTA (Requested Time of Arrival) del atraque. Elimina el fondeo
            improductivo mediante slow steaming, reduciendo hasta un 25% el
            consumo de bunker VLSFO y pasivos EU ETS.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={handleReset}
            className="px-3 py-1.5 text-xs text-slate-400 hover:text-white bg-slate-800 hover:bg-slate-700 rounded-lg flex items-center gap-1.5"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Limpiar</span>
          </button>
          <button
            onClick={handleRunOptimization}
            disabled={isLoading}
            className="px-4 py-2 text-xs font-semibold text-slate-950 bg-cyan-400 hover:bg-cyan-300 rounded-lg flex items-center gap-1.5 transition-all shadow-sm disabled:opacity-50"
          >
            <Play className="w-4 h-4 fill-current" />
            <span>{isLoading ? "Calculando..." : "Calcular Óptimo JIT"}</span>
          </button>
        </div>
      </div>

      {feedback && (
        <div
          className={`p-3 rounded-lg text-xs flex items-center gap-2 border ${
            feedback.includes("éxito")
              ? "bg-emerald-950/40 text-emerald-300 border-emerald-800"
              : "bg-red-950/40 text-red-300 border-red-800"
          }`}
        >
          {feedback.includes("éxito") ? (
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
          ) : (
            <AlertTriangle className="w-4 h-4 text-red-400 shrink-0" />
          )}
          <span>{feedback}</span>
        </div>
      )}

      {/* Grid: Voyage Setup & Live JIT Metrics */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Voyage & Vessel Parameters Form */}
        <div className="bg-slate-900 border border-slate-800 rounded-xl p-5 space-y-4">
          <div className="flex items-center gap-2 border-b border-slate-800 pb-3">
            <Compass className="w-4 h-4 text-cyan-400" />
            <h3 className="text-sm font-semibold text-slate-200">
              Parámetros Náuticos & Buque
            </h3>
          </div>

          <div className="space-y-3">
            <div>
              <label className="text-[11px] text-slate-400 font-medium">
                Buque / IMO
              </label>
              <input
                type="text"
                value={`${form.vesselName} (${form.vesselImo})`}
                disabled
                className="w-full bg-slate-950 border border-slate-800 rounded p-2 text-xs text-slate-300 font-mono mt-1"
              />
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="text-[11px] text-slate-400 font-medium">
                  Distancia a PBP (NM)
                </label>
                <input
                  type="number"
                  value={form.distanceToPbpNm}
                  onChange={(e) =>
                    setForm({
                      ...form,
                      distanceToPbpNm: Number(e.target.value),
                    })
                  }
                  className="w-full bg-slate-950 border border-slate-800 rounded p-2 text-xs text-slate-100 font-mono mt-1"
                />
              </div>
              <div>
                <label className="text-[11px] text-slate-400 font-medium">
                  Velocidad Planificada (kts)
                </label>
                <input
                  type="number"
                  step="0.5"
                  value={form.plannedSpeedKnots}
                  onChange={(e) =>
                    setForm({
                      ...form,
                      plannedSpeedKnots: Number(e.target.value),
                    })
                  }
                  className="w-full bg-slate-950 border border-slate-800 rounded p-2 text-xs text-cyan-400 font-mono font-bold mt-1"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="text-[11px] text-slate-400 font-medium">
                  Consumo Diseño (MT/d)
                </label>
                <input
                  type="number"
                  value={form.designFuelRateMtPerDay}
                  onChange={(e) =>
                    setForm({
                      ...form,
                      designFuelRateMtPerDay: Number(e.target.value),
                    })
                  }
                  className="w-full bg-slate-950 border border-slate-800 rounded p-2 text-xs text-slate-100 font-mono mt-1"
                />
              </div>
              <div>
                <label className="text-[11px] text-slate-400 font-medium">
                  Mín. Seguro Motor (kts)
                </label>
                <input
                  type="number"
                  value={form.minimumSafeSpeedKnots}
                  onChange={(e) =>
                    setForm({
                      ...form,
                      minimumSafeSpeedKnots: Number(e.target.value),
                    })
                  }
                  className="w-full bg-slate-950 border border-slate-800 rounded p-2 text-xs text-slate-100 font-mono mt-1"
                />
              </div>
            </div>

            <div className="border-t border-slate-800 pt-3">
              <label className="text-[11px] text-slate-400 font-medium flex items-center gap-1.5">
                <Calendar className="w-3.5 h-3.5 text-cyan-400" />
                <span>Ventana RTA Atraque Terminal (ISO)</span>
              </label>
              <input
                type="datetime-local"
                value={form.requestedBerthTimeIso}
                onChange={(e) =>
                  setForm({ ...form, requestedBerthTimeIso: e.target.value })
                }
                className="w-full bg-slate-950 border border-slate-800 rounded p-2 text-xs text-slate-100 font-mono mt-1"
              />
              <p className="text-[10px] text-slate-500 mt-1">
                Puerto {form.portUnlocode} - {form.terminalCode} (
                {form.berthCode})
              </p>
            </div>
          </div>
        </div>

        {/* Results Overview (2 Cols) */}
        <div className="lg:col-span-2 space-y-4">
          {result ? (
            <>
              {/* KPI Strip */}
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                <div className="bg-slate-900 border border-slate-800 rounded-xl p-3">
                  <div className="text-[11px] text-slate-400 flex items-center gap-1">
                    <Gauge className="w-3.5 h-3.5 text-cyan-400" />
                    <span>Velocidad JIT</span>
                  </div>
                  <div className="text-xl font-bold font-mono text-cyan-400 mt-1">
                    {result.jitRecommendedSpeedKnots}{" "}
                    <span className="text-xs text-slate-400">kts</span>
                  </div>
                  <div className="text-[10px] text-emerald-400 mt-0.5">
                    -{result.speedReductionKnots} kts (
                    {result.speedReductionPercent}%)
                  </div>
                </div>

                <div className="bg-slate-900 border border-slate-800 rounded-xl p-3">
                  <div className="text-[11px] text-slate-400 flex items-center gap-1">
                    <Anchor className="w-3.5 h-3.5 text-amber-400" />
                    <span>Fondeo Evitado</span>
                  </div>
                  <div className="text-xl font-bold font-mono text-amber-400 mt-1">
                    {result.anchorageWaitHours}{" "}
                    <span className="text-xs text-slate-400">h</span>
                  </div>
                  <div className="text-[10px] text-slate-500 mt-0.5">
                    Eliminado a 0h de espera
                  </div>
                </div>

                <div className="bg-slate-900 border border-slate-800 rounded-xl p-3">
                  <div className="text-[11px] text-slate-400 flex items-center gap-1">
                    <TrendingDown className="w-3.5 h-3.5 text-emerald-400" />
                    <span>Bunker Ahorrado</span>
                  </div>
                  <div className="text-xl font-bold font-mono text-emerald-400 mt-1">
                    {result.fuelSavedMt}{" "}
                    <span className="text-xs text-slate-400">MT</span>
                  </div>
                  <div className="text-[10px] text-emerald-400 mt-0.5">
                    -{result.fuelSavedPercent}% de combustible
                  </div>
                </div>

                <div className="bg-slate-900 border border-slate-800 rounded-xl p-3">
                  <div className="text-[11px] text-slate-400 flex items-center gap-1">
                    <DollarSign className="w-3.5 h-3.5 text-cyan-300" />
                    <span>Ahorro Financiero</span>
                  </div>
                  <div className="text-xl font-bold font-mono text-cyan-300 mt-1">
                    ${result.totalFinancialBenefitUsd.toLocaleString()}
                  </div>
                  <div className="text-[10px] text-slate-400 mt-0.5">
                    Combustible + EU ETS
                  </div>
                </div>
              </div>

              {/* Narrative & Milestone Alignment */}
              <div className="bg-slate-900 border border-slate-800 rounded-xl p-4 space-y-3">
                <div className="flex items-center justify-between border-b border-slate-800 pb-2">
                  <span className="text-xs font-semibold text-slate-300">
                    Dictamen Operativo JIT & Reducción de Emisiones
                  </span>
                  <span className="text-xs px-2 py-0.5 rounded bg-emerald-950 text-emerald-300 border border-emerald-800">
                    {result.status}
                  </span>
                </div>

                <p className="text-xs text-slate-300 leading-relaxed">
                  {result.recommendationNarrative}
                </p>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2">
                  <div className="bg-slate-950 p-3 rounded-lg border border-slate-800">
                    <div className="text-[11px] font-semibold text-slate-400 flex items-center gap-1.5">
                      <Leaf className="w-3.5 h-3.5 text-emerald-400" />
                      <span>Impacto Descarbonización (IMO / EU ETS)</span>
                    </div>
                    <div className="mt-2 space-y-1 text-xs">
                      <div className="flex justify-between">
                        <span className="text-slate-400">Reducción CO2:</span>
                        <span className="font-mono text-emerald-400 font-bold">
                          {result.co2ReductionMetricTons} MT CO2
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-slate-400">
                          Ahorro Cuotas EU ETS:
                        </span>
                        <span className="font-mono text-emerald-400">
                          €{result.euEtsSurrenderSavingsEur.toLocaleString()}
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-slate-400">
                          Ahorro Neto Bunker:
                        </span>
                        <span className="font-mono text-slate-200">
                          ${result.monetaryFuelSavingsUsd.toLocaleString()}
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="bg-slate-950 p-3 rounded-lg border border-slate-800">
                    <div className="text-[11px] font-semibold text-slate-400 flex items-center gap-1.5">
                      <Ship className="w-3.5 h-3.5 text-cyan-400" />
                      <span>Comparativa de Combustible (MT VLSFO)</span>
                    </div>
                    <div className="mt-2 space-y-1 text-xs">
                      <div className="flex justify-between">
                        <span className="text-slate-400">
                          Travesía Sin Optimizar:
                        </span>
                        <span className="font-mono text-red-400">
                          {result.totalUnoptimizedFuelMt} MT
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-slate-400">
                          Travesía JIT (Slow Steaming):
                        </span>
                        <span className="font-mono text-cyan-400 font-bold">
                          {result.totalJitFuelMt} MT
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-slate-400">
                          Duración Travesía:
                        </span>
                        <span className="font-mono text-slate-200">
                          {result.jitRecommendedVoyageHours} h (vs{" "}
                          {result.currentPlannedVoyageHours} h)
                        </span>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </>
          ) : (
            <div className="bg-slate-900 border border-slate-800 rounded-xl p-8 text-center text-slate-400 text-xs flex flex-col items-center justify-center min-h-[320px]">
              <Ship className="w-10 h-10 text-slate-700 mb-3" />
              <p className="font-medium text-slate-300">
                Sin Simulación JIT Activa
              </p>
              <p className="text-slate-500 mt-1 max-w-sm">
                Pulse &apos;Calcular Óptimo JIT&apos; para ejecutar el motor de
                propulsión cúbica y sincronizar la llegada con la ventana de
                atraque.
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
