/**
 * @file RailGaugeAxleDispatch.tsx
 * @description Cross-Border Rail Wheelset Gauge-Changing & Axle Load Dispatch Cockpit.
 * Audits freight train composition against EN 15528 line category limits (D4 22.5t/axle),
 * resolves Iberian (1,668mm) to UIC (1,435mm) track gauge transitions, and dispatches
 * automated variable gauge passages (OGI) or border crane transshipment orders.
 * @module @atlas/frontend/components/RailFreight/Tab
 * @see {@link docs/adr/0064-autonomous-cross-border-rail-wheelset-gauge-changing-and-axle-load-engine.md}
 */

import { useState } from "react";
import {
  TrainTrack,
  ArrowRightLeft,
  CheckCircle2,
  AlertTriangle,
  Play,
  RotateCcw,
  Scale,
  Layers,
  Clock,
  ShieldAlert,
} from "lucide-react";
import { authFetch } from "../../../lib/api";
import {
  useEngineEvaluations,
  type EngineEvaluationRecord,
} from "../../../hooks/useEngineEvaluations";
import { EngineContextBar } from "../../shared/EngineContextBar";

interface DispatchResultView {
  trainNumber: string;
  totalWagonsCount: number;
  totalAxleCount: number;
  totalTrainLengthMeters: number;
  totalTrailingLoadTons: number;
  governingLineCategory: string;
  maxPermissibleAxleLoadTons: number;
  maxRecordedAxleLoadTons: number;
  averageAxleLoadTons: number;
  isFormationCompliant: boolean;
  overloadedWagonsCount: number;
  gaugeTransitionRequired: boolean;
  resolvedTransitionMode:
    | "NO_TRANSITION_SAME_GAUGE"
    | "AUTOMATED_VARIABLE_GAUGE"
    | "CRANE_TRANSSHIPMENT"
    | "FORMATION_REJECTED";
  estimatedTransitionHours: number;
  dispatchInstructions: string[];
  wagonAudits: Array<{
    wagonId: string;
    totalGrossWeightTons: number;
    calculatedAxleLoadTons: number;
    maxPermissibleAxleLoadTons: number;
    payloadPerMeterTons: number;
    isCompliant: boolean;
    excessAxleLoadTons: number;
    asymmetryDetected: boolean;
  }>;
}

export default function RailGaugeAxleDispatch() {
  const [trainNumber, setTrainNumber] = useState("TR-58201-ATLANTIC");
  const [corridorName, setCorridorName] = useState(
    "RFC 4 Atlantic Corridor (Valencia - Paris)",
  );
  const [governingLineCategory, setGoverningLineCategory] = useState("D4");
  const [borderFacility, setBorderFacility] = useState("IRUN_HENDAYE");
  const [originGauge, setOriginGauge] = useState("IBERIAN_1668MM");
  const [destinationGauge, setDestinationGauge] = useState(
    "STANDARD_UIC_1435MM",
  );

  // Wagon composition state
  const [wagonCount, setWagonCount] = useState(12);
  const [allVariableGauge, setAllVariableGauge] = useState(true);
  const [avgContainerPayloadTons, setAvgContainerPayloadTons] = useState(26.0);

  const [isLoading, setIsLoading] = useState(false);
  const [dispatchResult, setDispatchResult] =
    useState<DispatchResultView | null>(null);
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
  } = useEngineEvaluations({ engineDomain: "RAIL_GAUGE_AXLE" });

  const handleLoadSavedEvaluation = (record: EngineEvaluationRecord) => {
    const inp = record.inputPayload as Record<string, unknown>;
    if (typeof inp.trainNumber === "string") setTrainNumber(inp.trainNumber);
    if (typeof inp.governingLineCategory === "string")
      setGoverningLineCategory(inp.governingLineCategory);
    if (typeof inp.borderFacility === "string")
      setBorderFacility(inp.borderFacility);
    const res = record.resultPayload as unknown as DispatchResultView;
    if (res && typeof res.trainNumber === "string") {
      setDispatchResult(res);
    }
  };

  const handleRunDispatch = async (forceOverload = false) => {
    setIsLoading(true);
    setFeedback(null);

    const wagons = [];
    for (let i = 1; i <= wagonCount; i++) {
      const isOverloadedWagon = forceOverload && i === 1;
      wagons.push({
        wagonId: `WAG-${allVariableGauge ? "OGI" : "STD"}-${i.toString().padStart(2, "0")}`,
        wagonType: "CONTAINER_FLAT_4AXLE",
        tareWeightTons: 22.0,
        lengthOverBuffersMeters: 19.9,
        axleCount: 4,
        isVariableGaugeCapable: allVariableGauge,
        container1GrossWeightTons: isOverloadedWagon
          ? 38.0
          : avgContainerPayloadTons,
        container2GrossWeightTons: isOverloadedWagon
          ? 36.0
          : avgContainerPayloadTons - 1.0,
      });
    }

    try {
      const payload = {
        shipmentId: selectedShipmentId,
        trainNumber,
        corridorName,
        governingLineCategory,
        departureStation: "Valencia-Fuente San Luis",
        originGauge,
        destinationStation: "Paris-Valenton",
        destinationGauge,
        borderFacility,
        wagons,
      };

      const response = await authFetch("/api/rail/gauge-axle/dispatch-train", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      if (!response.ok) {
        throw new Error(`HTTP error ${response.status}`);
      }

      const res = await response.json();
      if (res.success && res.data) {
        setDispatchResult(res.data);
        capturePersistenceMeta(res);
        setFeedback(
          "Despacho ferroviario transfronterizo calculado con éxito según normativa EN 15528.",
        );
      } else {
        throw new Error(res.error || "Error al procesar el despacho de tren.");
      }
    } catch (err) {
      setFeedback(
        `Fallo en el despacho: ${err instanceof Error ? err.message : String(err)}`,
      );
    } finally {
      setIsLoading(false);
    }
  };

  const handleReset = () => {
    setDispatchResult(null);
    setFeedback(null);
  };

  return (
    <div className="flex-1 px-4 md:px-8 pb-8 space-y-6 overflow-y-auto z-10 relative">
      <EngineContextBar
        engineLabel="ADR 0064 Rail Gauge & Axle"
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

      {/* Banner */}
      <div className="bg-slate-900 border border-slate-800 rounded-xl p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <TrainTrack className="w-5 h-5 text-blue-400" />
            <h2 className="text-lg font-bold text-slate-100">
              Despacho de Cargas por Eje EN 15528 & Cambio de Ancho
              Transfronterizo
            </h2>
            <span className="text-xs bg-blue-950 text-blue-300 border border-blue-800/60 px-2 py-0.5 rounded font-mono">
              ADR 0064 / OGI & Portbou/Irún
            </span>
          </div>
          <p className="text-xs text-slate-400 mt-1 max-w-3xl">
            Transición autónoma entre la red ibérica de ancho ancho (1.668 mm) y
            la red europea estándar UIC (1.435 mm). Auditoría de carga por eje
            según categoría de línea (D4 22.5 t/eje) y enrutamiento automatizado
            a cambiadores automáticos OGI o grúas pórtico de transbordo.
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
            onClick={() => handleRunDispatch(false)}
            disabled={isLoading}
            className="px-4 py-2 text-xs font-semibold text-slate-950 bg-blue-400 hover:bg-blue-300 rounded-lg flex items-center gap-1.5 transition-all shadow-sm disabled:opacity-50"
          >
            <Play className="w-4 h-4 fill-current" />
            <span>
              {isLoading ? "Despachando..." : "Despachar Tren Conforme"}
            </span>
          </button>
          <button
            onClick={() => handleRunDispatch(true)}
            disabled={isLoading}
            className="px-3 py-2 text-xs font-semibold text-amber-300 bg-amber-950 hover:bg-amber-900 border border-amber-800 rounded-lg flex items-center gap-1.5 transition-all disabled:opacity-50"
          >
            <AlertTriangle className="w-3.5 h-3.5" />
            <span>Simular Sobrecarga</span>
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

      {/* Grid: Parameters & Results */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Setup Parameters */}
        <div className="bg-slate-900 border border-slate-800 rounded-xl p-5 space-y-4">
          <div className="flex items-center gap-2 border-b border-slate-800 pb-3">
            <Scale className="w-4 h-4 text-blue-400" />
            <h3 className="text-sm font-semibold text-slate-200">
              Parámetros del Tren & Corredor
            </h3>
          </div>

          <div className="space-y-3">
            <div>
              <label className="text-[11px] text-slate-400 font-medium">
                Identificador de Tren / Servicio
              </label>
              <input
                type="text"
                value={trainNumber}
                onChange={(e) => setTrainNumber(e.target.value)}
                className="w-full bg-slate-950 border border-slate-800 rounded p-2 text-xs text-slate-100 font-mono mt-1"
              />
            </div>

            <div>
              <label className="text-[11px] text-slate-400 font-medium">
                Corredor Ferroviario Europeo
              </label>
              <input
                type="text"
                value={corridorName}
                onChange={(e) => setCorridorName(e.target.value)}
                className="w-full bg-slate-950 border border-slate-800 rounded p-2 text-xs text-slate-100 font-mono mt-1"
              />
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="text-[11px] text-slate-400 font-medium">
                  Categoría Línea (EN 15528)
                </label>
                <select
                  value={governingLineCategory}
                  onChange={(e) => setGoverningLineCategory(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-800 rounded p-2 text-xs text-cyan-400 font-mono mt-1"
                >
                  <option value="D4">D4 (22.5 t/eje - TEN-T Estándar)</option>
                  <option value="C2">C2 (20.0 t/eje - Convencional)</option>
                  <option value="B2">B2 (18.0 t/eje - Regional)</option>
                  <option value="A">A (16.0 t/eje - Ramal Ligero)</option>
                </select>
              </div>

              <div>
                <label className="text-[11px] text-slate-400 font-medium">
                  Instalación Fronteriza
                </label>
                <select
                  value={borderFacility}
                  onChange={(e) => setBorderFacility(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-800 rounded p-2 text-xs text-cyan-400 font-mono mt-1"
                >
                  <option value="IRUN_HENDAYE">
                    Irún / Hendaye (Atlántico)
                  </option>
                  <option value="PORTBOU_CERBERE">
                    Portbou / Cerbère (Mediterráneo)
                  </option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="text-[11px] text-slate-400 font-medium">
                  Ancho Origen
                </label>
                <select
                  value={originGauge}
                  onChange={(e) => setOriginGauge(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-800 rounded p-2 text-xs text-slate-200 font-mono mt-1"
                >
                  <option value="IBERIAN_1668MM">Ibérico (1.668 mm)</option>
                  <option value="STANDARD_UIC_1435MM">
                    UIC Estándar (1.435 mm)
                  </option>
                </select>
              </div>
              <div>
                <label className="text-[11px] text-slate-400 font-medium">
                  Ancho Destino
                </label>
                <select
                  value={destinationGauge}
                  onChange={(e) => setDestinationGauge(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-800 rounded p-2 text-xs text-slate-200 font-mono mt-1"
                >
                  <option value="STANDARD_UIC_1435MM">
                    UIC Estándar (1.435 mm)
                  </option>
                  <option value="IBERIAN_1668MM">Ibérico (1.668 mm)</option>
                </select>
              </div>
            </div>

            {/* Rolling Stock Config */}
            <div className="border-t border-slate-800 pt-3 space-y-3">
              <div className="flex items-center justify-between">
                <label className="text-[11px] text-slate-400 font-medium">
                  Número de Vagones en la Composición
                </label>
                <span className="text-xs font-mono text-cyan-400 font-bold">
                  {wagonCount} vagones
                </span>
              </div>
              <input
                type="range"
                min="4"
                max="24"
                value={wagonCount}
                onChange={(e) => setWagonCount(Number(e.target.value))}
                className="w-full accent-blue-500"
              />

              <div className="flex items-center justify-between">
                <label className="text-[11px] text-slate-400 font-medium">
                  Carga Media por Contenedor (t)
                </label>
                <span className="text-xs font-mono text-cyan-400 font-bold">
                  {avgContainerPayloadTons} t
                </span>
              </div>
              <input
                type="range"
                min="10"
                max="32"
                step="0.5"
                value={avgContainerPayloadTons}
                onChange={(e) =>
                  setAvgContainerPayloadTons(Number(e.target.value))
                }
                className="w-full accent-blue-500"
              />

              <div className="flex items-center gap-2 pt-1">
                <input
                  type="checkbox"
                  id="variableGaugeCheck"
                  checked={allVariableGauge}
                  onChange={(e) => setAllVariableGauge(e.target.checked)}
                  className="rounded border-slate-700 text-blue-500 focus:ring-0"
                />
                <label
                  htmlFor="variableGaugeCheck"
                  className="text-xs text-slate-300"
                >
                  Vagones equipados con Ejes de Ancho Variable (OGI / Talgo RD)
                </label>
              </div>
            </div>
          </div>
        </div>

        {/* Results Overview */}
        <div className="lg:col-span-2 space-y-4">
          {dispatchResult ? (
            <>
              {/* Top KPI Cards */}
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                <div className="bg-slate-900 border border-slate-800 rounded-xl p-3">
                  <div className="text-[11px] text-slate-400 flex items-center gap-1">
                    <ArrowRightLeft className="w-3.5 h-3.5 text-blue-400" />
                    <span>Modo Transición</span>
                  </div>
                  <div className="text-xs font-bold font-mono text-blue-300 mt-1 truncate">
                    {dispatchResult.resolvedTransitionMode}
                  </div>
                  <div className="text-[10px] text-slate-400 mt-0.5">
                    Demora: {dispatchResult.estimatedTransitionHours} h
                  </div>
                </div>

                <div className="bg-slate-900 border border-slate-800 rounded-xl p-3">
                  <div className="text-[11px] text-slate-400 flex items-center gap-1">
                    <Scale className="w-3.5 h-3.5 text-cyan-400" />
                    <span>Carga Máxima por Eje</span>
                  </div>
                  <div
                    className={`text-xl font-bold font-mono mt-1 ${
                      dispatchResult.maxRecordedAxleLoadTons >
                      dispatchResult.maxPermissibleAxleLoadTons
                        ? "text-red-400"
                        : "text-emerald-400"
                    }`}
                  >
                    {dispatchResult.maxRecordedAxleLoadTons}{" "}
                    <span className="text-xs text-slate-400">t</span>
                  </div>
                  <div className="text-[10px] text-slate-500 mt-0.5">
                    Límite Cat {dispatchResult.governingLineCategory}:{" "}
                    {dispatchResult.maxPermissibleAxleLoadTons} t
                  </div>
                </div>

                <div className="bg-slate-900 border border-slate-800 rounded-xl p-3">
                  <div className="text-[11px] text-slate-400 flex items-center gap-1">
                    <Layers className="w-3.5 h-3.5 text-purple-400" />
                    <span>Carga Remolcada</span>
                  </div>
                  <div className="text-xl font-bold font-mono text-purple-300 mt-1">
                    {dispatchResult.totalTrailingLoadTons}{" "}
                    <span className="text-xs text-slate-400">t</span>
                  </div>
                  <div className="text-[10px] text-slate-400 mt-0.5">
                    {dispatchResult.totalAxleCount} ejes en total
                  </div>
                </div>

                <div className="bg-slate-900 border border-slate-800 rounded-xl p-3">
                  <div className="text-[11px] text-slate-400 flex items-center gap-1">
                    <Clock className="w-3.5 h-3.5 text-emerald-400" />
                    <span>Longitud del Tren</span>
                  </div>
                  <div className="text-xl font-bold font-mono text-emerald-400 mt-1">
                    {dispatchResult.totalTrainLengthMeters}{" "}
                    <span className="text-xs text-slate-400">m</span>
                  </div>
                  <div className="text-[10px] text-slate-500 mt-0.5">
                    Máx TEN-T: 750 m
                  </div>
                </div>
              </div>

              {/* Instructions Panel */}
              <div className="bg-slate-900 border border-slate-800 rounded-xl p-4 space-y-3">
                <div className="flex items-center justify-between border-b border-slate-800 pb-2">
                  <span className="text-xs font-semibold text-slate-300">
                    Instrucciones Operativas de Despacho & Frontera
                  </span>
                  <span
                    className={`text-xs px-2 py-0.5 rounded font-mono font-bold ${
                      dispatchResult.isFormationCompliant
                        ? "bg-emerald-950 text-emerald-300 border border-emerald-800"
                        : "bg-red-950 text-red-300 border border-red-800"
                    }`}
                  >
                    {dispatchResult.isFormationCompliant
                      ? "COMPOSICIÓN CONFORME"
                      : "RECHAZADO POR SOBRECARGA"}
                  </span>
                </div>

                <div className="space-y-1.5">
                  {dispatchResult.dispatchInstructions.map(
                    (instruction, idx) => (
                      <div
                        key={idx}
                        className="text-xs text-slate-300 bg-slate-950 p-2.5 rounded border border-slate-800/80 font-mono leading-relaxed flex items-start gap-2"
                      >
                        {dispatchResult.isFormationCompliant ? (
                          <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                        ) : (
                          <ShieldAlert className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
                        )}
                        <span>{instruction}</span>
                      </div>
                    ),
                  )}
                </div>

                {/* Overloaded wagons warning */}
                {dispatchResult.overloadedWagonsCount > 0 && (
                  <div className="p-3 bg-red-950/40 border border-red-800 rounded-lg text-xs text-red-300 flex items-center gap-2">
                    <AlertTriangle className="w-4 h-4 text-red-400 shrink-0" />
                    <span>
                      {dispatchResult.overloadedWagonsCount} vagón(es) exceden
                      la carga por eje máxima permitida. Rebalancee el peso de
                      los contenedores antes de autorizar la salida.
                    </span>
                  </div>
                )}
              </div>
            </>
          ) : (
            <div className="bg-slate-900 border border-slate-800 rounded-xl p-8 text-center text-slate-400 text-xs flex flex-col items-center justify-center min-h-[320px]">
              <TrainTrack className="w-10 h-10 text-slate-700 mb-3" />
              <p className="font-medium text-slate-300">
                Sin Simulación de Despacho Activa
              </p>
              <p className="text-slate-500 mt-1 max-w-sm">
                Pulse &apos;Despachar Tren Conforme&apos; para ejecutar el motor
                de cálculo de cargas por eje EN 15528 y resolución de cambio de
                ancho.
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
