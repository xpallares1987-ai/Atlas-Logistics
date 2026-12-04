/**
 * @file MobilityCompliance.tsx
 * @description Interactive EU Mobility Package I compliance cockpit tab for Road Freight (ADR 0078):
 * audits EC 561/2006 multi-day tachograph hours, Reg 1072/2009 cabotage 3-in-7 & 4-day cooling-off lockouts,
 * 8-week return-to-base, Directive 2020/1057 IMI posting, G2V2 border crossings, and ERRU risk scoring,
 * wired to live SQLite WAL persistence via `engine_evaluations` (ADR 0077) and cookie-backed `authFetch`.
 * @module @atlas/frontend/components/RoadFreight/Tab/MobilityCompliance
 * @see {@link docs/adr/0078-autonomous-road-mobility-package-tachograph-cabotage-engine.md}
 */

import React, { useEffect, useState } from "react";
import {
  ShieldCheck,
  AlertTriangle,
  XCircle,
  Clock,
  Truck,
  Globe2,
  Play,
  PlusCircle,
  Trash2,
} from "lucide-react";
import { authFetch } from "../../../lib/api";
import {
  useEngineEvaluations,
  type EngineEvaluationRecord,
} from "../../../hooks/useEngineEvaluations";
import { EngineContextBar } from "../../shared/EngineContextBar";

type ErruSeverity = "MI" | "SI" | "VSI" | "MSI";
type TachographActivity =
  "DRIVING" | "BREAK" | "REST" | "AVAILABILITY" | "OTHER_WORK";
type TachographGen = "G1" | "G2V1" | "G2V2";

interface TachographBlockForm {
  blockId: string;
  activity: TachographActivity;
  startTimeIso: string;
  endTimeIso: string;
  countryCode: string;
  inVehicleCabRest?: boolean;
  borderCrossingRecordedG2V2?: boolean;
}

interface CabotageOpForm {
  operationId: string;
  hostMemberState: string;
  loadingTimeIso: string;
  unloadingTimeIso: string;
  consignmentRef: string;
}

interface MobilityAuditPayload {
  driverId: string;
  driverName: string;
  vehicle: {
    vehiclePlate: string;
    establishmentMemberState: string;
    lastReturnToHomeBaseIso: string;
    evaluationTimestampIso: string;
    tachographGeneration: TachographGen;
    imiPostingDeclarationId?: string;
  };
  weeklyContext: {
    priorWeekDrivingHours: number;
    previousWeekReducedWeeklyRestTaken?: boolean;
    uncompensatedReductionHours?: number;
  };
  tachographBlocks: TachographBlockForm[];
  incomingInternational?: {
    incomingCmrRef: string;
    originMemberState: string;
    hostMemberState: string;
    unloadedAtIso: string;
    hasEcmrProof: boolean;
  };
  plannedCabotageOperations: CabotageOpForm[];
  priorCabotage?: {
    lastCabotageUnloadingIso?: string;
    lastHostMemberState?: string;
  };
}

interface MobilityPreset {
  id: string;
  name: string;
  description: string;
  payload: MobilityAuditPayload;
}

interface MobilityFindingView {
  code: string;
  regulationRef: string;
  severity: ErruSeverity;
  erruPoints: number;
  category: string;
  description: string;
  remediationAction: string;
  immobilizeVehicle: boolean;
  prohibitCabotage: boolean;
}

interface MobilityAuditResponse {
  driverId: string;
  driverName: string;
  vehiclePlate: string;
  evaluatedAtIso: string;
  verdict:
    "COMPLIANT" | "WARNING" | "CABOTAGE_PROHIBITED" | "VEHICLE_IMMOBILIZED";
  erruRiskScore: number;
  highestSeverity: ErruSeverity | "NONE";
  daysSinceHomeBaseReturn: number;
  homeReturnOverdue: boolean;
  tachographSummary: {
    currentWeekDrivingHours: number;
    fortnightlyDrivingHours: number;
    remainingWeeklyHours: number;
    remainingFortnightlyHours: number;
    dailyExtensionsUsed: number;
    reducedDailyRestsUsed: number;
    maxContinuousDrivingHoursObserved: number;
    weeklyRestTakenHours: number;
    inCab45hRestViolation: boolean;
    borderCrossingsDetected: number;
    unrecordedBorderCrossings: number;
  };
  cabotageSummary: {
    operationsCount: number;
    maxAllowedOperations: number;
    coolingOffActive: boolean;
    coolingOffUnlockIso: string | null;
    hoursUntilCoolingOffEnds: number;
    cabotageAllowed: boolean;
    windowDeadlineIso: string | null;
  };
  findings: MobilityFindingView[];
}

const FALLBACK_PAYLOAD: MobilityAuditPayload = {
  driverId: "DRV-ES-1042",
  driverName: "Carlos Mendoza",
  vehicle: {
    vehiclePlate: "4821-MLG",
    establishmentMemberState: "ES",
    lastReturnToHomeBaseIso: "2026-05-18T08:00:00Z",
    evaluationTimestampIso: "2026-06-01T18:00:00Z",
    tachographGeneration: "G2V2",
    imiPostingDeclarationId: "IMI-ES-2026-88412",
  },
  weeklyContext: {
    priorWeekDrivingHours: 38,
  },
  tachographBlocks: [
    {
      blockId: "B1",
      activity: "DRIVING",
      startTimeIso: "2026-06-01T06:00:00Z",
      endTimeIso: "2026-06-01T08:30:00Z",
      countryCode: "ES",
    },
    {
      blockId: "B2",
      activity: "BREAK",
      startTimeIso: "2026-06-01T08:30:00Z",
      endTimeIso: "2026-06-01T08:45:00Z",
      countryCode: "ES",
    },
    {
      blockId: "B3",
      activity: "DRIVING",
      startTimeIso: "2026-06-01T08:45:00Z",
      endTimeIso: "2026-06-01T10:30:00Z",
      countryCode: "FR",
      borderCrossingRecordedG2V2: true,
    },
    {
      blockId: "B4",
      activity: "BREAK",
      startTimeIso: "2026-06-01T10:30:00Z",
      endTimeIso: "2026-06-01T11:00:00Z",
      countryCode: "FR",
    },
  ],
  incomingInternational: {
    incomingCmrRef: "ECMR-2026-5011",
    originMemberState: "ES",
    hostMemberState: "FR",
    unloadedAtIso: "2026-06-01T14:30:00Z",
    hasEcmrProof: true,
  },
  plannedCabotageOperations: [
    {
      operationId: "CAB-1",
      hostMemberState: "FR",
      loadingTimeIso: "2026-06-02T07:00:00Z",
      unloadingTimeIso: "2026-06-02T11:00:00Z",
      consignmentRef: "FR-LYO-MAR-01",
    },
  ],
};

const SEVERITY_BADGE_MAP: Record<ErruSeverity, string> = {
  MI: "bg-sky-500/20 text-sky-300 border-sky-500/30",
  SI: "bg-amber-500/20 text-amber-300 border-amber-500/30",
  VSI: "bg-orange-500/20 text-orange-300 border-orange-500/30",
  MSI: "bg-rose-500/20 text-rose-300 border-rose-500/40",
};

export const MobilityCompliance: React.FC = () => {
  const [presets, setPresets] = useState<MobilityPreset[]>([]);
  const [selectedPresetId, setSelectedPresetId] = useState<string>("");
  const [payload, setPayload] =
    useState<MobilityAuditPayload>(FALLBACK_PAYLOAD);
  const [result, setResult] = useState<MobilityAuditResponse | null>(null);
  const [isAuditing, setIsAuditing] = useState(false);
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
  } = useEngineEvaluations({ engineDomain: "MOBILITY_PACKAGE" });

  useEffect(() => {
    let mounted = true;
    const loadPresets = async () => {
      try {
        const res = await authFetch("/api/road-freight/mobility/presets");
        if (!res.ok) return;
        const data = (await res.json()) as { presets?: MobilityPreset[] };
        if (mounted && Array.isArray(data.presets) && data.presets.length > 0) {
          setPresets(data.presets);
          setSelectedPresetId(data.presets[0].id);
          setPayload(data.presets[0].payload);
        }
      } catch {
        // Fallback preset stays active if offline
      }
    };
    void loadPresets();
    return () => {
      mounted = false;
    };
  }, []);

  const handleRunAudit = async (overridePayload?: MobilityAuditPayload) => {
    const activePayload = overridePayload ?? payload;
    setIsAuditing(true);
    setErrorMessage(null);
    try {
      const res = await authFetch("/api/road-freight/mobility/audit", {
        method: "POST",
        body: JSON.stringify({
          shipmentId: selectedShipmentId,
          ...activePayload,
        }),
      });
      if (!res.ok) {
        const errBody = (await res.json().catch(() => ({}))) as {
          error?: string;
        };
        throw new Error(errBody.error || `HTTP ${res.status}`);
      }
      const data = (await res.json()) as MobilityAuditResponse & {
        _persistence?: unknown;
      };
      setResult(data);
      capturePersistenceMeta(data);
      refreshHistory();
    } catch (err: unknown) {
      setErrorMessage(
        err instanceof Error ? err.message : "Failed to run compliance audit",
      );
    } finally {
      setIsAuditing(false);
    }
  };

  const handleLoadEvaluation = (record: EngineEvaluationRecord) => {
    const inp = record.inputPayload as unknown as Partial<MobilityAuditPayload>;
    if (
      inp &&
      inp.driverId &&
      inp.vehicle &&
      inp.weeklyContext &&
      Array.isArray(inp.tachographBlocks) &&
      Array.isArray(inp.plannedCabotageOperations)
    ) {
      setPayload(inp as MobilityAuditPayload);
    }
    const res =
      record.resultPayload as unknown as Partial<MobilityAuditResponse>;
    if (res && res.verdict && res.tachographSummary && res.cabotageSummary) {
      setResult(res as MobilityAuditResponse);
    }
  };

  const handleSelectPreset = (id: string) => {
    setSelectedPresetId(id);
    const match = presets.find((p) => p.id === id);
    if (match) {
      setPayload(match.payload);
      void handleRunAudit(match.payload);
    }
  };

  const addCabotageOp = () => {
    const nextIdx = payload.plannedCabotageOperations.length + 1;
    setPayload({
      ...payload,
      plannedCabotageOperations: [
        ...payload.plannedCabotageOperations,
        {
          operationId: `CAB-${nextIdx}`,
          hostMemberState:
            payload.incomingInternational?.hostMemberState || "FR",
          loadingTimeIso: "2026-06-03T08:00:00Z",
          unloadingTimeIso: "2026-06-03T12:00:00Z",
          consignmentRef: `CAB-REF-0${nextIdx}`,
        },
      ],
    });
  };

  const removeCabotageOp = (idx: number) => {
    setPayload({
      ...payload,
      plannedCabotageOperations: payload.plannedCabotageOperations.filter(
        (_, i) => i !== idx,
      ),
    });
  };

  return (
    <div className="px-4 md:px-8 pb-8 space-y-6 z-10 relative">
      <EngineContextBar
        engineLabel="EU Mobility Package I"
        shipments={shipments}
        loadingShipments={loadingShipments}
        selectedShipmentId={selectedShipmentId}
        onSelectShipmentId={setSelectedShipmentId}
        activeShipment={activeShipment}
        evaluations={evaluations}
        loadingHistory={loadingHistory}
        onRefreshHistory={refreshHistory}
        onLoadEvaluation={handleLoadEvaluation}
        onUpdateStatus={updateStatus}
        lastPersistedMeta={lastPersistedMeta}
      />

      {/* Header Banner */}
      <div className="rounded-3xl border border-white/10 bg-slate-900/70 backdrop-blur-xl p-6 shadow-xl">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex items-start gap-4">
            <div className="p-3 rounded-2xl bg-indigo-500/20 text-indigo-300 border border-indigo-500/30">
              <ShieldCheck className="w-7 h-7" />
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-xl font-black text-white">
                  EU Mobility Package I — Tachograph, Cabotage Cooling-Off &
                  ERRU Auditor
                </h2>
                <span className="rounded-full bg-indigo-500/20 border border-indigo-500/30 px-2.5 py-0.5 text-xs font-bold text-indigo-300">
                  ADR 0078
                </span>
              </div>
              <p className="text-xs text-slate-400 mt-1">
                Reg (EC) 561/2006 (4.5h/15m+30m, 9h/10h 2x, 56h/90h, Art. 8(8)
                in-cab ban) · Reg (EC) 1072/2009 (3-in-7 + 96h cooling-off +
                8-wk return) · ERRU 2016/403
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            {presets.length > 0 && (
              <select
                value={selectedPresetId}
                onChange={(e) => handleSelectPreset(e.target.value)}
                className="rounded-xl bg-slate-950 border border-white/15 px-3 py-2 text-xs text-slate-200 focus:outline-none focus:border-indigo-500"
              >
                {presets.map((preset) => (
                  <option key={preset.id} value={preset.id}>
                    {preset.name}
                  </option>
                ))}
              </select>
            )}
            <button
              onClick={() => void handleRunAudit()}
              disabled={isAuditing}
              className="px-4 py-2.5 rounded-xl font-bold text-xs bg-gradient-to-r from-indigo-600 to-emerald-600 hover:from-indigo-500 hover:to-emerald-500 text-white shadow-lg flex items-center gap-2 transition-all cursor-pointer"
            >
              <Play className="w-4 h-4" />
              {isAuditing ? "Auditing..." : "Run Mobility Audit"}
            </button>
          </div>
        </div>
      </div>

      {errorMessage && (
        <div className="p-4 rounded-2xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs font-semibold">
          {errorMessage}
        </div>
      )}

      {/* Configuration Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Driver & Vehicle Establishment */}
        <div className="rounded-3xl border border-white/10 bg-slate-900/60 p-5 space-y-4">
          <div className="flex items-center gap-2 text-sm font-bold text-white border-b border-white/10 pb-3">
            <Truck className="w-4 h-4 text-amber-400" />
            Driver, Vehicle Return & Smart Tachograph Setup
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs">
            <div>
              <label className="text-[11px] text-slate-400 block mb-1">
                Driver Name
              </label>
              <input
                type="text"
                value={payload.driverName}
                onChange={(e) =>
                  setPayload({ ...payload, driverName: e.target.value })
                }
                className="w-full rounded-lg bg-slate-950 border border-white/10 px-2.5 py-1.5 text-white"
              />
            </div>
            <div>
              <label className="text-[11px] text-slate-400 block mb-1">
                Vehicle Plate
              </label>
              <input
                type="text"
                value={payload.vehicle.vehiclePlate}
                onChange={(e) =>
                  setPayload({
                    ...payload,
                    vehicle: {
                      ...payload.vehicle,
                      vehiclePlate: e.target.value,
                    },
                  })
                }
                className="w-full rounded-lg bg-slate-950 border border-white/10 px-2.5 py-1.5 text-white"
              />
            </div>
            <div>
              <label className="text-[11px] text-slate-400 block mb-1">
                Home Country
              </label>
              <input
                type="text"
                value={payload.vehicle.establishmentMemberState}
                onChange={(e) =>
                  setPayload({
                    ...payload,
                    vehicle: {
                      ...payload.vehicle,
                      establishmentMemberState: e.target.value.toUpperCase(),
                    },
                  })
                }
                className="w-full rounded-lg bg-slate-950 border border-white/10 px-2.5 py-1.5 text-white"
              />
            </div>
            <div>
              <label className="text-[11px] text-slate-400 block mb-1">
                Prior Week Drive (h)
              </label>
              <input
                type="number"
                value={payload.weeklyContext.priorWeekDrivingHours}
                onChange={(e) =>
                  setPayload({
                    ...payload,
                    weeklyContext: {
                      ...payload.weeklyContext,
                      priorWeekDrivingHours: Number(e.target.value),
                    },
                  })
                }
                className="w-full rounded-lg bg-slate-950 border border-white/10 px-2.5 py-1.5 text-white"
              />
            </div>
            <div>
              <label className="text-[11px] text-slate-400 block mb-1">
                Tachograph Gen
              </label>
              <select
                value={payload.vehicle.tachographGeneration}
                onChange={(e) =>
                  setPayload({
                    ...payload,
                    vehicle: {
                      ...payload.vehicle,
                      tachographGeneration: e.target.value as TachographGen,
                    },
                  })
                }
                className="w-full rounded-lg bg-slate-950 border border-white/10 px-2.5 py-1.5 text-white"
              >
                <option value="G2V2">G2V2 Smart Tachograph v2</option>
                <option value="G2V1">G2V1 Smart Tachograph v1</option>
                <option value="G1">G1 Legacy Tachograph</option>
              </select>
            </div>
            <div>
              <label className="text-[11px] text-slate-400 block mb-1">
                IMI Posting ID
              </label>
              <input
                type="text"
                placeholder="Missing -> VSI"
                value={payload.vehicle.imiPostingDeclarationId || ""}
                onChange={(e) =>
                  setPayload({
                    ...payload,
                    vehicle: {
                      ...payload.vehicle,
                      imiPostingDeclarationId: e.target.value,
                    },
                  })
                }
                className="w-full rounded-lg bg-slate-950 border border-white/10 px-2.5 py-1.5 text-white"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs pt-2 border-t border-white/10">
            <div>
              <label className="text-[11px] text-slate-400 block mb-1">
                Last Return to Home Base (8-Wk Cap)
              </label>
              <input
                type="text"
                value={payload.vehicle.lastReturnToHomeBaseIso}
                onChange={(e) =>
                  setPayload({
                    ...payload,
                    vehicle: {
                      ...payload.vehicle,
                      lastReturnToHomeBaseIso: e.target.value,
                    },
                  })
                }
                className="w-full rounded-lg bg-slate-950 border border-white/10 px-2.5 py-1.5 text-white font-mono"
              />
            </div>
            <div>
              <label className="text-[11px] text-slate-400 block mb-1">
                Prior Host Cabotage End (96h Cooling-Off)
              </label>
              <input
                type="text"
                placeholder="None"
                value={payload.priorCabotage?.lastCabotageUnloadingIso || ""}
                onChange={(e) =>
                  setPayload({
                    ...payload,
                    priorCabotage: {
                      ...payload.priorCabotage,
                      lastHostMemberState:
                        payload.priorCabotage?.lastHostMemberState ||
                        payload.incomingInternational?.hostMemberState ||
                        "FR",
                      lastCabotageUnloadingIso: e.target.value || undefined,
                    },
                  })
                }
                className="w-full rounded-lg bg-slate-950 border border-white/10 px-2.5 py-1.5 text-white font-mono"
              />
            </div>
          </div>
        </div>

        {/* Cabotage Roster */}
        <div className="rounded-3xl border border-white/10 bg-slate-900/60 p-5 space-y-4">
          <div className="flex items-center justify-between border-b border-white/10 pb-3">
            <div className="flex items-center gap-2 text-sm font-bold text-white">
              <Globe2 className="w-4 h-4 text-emerald-400" />
              Cabotage Roster (Max 3-in-7) & Cooling-Off Check
            </div>
            <button
              onClick={addCabotageOp}
              className="text-xs px-2.5 py-1 rounded-lg bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 hover:bg-emerald-500/30 flex items-center gap-1 cursor-pointer"
            >
              <PlusCircle className="w-3.5 h-3.5" /> Add Drop
            </button>
          </div>

          {payload.plannedCabotageOperations.length === 0 ? (
            <div className="text-xs text-slate-400 py-8 text-center">
              No cabotage drops scheduled (pure bilateral / international
              corridor).
            </div>
          ) : (
            <div className="space-y-2 max-h-56 overflow-y-auto pr-1">
              {payload.plannedCabotageOperations.map((op, idx) => (
                <div
                  key={`${op.operationId}-${idx}`}
                  className="grid grid-cols-12 gap-2 items-center bg-slate-950/70 p-2.5 rounded-xl border border-white/10 text-xs"
                >
                  <span className="col-span-2 font-mono font-bold text-emerald-300">
                    {op.operationId}
                  </span>
                  <span className="col-span-2 text-slate-300 font-semibold">
                    {op.hostMemberState}
                  </span>
                  <span className="col-span-3 text-slate-400 truncate">
                    {op.consignmentRef}
                  </span>
                  <span className="col-span-4 text-slate-400 font-mono text-[10px] truncate">
                    {op.loadingTimeIso}
                  </span>
                  <button
                    onClick={() => removeCabotageOp(idx)}
                    className="col-span-1 text-rose-400 hover:text-rose-300 flex justify-end cursor-pointer"
                    aria-label="Remove cabotage operation"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Audit Verdict & Metrics Output */}
      {result && (
        <div className="space-y-5">
          <div
            className={`rounded-3xl p-5 border shadow-xl flex flex-col md:flex-row md:items-center justify-between gap-4 ${
              result.verdict === "COMPLIANT"
                ? "bg-emerald-500/10 border-emerald-500/30"
                : result.verdict === "WARNING"
                  ? "bg-amber-500/10 border-amber-500/30"
                  : "bg-rose-500/10 border-rose-500/40"
            }`}
          >
            <div className="flex items-center gap-4">
              {result.verdict === "COMPLIANT" ? (
                <ShieldCheck className="w-8 h-8 text-emerald-400 shrink-0" />
              ) : result.verdict === "WARNING" ? (
                <AlertTriangle className="w-8 h-8 text-amber-400 shrink-0" />
              ) : (
                <XCircle className="w-8 h-8 text-rose-400 shrink-0" />
              )}
              <div>
                <div className="text-xs uppercase font-bold tracking-wider text-slate-400">
                  Mobility Package Verdict ({result.vehiclePlate})
                </div>
                <div className="text-xl font-black text-white">
                  {result.verdict.replace(/_/g, " ")}
                </div>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 text-xs">
              <div className="bg-slate-950/70 px-3 py-2 rounded-xl border border-white/10">
                <span className="text-slate-400 block">ERRU Score</span>
                <span className="text-base font-black text-white">
                  {result.erruRiskScore} pts ({result.highestSeverity})
                </span>
              </div>
              <div className="bg-slate-950/70 px-3 py-2 rounded-xl border border-white/10">
                <span className="text-slate-400 block">Week / 2-Wk</span>
                <span className="text-base font-black text-amber-300">
                  {result.tachographSummary.currentWeekDrivingHours}h /{" "}
                  {result.tachographSummary.fortnightlyDrivingHours}h
                </span>
              </div>
              <div className="bg-slate-950/70 px-3 py-2 rounded-xl border border-white/10">
                <span className="text-slate-400 block">8-Week Return</span>
                <span
                  className={`text-base font-black ${
                    result.homeReturnOverdue
                      ? "text-rose-400"
                      : "text-emerald-400"
                  }`}
                >
                  {result.daysSinceHomeBaseReturn}d / 56d
                </span>
              </div>
              <div className="bg-slate-950/70 px-3 py-2 rounded-xl border border-white/10">
                <span className="text-slate-400 block">Cabotage Gate</span>
                <span
                  className={`text-base font-black ${
                    result.cabotageSummary.cabotageAllowed
                      ? "text-emerald-400"
                      : "text-rose-400"
                  }`}
                >
                  {result.cabotageSummary.cabotageAllowed
                    ? "CLEARED"
                    : "BLOCKED"}
                </span>
              </div>
            </div>
          </div>

          {/* Findings List */}
          <div className="rounded-3xl border border-white/10 bg-slate-900/60 p-5 space-y-3">
            <div className="flex items-center justify-between border-b border-white/10 pb-3">
              <div className="flex items-center gap-2 text-sm font-bold text-white">
                <Clock className="w-4 h-4 text-indigo-400" />
                Regulatory Findings & Remediation Directives (
                {result.findings.length})
              </div>
            </div>

            {result.findings.length === 0 ? (
              <div className="p-6 text-center text-xs text-emerald-300 font-semibold">
                All EC 561/2006 driving/rest rules, Reg 1072/2009 cabotage
                quotas, 96h cooling-off, and G2V2/IMI gates satisfied.
              </div>
            ) : (
              <div className="space-y-2.5">
                {result.findings.map((finding, idx) => (
                  <div
                    key={`${finding.code}-${idx}`}
                    className="p-4 rounded-2xl bg-slate-950/80 border border-white/10 space-y-1.5 content-visibility-auto"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span
                          className={`px-2 py-0.5 rounded text-[10px] font-black border ${SEVERITY_BADGE_MAP[finding.severity]}`}
                        >
                          {finding.severity} (+{finding.erruPoints} pts)
                        </span>
                        <span className="font-mono text-xs font-bold text-white">
                          {finding.code}
                        </span>
                      </div>
                      <span className="text-[11px] text-slate-400">
                        {finding.regulationRef}
                      </span>
                    </div>
                    <p className="text-xs text-slate-300">
                      {finding.description}
                    </p>
                    <p className="text-[11px] text-indigo-300 font-medium">
                      Remediation: {finding.remediationAction}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
