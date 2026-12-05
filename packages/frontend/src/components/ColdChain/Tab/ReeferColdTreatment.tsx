/**
 * @file ReeferColdTreatment.tsx
 * @description Cold Treatment (CT / USDA APHIS) Compliance Cockpit for Reefer Containers.
 * Multi-probe pulp temperature monitoring (USDA 1-4), calibration drift auditing,
 * continuous treatment clock progression, and phytosanitary certificate export.
 * @module @atlas/frontend/components/ColdChain/Tab
 * @see {@link docs/adr/0063-autonomous-reefer-container-telemetry-and-cold-treatment-engine.md}
 */

import { useState } from "react";
import {
  Snowflake,
  ShieldCheck,
  AlertTriangle,
  Play,
  RotateCcw,
  CheckCircle2,
  Calendar,
  FileCheck2,
  Thermometer,
} from "lucide-react";
import { authFetch } from "../../../lib/api";
import {
  useEngineEvaluations,
  type EngineEvaluationRecord,
} from "../../../hooks/useEngineEvaluations";
import { EngineContextBar } from "../../shared/EngineContextBar";

interface AuditResultView {
  containerNo: string;
  commodity: string;
  scheduleCode: string;
  authority: string;
  status:
    | "SUCCESSFUL"
    | "IN_PROGRESS"
    | "FAILED_EXCURSION"
    | "PROBE_MALFUNCTION"
    | "CALIBRATION_REJECTED";
  totalReadingsCount: number;
  consecutiveValidHours: number;
  consecutiveValidDays: number;
  requiredDays: number;
  remainingDays: number;
  progressPercent: number;
  minRecordedPulpTempCelsius: number;
  maxRecordedPulpTempCelsius: number;
  averagePulpTempCelsius: number;
  calibrationCheckPassed: boolean;
  calibrationAnomalies: string[];
  excursionCount: number;
  excursions: Array<{
    timestampIso: string;
    probeId: string;
    recordedTempCelsius: number;
    thresholdCelsius: number;
    excessCelsius: number;
  }>;
  certificateEligible: boolean;
  complianceNarrative: string;
}

interface CertPacketView {
  certificateId: string;
  containerNo: string;
  commodity: string;
  scheduleCode: string;
  authority: string;
  issuedAtIso: string;
  durationDays: number;
  certifiedMaxTempCelsius: number;
  complianceHash: string;
  verificationVerdict: string;
}

export default function ReeferColdTreatment() {
  const [containerNo, setContainerNo] = useState("MSKU9284712");
  const [commodity, setCommodity] = useState("Valencia Late Oranges");
  const [originCountry, setOriginCountry] = useState("Spain (ESVLC)");
  const [destinationPort, setDestinationPort] = useState(
    "United States (USMIA)",
  );
  const [scheduleCode, setScheduleCode] = useState("USDA_T107_A_1");
  const [treatmentStartDate, setTreatmentStartDate] = useState(
    new Date(Date.now() - 14 * 24 * 3600 * 1000).toISOString().slice(0, 16),
  );

  // Probe Calibration Offsets
  const [probe1Drift, setProbe1Drift] = useState("0.1");
  const [probe2Drift, setProbe2Drift] = useState("-0.15");
  const [probe3Drift, setProbe3Drift] = useState("0.05");

  const [isLoading, setIsLoading] = useState(false);
  const [auditResult, setAuditResult] = useState<AuditResultView | null>(null);
  const [certPacket, setCertPacket] = useState<CertPacketView | null>(null);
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
  } = useEngineEvaluations({ engineDomain: "REEFER_COLD_TREATMENT" });

  const handleLoadSavedEvaluation = (record: EngineEvaluationRecord) => {
    const inp = record.inputPayload as Record<string, unknown>;
    if (typeof inp.containerNo === "string") setContainerNo(inp.containerNo);
    if (typeof inp.scheduleCode === "string") setScheduleCode(inp.scheduleCode);
    const res = record.resultPayload as Record<string, unknown>;
    const audit = (res.auditSummary ?? res) as AuditResultView | undefined;
    if (audit && typeof audit.status === "string") {
      setAuditResult(audit);
    }
    const cert = res.certificate as CertPacketView | undefined;
    if (cert && typeof cert.certificateId === "string") {
      setCertPacket(cert);
    }
  };

  const generateSimulatedLogs = (isExcursion = false, days = 14) => {
    const logs = [];
    const startMs = new Date(treatmentStartDate).getTime();
    const totalHours = days * 24;

    for (let h = 0; h < totalHours; h++) {
      const timeIso = new Date(startMs + h * 3600 * 1000).toISOString();
      const hasSpike = isExcursion && h === Math.floor(totalHours * 0.7);

      logs.push({
        timestampIso: timeIso,
        supplyAirTempCelsius: -0.8,
        returnAirTempCelsius: 0.2,
        usdaProbe1Celsius: hasSpike ? 2.1 : 0.85, // Spike exceeds 1.11°C
        usdaProbe2Celsius: 0.75,
        usdaProbe3Celsius: 0.8,
        powerOn: true,
      });
    }
    return logs;
  };

  const handleRunAudit = async (simulateExcursion = false) => {
    setIsLoading(true);
    setFeedback(null);
    setCertPacket(null);

    const logs = generateSimulatedLogs(simulateExcursion, 14);

    try {
      const payload = {
        shipmentId: selectedShipmentId,
        containerNo,
        commodity,
        originCountry,
        destinationPort,
        scheduleCode,
        treatmentStartDateIso: new Date(treatmentStartDate).toISOString(),
        calibrations: [
          {
            probeId: "USDA_1",
            iceSlurryTestCelsius: Number(probe1Drift),
            offsetCorrectionCelsius: -Number(probe1Drift),
            isCalibrated: true,
          },
          {
            probeId: "USDA_2",
            iceSlurryTestCelsius: Number(probe2Drift),
            offsetCorrectionCelsius: -Number(probe2Drift),
            isCalibrated: true,
          },
          {
            probeId: "USDA_3",
            iceSlurryTestCelsius: Number(probe3Drift),
            offsetCorrectionCelsius: -Number(probe3Drift),
            isCalibrated: true,
          },
        ],
        telemetryLogs: logs,
      };

      const response = await authFetch("/api/reefer/cold-treatment/audit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      if (!response.ok) {
        throw new Error(`HTTP error ${response.status}`);
      }

      const res = await response.json();
      if (res.success && res.data) {
        setAuditResult(res.data);
        capturePersistenceMeta(res);
        setFeedback(
          "Auditoría de telemetría de Cold Treatment finalizada con éxito.",
        );
      } else {
        throw new Error(res.error || "Fallo en la auditoría de telemetría.");
      }
    } catch (err) {
      setFeedback(
        `Error en auditoría: ${err instanceof Error ? err.message : String(err)}`,
      );
    } finally {
      setIsLoading(false);
    }
  };

  const handleGenerateCertificate = async () => {
    if (!auditResult || auditResult.status !== "SUCCESSFUL") return;
    setIsLoading(true);

    try {
      const logs = generateSimulatedLogs(false, 14);
      const payload = {
        shipmentId: selectedShipmentId,
        containerNo,
        commodity,
        originCountry,
        destinationPort,
        scheduleCode,
        treatmentStartDateIso: new Date(treatmentStartDate).toISOString(),
        calibrations: [
          {
            probeId: "USDA_1",
            iceSlurryTestCelsius: Number(probe1Drift),
            offsetCorrectionCelsius: -Number(probe1Drift),
            isCalibrated: true,
          },
          {
            probeId: "USDA_2",
            iceSlurryTestCelsius: Number(probe2Drift),
            offsetCorrectionCelsius: -Number(probe2Drift),
            isCalibrated: true,
          },
          {
            probeId: "USDA_3",
            iceSlurryTestCelsius: Number(probe3Drift),
            offsetCorrectionCelsius: -Number(probe3Drift),
            isCalibrated: true,
          },
        ],
        telemetryLogs: logs,
      };

      const response = await authFetch(
        "/api/reefer/cold-treatment/certificate",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        },
      );

      const res = await response.json();
      if (res.success && res.certificate) {
        setCertPacket(res.certificate);
        capturePersistenceMeta(res);
        setFeedback(
          "Certificado Oficial Fitosanitario de Cold Treatment emitido y sellado.",
        );
      } else {
        throw new Error(
          res.error || "Error al emitir el certificado fitosanitario.",
        );
      }
    } catch (err) {
      setFeedback(
        `Error al emitir certificado: ${err instanceof Error ? err.message : String(err)}`,
      );
    } finally {
      setIsLoading(false);
    }
  };

  const handleReset = () => {
    setAuditResult(null);
    setCertPacket(null);
    setFeedback(null);
  };

  return (
    <div className="p-4 md:p-8 space-y-6">
      <EngineContextBar
        engineLabel="ADR 0063 Reefer Cold Treatment"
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
            <Snowflake className="w-5 h-5 text-cyan-400" />
            <h2 className="text-lg font-bold text-slate-100">
              Auditoría Fitosanitaria de Cold Treatment (USDA APHIS / CT)
            </h2>
            <span className="text-xs bg-cyan-950 text-cyan-400 border border-cyan-800/60 px-2 py-0.5 rounded font-mono">
              USDA T107-a / EU 2019/2072
            </span>
          </div>
          <p className="text-xs text-slate-400 mt-1 max-w-3xl">
            Monitoreo autónomo y continuo de las 3-4 sondas de pulpa (USDA 1-4)
            en contenedores Reefer. Verificación de deriva de calibración en
            baño de hielo (&plusmn;0.3&deg;C), control del reloj de tratamiento
            continuo y emisión del Certificado Fitosanitario Oficial de
            Desinfección Cuarentenaria.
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
            className="px-4 py-2 text-xs font-semibold text-slate-950 bg-cyan-400 hover:bg-cyan-300 rounded-lg flex items-center gap-1.5 transition-all shadow-sm disabled:opacity-50"
          >
            <Play className="w-4 h-4 fill-current" />
            <span>
              {isLoading ? "Auditando..." : "Auditar Telemetría (Conforme)"}
            </span>
          </button>
          <button
            onClick={() => handleRunAudit(true)}
            disabled={isLoading}
            className="px-3 py-2 text-xs font-semibold text-amber-300 bg-amber-950 hover:bg-amber-900 border border-amber-800 rounded-lg flex items-center gap-1.5 transition-all disabled:opacity-50"
          >
            <AlertTriangle className="w-3.5 h-3.5" />
            <span>Simular Excursión</span>
          </button>
        </div>
      </div>

      {feedback && (
        <div
          className={`p-3 rounded-lg text-xs flex items-center gap-2 border ${
            feedback.includes("éxito") || feedback.includes("emitido")
              ? "bg-emerald-950/40 text-emerald-300 border-emerald-800"
              : "bg-red-950/40 text-red-300 border-red-800"
          }`}
        >
          {feedback.includes("éxito") || feedback.includes("emitido") ? (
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
            <Thermometer className="w-4 h-4 text-cyan-400" />
            <h3 className="text-sm font-semibold text-slate-200">
              Parámetros del Protocolo CT
            </h3>
          </div>

          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="text-[11px] text-slate-400 font-medium">
                  Contenedor Reefer
                </label>
                <input
                  type="text"
                  value={containerNo}
                  onChange={(e) => setContainerNo(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-800 rounded p-2 text-xs text-slate-100 font-mono mt-1"
                />
              </div>
              <div>
                <label className="text-[11px] text-slate-400 font-medium">
                  Mercancía Perecedera
                </label>
                <input
                  type="text"
                  value={commodity}
                  onChange={(e) => setCommodity(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-800 rounded p-2 text-xs text-slate-100 font-mono mt-1"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="text-[11px] text-slate-400 font-medium">
                  Origen
                </label>
                <input
                  type="text"
                  value={originCountry}
                  onChange={(e) => setOriginCountry(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-800 rounded p-2 text-xs text-slate-100 font-mono mt-1"
                />
              </div>
              <div>
                <label className="text-[11px] text-slate-400 font-medium">
                  Destino
                </label>
                <input
                  type="text"
                  value={destinationPort}
                  onChange={(e) => setDestinationPort(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-800 rounded p-2 text-xs text-slate-100 font-mono mt-1"
                />
              </div>
            </div>

            <div>
              <label className="text-[11px] text-slate-400 font-medium">
                Esquema Fitosanitario Oficial
              </label>
              <select
                value={scheduleCode}
                onChange={(e) => setScheduleCode(e.target.value)}
                className="w-full bg-slate-950 border border-slate-800 rounded p-2 text-xs text-cyan-400 font-mono mt-1"
              >
                <option value="USDA_T107_A_1">
                  USDA T107-a-1 (&le; 1.11&deg;C / 14 días seguidos)
                </option>
                <option value="USDA_T107_A_2">
                  USDA T107-a-2 (&le; 1.67&deg;C / 16 días seguidos)
                </option>
                <option value="USDA_T107_A_3">
                  USDA T107-a-3 (&le; 2.22&deg;C / 18 días seguidos)
                </option>
                <option value="EU_REG_2019_2072">
                  UE Anexo VII (&le; 1.00&deg;C / 16 días seguidos)
                </option>
                <option value="GACC_CITRUS">
                  GACC China Citrus (&le; 1.50&deg;C / 15 días seguidos)
                </option>
              </select>
            </div>

            <div>
              <label className="text-[11px] text-slate-400 font-medium flex items-center gap-1.5">
                <Calendar className="w-3.5 h-3.5 text-cyan-400" />
                <span>Fecha de Inicio del Tratamiento en Frío</span>
              </label>
              <input
                type="datetime-local"
                value={treatmentStartDate}
                onChange={(e) => setTreatmentStartDate(e.target.value)}
                className="w-full bg-slate-950 border border-slate-800 rounded p-2 text-xs text-slate-100 font-mono mt-1"
              />
            </div>

            {/* Calibration Section */}
            <div className="border-t border-slate-800 pt-3">
              <label className="text-[11px] text-slate-400 font-medium">
                Calibración en Baño de Hielo 0.0&deg;C (Deriva
                &plusmn;0.3&deg;C)
              </label>
              <div className="grid grid-cols-3 gap-2 mt-1.5">
                <div>
                  <span className="text-[10px] text-slate-500">
                    USDA 1 (Top)
                  </span>
                  <input
                    type="number"
                    step="0.05"
                    value={probe1Drift}
                    onChange={(e) => setProbe1Drift(e.target.value)}
                    className="w-full bg-slate-950 border border-slate-800 rounded p-1.5 text-xs text-slate-100 font-mono"
                  />
                </div>
                <div>
                  <span className="text-[10px] text-slate-500">
                    USDA 2 (Mid)
                  </span>
                  <input
                    type="number"
                    step="0.05"
                    value={probe2Drift}
                    onChange={(e) => setProbe2Drift(e.target.value)}
                    className="w-full bg-slate-950 border border-slate-800 rounded p-1.5 text-xs text-slate-100 font-mono"
                  />
                </div>
                <div>
                  <span className="text-[10px] text-slate-500">
                    USDA 3 (Bottom)
                  </span>
                  <input
                    type="number"
                    step="0.05"
                    value={probe3Drift}
                    onChange={(e) => setProbe3Drift(e.target.value)}
                    className="w-full bg-slate-950 border border-slate-800 rounded p-1.5 text-xs text-slate-100 font-mono"
                  />
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Audit Results / Timeline */}
        <div className="lg:col-span-2 space-y-4">
          {auditResult ? (
            <>
              {/* KPI Strip */}
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                <div className="bg-slate-900 border border-slate-800 rounded-xl p-3">
                  <div className="text-[11px] text-slate-400">
                    Progreso Reloj CT
                  </div>
                  <div className="text-xl font-bold font-mono text-cyan-400 mt-1">
                    {auditResult.progressPercent}%
                  </div>
                  <div className="text-[10px] text-slate-400 mt-0.5">
                    {auditResult.consecutiveValidDays} /{" "}
                    {auditResult.requiredDays} días
                  </div>
                </div>

                <div className="bg-slate-900 border border-slate-800 rounded-xl p-3">
                  <div className="text-[11px] text-slate-400">
                    Estado del Protocolo
                  </div>
                  <div
                    className={`text-sm font-bold font-mono mt-1 ${
                      auditResult.status === "SUCCESSFUL"
                        ? "text-emerald-400"
                        : auditResult.status === "IN_PROGRESS"
                          ? "text-cyan-400"
                          : "text-red-400"
                    }`}
                  >
                    {auditResult.status}
                  </div>
                  <div className="text-[10px] text-slate-500 mt-0.5">
                    {auditResult.authority}
                  </div>
                </div>

                <div className="bg-slate-900 border border-slate-800 rounded-xl p-3">
                  <div className="text-[11px] text-slate-400">
                    Excursiones Térmicas
                  </div>
                  <div
                    className={`text-xl font-bold font-mono mt-1 ${
                      auditResult.excursionCount > 0
                        ? "text-red-400"
                        : "text-emerald-400"
                    }`}
                  >
                    {auditResult.excursionCount}
                  </div>
                  <div className="text-[10px] text-slate-500 mt-0.5">
                    {auditResult.excursionCount === 0
                      ? "Sin roturas de frío"
                      : "Reloj reseteado a 0d"}
                  </div>
                </div>

                <div className="bg-slate-900 border border-slate-800 rounded-xl p-3">
                  <div className="text-[11px] text-slate-400">
                    Temp. Pulpa Máxima
                  </div>
                  <div className="text-xl font-bold font-mono text-cyan-300 mt-1">
                    {auditResult.maxRecordedPulpTempCelsius}&deg;C
                  </div>
                  <div className="text-[10px] text-slate-400 mt-0.5">
                    Promedio {auditResult.averagePulpTempCelsius}&deg;C
                  </div>
                </div>
              </div>

              {/* Narrative & Action Panel */}
              <div className="bg-slate-900 border border-slate-800 rounded-xl p-4 space-y-3">
                <div className="flex items-center justify-between border-b border-slate-800 pb-2">
                  <span className="text-xs font-semibold text-slate-300">
                    Dictamen Fitosanitario Oficial de Cuarentena
                  </span>
                  {auditResult.certificateEligible && (
                    <button
                      onClick={handleGenerateCertificate}
                      disabled={isLoading}
                      className="px-3 py-1 bg-emerald-600 hover:bg-emerald-500 text-white rounded text-xs font-bold flex items-center gap-1.5 transition-all shadow-sm"
                    >
                      <FileCheck2 className="w-3.5 h-3.5" />
                      <span>Emitir Certificado USDA</span>
                    </button>
                  )}
                </div>

                <p className="text-xs text-slate-300 leading-relaxed">
                  {auditResult.complianceNarrative}
                </p>

                {certPacket && (
                  <div className="mt-3 p-3 bg-emerald-950/40 border border-emerald-800 rounded-lg space-y-2">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <ShieldCheck className="w-4 h-4 text-emerald-400" />
                        <span className="text-xs font-bold text-emerald-200">
                          {certPacket.certificateId}
                        </span>
                      </div>
                      <span className="text-[10px] font-mono bg-emerald-900 text-emerald-300 px-2 py-0.5 rounded">
                        {certPacket.verificationVerdict}
                      </span>
                    </div>
                    <div className="grid grid-cols-2 text-[11px] text-slate-300 gap-1 font-mono">
                      <div>Contenedor: {certPacket.containerNo}</div>
                      <div>
                        Máx Temp Certificada:{" "}
                        {certPacket.certifiedMaxTempCelsius}&deg;C
                      </div>
                      <div>
                        Duración: {certPacket.durationDays} días continuos
                      </div>
                      <div>Hash Sello: {certPacket.complianceHash}</div>
                    </div>
                  </div>
                )}
              </div>
            </>
          ) : (
            <div className="bg-slate-900 border border-slate-800 rounded-xl p-8 text-center text-slate-400 text-xs flex flex-col items-center justify-center min-h-[320px]">
              <Snowflake className="w-10 h-10 text-slate-700 mb-3" />
              <p className="font-medium text-slate-300">
                Sin Auditoría CT Activa
              </p>
              <p className="text-slate-500 mt-1 max-w-sm">
                Pulse &apos;Auditar Telemetría&apos; para ejecutar el motor de
                cumplimiento cuarentenario USDA APHIS.
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
