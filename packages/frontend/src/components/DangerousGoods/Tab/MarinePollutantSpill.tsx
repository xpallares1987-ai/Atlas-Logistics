/**
 * @file MarinePollutantSpill.tsx
 * @description Emergency Response Cockpit for Dangerous Goods Marine Pollutant Spills (MARPOL Annex III / IMDG Code).
 * Tactical EmS firefighting and spill containment checklists, PSSA geofence breach detection,
 * dynamic chemical exclusion radius modeling, and one-click IMO POLREP broadcast generation.
 * @module @atlas/frontend/components/DangerousGoods/Tab
 * @see {@link docs/adr/0066-autonomous-dangerous-goods-marine-pollutant-spill-engine.md}
 */

import { useState } from "react";
import {
  AlertTriangle,
  Radio,
  Flame,
  CheckCircle2,
  FileCheck2,
  RotateCcw,
  Play,
  Crosshair,
  Volume2,
} from "lucide-react";
import { authFetch } from "../../../lib/api";
import {
  useEngineEvaluations,
  type EngineEvaluationRecord,
} from "../../../hooks/useEngineEvaluations";
import { EngineContextBar } from "../../shared/EngineContextBar";

interface SpillTriageView {
  incidentId: string;
  unNumber: string;
  properShippingName: string;
  imdgClass: string;
  packingGroup: string;
  marinePollutantStatus: string;
  emsFireCode: string;
  emsSpillCode: string;
  mfagTables: number[];
  isInsidePssaZone: boolean;
  affectedPssaZoneName?: string;
  contactMrccAuthority: string;
  primaryEmergencyVhfChannel: number;
  recommendedExclusionRadiusMeters: number;
  spillSeverityLevel:
    "LOW" | "ELEVATED" | "CRITICAL_POLLUTION" | "CATASTROPHIC";
  immediateActionChecklist: string[];
  medicalFirstAidInstructions: string;
  isPolrepDispatchRequired: boolean;
}

interface PolrepPacketView {
  polrepNumber: string;
  vesselName: string;
  vesselImo: string;
  reportedAtIso: string;
  incidentLocationGeo: string;
  substanceHeader: string;
  emsReference: string;
  quantityLostOrSpilled: string;
  environmentalRiskVerdict: string;
  transmissionTarget: string;
  cryptographicSealSha256: string;
}

export default function MarinePollutantSpill() {
  const [vesselImo, setVesselImo] = useState("IMO9482914");
  const [vesselName, setVesselName] = useState("Atlas Mediterranean");
  const [containerId, setContainerId] = useState("MSKU8472910");
  const [unNumber, setUnNumber] = useState("UN3082");
  const [packageType, setPackageType] = useState(
    "IBC (Intermediate Bulk Container)",
  );
  const [estimatedQuantity, setEstimatedQuantity] = useState(1200);
  const [leakState, setLeakState] = useState<
    | "CONTAINED_ON_DECK"
    | "UNCONTAINED_OVERBOARD"
    | "ACTIVE_VAPOR_LEAK"
    | "CARGO_HOLD_SUBMERGED"
  >("UNCONTAINED_OVERBOARD");
  const [fireActive, setFireActive] = useState(false);
  const [latitude, setLatitude] = useState(28.1); // Canary Islands PSSA
  const [longitude, setLongitude] = useState(-15.4);
  const [windSpeedKnots, setWindSpeedKnots] = useState(22);

  const [isLoading, setIsLoading] = useState(false);
  const [triageResult, setTriageResult] = useState<SpillTriageView | null>(
    null,
  );
  const [polrepPacket, setPolrepPacket] = useState<PolrepPacketView | null>(
    null,
  );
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
  } = useEngineEvaluations({ engineDomain: "MARINE_POLLUTANT_SPILL" });

  const handleLoadSavedEvaluation = (record: EngineEvaluationRecord) => {
    const inp = record.inputPayload as Record<string, unknown>;
    if (typeof inp.vesselImo === "string") setVesselImo(inp.vesselImo);
    if (typeof inp.unNumber === "string") setUnNumber(inp.unNumber);
    if (typeof inp.containerId === "string") setContainerId(inp.containerId);
    const res = record.resultPayload as Record<string, unknown>;
    const triage = (res.triageSummary ?? res) as SpillTriageView | undefined;
    if (triage && typeof triage.incidentId === "string") {
      setTriageResult(triage);
    }
    const polrep = res.polrep as PolrepPacketView | undefined;
    if (polrep && typeof polrep.polrepNumber === "string") {
      setPolrepPacket(polrep);
    }
  };

  const handleRunTriage = async () => {
    setIsLoading(true);
    setFeedback(null);
    setPolrepPacket(null);

    try {
      const payload = {
        shipmentId: selectedShipmentId,
        incidentId: `INC-${Date.now().toString(36).toUpperCase()}`,
        vesselImo,
        vesselName,
        incidentTimestampIso: new Date().toISOString(),
        vesselLatitude: Number(latitude),
        vesselLongitude: Number(longitude),
        windSpeedKnots: Number(windSpeedKnots),
        seaStateDouglasScale: 4,
        containerId,
        unNumber,
        packageType,
        estimatedQuantitySpilledKgOrLiters: Number(estimatedQuantity),
        leakState,
        fireActive,
      };

      const response = await authFetch(
        "/api/dangerous-goods/spill-response/triage",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        },
      );

      if (!response.ok) {
        throw new Error(`HTTP error ${response.status}`);
      }

      const res = await response.json();
      if (res.success && res.data) {
        setTriageResult(res.data);
        capturePersistenceMeta(res);
        setFeedback(
          "Evaluación de emergencia de vertido IMDG / MARPOL completada con éxito.",
        );
      } else {
        throw new Error(res.error || "Fallo al triar el vertido marítimo.");
      }
    } catch (err) {
      setFeedback(
        `Error en triaje: ${err instanceof Error ? err.message : String(err)}`,
      );
    } finally {
      setIsLoading(false);
    }
  };

  const handleDispatchPolrep = async () => {
    if (!triageResult) return;
    setIsLoading(true);

    try {
      const payload = {
        shipmentId: selectedShipmentId,
        incidentId: triageResult.incidentId,
        vesselImo,
        vesselName,
        incidentTimestampIso: new Date().toISOString(),
        vesselLatitude: Number(latitude),
        vesselLongitude: Number(longitude),
        windSpeedKnots: Number(windSpeedKnots),
        seaStateDouglasScale: 4,
        containerId,
        unNumber,
        packageType,
        estimatedQuantitySpilledKgOrLiters: Number(estimatedQuantity),
        leakState,
        fireActive,
      };

      const response = await authFetch(
        "/api/dangerous-goods/spill-response/dispatch-polrep",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        },
      );

      const res = await response.json();
      if (res.success && res.polrep) {
        setPolrepPacket(res.polrep);
        capturePersistenceMeta(res);
        setFeedback(
          "Mensaje oficial IMO POLREP transmitido al MRCC y registrado en el outbox con sello criptográfico.",
        );
      } else {
        throw new Error(res.error || "Fallo al despachar POLREP.");
      }
    } catch (err) {
      setFeedback(
        `Error en transmisión POLREP: ${err instanceof Error ? err.message : String(err)}`,
      );
    } finally {
      setIsLoading(false);
    }
  };

  const handleReset = () => {
    setTriageResult(null);
    setPolrepPacket(null);
    setFeedback(null);
  };

  return (
    <div className="space-y-6">
      <EngineContextBar
        engineLabel="ADR 0066 Marine Spill POLREP"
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

      {/* Top Banner */}
      <div className="bg-slate-900 border border-slate-800 rounded-xl p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <Radio className="w-5 h-5 text-red-500 animate-pulse" />
            <h2 className="text-lg font-bold text-slate-100">
              Respuesta a Vertidos de Contaminantes del Mar (MARPOL Anexo III /
              IMDG)
            </h2>
            <span className="text-xs bg-red-950 text-red-300 border border-red-800/60 px-2 py-0.5 rounded font-mono">
              IMO EmS Guide / POLREP Protocol I
            </span>
          </div>
          <p className="text-xs text-slate-400 mt-1 max-w-3xl">
            Protocolo de respuesta autónoma a fugas, roturas o caída al mar de
            mercancías peligrosas. Resolución instantánea de fichas EmS (Fuego
            F-x, Derrame S-x), tablas médicas MFAG, detección de Zonas Marinas
            Especialmente Sensibles (PSSA) y emisión de despachos POLREP al
            MRCC.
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
            onClick={handleRunTriage}
            disabled={isLoading}
            className="px-4 py-2 text-xs font-semibold text-white bg-red-600 hover:bg-red-500 rounded-lg flex items-center gap-1.5 transition-all shadow-sm disabled:opacity-50"
          >
            <Play className="w-4 h-4 fill-current" />
            <span>{isLoading ? "Triando..." : "Triar Fuga / Emergencia"}</span>
          </button>
        </div>
      </div>

      {feedback && (
        <div
          className={`p-3 rounded-lg text-xs flex items-center gap-2 border ${
            feedback.includes("éxito") || feedback.includes("transmitido")
              ? "bg-emerald-950/40 text-emerald-300 border-emerald-800"
              : "bg-red-950/40 text-red-300 border-red-800"
          }`}
        >
          {feedback.includes("éxito") || feedback.includes("transmitido") ? (
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
          ) : (
            <AlertTriangle className="w-4 h-4 text-red-400 shrink-0" />
          )}
          <span>{feedback}</span>
        </div>
      )}

      {/* Grid: Incident Inputs & Tactical Output */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Incident Setup */}
        <div className="bg-slate-900 border border-slate-800 rounded-xl p-5 space-y-4">
          <div className="flex items-center gap-2 border-b border-slate-800 pb-3">
            <Crosshair className="w-4 h-4 text-red-400" />
            <h3 className="text-sm font-semibold text-slate-200">
              Parámetros del Incidente
            </h3>
          </div>

          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="text-[11px] text-slate-400 font-medium">
                  Buque
                </label>
                <input
                  type="text"
                  value={vesselName}
                  onChange={(e) => setVesselName(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-800 rounded p-2 text-xs text-slate-100 font-mono mt-1"
                />
              </div>
              <div>
                <label className="text-[11px] text-slate-400 font-medium">
                  IMO Buque
                </label>
                <input
                  type="text"
                  value={vesselImo}
                  onChange={(e) => setVesselImo(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-800 rounded p-2 text-xs text-slate-100 font-mono mt-1"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="text-[11px] text-slate-400 font-medium">
                  Contenedor Implicado
                </label>
                <input
                  type="text"
                  value={containerId}
                  onChange={(e) => setContainerId(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-800 rounded p-2 text-xs text-slate-100 font-mono mt-1"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="text-[11px] text-slate-400 font-medium">
                  Nº ONU (Sustancia)
                </label>
                <select
                  value={unNumber}
                  onChange={(e) => setUnNumber(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-800 rounded p-2 text-xs text-amber-400 font-mono font-bold mt-1"
                >
                  <option value="UN3082">
                    UN 3082 - Sustancia Peligrosa para Medio Ambiente (Clase 9)
                  </option>
                  <option value="UN1203">
                    UN 1203 - Gasolina / Combustible Motor (Clase 3, MP)
                  </option>
                  <option value="UN2761">
                    UN 2761 - Plaguicida Organoclorado Tóxico (Clase 6.1, Severe
                    MP)
                  </option>
                  <option value="UN1824">
                    UN 1824 - Hidróxido Sódico en Solución (Clase 8)
                  </option>
                </select>
              </div>

              <div>
                <label className="text-[11px] text-slate-400 font-medium">
                  Tipo de Envase / Embalaje
                </label>
                <input
                  type="text"
                  value={packageType}
                  onChange={(e) => setPackageType(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-800 rounded p-2 text-xs text-slate-100 font-mono mt-1"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="text-[11px] text-slate-400 font-medium">
                  Cantidad Estimada (kg/L)
                </label>
                <input
                  type="number"
                  value={estimatedQuantity}
                  onChange={(e) => setEstimatedQuantity(Number(e.target.value))}
                  className="w-full bg-slate-950 border border-slate-800 rounded p-2 text-xs text-slate-100 font-mono mt-1"
                />
              </div>
              <div>
                <label className="text-[11px] text-slate-400 font-medium">
                  Estado del Derrame / Fuga
                </label>
                <select
                  value={leakState}
                  onChange={(e) =>
                    setLeakState(
                      e.target.value as
                        | "CONTAINED_ON_DECK"
                        | "UNCONTAINED_OVERBOARD"
                        | "ACTIVE_VAPOR_LEAK"
                        | "CARGO_HOLD_SUBMERGED",
                    )
                  }
                  className="w-full bg-slate-950 border border-slate-800 rounded p-2 text-xs text-slate-200 font-mono mt-1"
                >
                  <option value="UNCONTAINED_OVERBOARD">
                    Derrame Incontrolado al Mar (Overboard)
                  </option>
                  <option value="CONTAINED_ON_DECK">
                    Contenido en Cubierta de Contenedores
                  </option>
                  <option value="ACTIVE_VAPOR_LEAK">
                    Fuga Activa de Vapores Tóxicos / Gases
                  </option>
                  <option value="CARGO_HOLD_SUBMERGED">
                    Fuga en Bodega Inundada
                  </option>
                </select>
              </div>
            </div>

            {/* Geographical Coordinates */}
            <div className="border-t border-slate-800 pt-3 space-y-2">
              <label className="text-[11px] text-slate-400 font-medium">
                Posición GPS del Buque & Condiciones Meteorológicas
              </label>
              <div className="grid grid-cols-3 gap-2">
                <div>
                  <span className="text-[10px] text-slate-500">
                    Latitud (&deg;N)
                  </span>
                  <input
                    type="number"
                    step="0.01"
                    value={latitude}
                    onChange={(e) => setLatitude(Number(e.target.value))}
                    className="w-full bg-slate-950 border border-slate-800 rounded p-1.5 text-xs text-slate-100 font-mono"
                  />
                </div>
                <div>
                  <span className="text-[10px] text-slate-500">
                    Longitud (&deg;E/W)
                  </span>
                  <input
                    type="number"
                    step="0.01"
                    value={longitude}
                    onChange={(e) => setLongitude(Number(e.target.value))}
                    className="w-full bg-slate-950 border border-slate-800 rounded p-1.5 text-xs text-slate-100 font-mono"
                  />
                </div>
                <div>
                  <span className="text-[10px] text-slate-500">
                    Viento (kts)
                  </span>
                  <input
                    type="number"
                    value={windSpeedKnots}
                    onChange={(e) => setWindSpeedKnots(Number(e.target.value))}
                    className="w-full bg-slate-950 border border-slate-800 rounded p-1.5 text-xs text-slate-100 font-mono"
                  />
                </div>
              </div>
            </div>

            <div className="flex items-center gap-2 pt-1">
              <input
                type="checkbox"
                id="fireActiveCheck"
                checked={fireActive}
                onChange={(e) => setFireActive(e.target.checked)}
                className="rounded border-slate-700 text-red-500 focus:ring-0"
              />
              <label
                htmlFor="fireActiveCheck"
                className="text-xs text-red-400 font-semibold flex items-center gap-1"
              >
                <Flame className="w-3.5 h-3.5" />
                <span>Incendio Activo en el Contenedor o Pila Adyacente</span>
              </label>
            </div>
          </div>
        </div>

        {/* Triage & Tactical Guidance */}
        <div className="lg:col-span-2 space-y-4">
          {triageResult ? (
            <>
              {/* Emergency KPI Cards */}
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                <div className="bg-slate-900 border border-slate-800 rounded-xl p-3">
                  <div className="text-[11px] text-slate-400">
                    Nivel de Gravedad
                  </div>
                  <div
                    className={`text-sm font-bold font-mono mt-1 ${
                      triageResult.spillSeverityLevel === "CATASTROPHIC"
                        ? "text-red-400 animate-pulse"
                        : triageResult.spillSeverityLevel ===
                            "CRITICAL_POLLUTION"
                          ? "text-amber-400"
                          : "text-emerald-400"
                    }`}
                  >
                    {triageResult.spillSeverityLevel}
                  </div>
                  <div className="text-[10px] text-slate-400 mt-0.5">
                    {triageResult.marinePollutantStatus}
                  </div>
                </div>

                <div className="bg-slate-900 border border-slate-800 rounded-xl p-3">
                  <div className="text-[11px] text-slate-400">
                    Fichas IMO EmS
                  </div>
                  <div className="text-xl font-bold font-mono text-amber-400 mt-1">
                    {triageResult.emsFireCode} / {triageResult.emsSpillCode}
                  </div>
                  <div className="text-[10px] text-slate-400 mt-0.5">
                    MFAG Tablas: {triageResult.mfagTables.join(", ")}
                  </div>
                </div>

                <div className="bg-slate-900 border border-slate-800 rounded-xl p-3">
                  <div className="text-[11px] text-slate-400">
                    Perímetro de Exclusión
                  </div>
                  <div className="text-xl font-bold font-mono text-cyan-400 mt-1">
                    {triageResult.recommendedExclusionRadiusMeters}{" "}
                    <span className="text-xs text-slate-400">m</span>
                  </div>
                  <div className="text-[10px] text-slate-400 mt-0.5">
                    Zona Barlovento segura
                  </div>
                </div>

                <div className="bg-slate-900 border border-slate-800 rounded-xl p-3">
                  <div className="text-[11px] text-slate-400">
                    Zona Protegida PSSA
                  </div>
                  <div
                    className={`text-sm font-bold font-mono mt-1 ${
                      triageResult.isInsidePssaZone
                        ? "text-red-400"
                        : "text-slate-400"
                    }`}
                  >
                    {triageResult.isInsidePssaZone
                      ? "INTERIOR PSSA"
                      : "AGUAS ABIERTAS"}
                  </div>
                  <div className="text-[10px] text-slate-400 mt-0.5 truncate">
                    {triageResult.affectedPssaZoneName || "Sin afección PSSA"}
                  </div>
                </div>
              </div>

              {/* Tactical Actions & POLREP Outbox */}
              <div className="bg-slate-900 border border-slate-800 rounded-xl p-4 space-y-3">
                <div className="flex items-center justify-between border-b border-slate-800 pb-2">
                  <div className="flex items-center gap-2">
                    <Volume2 className="w-4 h-4 text-amber-400" />
                    <span className="text-xs font-semibold text-slate-300">
                      Instrucciones Tácticas de Intervención Inmediata
                    </span>
                  </div>
                  {triageResult.isPolrepDispatchRequired && (
                    <button
                      onClick={handleDispatchPolrep}
                      disabled={isLoading}
                      className="px-3 py-1 bg-red-600 hover:bg-red-500 text-white rounded text-xs font-bold flex items-center gap-1.5 transition-all shadow-sm"
                    >
                      <FileCheck2 className="w-3.5 h-3.5" />
                      <span>Emitir Despacho IMO POLREP</span>
                    </button>
                  )}
                </div>

                <div className="space-y-1.5">
                  {triageResult.immediateActionChecklist.map((item, idx) => (
                    <div
                      key={idx}
                      className="text-xs text-slate-300 bg-slate-950 p-2.5 rounded border border-slate-800/80 font-mono leading-relaxed flex items-start gap-2"
                    >
                      <CheckCircle2 className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                      <span>{item}</span>
                    </div>
                  ))}
                </div>

                <div className="mt-3 p-3 bg-slate-950 rounded border border-slate-800 text-xs text-slate-300 font-mono">
                  <span className="text-amber-400 font-bold block mb-1">
                    Guía de Primeros Auxilios Médicos (MFAG):
                  </span>
                  {triageResult.medicalFirstAidInstructions}
                </div>

                {polrepPacket && (
                  <div className="mt-3 p-3 bg-red-950/40 border border-red-800 rounded-lg space-y-2">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <Radio className="w-4 h-4 text-red-400 animate-pulse" />
                        <span className="text-xs font-bold text-red-200 font-mono">
                          {polrepPacket.polrepNumber}
                        </span>
                      </div>
                      <span className="text-[10px] font-mono bg-red-900 text-red-300 px-2 py-0.5 rounded">
                        DISPATCHED TO MRCC
                      </span>
                    </div>
                    <div className="grid grid-cols-2 text-[11px] text-slate-300 gap-1 font-mono">
                      <div>Destinatario: {polrepPacket.transmissionTarget}</div>
                      <div>Posición: {polrepPacket.incidentLocationGeo}</div>
                      <div>Sustancia: {polrepPacket.substanceHeader}</div>
                      <div>
                        Sello Criptográfico:{" "}
                        {polrepPacket.cryptographicSealSha256}
                      </div>
                    </div>
                  </div>
                )}
              </div>
            </>
          ) : (
            <div className="bg-slate-900 border border-slate-800 rounded-xl p-8 text-center text-slate-400 text-xs flex flex-col items-center justify-center min-h-[320px]">
              <Radio className="w-10 h-10 text-slate-700 mb-3" />
              <p className="font-medium text-slate-300">
                Sin Incidente de Vertido en Curso
              </p>
              <p className="text-slate-500 mt-1 max-w-sm">
                Pulse &apos;Triar Fuga / Emergencia&apos; para ejecutar el motor
                de cálculo de respuesta a derrames de contaminantes del mar
                MARPOL Anexo III.
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
