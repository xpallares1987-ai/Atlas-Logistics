/**
 * @file SegregationStowage.tsx
 * @description Sovereign Multimodal Dangerous Goods Segregation & Vessel Stowage Checker Cockpit (ADR 0050 / T-78).
 * @module @atlas/frontend/components/DangerousGoods/Tab/SegregationStowage
 * @see {@link docs/adr/0050-dangerous-goods-adr-imdg-iata-segregation-and-auto-stowage-checker.md}
 */

import React, { useState } from "react";
import {
  ShieldAlert,
  Ship,
  Truck,
  Plane,
  CheckCircle2,
  XCircle,
  RefreshCw,
  Scale,
  Sparkles,
  Layers,
} from "lucide-react";
import { authFetch } from "../../../lib/api";
import {
  useEngineEvaluations,
  type EngineEvaluationRecord,
} from "../../../hooks/useEngineEvaluations";
import { EngineContextBar } from "../../shared/EngineContextBar";

interface AuditResponse {
  success: boolean;
  audit: {
    isFullyCompliant: boolean;
    overallStatus:
      | "COMPLIANT_SEGREGATED"
      | "INCOMPATIBLE_VIOLATION"
      | "SEGREGATION_REQUIRED";
    totalItems: number;
    segregationConflicts: Array<{
      itemAName: string;
      itemBName: string;
      segregationCode: string;
      severity: string;
      description: string;
      remediationAdvice: string;
    }>;
    stowageValidations: Array<{
      unNumber: string;
      stowageCategory: string;
      vesselType: string;
      stowagePosition: string;
      isPermitted: boolean;
      notes: string;
    }>;
    adrAssessment: {
      totalPoints: number;
      is1000PointExempt: boolean;
      requiresOrangePlates: boolean;
      summary: string;
    };
    iataChecks: Array<{
      unNumber: string;
      allowedOnPassengerAircraft: boolean;
      allowedOnCargoAircraftOnly: boolean;
      isCaoMandatory: boolean;
      isProhibited: boolean;
      notes: string;
    }>;
    auditSummary: string;
  };
}

export const SegregationStowage: React.FC = () => {
  const [itemsJson, setItemsJson] = useState<string>(
    JSON.stringify(
      [
        {
          id: "item-1",
          unNumber: "UN 1203",
          properShippingName: "GASOLINE",
          primaryHazardClass: "3",
          packingGroup: "PG_II",
          netQuantity: 250,
          unitOfMeasure: "LITERS",
          stowageCategory: "B",
          adrTransportCategory: 2,
          iataPassengerAircraftLimitKgOrL: 5,
          iataCargoAircraftOnlyLimitKgOrL: 60,
        },
        {
          id: "item-2",
          unNumber: "UN 1789",
          properShippingName: "HYDROCHLORIC ACID",
          primaryHazardClass: "8",
          packingGroup: "PG_II",
          netQuantity: 120,
          unitOfMeasure: "LITERS",
          stowageCategory: "C",
          adrTransportCategory: 2,
          iataPassengerAircraftLimitKgOrL: 1,
          iataCargoAircraftOnlyLimitKgOrL: 30,
        },
      ],
      null,
      2,
    ),
  );

  const [vesselType, setVesselType] = useState<"CARGO_SHIP" | "PASSENGER_SHIP">(
    "CARGO_SHIP",
  );
  const [stowagePosition, setStowagePosition] = useState<
    "ON_DECK" | "UNDER_DECK"
  >("ON_DECK");
  const [loading, setLoading] = useState<boolean>(false);
  const [auditResult, setAuditResult] = useState<AuditResponse["audit"] | null>(
    null,
  );
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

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
  } = useEngineEvaluations({ engineDomain: "DG_SEGREGATION" });

  const handleLoadSavedEvaluation = (record: EngineEvaluationRecord) => {
    const inp = record.inputPayload as Record<string, unknown>;
    if (Array.isArray(inp.items)) {
      setItemsJson(JSON.stringify(inp.items, null, 2));
    }
    const res = record.resultPayload as unknown as AuditResponse["audit"];
    if (res && typeof res.overallStatus === "string") {
      setAuditResult(res);
    }
  };

  const handleRunAudit = async () => {
    setLoading(true);
    setErrorMessage(null);
    setAuditResult(null);

    try {
      const parsedItems = JSON.parse(itemsJson);
      const res = await authFetch(
        "/api/dangerous-goods/audit-stowage-segregation",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            shipmentId: selectedShipmentId,
            items: parsedItems,
            vesselContext: {
              vesselType,
              stowagePosition,
            },
          }),
        },
      );

      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data: AuditResponse = await res.json();
      setAuditResult(data.audit);
      capturePersistenceMeta(data);
    } catch (err: unknown) {
      setErrorMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="space-y-6">
      <EngineContextBar
        engineLabel="ADR 0050 DG Segregation & Stowage"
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

      {/* Top Banner KPI Summary */}
      <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
        <div className="p-4 rounded-2xl bg-amber-950/30 border border-amber-800/40">
          <div className="flex items-center justify-between text-amber-400">
            <span className="text-xs font-bold uppercase tracking-wider">
              IMO IMDG 7.2.4
            </span>
            <Ship className="w-4 h-4" />
          </div>
          <p className="text-lg font-black text-white mt-1">
            {auditResult ? auditResult.overallStatus : "PENDING AUDIT"}
          </p>
          <p className="text-xs text-slate-400 mt-1">
            Chemical Segregation Table
          </p>
        </div>

        <div className="p-4 rounded-2xl bg-slate-900/40 border border-white/10">
          <div className="flex items-center justify-between text-indigo-400">
            <span className="text-xs font-bold uppercase tracking-wider">
              ADR 1.1.3.6 Total
            </span>
            <Truck className="w-4 h-4" />
          </div>
          <p className="text-2xl font-black text-indigo-300 mt-1">
            {auditResult
              ? `${auditResult.adrAssessment.totalPoints} pts`
              : "--"}
          </p>
          <p className="text-xs text-slate-400 mt-1">
            {auditResult
              ? auditResult.adrAssessment.is1000PointExempt
                ? "Exempt (≤ 1000)"
                : "Full ADR Regime"
              : "1,000 Points Exemption"}
          </p>
        </div>

        <div className="p-4 rounded-2xl bg-slate-900/40 border border-white/10">
          <div className="flex items-center justify-between text-sky-400">
            <span className="text-xs font-bold uppercase tracking-wider">
              IATA DGR Status
            </span>
            <Plane className="w-4 h-4" />
          </div>
          <p className="text-lg font-bold text-white mt-1">
            {auditResult
              ? auditResult.iataChecks.some((c) => c.isProhibited)
                ? "FORBIDDEN"
                : "PASS / CAO"
              : "--"}
          </p>
          <p className="text-xs text-slate-400 mt-1">
            Passenger vs CAO Net Limit
          </p>
        </div>

        <div className="p-4 rounded-2xl bg-slate-900/40 border border-white/10">
          <div className="flex items-center justify-between text-emerald-400">
            <span className="text-xs font-bold uppercase tracking-wider">
              Overall Verdict
            </span>
            <Sparkles className="w-4 h-4" />
          </div>
          <p className="text-sm font-bold text-emerald-300 mt-2">
            {auditResult
              ? auditResult.isFullyCompliant
                ? "COMPLIANT READY"
                : "REMEDY REQUIRED"
              : "READY TO SCAN"}
          </p>
          <p className="text-xs text-slate-400 mt-1">
            Multimodal DG Gatekeeper
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left Column: Configuration & Items Input */}
        <div className="lg:col-span-5 space-y-4">
          <div className="p-5 rounded-2xl bg-slate-900/60 border border-white/10 space-y-4">
            <h3 className="text-sm font-bold text-white flex items-center gap-2">
              <Layers className="w-4 h-4 text-amber-400" />
              1. Consignment Dangerous Goods Items (JSON)
            </h3>

            <div>
              <label className="text-xs text-slate-400 block mb-1">
                Vessel Type
              </label>
              <select
                value={vesselType}
                onChange={(e) =>
                  setVesselType(
                    e.target.value as "CARGO_SHIP" | "PASSENGER_SHIP",
                  )
                }
                className="w-full bg-slate-950 border border-white/10 rounded-xl px-3 py-2 text-xs text-slate-200"
              >
                <option value="CARGO_SHIP">
                  Cargo Ship (Buque Portacontenedores de Carga)
                </option>
                <option value="PASSENGER_SHIP">
                  Passenger Ship (Buque Ro-Pax con Pasajeros)
                </option>
              </select>
            </div>

            <div>
              <label className="text-xs text-slate-400 block mb-1">
                Stowage Position
              </label>
              <select
                value={stowagePosition}
                onChange={(e) =>
                  setStowagePosition(e.target.value as "ON_DECK" | "UNDER_DECK")
                }
                className="w-full bg-slate-950 border border-white/10 rounded-xl px-3 py-2 text-xs text-slate-200"
              >
                <option value="ON_DECK">On Deck (En Cubierta Exterior)</option>
                <option value="UNDER_DECK">
                  Under Deck (Bajo Cubierta / En Bodega)
                </option>
              </select>
            </div>

            <div>
              <label className="text-xs text-slate-400 block mb-1">
                Co-Loaded UN Items Payload
              </label>
              <textarea
                value={itemsJson}
                onChange={(e) => setItemsJson(e.target.value)}
                rows={11}
                className="w-full bg-slate-950 border border-white/10 rounded-xl p-3 text-xs font-mono text-amber-300"
              />
            </div>

            <button
              onClick={handleRunAudit}
              disabled={loading}
              className="w-full py-2.5 rounded-xl font-bold text-xs bg-amber-600 hover:bg-amber-500 text-white flex items-center justify-center gap-2 transition-all shadow-lg shadow-amber-600/20"
            >
              {loading ? (
                <RefreshCw className="w-4 h-4 animate-spin" />
              ) : (
                <ShieldAlert className="w-4 h-4" />
              )}
              Audit IMDG Segregation & Vessel Stowage
            </button>

            {errorMessage && (
              <div className="p-3 rounded-xl bg-rose-950/40 border border-rose-800 text-xs text-rose-300">
                {errorMessage}
              </div>
            )}
          </div>
        </div>

        {/* Right Column: Audit Results & Findings */}
        <div className="lg:col-span-7 space-y-4">
          <div className="p-5 rounded-2xl bg-slate-900/60 border border-white/10 space-y-4">
            <h3 className="text-sm font-bold text-white flex items-center justify-between">
              <span className="flex items-center gap-2">
                <Scale className="w-4 h-4 text-cyan-400" />
                2. Autonomous Segregation & Stowage Assessment
              </span>
              {auditResult && (
                <span
                  className={`text-[10px] px-2 py-0.5 rounded-full font-bold uppercase font-mono ${
                    auditResult.isFullyCompliant
                      ? "bg-emerald-500/20 text-emerald-300 border border-emerald-500/30"
                      : "bg-rose-500/20 text-rose-300 border border-rose-500/30"
                  }`}
                >
                  {auditResult.overallStatus}
                </span>
              )}
            </h3>

            {!auditResult && !loading && (
              <div className="p-8 text-center text-slate-500 text-xs">
                Configure your UN items and click &quot;Audit IMDG
                Segregation&quot; to inspect pairwise matrix compliance, stowage
                categories, and ADR point totals.
              </div>
            )}

            {auditResult && (
              <div className="space-y-4 text-xs">
                {/* Segregation Conflicts Card */}
                <div className="p-3 rounded-xl bg-slate-950 border border-white/10 space-y-2">
                  <span className="font-bold text-slate-300 uppercase tracking-wider block">
                    Pairwise Segregation Conflicts (
                    {auditResult.segregationConflicts.length})
                  </span>
                  {auditResult.segregationConflicts.length === 0 ? (
                    <p className="text-emerald-400 flex items-center gap-1.5">
                      <CheckCircle2 className="w-4 h-4" /> All loaded hazardous
                      substances are chemically compatible under IMDG 7.2.4.
                    </p>
                  ) : (
                    <div className="space-y-2">
                      {auditResult.segregationConflicts.map((c, idx) => (
                        <div
                          key={idx}
                          className="p-2.5 rounded-lg bg-slate-900 border border-rose-900/50 space-y-1"
                        >
                          <div className="flex items-center justify-between font-bold text-rose-300">
                            <span>
                              {c.itemAName} ⚡ {c.itemBName}
                            </span>
                            <span className="font-mono text-xs px-1.5 py-0.5 rounded bg-rose-950 border border-rose-800">
                              Code: {c.segregationCode}
                            </span>
                          </div>
                          <p className="text-slate-300">{c.description}</p>
                          <p className="text-amber-400 text-[11px]">
                            Remedy: {c.remediationAdvice}
                          </p>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Stowage Position Validation Card */}
                <div className="p-3 rounded-xl bg-slate-950 border border-white/10 space-y-2">
                  <span className="font-bold text-slate-300 uppercase tracking-wider block">
                    Vessel Stowage Category Validations (
                    {auditResult.stowageValidations.length})
                  </span>
                  <div className="space-y-1.5">
                    {auditResult.stowageValidations.map((v, idx) => (
                      <div
                        key={idx}
                        className="p-2 rounded-lg bg-slate-900 flex items-center justify-between"
                      >
                        <div className="flex items-center gap-2">
                          {v.isPermitted ? (
                            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                          ) : (
                            <XCircle className="w-4 h-4 text-rose-400 shrink-0" />
                          )}
                          <span className="font-mono text-slate-200">
                            {v.unNumber} (Cat {v.stowageCategory}):
                          </span>
                          <span className="text-slate-400 text-[11px]">
                            {v.notes}
                          </span>
                        </div>
                        <span
                          className={`text-[10px] font-bold font-mono px-1.5 py-0.5 rounded ${v.isPermitted ? "text-emerald-300 bg-emerald-950/40" : "text-rose-300 bg-rose-950/40"}`}
                        >
                          {v.isPermitted ? "PERMITTED" : "FORBIDDEN"}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>

                {/* ADR Assessment Card */}
                <div className="p-3 rounded-xl bg-slate-950 border border-white/10 flex items-center justify-between">
                  <div>
                    <span className="font-bold text-slate-300 uppercase tracking-wider block">
                      ADR 1.1.3.6 Road Exemption
                    </span>
                    <p className="text-slate-400 text-[11px] mt-0.5">
                      {auditResult.adrAssessment.summary}
                    </p>
                  </div>
                  <div className="text-right">
                    <span className="text-lg font-black font-mono text-indigo-300">
                      {auditResult.adrAssessment.totalPoints} pts
                    </span>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
