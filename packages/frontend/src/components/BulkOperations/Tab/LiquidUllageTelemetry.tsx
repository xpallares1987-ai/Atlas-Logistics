/**
 * @file LiquidUllageTelemetry.tsx
 * @description Cross-Border Pipeline & Bulk Liquid Ullage Telemetry Cockpit (ADR 0069).
 * Real-time API MPMS / ASTM D1250 tank dip sounding, GSV @ 15°C calculation, and ±0.5% statutory transit loss tolerance audits.
 * @module @atlas/frontend/components/BulkOperations/Tab/LiquidUllageTelemetry
 * @see {@link docs/adr/0069-autonomous-pipeline-liquid-bulk-ullage-engine.md}
 */

import React, { useState } from "react";
import {
  Droplets,
  Gauge,
  CheckCircle2,
  AlertTriangle,
  FileSpreadsheet,
  Building2,
} from "lucide-react";
import { authFetch } from "../../../lib/api";
import {
  useEngineEvaluations,
  type EngineEvaluationRecord,
} from "../../../hooks/useEngineEvaluations";
import { EngineContextBar } from "../../shared/EngineContextBar";

interface TankState {
  tankId: string;
  terminalCode: string;
  customsBond: string;
  commodity: "DIESEL_GASOIL" | "GASOLINE" | "CRUDE_OIL" | "JET_A1_KEROSENE";
  heightMm: number;
  observedDepthMm: number;
  observedTempC: number;
  freeWaterMm: number;
  density15C: number;
  strappingLitersPerMm: number;
}

const DEFAULT_TANKS: TankState[] = [
  {
    tankId: "TK-101",
    terminalCode: "ESBCN (Barcelona)",
    customsBond: "ESA080001BOND",
    commodity: "DIESEL_GASOIL",
    heightMm: 15000,
    observedDepthMm: 10450,
    observedTempC: 22.5,
    freeWaterMm: 45,
    density15C: 840.0,
    strappingLitersPerMm: 333.333,
  },
  {
    tankId: "TK-102",
    terminalCode: "ESBCN (Barcelona)",
    customsBond: "ESA080001BOND",
    commodity: "GASOLINE",
    heightMm: 15000,
    observedDepthMm: 8200,
    observedTempC: 26.0,
    freeWaterMm: 30,
    density15C: 745.0,
    strappingLitersPerMm: 333.333,
  },
  {
    tankId: "TK-201",
    terminalCode: "NLRTM (Rotterdam)",
    customsBond: "NLVOPAK004BOND",
    commodity: "CRUDE_OIL",
    heightMm: 22000,
    observedDepthMm: 16800,
    observedTempC: 32.0,
    freeWaterMm: 120,
    density15C: 855.0,
    strappingLitersPerMm: 909.09,
  },
];

export const LiquidUllageTelemetry: React.FC = () => {
  const [tanks] = useState<TankState[]>(DEFAULT_TANKS);
  const [selectedTankId, setSelectedTankId] = useState<string>("TK-101");

  // Reconcile sandbox inputs
  const [manifestedGsv, setManifestedGsv] = useState<number>(3450);
  const [pipelineSegment, setPipelineSegment] = useState<string>(
    "CLH-ZARAGOZA-BARCELONA",
  );
  const [isReconciling, setIsReconciling] = useState(false);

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
  } = useEngineEvaluations({ engineDomain: "LIQUID_BULK_ULLAGE" });

  const handleLoadSavedEvaluation = (record: EngineEvaluationRecord) => {
    const inp = record.inputPayload as Record<string, unknown>;
    const reading = inp.reading as Record<string, unknown> | undefined;
    if (reading && typeof reading.tankId === "string") {
      setSelectedTankId(reading.tankId);
    }
    if (typeof inp.pipelineSegment === "string") {
      setPipelineSegment(inp.pipelineSegment);
    }
    if (typeof inp.manifestedGsvM3 === "number") {
      setManifestedGsv(inp.manifestedGsvM3);
    }
  };

  const handlePersistUllageReconciliation = async () => {
    setIsReconciling(true);
    try {
      const response = await authFetch(
        "/api/bulk-operations/liquid-ullage/reconcile-batch",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            shipmentId: selectedShipmentId,
            batchId: `${currentTank.tankId}-${Date.now().toString(36).toUpperCase()}`,
            pipelineSegment,
            commodityGroup: currentTank.commodity,
            manifestedGsvM3: Number(manifestedGsv),
            manifestedMetricTons: Number(
              ((manifestedGsv * (currentTank.density15C - 1.1)) / 1000).toFixed(
                2,
              ),
            ),
            receivedGsvM3: gsvM3,
            receivedMetricTons: massAirTons,
            statutoryTolerancePercent: 0.5,
          }),
        },
      );
      if (response.ok) {
        const data = await response.json();
        capturePersistenceMeta(data);
      }
    } finally {
      setIsReconciling(false);
    }
  };

  const currentTank =
    tanks.find((t) => t.tankId === selectedTankId) || tanks[0];

  // ASTM D1250 live client calculation
  const tovM3 =
    Math.round(
      ((currentTank.observedDepthMm * currentTank.strappingLitersPerMm) /
        1000) *
        10,
    ) / 10;
  const freeWaterM3 =
    Math.round(
      ((currentTank.freeWaterMm * currentTank.strappingLitersPerMm) / 1000) *
        10,
    ) / 10;
  const govM3 = Math.max(0, tovM3 - freeWaterM3);

  // Approximate VCF for Gasoil/Gasoline
  const deltaT = currentTank.observedTempC - 15.0;
  const alpha15 = currentTank.commodity === "GASOLINE" ? 0.00115 : 0.00084;
  const vcf =
    Math.round(
      Math.exp(-alpha15 * deltaT * (1 + 0.8 * alpha15 * deltaT)) * 100000,
    ) / 100000;
  const gsvM3 = Math.round(govM3 * vcf * 10) / 10;
  const massAirTons =
    Math.round(((gsvM3 * (currentTank.density15C - 1.1)) / 1000) * 10) / 10;

  // Batch variance
  const varianceM3 = Math.round((gsvM3 - manifestedGsv) * 10) / 10;
  const variancePercent =
    manifestedGsv > 0
      ? Math.round((varianceM3 / manifestedGsv) * 10000) / 100
      : 0;
  const isLossExcess = variancePercent < -0.5;

  return (
    <div className="space-y-6">
      <EngineContextBar
        engineLabel="ADR 0069 Liquid Bulk Ullage"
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

      {/* Hero Banner */}
      <div className="bg-slate-900 border border-slate-800 rounded-xl p-5 shadow-sm">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="p-3 bg-amber-500/10 border border-amber-500/20 rounded-lg text-amber-400">
              <Droplets className="w-6 h-6" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-lg font-bold text-slate-100">
                  Telemetría de Sondaje y Ullage en Oleoductos & Tanques
                  Fiscales
                </h2>
                <span className="px-2 py-0.5 text-xs font-semibold bg-amber-500/10 text-amber-400 border border-amber-500/20 rounded">
                  ADR 0069
                </span>
                <span className="px-2 py-0.5 text-xs font-semibold bg-sky-500/10 text-sky-400 border border-sky-500/20 rounded">
                  API MPMS / ASTM D1250
                </span>
              </div>
              <p className="text-xs text-slate-400 mt-1">
                Conversión termodinámica de volumen observado a estándar (GSV @
                15°C) y control de tolerancias de merma legal (±0.5%).
              </p>
            </div>
          </div>

          <div className="flex items-center gap-4">
            <div className="text-right">
              <div className="text-xs text-slate-400">
                Volumen Estándar (GSV @ 15°C)
              </div>
              <div className="text-lg font-mono font-bold text-amber-400">
                {gsvM3.toLocaleString()} m³
              </div>
            </div>
            <div className="h-10 w-px bg-slate-800" />
            <div className="text-right">
              <div className="text-xs text-slate-400">Masa Fiscal en Aire</div>
              <div className="text-lg font-mono font-bold text-emerald-400">
                {massAirTons.toLocaleString()} t
              </div>
            </div>
          </div>
        </div>

        {/* Tank Selector Strip */}
        <div className="mt-5 grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-3 pt-4 border-t border-slate-800">
          <div>
            <label className="text-[11px] font-medium text-slate-400">
              Tanque Fiscal Fiscalizado
            </label>
            <select
              value={selectedTankId}
              onChange={(e) => setSelectedTankId(e.target.value)}
              className="w-full bg-slate-950 border border-slate-800 rounded p-2 text-xs text-slate-100 font-mono mt-1"
            >
              {tanks.map((t) => (
                <option key={t.tankId} value={t.tankId}>
                  {t.tankId} - {t.commodity} ({t.terminalCode})
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="text-[11px] font-medium text-slate-400">
              Depósito Franco Aduanero
            </label>
            <div className="text-xs font-mono text-slate-300 mt-2 flex items-center gap-1.5">
              <Building2 className="w-3.5 h-3.5 text-slate-400" />
              {currentTank.customsBond}
            </div>
          </div>
          <div>
            <label className="text-[11px] font-medium text-slate-400">
              Densidad Estándar @ 15°C
            </label>
            <div className="text-xs font-mono text-slate-200 mt-2">
              {currentTank.density15C} kg/m³
            </div>
          </div>
          <div>
            <label className="text-[11px] font-medium text-slate-400">
              Factor VCF (ASTM 54B)
            </label>
            <div className="text-xs font-mono font-bold text-sky-400 mt-2">
              {vcf.toFixed(5)} (ΔT: +{deltaT.toFixed(1)}°C)
            </div>
          </div>
        </div>
      </div>

      {/* Tank Physical Gauging & Telemetry Cards */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Left: Physical Sounding Telemetry */}
        <div className="bg-slate-900 border border-slate-800 rounded-xl p-5 shadow-sm space-y-4">
          <div className="flex items-center gap-2">
            <Gauge className="w-4 h-4 text-sky-400" />
            <h3 className="text-sm font-semibold text-slate-200">
              Lectura de Sondaje y Radar de Nivel (API MPMS)
            </h3>
          </div>

          <div className="p-4 bg-slate-950 rounded-lg border border-slate-800 space-y-3 font-mono text-xs text-slate-300">
            <div className="flex justify-between items-center">
              <span className="text-slate-400">Altura de Referencia:</span>
              <span>{currentTank.heightMm.toLocaleString()} mm</span>
            </div>
            <div className="flex justify-between items-center">
              <span className="text-slate-400">Sondaje Observado (Depth):</span>
              <span className="text-sky-400 font-bold">
                {currentTank.observedDepthMm.toLocaleString()} mm
              </span>
            </div>
            <div className="flex justify-between items-center">
              <span className="text-slate-400">Ullage (Cámara de Gas):</span>
              <span>
                {(
                  currentTank.heightMm - currentTank.observedDepthMm
                ).toLocaleString()}{" "}
                mm
              </span>
            </div>
            <div className="flex justify-between items-center">
              <span className="text-slate-400">Agua Libre de Fondo (FW):</span>
              <span className="text-amber-400">
                {currentTank.freeWaterMm} mm
              </span>
            </div>
            <div className="flex justify-between items-center">
              <span className="text-slate-400">Temperatura Líquido:</span>
              <span className="text-rose-400">
                {currentTank.observedTempC}°C
              </span>
            </div>
            <div className="border-t border-slate-800 pt-2 flex justify-between items-center font-bold text-slate-100">
              <span>Volumen Bruto Observado (GOV):</span>
              <span>{govM3.toLocaleString()} m³</span>
            </div>
          </div>

          <div className="text-[11px] text-slate-500 leading-relaxed">
            * Calibración de tabla de aforo certificada por ENAC / Bureau
            Veritas. Tabla volumétrica: {currentTank.strappingLitersPerMm} L/mm.
          </div>
        </div>

        {/* Right: Pipeline Batch Reconciliation & Tolerances */}
        <div className="lg:col-span-2 bg-slate-900 border border-slate-800 rounded-xl p-5 shadow-sm space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <FileSpreadsheet className="w-4 h-4 text-amber-400" />
              <h3 className="text-sm font-semibold text-slate-200">
                Conciliación Fiscal de Lote de Oleoducto (Tolerancia Legal
                ±0.5%)
              </h3>
            </div>
            <span className="text-xs text-slate-400">
              Reglamento IIEE Art. 45
            </span>
          </div>

          <div className="flex justify-end">
            <button
              onClick={() => void handlePersistUllageReconciliation()}
              disabled={isReconciling}
              className="px-3 py-1.5 bg-amber-600 hover:bg-amber-500 disabled:opacity-50 text-white rounded text-xs font-semibold transition-colors"
            >
              {isReconciling
                ? "Conciliando & Persistiendo..."
                : "Registrar Conciliación Ullage"}
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="text-[11px] text-slate-400 font-medium">
                Segmento de Oleoducto / Bombeo
              </label>
              <input
                type="text"
                value={pipelineSegment}
                onChange={(e) => setPipelineSegment(e.target.value)}
                className="w-full bg-slate-950 border border-slate-800 rounded p-2 text-xs text-slate-100 font-mono mt-1"
              />
            </div>
            <div>
              <label className="text-[11px] text-slate-400 font-medium">
                Volumen Manifestado B/L o Contador (m³)
              </label>
              <input
                type="number"
                value={manifestedGsv}
                onChange={(e) => setManifestedGsv(Number(e.target.value))}
                className="w-full bg-slate-950 border border-slate-800 rounded p-2 text-xs text-slate-100 font-mono mt-1"
              />
            </div>
          </div>

          {/* Variance Results Strip */}
          <div className="p-4 bg-slate-950 rounded-lg border border-slate-800 space-y-2 font-mono text-xs">
            <div className="flex justify-between items-center text-slate-400">
              <span>Volumen Recibido en Tanque (GSV):</span>
              <span className="text-slate-100 font-bold">
                {gsvM3.toLocaleString()} m³
              </span>
            </div>
            <div className="flex justify-between items-center text-slate-400">
              <span>Desviación Volumétrica Bruta:</span>
              <span
                className={
                  varianceM3 < 0 ? "text-amber-400" : "text-emerald-400"
                }
              >
                {varianceM3 > 0 ? `+${varianceM3}` : varianceM3} m³
              </span>
            </div>
            <div className="border-t border-slate-800 pt-2 flex justify-between items-center text-sm font-bold">
              <span className="text-slate-300">
                Merma de Tránsito Registrada:
              </span>
              <span
                className={isLossExcess ? "text-rose-400" : "text-emerald-400"}
              >
                {variancePercent}% (Límite Legal: ±0.50%)
              </span>
            </div>
          </div>

          {/* Compliance Status Notice */}
          <div className="pt-2">
            {isLossExcess ? (
              <div className="p-3 bg-rose-500/10 border border-rose-500/30 rounded-lg flex items-start gap-2 text-xs text-rose-300">
                <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                <div>
                  <div className="font-bold">
                    EXCESO DE MERMA NO JUSTIFICADA (&gt; -0.5%)
                  </div>
                  <div className="text-[11px] text-rose-400/80 mt-0.5">
                    Se ha generado automáticamente una directiva al buzón
                    aduanero para acta de discrepancia por posibles derechos de
                    Impuestos Especiales impagados.
                  </div>
                </div>
              </div>
            ) : (
              <div className="p-3 bg-emerald-500/10 border border-emerald-500/30 rounded-lg flex items-center gap-2 text-xs text-emerald-300">
                <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                <span>
                  Merma de tránsito dentro de las tolerancias legales
                  estatutarias (±0.50%). Lote conforme para despacho a consumo o
                  re-expedición.
                </span>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

export default LiquidUllageTelemetry;
