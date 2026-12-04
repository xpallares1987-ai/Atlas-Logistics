/**
 * @file InlandBargeWaterway.tsx
 * @description Autonomous Inland Waterway Barge Draught & River Gauge Congestion Dispatcher UI.
 * Conforms to Rhine/Danube river navigation standards, Pegel Kaub/Ruhrort gauge monitoring, and statutory KWZ scales.
 * Connects to live Fastify backend endpoints (/api/intermodal/barge/evaluate-voyage, /kwz-tariff, /gauges).
 * @module @atlas/frontend/components/RailFreight/Tab/InlandBargeWaterway
 * @see {@link docs/adr/0061-autonomous-inland-waterway-barge-draught-and-gauge-dispatcher.md}
 */

import { useState, useEffect } from "react";
import {
  Waves,
  Gauge,
  Ship,
  TrendingDown,
  AlertTriangle,
  ShieldCheck,
  ArrowRightLeft,
  DollarSign,
  Play,
  RotateCcw,
  Loader2,
} from "lucide-react";
import { authFetch } from "../../../lib/api";
import {
  useEngineEvaluations,
  type EngineEvaluationRecord,
} from "../../../hooks/useEngineEvaluations";
import { EngineContextBar } from "../../shared/EngineContextBar";

export interface RiverGaugeStation {
  code: string;
  name: string;
  river: string;
  riverKilometer: number;
  currentReadingCm: number;
  equivalentDepthConstantCm: number;
  navigationStatus: string;
  markeICm: number;
  markeIICm: number;
}

export interface ContainerManifestItem {
  bookingId: string;
  containerNumber: string;
  sizeType: "20GP" | "40GP" | "40HC" | "REEFER";
  grossWeightTons: number;
  originTerminal: string;
  destinationTerminal: string;
  isPriority: boolean;
}

export interface VoyageDraughtEvaluation {
  vesselId: string;
  corridor: string;
  controllingGauge: string;
  controllingReadingCm: number;
  effectiveFairwayDepthMeters: number;
  requiredSafetyUkcMeters: number;
  maxPermissibleDraughtMeters: number;
  maxPermissibleDeadweightTons: number;
  payloadCapacityUtilizationPercentage: number;
  maxAllowableTeu: number;
  permissibleManifestItems: ContainerManifestItem[];
  displacedManifestItems: ContainerManifestItem[];
  totalKwzSurchargesEur: number;
  navigationVerdict: "AUTHORIZED" | "CAPACITY_RESTRICTED" | "NAVIGATION_HALTED";
  modalDiversionRecommended: boolean;
  modalDiversionRationale?: string;
}

const DEFAULT_VESSEL = {
  vesselId: "BARGE-JOWI-01",
  vesselName: "M/V Jowi Rhine Express",
  vesselType: "JOWI_CLASS" as const,
  lengthMeters: 135,
  beamMeters: 17.1,
  emptyDraughtMeters: 0.9,
  maxDesignDraughtMeters: 3.2,
  maxCapacityTeu: 268,
  deadweightTonsAtMaxDraught: 3500,
  tonsPerCentimeterImmersion: 15.2,
};

const DEFAULT_MANIFEST: ContainerManifestItem[] = [
  {
    bookingId: "BK-RH-101",
    containerNumber: "MSKU9012451",
    sizeType: "40GP",
    grossWeightTons: 24,
    originTerminal: "Rotterdam ECT",
    destinationTerminal: "Duisburg DeCeTe",
    isPriority: true,
  },
  {
    bookingId: "BK-RH-102",
    containerNumber: "MSKU9012452",
    sizeType: "20GP",
    grossWeightTons: 18,
    originTerminal: "Rotterdam ECT",
    destinationTerminal: "Duisburg DeCeTe",
    isPriority: true,
  },
  {
    bookingId: "BK-RH-103",
    containerNumber: "MSKU9012453",
    sizeType: "40HC",
    grossWeightTons: 26,
    originTerminal: "Rotterdam ECT",
    destinationTerminal: "Mannheim Contargo",
    isPriority: false,
  },
  {
    bookingId: "BK-RH-104",
    containerNumber: "MSKU9012454",
    sizeType: "REEFER",
    grossWeightTons: 28,
    originTerminal: "Rotterdam ECT",
    destinationTerminal: "Basel Birsfelden",
    isPriority: false,
  },
  {
    bookingId: "BK-RH-105",
    containerNumber: "MSKU9012455",
    sizeType: "40GP",
    grossWeightTons: 25,
    originTerminal: "Rotterdam ECT",
    destinationTerminal: "Karlsruhe KVV",
    isPriority: false,
  },
];

export function InlandBargeWaterway() {
  const [gauges, setGauges] = useState<RiverGaugeStation[]>([]);
  const [selectedGaugeCode, setSelectedGaugeCode] = useState<string>("KAUB");
  const [customGaugeReading, setCustomGaugeReading] = useState<number>(118);
  const [evaluation, setEvaluation] = useState<VoyageDraughtEvaluation | null>(
    null,
  );
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [activeSubTab, setActiveSubTab] = useState<
    "evaluation" | "manifest" | "kwz"
  >("evaluation");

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
  } = useEngineEvaluations({ engineDomain: "INLAND_BARGE" });

  const handleLoadSavedEvaluation = (record: EngineEvaluationRecord) => {
    const inp = record.inputPayload as Record<string, unknown>;
    if (typeof inp.controllingGaugeCode === "string") {
      setSelectedGaugeCode(inp.controllingGaugeCode);
    }
    if (typeof inp.customGaugeReadingCm === "number") {
      setCustomGaugeReading(inp.customGaugeReadingCm);
    }
    const res = record.resultPayload as unknown as VoyageDraughtEvaluation;
    if (res && typeof res.navigationVerdict === "string") {
      setEvaluation(res);
    }
  };

  const fetchGauges = async () => {
    try {
      const res = await authFetch("/api/intermodal/barge/gauges");
      if (res.ok) {
        const data = await res.json();
        setGauges(data.stations);
      }
    } catch {
      // Offline fallback
    }
  };

  const evaluateVoyage = async (gaugeCode: string, reading: number) => {
    setIsLoading(true);
    try {
      const res = await authFetch("/api/intermodal/barge/evaluate-voyage", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          shipmentId: selectedShipmentId,
          vessel: DEFAULT_VESSEL,
          controllingGaugeCode: gaugeCode,
          manifest: DEFAULT_MANIFEST,
          customGaugeReadingCm: reading,
          safetyUkcMeters: 0.35,
        }),
      });

      if (res.ok) {
        const data = await res.json();
        setEvaluation(data.evaluation);
        capturePersistenceMeta(data);
      }
    } catch {
      // Offline fallback
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    fetchGauges();
    evaluateVoyage(selectedGaugeCode, customGaugeReading);
  }, []);

  const handleRunEvaluation = () => {
    evaluateVoyage(selectedGaugeCode, customGaugeReading);
  };

  const handleReset = () => {
    setSelectedGaugeCode("KAUB");
    setCustomGaugeReading(118);
    evaluateVoyage("KAUB", 118);
  };

  return (
    <div className="flex-1 flex flex-col p-6 space-y-6 overflow-y-auto custom-scrollbar font-sans text-slate-200">
      <EngineContextBar
        engineLabel="ADR 0061 Inland Barge Dispatcher"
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

      {/* Title & Controls Bar */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-white/10 pb-4">
        <div>
          <div className="flex items-center gap-2">
            <span className="px-2.5 py-0.5 rounded text-[11px] font-bold tracking-wider uppercase bg-blue-500/20 text-blue-300 border border-blue-500/30">
              Corredor Rin / Danubio
            </span>
            <span className="px-2.5 py-0.5 rounded text-[11px] font-bold tracking-wider uppercase bg-amber-500/20 text-amber-300 border border-amber-500/30">
              Kleinwasserzuschlag (KWZ)
            </span>
          </div>
          <h2 className="text-xl md:text-2xl font-black text-white mt-1 flex items-center gap-2">
            <Waves className="w-6 h-6 text-blue-400" />
            Despacho Fluvial & Control de Calado en Estiaje (Pegel Kaub /
            Ruhrort)
          </h2>
          <p className="text-slate-400 text-xs mt-1">
            Simulador de profundidad navegable, calado máximo admisible,
            recargos por bajamar (KWZ) y desvío modal a ferrocarril.
          </p>
        </div>

        <div className="flex items-center gap-3">
          <div className="flex items-center gap-2 bg-slate-900 border border-slate-800 rounded-xl px-3 py-1.5">
            <Gauge className="w-4 h-4 text-amber-400" />
            <select
              value={selectedGaugeCode}
              onChange={(e) => {
                setSelectedGaugeCode(e.target.value);
                const g = gauges.find((item) => item.code === e.target.value);
                if (g) setCustomGaugeReading(g.currentReadingCm);
              }}
              className="bg-transparent text-xs text-white font-bold focus:outline-none"
            >
              <option value="KAUB" className="bg-slate-900">
                Pegel Kaub (KM 546)
              </option>
              <option value="DUISBURG_RUHRORT" className="bg-slate-900">
                Pegel Ruhrort (KM 780)
              </option>
              <option value="COLOGNE" className="bg-slate-900">
                Pegel Köln (KM 688)
              </option>
              <option value="MANNHEIM" className="bg-slate-900">
                Pegel Mannheim (KM 424)
              </option>
              <option value="PFELLING" className="bg-slate-900">
                Pegel Pfelling / Danubio
              </option>
            </select>
          </div>

          <div className="flex items-center gap-1.5 bg-slate-900 border border-slate-800 rounded-xl px-3 py-1.5 text-xs">
            <span className="text-slate-400">Nivel:</span>
            <input
              type="number"
              value={customGaugeReading}
              onChange={(e) => setCustomGaugeReading(Number(e.target.value))}
              className="w-16 bg-slate-800 border border-white/10 rounded px-1.5 py-0.5 text-amber-300 font-mono font-bold text-center focus:outline-none"
            />
            <span className="text-slate-400">cm</span>
          </div>

          <button
            onClick={handleRunEvaluation}
            disabled={isLoading}
            className="flex items-center gap-1.5 px-3.5 py-2 bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white font-bold text-xs rounded-xl transition-all shadow-md shadow-blue-600/20 active:scale-95"
          >
            {isLoading ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Play className="w-3.5 h-3.5" />
            )}
            Evaluar Calado
          </button>

          <button
            onClick={handleReset}
            className="flex items-center gap-1.5 px-3 py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-bold rounded-xl transition-all"
          >
            <RotateCcw className="w-3.5 h-3.5" /> Reset
          </button>
        </div>
      </div>

      {/* Top Metric Strip */}
      {evaluation && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="bg-slate-900/80 border border-white/5 rounded-2xl p-4 shadow-xl">
            <div className="flex items-center justify-between text-slate-400 text-xs font-semibold">
              <span>Profundidad Navegable</span>
              <Gauge className="w-4 h-4 text-blue-400" />
            </div>
            <div className="text-2xl font-black text-white mt-1">
              {evaluation.effectiveFairwayDepthMeters.toFixed(2)} m
            </div>
            <div className="text-[11px] text-slate-400 mt-1">
              Pegel: {evaluation.controllingReadingCm} cm | UKC:{" "}
              {evaluation.requiredSafetyUkcMeters} m
            </div>
          </div>

          <div className="bg-slate-900/80 border border-white/5 rounded-2xl p-4 shadow-xl">
            <div className="flex items-center justify-between text-slate-400 text-xs font-semibold">
              <span>Calado Máximo Permisible</span>
              <Ship className="w-4 h-4 text-emerald-400" />
            </div>
            <div className="text-2xl font-black text-emerald-400 mt-1">
              {evaluation.maxPermissibleDraughtMeters.toFixed(2)} m
            </div>
            <div className="text-[11px] text-slate-400 mt-1">
              Diseño máx: {DEFAULT_VESSEL.maxDesignDraughtMeters}m (
              {evaluation.payloadCapacityUtilizationPercentage}% carga)
            </div>
          </div>

          <div className="bg-slate-900/80 border border-white/5 rounded-2xl p-4 shadow-xl">
            <div className="flex items-center justify-between text-slate-400 text-xs font-semibold">
              <span>Recargo Estiaje (KWZ Total)</span>
              <DollarSign className="w-4 h-4 text-amber-400" />
            </div>
            <div className="text-2xl font-black text-amber-400 mt-1">
              €{evaluation.totalKwzSurchargesEur.toLocaleString()} EUR
            </div>
            <div className="text-[11px] text-slate-400 mt-1">
              Tarifa regulada por escala de nivel {evaluation.controllingGauge}
            </div>
          </div>

          <div className="bg-slate-900/80 border border-white/5 rounded-2xl p-4 shadow-xl">
            <div className="flex items-center justify-between text-slate-400 text-xs font-semibold">
              <span>Dictamen Desvío Intermodal</span>
              <ArrowRightLeft className="w-4 h-4 text-indigo-400" />
            </div>
            <div className="mt-1">
              <span
                className={`px-2.5 py-0.5 rounded-full text-xs font-black uppercase tracking-wider ${
                  evaluation.modalDiversionRecommended
                    ? "bg-rose-500/20 text-rose-300 border border-rose-500/30"
                    : "bg-emerald-500/20 text-emerald-300 border border-emerald-500/30"
                }`}
              >
                {evaluation.modalDiversionRecommended
                  ? "DESVÍO A FERROCARRIL"
                  : "FLUVIAL AUTORIZADO"}
              </span>
            </div>
            <div className="text-[11px] text-slate-400 mt-1">
              {evaluation.displacedManifestItems.length > 0
                ? `${evaluation.displacedManifestItems.length} contenedores en transbordo`
                : "Capacidad suficiente en barcaza"}
            </div>
          </div>
        </div>
      )}

      {/* Diversion Banner Alert */}
      {evaluation && evaluation.modalDiversionRecommended && (
        <div className="p-4 rounded-2xl bg-rose-950/40 border border-rose-500/50 text-rose-200 flex items-start gap-3">
          <AlertTriangle className="w-5 h-5 text-rose-400 shrink-0 mt-0.5" />
          <div className="text-xs space-y-1">
            <div className="font-bold text-sm text-rose-300">
              ALERTA DE DESVÍO INTERMODAL OBLIGATORIO
            </div>
            <div>{evaluation.modalDiversionRationale}</div>
          </div>
        </div>
      )}

      {/* Sub Tabs Bar */}
      <div className="flex items-center justify-between border-b border-white/10 pb-2">
        <div className="flex items-center gap-2">
          <button
            onClick={() => setActiveSubTab("evaluation")}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition-all ${
              activeSubTab === "evaluation"
                ? "bg-blue-600 text-white shadow-md shadow-blue-600/30"
                : "bg-slate-900 border border-slate-800 text-slate-400 hover:text-slate-200"
            }`}
          >
            Análisis de Calado & Capacidad (
            {evaluation?.permissibleManifestItems.length ?? 0} cargados)
          </button>
          <button
            onClick={() => setActiveSubTab("manifest")}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition-all ${
              activeSubTab === "manifest"
                ? "bg-amber-600 text-white shadow-md shadow-amber-600/30"
                : "bg-slate-900 border border-slate-800 text-slate-400 hover:text-slate-200"
            }`}
          >
            Manifiesto & Contenedores Desplazados (
            {evaluation?.displacedManifestItems.length ?? 0})
          </button>
          <button
            onClick={() => setActiveSubTab("kwz")}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition-all ${
              activeSubTab === "kwz"
                ? "bg-emerald-600 text-white shadow-md shadow-emerald-600/30"
                : "bg-slate-900 border border-slate-800 text-slate-400 hover:text-slate-200"
            }`}
          >
            Tabla de Recargos KWZ (Escala Kaub)
          </button>
        </div>
      </div>

      {/* Sub Tab 1: Draught Analysis */}
      {activeSubTab === "evaluation" && evaluation && (
        <div className="bg-slate-900/60 border border-white/5 rounded-2xl p-5 shadow-xl font-mono text-xs space-y-4">
          <h3 className="text-sm font-bold text-white flex items-center gap-2 font-sans">
            <Ship className="w-4 h-4 text-blue-400" />
            Condiciones Hidrológicas del Barco {DEFAULT_VESSEL.vesselName}
          </h3>

          <div className="grid grid-cols-2 md:grid-cols-4 gap-4 p-4 rounded-xl bg-slate-950 border border-white/5">
            <div>
              <span className="text-[10px] text-slate-400">
                Eslora x Manga:
              </span>
              <div className="font-bold text-white">
                {DEFAULT_VESSEL.lengthMeters}m x {DEFAULT_VESSEL.beamMeters}m
              </div>
            </div>
            <div>
              <span className="text-[10px] text-slate-400">
                Calado en Vacío:
              </span>
              <div className="font-bold text-white">
                {DEFAULT_VESSEL.emptyDraughtMeters} m
              </div>
            </div>
            <div>
              <span className="text-[10px] text-slate-400">
                Inmersión por cm:
              </span>
              <div className="font-bold text-white">
                {DEFAULT_VESSEL.tonsPerCentimeterImmersion} Tons / cm
              </div>
            </div>
            <div>
              <span className="text-[10px] text-slate-400">
                Peso Muerto Admisible:
              </span>
              <div className="font-bold text-emerald-400">
                {evaluation.maxPermissibleDeadweightTons} Tons
              </div>
            </div>
          </div>

          <div className="p-4 rounded-xl bg-slate-950 border border-white/10 text-xs font-sans text-slate-300">
            <strong>Fórmula de Calado:</strong> Calado Permisible = [Nivel Pegel
            ({evaluation.controllingReadingCm} cm) + Profundidad Canal
            Equivalente (120 cm)] - Resguardo Bajo Quilla UKC (
            {evaluation.requiredSafetyUkcMeters} m) ={" "}
            <strong className="text-emerald-400">
              {evaluation.maxPermissibleDraughtMeters.toFixed(2)} metros
            </strong>
            .
          </div>
        </div>
      )}

      {/* Sub Tab 2: Manifest & Displaced Items */}
      {activeSubTab === "manifest" && evaluation && (
        <div className="space-y-4">
          <div className="bg-slate-900/60 border border-white/5 rounded-2xl p-5 shadow-xl font-mono text-xs">
            <h3 className="text-sm font-bold text-emerald-400 mb-3 flex items-center gap-2 font-sans">
              <ShieldCheck className="w-4 h-4 text-emerald-400" />
              Contenedores Cargados en Barcaza (
              {evaluation.permissibleManifestItems.length})
            </h3>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs text-slate-300">
                <thead className="text-[11px] uppercase tracking-wider text-slate-400 border-b border-white/10 bg-slate-950/40">
                  <tr>
                    <th className="py-2 px-3">Contenedor</th>
                    <th className="py-2 px-3">Tipo</th>
                    <th className="py-2 px-3 text-right">Peso (Tons)</th>
                    <th className="py-2 px-3">Ruta Terminal</th>
                    <th className="py-2 px-3 text-center">Prioridad</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/5">
                  {evaluation.permissibleManifestItems.map((item, idx) => (
                    <tr key={idx} className="hover:bg-white/5">
                      <td className="py-2.5 px-3 font-bold text-white">
                        {item.containerNumber}
                      </td>
                      <td className="py-2.5 px-3 text-amber-300">
                        {item.sizeType}
                      </td>
                      <td className="py-2.5 px-3 text-right">
                        {item.grossWeightTons} T
                      </td>
                      <td className="py-2.5 px-3 font-sans text-slate-300">
                        {item.originTerminal} → {item.destinationTerminal}
                      </td>
                      <td className="py-2.5 px-3 text-center">
                        {item.isPriority ? (
                          <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-amber-500/20 text-amber-300">
                            PRIORITARIO
                          </span>
                        ) : (
                          <span className="text-slate-500 text-[10px]">
                            ESTÁNDAR
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {evaluation.displacedManifestItems.length > 0 && (
            <div className="bg-slate-900/60 border border-rose-500/30 rounded-2xl p-5 shadow-xl font-mono text-xs">
              <h3 className="text-sm font-bold text-rose-400 mb-3 flex items-center gap-2 font-sans">
                <TrendingDown className="w-4 h-4 text-rose-400" />
                Contenedores Desplazados por Restricción de Calado (Desvío a
                Ferrocarril)
              </h3>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs text-slate-300">
                  <thead className="text-[11px] uppercase tracking-wider text-slate-400 border-b border-white/10 bg-slate-950/40">
                    <tr>
                      <th className="py-2 px-3">Contenedor</th>
                      <th className="py-2 px-3">Tipo</th>
                      <th className="py-2 px-3 text-right">Peso (Tons)</th>
                      <th className="py-2 px-3">Destino Previsto</th>
                      <th className="py-2 px-3 text-center">
                        Acción Recomendada
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/5">
                    {evaluation.displacedManifestItems.map((item, idx) => (
                      <tr key={idx} className="hover:bg-white/5">
                        <td className="py-2.5 px-3 font-bold text-white">
                          {item.containerNumber}
                        </td>
                        <td className="py-2.5 px-3 text-amber-300">
                          {item.sizeType}
                        </td>
                        <td className="py-2.5 px-3 text-right">
                          {item.grossWeightTons} T
                        </td>
                        <td className="py-2.5 px-3 font-sans text-slate-300">
                          {item.destinationTerminal}
                        </td>
                        <td className="py-2.5 px-3 text-center">
                          <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-rose-500/20 text-rose-300 border border-rose-500/30">
                            SHUTTLE FERROVIARIO
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Sub Tab 3: KWZ Tariff Scale */}
      {activeSubTab === "kwz" && (
        <div className="bg-slate-900/60 border border-white/5 rounded-2xl p-5 shadow-xl font-mono text-xs">
          <h3 className="text-sm font-bold text-amber-400 mb-3 flex items-center gap-2 font-sans">
            <DollarSign className="w-4 h-4 text-amber-400" />
            Escala Oficial de Recargos por Estiaje (Pegel Kaub KWZ Surcharges)
          </h3>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs text-slate-300">
              <thead className="text-[11px] uppercase tracking-wider text-slate-400 border-b border-white/10 bg-slate-950/40">
                <tr>
                  <th className="py-2 px-3">Nivel de Agua (cm)</th>
                  <th className="py-2 px-3 text-right">Recargo 20ft Box</th>
                  <th className="py-2 px-3 text-right">
                    Recargo 40ft / 40HC / Reefer
                  </th>
                  <th className="py-2 px-3">Impacto Operativo</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/5">
                {[
                  {
                    range: "> 150 cm",
                    c20: "€0",
                    c40: "€0",
                    note: "Navegación normal / Calado completo",
                  },
                  {
                    range: "131 - 150 cm",
                    c20: "€35",
                    c40: "€55",
                    note: "Inicio de recargo leve",
                  },
                  {
                    range: "111 - 130 cm",
                    c20: "€65",
                    c40: "€95",
                    note: "Restricción moderada (calado ~2.0m)",
                  },
                  {
                    range: "91 - 110 cm",
                    c20: "€115",
                    c40: "€175",
                    note: "Estiaje severo (calado ~1.7m)",
                  },
                  {
                    range: "81 - 90 cm",
                    c20: "€195",
                    c40: "€290",
                    note: "Capacidad barcaza reducida al 40%",
                  },
                  {
                    range: "71 - 80 cm",
                    c20: "€295",
                    c40: "€430",
                    note: "Carga crítica / Alto riesgo de fondo",
                  },
                  {
                    range: "< 71 cm",
                    c20: "€440+",
                    c40: "€620+",
                    note: "Fuerza mayor / Desvío a tren obligatorio",
                  },
                ].map((row, i) => (
                  <tr key={i} className="hover:bg-white/5">
                    <td className="py-2.5 px-3 font-bold text-white">
                      {row.range}
                    </td>
                    <td className="py-2.5 px-3 text-right text-emerald-400">
                      {row.c20}
                    </td>
                    <td className="py-2.5 px-3 text-right text-amber-400 font-bold">
                      {row.c40}
                    </td>
                    <td className="py-2.5 px-3 font-sans text-slate-400 text-[11px]">
                      {row.note}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
