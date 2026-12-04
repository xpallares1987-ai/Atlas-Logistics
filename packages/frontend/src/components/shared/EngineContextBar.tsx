/**
 * @file EngineContextBar.tsx
 * @description Shared relational SQLite shipment selector and persisted Evaluation History drawer
 * bound to `/api/engine-evaluations` across all sovereign engine tabs (ADR 0077).
 * @module @atlas/frontend/components/shared/EngineContextBar
 * @see {@link docs/adr/0077-unified-engine-evaluation-persistence-and-live-entity-binding.md}
 */

import { useState } from "react";
import {
  Database,
  History,
  RefreshCw,
  ShieldCheck,
  ChevronDown,
  ChevronUp,
  RotateCcw,
} from "lucide-react";
import type { Shipment } from "../../hooks/useShipments";
import type {
  EngineEvaluationRecord,
  EngineEvaluationStatus,
} from "../../hooks/useEngineEvaluations";

export interface EngineContextBarProps {
  engineLabel: string;
  shipments: Shipment[];
  loadingShipments: boolean;
  selectedShipmentId: string;
  onSelectShipmentId: (id: string) => void;
  activeShipment: Shipment | null;
  evaluations: EngineEvaluationRecord[];
  loadingHistory: boolean;
  onRefreshHistory: () => void;
  onLoadEvaluation?: (record: EngineEvaluationRecord) => void;
  onUpdateStatus?: (
    id: string,
    status: EngineEvaluationStatus,
  ) => Promise<void>;
  lastPersistedMeta?: {
    evaluationId?: string | null;
    persistedAt?: string | null;
    auditSealSha256?: string | null;
  } | null;
}

const STATUS_BADGE_MAP: Record<EngineEvaluationStatus, string> = {
  EVALUATED: "bg-slate-700/60 text-slate-200 border-slate-600",
  DRAFT_DOSSIER: "bg-amber-500/20 text-amber-300 border-amber-500/30",
  FILED: "bg-cyan-500/20 text-cyan-300 border-cyan-500/30",
  DISPUTED: "bg-rose-500/20 text-rose-300 border-rose-500/30",
  APPROVED: "bg-emerald-500/20 text-emerald-300 border-emerald-500/30",
  ARCHIVED: "bg-slate-800 text-slate-400 border-slate-700",
};

export function EngineContextBar({
  engineLabel,
  shipments,
  loadingShipments,
  selectedShipmentId,
  onSelectShipmentId,
  activeShipment,
  evaluations,
  loadingHistory,
  onRefreshHistory,
  onLoadEvaluation,
  onUpdateStatus,
  lastPersistedMeta,
}: EngineContextBarProps) {
  const [drawerOpen, setDrawerOpen] = useState(false);

  return (
    <div className="rounded-xl bg-slate-900/90 border border-slate-800 p-3.5 space-y-3">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <Database className="w-5 h-5 text-emerald-400 shrink-0" />
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[11px] font-bold uppercase tracking-wider text-emerald-400">
                Live SQLite WAL Entity Context · {engineLabel}
              </span>
              {lastPersistedMeta?.evaluationId && (
                <span className="inline-flex items-center gap-1 text-[10px] px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 font-mono">
                  <ShieldCheck className="w-3 h-3" />
                  Saved {lastPersistedMeta.evaluationId}
                </span>
              )}
            </div>
            <p className="text-xs text-slate-300 mt-0.5">
              {activeShipment
                ? `${activeShipment.id} — ${activeShipment.origin || "ORIGIN"} ➔ ${activeShipment.destination || "DEST"} (${activeShipment.status})`
                : loadingShipments
                  ? "Loading live shipments from SQLite..."
                  : `${selectedShipmentId} (Canonical fallback)`}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Active Shipment Selector"
            value={selectedShipmentId}
            onChange={(e) => onSelectShipmentId(e.target.value)}
            className="bg-slate-950 border border-slate-700 text-xs text-slate-200 rounded-lg px-3 py-1.5 focus:outline-none focus:ring-1 focus:ring-emerald-500"
          >
            {shipments.length === 0 ? (
              <option value="sh_demo_01">
                sh_demo_01 (Canonical Shipment)
              </option>
            ) : (
              shipments.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.trackingNumber ? `${s.trackingNumber} (${s.id})` : s.id} —{" "}
                  {s.origin || "?"} ➔ {s.destination || "?"}
                </option>
              ))
            )}
          </select>

          <button
            type="button"
            onClick={() => setDrawerOpen((prev) => !prev)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 transition-colors"
          >
            <History className="w-3.5 h-3.5 text-cyan-400" />
            Saved Audit History ({evaluations.length})
            {drawerOpen ? (
              <ChevronUp className="w-3.5 h-3.5" />
            ) : (
              <ChevronDown className="w-3.5 h-3.5" />
            )}
          </button>

          <button
            type="button"
            onClick={onRefreshHistory}
            disabled={loadingHistory}
            aria-label="Refresh evaluation history"
            className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 border border-slate-700 transition-colors disabled:opacity-50"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 ${loadingHistory ? "animate-spin" : ""}`}
            />
          </button>
        </div>
      </div>

      {drawerOpen && (
        <div className="pt-3 border-t border-slate-800 space-y-2 max-h-64 overflow-y-auto">
          {evaluations.length === 0 ? (
            <p className="text-xs text-slate-400 py-2">
              No persisted evaluations found for {selectedShipmentId}. Execute
              an evaluation or generate a dossier to persist to SQLite WAL.
            </p>
          ) : (
            evaluations.map((ev) => (
              <div
                key={ev.id}
                className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 p-2.5 rounded-lg bg-slate-950/80 border border-slate-800 text-xs"
              >
                <div className="space-y-0.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono font-bold text-slate-200">
                      {ev.referenceCode || ev.id}
                    </span>
                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-800 text-slate-300 font-mono">
                      {ev.engineAction}
                    </span>
                    <span
                      className={`text-[10px] px-2 py-0.5 rounded-full border font-semibold ${
                        STATUS_BADGE_MAP[ev.status] ??
                        STATUS_BADGE_MAP.EVALUATED
                      }`}
                    >
                      {ev.status}
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-400 font-mono">
                    ID: {ev.id}
                    {ev.auditSealSha256
                      ? ` · SHA-256: ${ev.auditSealSha256.slice(0, 12)}…`
                      : ""}
                    {ev.linkedEntityTable
                      ? ` · Sync: ${ev.linkedEntityTable}/${ev.linkedEntityId}`
                      : ""}
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {onUpdateStatus && ev.status !== "APPROVED" && (
                    <button
                      type="button"
                      onClick={() => void onUpdateStatus(ev.id, "APPROVED")}
                      className="px-2 py-1 rounded bg-emerald-600/20 hover:bg-emerald-600/30 text-emerald-300 border border-emerald-500/30 text-[11px] font-semibold"
                    >
                      Approve
                    </button>
                  )}
                  {onLoadEvaluation && (
                    <button
                      type="button"
                      onClick={() => onLoadEvaluation(ev)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-cyan-600/20 hover:bg-cyan-600/30 text-cyan-300 border border-cyan-500/30 text-[11px] font-semibold"
                    >
                      <RotateCcw className="w-3 h-3" />
                      Load Run
                    </button>
                  )}
                </div>
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
}
