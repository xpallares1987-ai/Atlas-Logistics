/**
 * @file FeederStowageLashing.tsx
 * @description Interactive Feeder Vessel Container Stowage & Stack Lashing Force Calculator.
 * Implements IMO Code of Safe Practice for Cargo Stowage and Securing (CSS Code Annex 13) and DNV rules.
 * Calculates corner casting compression (840 kN), transverse racking (150 kN), rod tension (230 kN), and tipping.
 * @module @atlas/frontend/components/ContainerPlanner/Tab
 * @see {@link docs/adr/0065-autonomous-feeder-vessel-container-stowage-and-lashing-engine.md}
 */

import { useState } from "react";
import {
  Ship,
  Anchor,
  Layers,
  CheckCircle2,
  AlertTriangle,
  Play,
  RotateCcw,
} from "lucide-react";
import { authFetch } from "../../../lib/api";
import {
  useEngineEvaluations,
  type EngineEvaluationRecord,
} from "../../../hooks/useEngineEvaluations";
import { EngineContextBar } from "../../shared/EngineContextBar";

interface FeederStackAuditView {
  bayRowId: string;
  totalStackWeightTons: number;
  stackHeightTiers: number;
  calculatedRollPeriodSeconds: number;
  transverseAccelerationG: number;
  verticalAccelerationG: number;
  bottomCornerCompressionKn: number;
  compressionSafetyFactor: number;
  isCompressionCompliant: boolean;
  bottomRackingForceKn: number;
  rackingSafetyFactor: number;
  isRackingCompliant: boolean;
  maxLashingRodTensionKn: number;
  lashingSafetyFactor: number;
  isLashingCompliant: boolean;
  tippingUpliftMomentKnm: number;
  tippingDetected: boolean;
  inverseWeightDistributionDetected: boolean;
  isOverallStackApproved: boolean;
  statusNarrative: string;
}

export default function FeederStowageLashing() {
  const [selectedVesselId, setSelectedVesselId] = useState("FEEDER-1000");
  const [bayRowId, setBayRowId] = useState("BAY_03_ROW_02");
  const [lashingPattern, setLashingPattern] = useState(
    "EXTERNAL_CROSS_LASHING",
  );
  const [longitudinalPositionXOverL, setLongitudinalPositionXOverL] =
    useState(0.45); // Midship

  // 4-tier stack container weights (VGM in tons)
  const [tier1Weight, setTier1Weight] = useState(28.0); // Bottom tier 82
  const [tier2Weight, setTier2Weight] = useState(22.0); // Tier 84
  const [tier3Weight, setTier3Weight] = useState(16.0); // Tier 86
  const [tier4Weight, setTier4Weight] = useState(12.0); // Top tier 88

  const [isLoading, setIsLoading] = useState(false);
  const [auditResult, setAuditResult] = useState<FeederStackAuditView | null>(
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
  } = useEngineEvaluations({ engineDomain: "FEEDER_STOWAGE" });

  const handleLoadSavedEvaluation = (record: EngineEvaluationRecord) => {
    const inp = record.inputPayload as Record<string, unknown>;
    const dynamics = inp.dynamics as Record<string, unknown> | undefined;
    const stack = inp.stack as Record<string, unknown> | undefined;
    if (dynamics && typeof dynamics.vesselId === "string") {
      setSelectedVesselId(dynamics.vesselId);
    }
    if (stack && typeof stack.bayRowId === "string") {
      setBayRowId(stack.bayRowId);
    }
    const res = record.resultPayload as unknown as FeederStackAuditView;
    if (res && typeof res.bayRowId === "string") {
      setAuditResult(res);
    }
  };

  const handleRunAudit = async (forceOverload = false) => {
    setIsLoading(true);
    setFeedback(null);

    const dynamics = {
      vesselId: selectedVesselId,
      vesselName:
        selectedVesselId === "FEEDER-1000"
          ? "Atlas Atlantic Feeder (1,000 TEU)"
          : "Atlas Med Feeder (1,800 TEU)",
      lengthBetweenPerpendicularsMeters:
        selectedVesselId === "FEEDER-1000" ? 140.0 : 172.0,
      beamMeters: selectedVesselId === "FEEDER-1000" ? 23.5 : 28.0,
      serviceSpeedKnots: 16.0,
      metacentricHeightGmMeters:
        selectedVesselId === "FEEDER-1000" ? 1.85 : 2.1,
    };

    const containers = [
      {
        tierNumber: 82,
        containerIsoCode: "40HC",
        grossWeightTons: forceOverload ? 12.0 : Number(tier1Weight),
      },
      {
        tierNumber: 84,
        containerIsoCode: "40HC",
        grossWeightTons: Number(tier2Weight),
      },
      {
        tierNumber: 86,
        containerIsoCode: "40HC",
        grossWeightTons: Number(tier3Weight),
      },
      {
        tierNumber: 88,
        containerIsoCode: "40HC",
        grossWeightTons: forceOverload ? 34.0 : Number(tier4Weight),
      }, // Inverse/overload
    ];

    try {
      const payload = {
        shipmentId: selectedShipmentId,
        dynamics,
        stack: {
          bayRowId,
          longitudinalPositionXOverL: Number(longitudinalPositionXOverL),
          transversePositionYOverB: 0.5,
          lashingPattern,
          containers,
        },
      };

      const response = await authFetch(
        "/api/maritime/feeder-stowage/audit-stack",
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
        setAuditResult(res.data);
        capturePersistenceMeta(res);
        setFeedback(
          "Cálculo de trincaje y esfuerzos de estiba completado con éxito (IMO CSS Code).",
        );
      } else {
        throw new Error(res.error || "Fallo en la auditoría de estiba.");
      }
    } catch (err) {
      setFeedback(
        `Error en cálculo: ${err instanceof Error ? err.message : String(err)}`,
      );
    } finally {
      setIsLoading(false);
    }
  };

  const handleReset = () => {
    setAuditResult(null);
    setFeedback(null);
  };

  return (
    <div className="space-y-6">
      <EngineContextBar
        engineLabel="ADR 0065 Feeder Stowage & Lashing"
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
            <Anchor className="w-5 h-5 text-indigo-400" />
            <h2 className="text-lg font-bold text-slate-100">
              Cálculo de Trincaje & Estiba en Buques Feeder (IMO CSS Code / DNV)
            </h2>
            <span className="text-xs bg-indigo-950 text-indigo-300 border border-indigo-800/60 px-2 py-0.5 rounded font-mono">
              Annex 13 / ISO 1496-1
            </span>
          </div>
          <p className="text-xs text-slate-400 mt-1 max-w-3xl">
            Cálculo dinámico de aceleraciones transversales ($a_y$) en función
            del GM del buque feeder. Verificación de compresión en cantoneras
            inferiores (&le; 840 kN), esfuerzo de cizallamiento en testeros
            (&le; 150 kN), tensión en barras de trincaje (&le; 230 kN) y momento
            de vuelco.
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
            onClick={() => handleRunAudit(false)}
            disabled={isLoading}
            className="px-4 py-2 text-xs font-semibold text-slate-950 bg-indigo-400 hover:bg-indigo-300 rounded-lg flex items-center gap-1.5 transition-all shadow-sm disabled:opacity-50"
          >
            <Play className="w-4 h-4 fill-current" />
            <span>
              {isLoading ? "Calculando..." : "Calcular Trincaje Conforme"}
            </span>
          </button>
          <button
            onClick={() => handleRunAudit(true)}
            disabled={isLoading}
            className="px-3 py-2 text-xs font-semibold text-amber-300 bg-amber-950 hover:bg-amber-900 border border-amber-800 rounded-lg flex items-center gap-1.5 transition-all disabled:opacity-50"
          >
            <AlertTriangle className="w-3.5 h-3.5" />
            <span>Simular Inversión Pesos</span>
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

      {/* Grid: Setup & Visual Stack Results */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Setup Parameters */}
        <div className="bg-slate-900 border border-slate-800 rounded-xl p-5 space-y-4">
          <div className="flex items-center gap-2 border-b border-slate-800 pb-3">
            <Ship className="w-4 h-4 text-indigo-400" />
            <h3 className="text-sm font-semibold text-slate-200">
              Parámetros del Buque & Pila
            </h3>
          </div>

          <div className="space-y-3">
            <div>
              <label className="text-[11px] text-slate-400 font-medium">
                Buque Feeder / Clase
              </label>
              <select
                value={selectedVesselId}
                onChange={(e) => setSelectedVesselId(e.target.value)}
                className="w-full bg-slate-950 border border-slate-800 rounded p-2 text-xs text-indigo-300 font-mono mt-1"
              >
                <option value="FEEDER-1000">
                  Atlas Atlantic Feeder (1,000 TEU, GM 1.85m)
                </option>
                <option value="FEEDER-1800">
                  Atlas Med Feeder (1,800 TEU, GM 2.10m)
                </option>
              </select>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="text-[11px] text-slate-400 font-medium">
                  Coordenada Bahía / Fila
                </label>
                <input
                  type="text"
                  value={bayRowId}
                  onChange={(e) => setBayRowId(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-800 rounded p-2 text-xs text-slate-100 font-mono mt-1"
                />
              </div>
              <div>
                <label className="text-[11px] text-slate-400 font-medium">
                  Posición Long. (x/L)
                </label>
                <select
                  value={longitudinalPositionXOverL}
                  onChange={(e) =>
                    setLongitudinalPositionXOverL(Number(e.target.value))
                  }
                  className="w-full bg-slate-950 border border-slate-800 rounded p-2 text-xs text-slate-100 font-mono mt-1"
                >
                  <option value={0.45}>Centro (Midship x/L 0.45)</option>
                  <option value={0.85}>
                    Proa (Bow x/L 0.85 - Alto cabeceo)
                  </option>
                  <option value={0.15}>Popa (Stern x/L 0.15)</option>
                </select>
              </div>
            </div>

            <div>
              <label className="text-[11px] text-slate-400 font-medium">
                Patrón de Trincaje en Cubierta
              </label>
              <select
                value={lashingPattern}
                onChange={(e) => setLashingPattern(e.target.value)}
                className="w-full bg-slate-950 border border-slate-800 rounded p-2 text-xs text-cyan-400 font-mono mt-1"
              >
                <option value="EXTERNAL_CROSS_LASHING">
                  Barras Cruzadas Externas (Hasta Nivel 86)
                </option>
                <option value="INTERNAL_CROSS_LASHING">
                  Barras Cruzadas Internas (Nivel 84)
                </option>
                <option value="HIGH_BRIDGE_LASHING">
                  Puente Alto de Trincaje (High Bridge)
                </option>
                <option value="UNLASHED">
                  Sin Trincaje (Unlashed - Solo &le; 2 niveles)
                </option>
              </select>
            </div>

            {/* Container Weights (Stack Tiers) */}
            <div className="border-t border-slate-800 pt-3 space-y-2">
              <label className="text-[11px] text-slate-400 font-medium">
                Pesos Verificados VGM por Nivel (t)
              </label>
              <div className="grid grid-cols-2 gap-2 text-xs">
                <div>
                  <span className="text-[10px] text-slate-500">
                    Nivel 88 (Superior)
                  </span>
                  <input
                    type="number"
                    value={tier4Weight}
                    onChange={(e) => setTier4Weight(Number(e.target.value))}
                    className="w-full bg-slate-950 border border-slate-800 rounded p-1.5 text-xs text-slate-100 font-mono"
                  />
                </div>
                <div>
                  <span className="text-[10px] text-slate-500">Nivel 86</span>
                  <input
                    type="number"
                    value={tier3Weight}
                    onChange={(e) => setTier3Weight(Number(e.target.value))}
                    className="w-full bg-slate-950 border border-slate-800 rounded p-1.5 text-xs text-slate-100 font-mono"
                  />
                </div>
                <div>
                  <span className="text-[10px] text-slate-500">Nivel 84</span>
                  <input
                    type="number"
                    value={tier2Weight}
                    onChange={(e) => setTier2Weight(Number(e.target.value))}
                    className="w-full bg-slate-950 border border-slate-800 rounded p-1.5 text-xs text-slate-100 font-mono"
                  />
                </div>
                <div>
                  <span className="text-[10px] text-slate-500">
                    Nivel 82 (Inferior / Deck)
                  </span>
                  <input
                    type="number"
                    value={tier1Weight}
                    onChange={(e) => setTier1Weight(Number(e.target.value))}
                    className="w-full bg-slate-950 border border-slate-800 rounded p-1.5 text-xs text-slate-100 font-mono"
                  />
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Audit Results & Structural Forces */}
        <div className="lg:col-span-2 space-y-4">
          {auditResult ? (
            <>
              {/* KPI Strip */}
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                <div className="bg-slate-900 border border-slate-800 rounded-xl p-3">
                  <div className="text-[11px] text-slate-400">
                    Compresión Cantonera
                  </div>
                  <div className="text-xl font-bold font-mono text-cyan-400 mt-1">
                    {auditResult.bottomCornerCompressionKn}{" "}
                    <span className="text-xs text-slate-400">kN</span>
                  </div>
                  <div className="text-[10px] text-emerald-400 mt-0.5">
                    FS: {auditResult.compressionSafetyFactor} (&ge; 1.35)
                  </div>
                </div>

                <div className="bg-slate-900 border border-slate-800 rounded-xl p-3">
                  <div className="text-[11px] text-slate-400">
                    Cizallamiento (Racking)
                  </div>
                  <div className="text-xl font-bold font-mono text-indigo-300 mt-1">
                    {auditResult.bottomRackingForceKn}{" "}
                    <span className="text-xs text-slate-400">kN</span>
                  </div>
                  <div className="text-[10px] text-slate-400 mt-0.5">
                    FS: {auditResult.rackingSafetyFactor} (&le; 150 kN)
                  </div>
                </div>

                <div className="bg-slate-900 border border-slate-800 rounded-xl p-3">
                  <div className="text-[11px] text-slate-400">
                    Tensión Barra Trincaje
                  </div>
                  <div className="text-xl font-bold font-mono text-purple-300 mt-1">
                    {auditResult.maxLashingRodTensionKn}{" "}
                    <span className="text-xs text-slate-400">kN</span>
                  </div>
                  <div className="text-[10px] text-slate-400 mt-0.5">
                    SWL: 230 kN
                  </div>
                </div>

                <div className="bg-slate-900 border border-slate-800 rounded-xl p-3">
                  <div className="text-[11px] text-slate-400">
                    Aceleración Transversal
                  </div>
                  <div className="text-xl font-bold font-mono text-emerald-400 mt-1">
                    {auditResult.transverseAccelerationG}{" "}
                    <span className="text-xs text-slate-400">g</span>
                  </div>
                  <div className="text-[10px] text-slate-500 mt-0.5">
                    Tr: {auditResult.calculatedRollPeriodSeconds} s
                  </div>
                </div>
              </div>

              {/* Status and Narrative */}
              <div className="bg-slate-900 border border-slate-800 rounded-xl p-4 space-y-3">
                <div className="flex items-center justify-between border-b border-slate-800 pb-2">
                  <span className="text-xs font-semibold text-slate-300">
                    Dictamen de Seguridad de Estiba & Trincaje (IMO CSS Code)
                  </span>
                  <span
                    className={`text-xs px-2 py-0.5 rounded font-mono font-bold ${
                      auditResult.isOverallStackApproved
                        ? "bg-emerald-950 text-emerald-300 border border-emerald-800"
                        : "bg-red-950 text-red-300 border border-red-800"
                    }`}
                  >
                    {auditResult.isOverallStackApproved
                      ? "PILA APROBADA"
                      : "RIESGO DE COLAPSO"}
                  </span>
                </div>

                <p className="text-xs text-slate-300 leading-relaxed font-mono">
                  {auditResult.statusNarrative}
                </p>

                {auditResult.inverseWeightDistributionDetected && (
                  <div className="p-3 bg-amber-950/40 border border-amber-800 rounded-lg text-xs text-amber-300 flex items-center gap-2">
                    <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
                    <span>
                      Alerta de Estiba Inversa: Contenedor pesado posicionado
                      por encima de contenedores más ligeros. Riegue de fallo
                      por volcamiento dinámico.
                    </span>
                  </div>
                )}
              </div>
            </>
          ) : (
            <div className="bg-slate-900 border border-slate-800 rounded-xl p-8 text-center text-slate-400 text-xs flex flex-col items-center justify-center min-h-[320px]">
              <Layers className="w-10 h-10 text-slate-700 mb-3" />
              <p className="font-medium text-slate-300">
                Sin Simulación de Trincaje Activa
              </p>
              <p className="text-slate-500 mt-1 max-w-sm">
                Pulse &apos;Calcular Trincaje Conforme&apos; para ejecutar el
                motor de cálculo de esfuerzos dinámicos según el Código CSS de
                la OMI.
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
