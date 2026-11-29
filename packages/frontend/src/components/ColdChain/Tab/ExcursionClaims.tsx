/**
 * @file ExcursionClaims.tsx
 * @description Sovereign IoT Datalogger Ingestion & Automated Cargo Damage Claims Operations Cockpit (ADR 0049 / T-77).
 * @module @atlas/frontend/components/ColdChain/Tab/ExcursionClaims
 * @see {@link docs/adr/0049-cold-chain-telemetry-iot-and-temperature-excursion-auto-claims-engine.md}
 */

import React, { useState } from "react";
import {
  ShieldAlert,
  Flame,
  UploadCloud,
  FileCheck2,
  RefreshCw,
  Scale,
  Clock,
  Sparkles,
} from "lucide-react";
import { ColdChainShipment } from "../../../types/cold-chain.types";

export interface ExcursionClaimsProps {
  shipments: ColdChainShipment[];
  selectedShipment: ColdChainShipment | null;
  onSelectShipment: (s: ColdChainShipment) => void;
  onRefresh: () => void;
}

export const ExcursionClaims: React.FC<ExcursionClaimsProps> = ({
  shipments,
  selectedShipment,
  onSelectShipment,
  onRefresh,
}) => {
  const current = selectedShipment || shipments[0] || null;

  // Local state for ingestion simulation
  const [ingestLogs, setIngestLogs] = useState<string>(
    JSON.stringify(
      [
        {
          recordedAt: "2026-11-29T14:00:00Z",
          celsius: 4.9,
          ambientCelsius: 22.0,
        },
        {
          recordedAt: "2026-11-29T14:15:00Z",
          celsius: 18.2,
          ambientCelsius: 25.4,
        },
        {
          recordedAt: "2026-11-29T14:30:00Z",
          celsius: 21.0,
          ambientCelsius: 26.0,
        },
        {
          recordedAt: "2026-11-29T14:45:00Z",
          celsius: 19.5,
          ambientCelsius: 25.0,
        },
      ],
      null,
      2,
    ),
  );

  const [grossWeightKg, setGrossWeightKg] = useState<number>(450);
  const [commercialValueEur, setCommercialValueEur] = useState<number>(250000);
  const [carrierName, setCarrierName] = useState<string>("Lufthansa Cargo AG");
  const [transportDocNumber, setTransportDocNumber] =
    useState<string>("020-88192031");
  const [transportMode, setTransportMode] = useState<"AIR" | "OCEAN" | "ROAD">(
    "AIR",
  );

  const [loading, setLoading] = useState<boolean>(false);
  const [ingestStatus, setIngestStatus] = useState<string | null>(null);
  const [claimResponse, setClaimResponse] = useState<Record<
    string,
    unknown
  > | null>(null);

  const handleIngestTelemetry = async () => {
    if (!current) return;
    setLoading(true);
    setIngestStatus(null);
    try {
      const parsedReadings = JSON.parse(ingestLogs);
      const res = await fetch("/api/cold-chain/telemetry/ingest", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          coldChainShipmentId: current.id,
          readings: parsedReadings,
        }),
      });

      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      setIngestStatus(
        `Ingested ${data.ingestedCount} probe readings successfully. MKT: ${data.analysis.mktCelsius}°C.`,
      );
      onRefresh();
    } catch (err: unknown) {
      setIngestStatus(
        `Ingestion error: ${err instanceof Error ? err.message : String(err)}`,
      );
    } finally {
      setLoading(false);
    }
  };

  const handleTriggerAutoClaim = async () => {
    if (!current) return;
    setLoading(true);
    setClaimResponse(null);
    try {
      const res = await fetch(
        `/api/cold-chain/shipments/${current.id}/auto-claim`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            commercialValueEur,
            grossWeightKg,
            transportMode,
            transportDocNumber,
            carrierName,
            deductibleEur: 1000,
          }),
        },
      );

      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      setClaimResponse(data);
      onRefresh();
    } catch (err: unknown) {
      setClaimResponse({
        error: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex-1 overflow-y-auto p-4 md:p-8 pt-0 space-y-6">
      {/* KPI & Control Strip */}
      <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
        <div className="p-4 rounded-2xl bg-cyan-950/30 border border-cyan-800/40">
          <div className="flex items-center justify-between text-cyan-400">
            <span className="text-xs font-bold uppercase tracking-wider">
              Active Batch
            </span>
            <Sparkles className="w-4 h-4" />
          </div>
          <p className="text-lg font-black text-white mt-1">
            {current?.batchNumber || "N/A"}
          </p>
          <p className="text-xs text-slate-400 mt-1">
            {current?.productDescription || "No shipment selected"}
          </p>
        </div>

        <div className="p-4 rounded-2xl bg-slate-900/40 border border-white/10">
          <div className="flex items-center justify-between text-amber-400">
            <span className="text-xs font-bold uppercase tracking-wider">
              Mean Kinetic Temp
            </span>
            <Flame className="w-4 h-4" />
          </div>
          <p className="text-2xl font-black text-white mt-1">
            {current?.mktCalculatedCelsius ?? "--"}°C
          </p>
          <p className="text-xs text-slate-400 mt-1">
            Arrhenius Kinetic Formula
          </p>
        </div>

        <div className="p-4 rounded-2xl bg-slate-900/40 border border-white/10">
          <div className="flex items-center justify-between text-rose-400">
            <span className="text-xs font-bold uppercase tracking-wider">
              Cumulative Breach
            </span>
            <Clock className="w-4 h-4" />
          </div>
          <p className="text-2xl font-black text-rose-300 mt-1">
            {current?.excursionDurationMinutes ?? 0} min
          </p>
          <p className="text-xs text-slate-400 mt-1">
            Status: {current?.excursionStatus || "COMPLIANT"}
          </p>
        </div>

        <div className="p-4 rounded-2xl bg-slate-900/40 border border-white/10">
          <div className="flex items-center justify-between text-emerald-400">
            <span className="text-xs font-bold uppercase tracking-wider">
              GDP Release Verdict
            </span>
            <FileCheck2 className="w-4 h-4" />
          </div>
          <p className="text-sm font-bold text-emerald-300 mt-2">
            {current?.gdpReleaseVerdict || "IN_TRANSIT"}
          </p>
          <p className="text-xs text-slate-400 mt-1">
            Responsible Person Review
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left Column: Shipment Selector & Telemetry Ingestion */}
        <div className="lg:col-span-5 space-y-6">
          <div className="p-6 rounded-2xl bg-slate-900/50 backdrop-blur-xl border border-white/10">
            <h2 className="text-base font-bold text-white flex items-center gap-2 mb-4">
              <UploadCloud className="w-5 h-5 text-cyan-400" />
              1. Ingest IoT Datalogger Stream (EN 12830)
            </h2>

            <div className="space-y-4">
              <div>
                <label className="text-xs text-slate-400 font-semibold block mb-1">
                  Target Cold-Chain Shipment
                </label>
                <select
                  value={current?.id || ""}
                  onChange={(e) => {
                    const match = shipments.find(
                      (s) => s.id === e.target.value,
                    );
                    if (match) onSelectShipment(match);
                  }}
                  className="w-full bg-slate-950 border border-white/10 rounded-xl px-3 py-2 text-sm text-slate-200"
                >
                  {shipments.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.trackingNumber} - {s.batchNumber} (
                      {s.productDescription.substring(0, 25)}...)
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="text-xs text-slate-400 font-semibold block mb-1">
                  Raw Datalogger JSON Probe Telemetry
                </label>
                <textarea
                  value={ingestLogs}
                  onChange={(e) => setIngestLogs(e.target.value)}
                  rows={8}
                  className="w-full bg-slate-950 border border-white/10 rounded-xl p-3 text-xs font-mono text-cyan-300"
                />
              </div>

              <button
                onClick={handleIngestTelemetry}
                disabled={loading}
                className="w-full py-2.5 rounded-xl font-bold text-xs bg-cyan-600 hover:bg-cyan-500 text-white flex items-center justify-center gap-2 transition-all shadow-lg shadow-cyan-600/20"
              >
                {loading ? (
                  <RefreshCw className="w-4 h-4 animate-spin" />
                ) : (
                  <UploadCloud className="w-4 h-4" />
                )}
                Ingest & Recompute Arrhenius MKT
              </button>

              {ingestStatus && (
                <div className="p-3 rounded-xl bg-slate-950 border border-white/10 text-xs font-mono text-cyan-200">
                  {ingestStatus}
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Right Column: Auto-Claim Evaluation & Statutory Settlement */}
        <div className="lg:col-span-7 space-y-6">
          <div className="p-6 rounded-2xl bg-slate-900/50 backdrop-blur-xl border border-white/10">
            <h2 className="text-base font-bold text-white flex items-center gap-2 mb-4">
              <ShieldAlert className="w-5 h-5 text-rose-400" />
              2. Sovereign Excursion Damage Auto-Claims Engine
            </h2>

            <div className="grid grid-cols-2 gap-4 mb-4">
              <div>
                <label className="text-xs text-slate-400 font-semibold block mb-1">
                  Commercial Value (EUR)
                </label>
                <input
                  type="number"
                  value={commercialValueEur}
                  onChange={(e) =>
                    setCommercialValueEur(Number(e.target.value))
                  }
                  className="w-full bg-slate-950 border border-white/10 rounded-xl px-3 py-2 text-sm text-slate-200"
                />
              </div>

              <div>
                <label className="text-xs text-slate-400 font-semibold block mb-1">
                  Gross Weight (kg)
                </label>
                <input
                  type="number"
                  value={grossWeightKg}
                  onChange={(e) => setGrossWeightKg(Number(e.target.value))}
                  className="w-full bg-slate-950 border border-white/10 rounded-xl px-3 py-2 text-sm text-slate-200"
                />
              </div>

              <div>
                <label className="text-xs text-slate-400 font-semibold block mb-1">
                  Transport Mode
                </label>
                <select
                  value={transportMode}
                  onChange={(e) =>
                    setTransportMode(e.target.value as "AIR" | "OCEAN" | "ROAD")
                  }
                  className="w-full bg-slate-950 border border-white/10 rounded-xl px-3 py-2 text-sm text-slate-200"
                >
                  <option value="AIR">AIR (Montreal 1999 @ 22 SDR/kg)</option>
                  <option value="OCEAN">OCEAN (Hague-Visby @ 2 SDR/kg)</option>
                  <option value="ROAD">ROAD (CMR @ 8.33 SDR/kg)</option>
                </select>
              </div>

              <div>
                <label className="text-xs text-slate-400 font-semibold block mb-1">
                  Transport Doc / AWB
                </label>
                <input
                  type="text"
                  value={transportDocNumber}
                  onChange={(e) => setTransportDocNumber(e.target.value)}
                  className="w-full bg-slate-950 border border-white/10 rounded-xl px-3 py-2 text-sm text-slate-200"
                />
              </div>

              <div className="col-span-2">
                <label className="text-xs text-slate-400 font-semibold block mb-1">
                  Carrier Name
                </label>
                <input
                  type="text"
                  value={carrierName}
                  onChange={(e) => setCarrierName(e.target.value)}
                  className="w-full bg-slate-950 border border-white/10 rounded-xl px-3 py-2 text-sm text-slate-200"
                />
              </div>
            </div>

            <button
              onClick={handleTriggerAutoClaim}
              disabled={loading}
              className="w-full py-3 rounded-xl font-bold text-xs bg-rose-600 hover:bg-rose-500 text-white flex items-center justify-center gap-2 transition-all shadow-lg shadow-rose-600/20"
            >
              <Scale className="w-4 h-4" />
              Evaluate Thermal Rupture & File Automated Claim
            </button>

            {claimResponse && (
              <div className="mt-4 p-4 rounded-xl bg-slate-950 border border-rose-500/30 text-xs font-mono space-y-2">
                <div className="flex items-center justify-between text-rose-300 font-bold border-b border-white/10 pb-2">
                  <span>Claim Generation Response</span>
                  <span>
                    {claimResponse.claimFiled
                      ? "CLAIM FILED"
                      : "CLAIM REJECTED / NOT REQUIRED"}
                  </span>
                </div>
                <pre className="text-slate-300 overflow-x-auto p-2 bg-slate-900 rounded-lg">
                  {JSON.stringify(claimResponse, null, 2)}
                </pre>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
