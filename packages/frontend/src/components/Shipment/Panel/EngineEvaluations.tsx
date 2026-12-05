/**
 * @file EngineEvaluations.tsx
 * @description Cross-engine Sovereign Evaluation Audit Console embedded in Shipment 360 Audit tab.
 * Queries `/api/engine-evaluations?shipmentId=...`, supports domain filtering, keyword search,
 * SHA-256 audit seal verification, JSON/XML payload inspection, inline workflow status updates,
 * and direct deep-linking to each domain engine tab (ADR 0077).
 * @module @atlas/frontend/components/Shipment/Panel
 * @see {@link docs/adr/0077-unified-engine-evaluation-persistence-and-live-entity-binding.md}
 */

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import {
  Cpu,
  ExternalLink,
  RefreshCw,
  Search,
  ShieldCheck,
  Database,
} from "lucide-react";
import { authFetch } from "../../../lib/api";
import type {
  EngineEvaluationRecord,
  EngineEvaluationStatus,
} from "../../../hooks/useEngineEvaluations";
import {
  buildEngineModuleHref,
  getEngineDomainMeta,
} from "../../../utils/engine-domain-links";

const EVALUATION_STATUSES: readonly EngineEvaluationStatus[] = [
  "EVALUATED",
  "DRAFT_DOSSIER",
  "FILED",
  "DISPUTED",
  "APPROVED",
  "ARCHIVED",
] as const;

const STATUS_STYLE_MAP: Record<EngineEvaluationStatus, string> = {
  EVALUATED: "bg-slate-800 text-slate-200 border-slate-700",
  DRAFT_DOSSIER: "bg-amber-500/15 text-amber-300 border-amber-500/30",
  FILED: "bg-cyan-500/15 text-cyan-300 border-cyan-500/30",
  DISPUTED: "bg-rose-500/15 text-rose-300 border-rose-500/30",
  APPROVED: "bg-emerald-500/15 text-emerald-300 border-emerald-500/30",
  ARCHIVED: "bg-slate-900 text-slate-400 border-slate-700",
};

export interface EngineEvaluationsPanelProps {
  shipmentId: string;
}

export const EngineEvaluationsPanel: React.FC<EngineEvaluationsPanelProps> = ({
  shipmentId,
}) => {
  const [records, setRecords] = useState<EngineEvaluationRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedDomain, setSelectedDomain] = useState<string>("ALL");
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [updatingId, setUpdatingId] = useState<string | null>(null);

  const loadEvaluations = useCallback(async () => {
    if (!shipmentId) return;
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({
        shipmentId,
        limit: "100",
      });
      const res = await authFetch(
        `/api/engine-evaluations?${params.toString()}`,
      );
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      const json = (await res.json()) as {
        items?: EngineEvaluationRecord[];
      };
      setRecords(Array.isArray(json.items) ? json.items : []);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Failed to load persisted engine evaluations",
      );
    } finally {
      setLoading(false);
    }
  }, [shipmentId]);

  useEffect(() => {
    setSelectedDomain("ALL");
    void loadEvaluations();
  }, [loadEvaluations]);

  const handleStatusChange = async (
    evaluationId: string,
    nextStatus: EngineEvaluationStatus,
  ) => {
    setUpdatingId(evaluationId);
    setError(null);
    try {
      const res = await authFetch(
        `/api/engine-evaluations/${encodeURIComponent(evaluationId)}/status`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ status: nextStatus }),
        },
      );
      if (!res.ok) {
        throw new Error(`Status update failed (HTTP ${res.status})`);
      }
      setRecords((prev) =>
        prev.map((item) =>
          item.id === evaluationId ? { ...item, status: nextStatus } : item,
        ),
      );
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Failed to update evaluation status",
      );
    } finally {
      setUpdatingId(null);
    }
  };

  const domainCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const rec of records) {
      counts.set(rec.engineDomain, (counts.get(rec.engineDomain) ?? 0) + 1);
    }
    return Array.from(counts.entries()).sort((a, b) =>
      a[0].localeCompare(b[0]),
    );
  }, [records]);

  const filteredRecords = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return records.filter((rec) => {
      if (selectedDomain !== "ALL" && rec.engineDomain !== selectedDomain) {
        return false;
      }
      if (!q) return true;
      const meta = getEngineDomainMeta(rec.engineDomain);
      const haystack = [
        rec.id,
        rec.engineDomain,
        meta?.label ?? "",
        rec.engineAction,
        rec.referenceCode ?? "",
        rec.linkedEntityTable ?? "",
        rec.linkedEntityId ?? "",
      ]
        .join(" ")
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [records, selectedDomain, searchQuery]);

  const sealedCount = useMemo(
    () => records.filter((r) => Boolean(r.auditSealSha256)).length,
    [records],
  );

  return (
    <section
      data-testid="shipment-engine-evaluations-panel"
      className="rounded-2xl bg-slate-900/70 border border-slate-800 p-4 space-y-4"
    >
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-bold text-slate-100 flex items-center gap-2">
            <Cpu className="w-4 h-4 text-emerald-400" />
            Sovereign Engine Evaluations Ledger (ADR 0077)
          </h3>
          <p className="text-xs text-slate-400">
            Cryptographically sealed calculation runs, regulatory dossiers, and
            normalized table links persisted in SQLite WAL for{" "}
            <span className="font-mono text-emerald-300">{shipmentId}</span>.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span className="px-2.5 py-1 rounded-lg bg-slate-950 border border-slate-800 text-[11px] font-mono text-slate-300">
            Runs: {records.length} · Domains: {domainCounts.length} · Sealed:{" "}
            {sealedCount}
          </span>
          <button
            type="button"
            onClick={() => void loadEvaluations()}
            disabled={loading}
            className="px-2.5 py-1 text-[11px] rounded-lg bg-slate-800 text-slate-200 hover:bg-slate-700 flex items-center gap-1 cursor-pointer disabled:opacity-60"
          >
            <RefreshCw className={`w-3 h-3 ${loading ? "animate-spin" : ""}`} />
            Refresh Engines
          </button>
        </div>
      </div>

      {/* Filters Row */}
      <div className="flex flex-col lg:flex-row gap-2.5">
        <div className="relative flex-1">
          <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            aria-label="Filter engine evaluations"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search reference code, action, seal, or engine domain..."
            className="w-full bg-slate-950 border border-slate-800 rounded-lg pl-8 pr-3 py-1.5 text-xs text-slate-200 placeholder:text-slate-500 focus:outline-none focus:ring-1 focus:ring-emerald-500"
          />
        </div>

        <select
          aria-label="Filter by engine domain"
          value={selectedDomain}
          onChange={(e) => setSelectedDomain(e.target.value)}
          className="bg-slate-950 border border-slate-800 rounded-lg px-3 py-1.5 text-xs text-slate-200 focus:outline-none focus:ring-1 focus:ring-emerald-500"
        >
          <option value="ALL">All Engine Domains ({records.length})</option>
          {domainCounts.map(([domain, count]) => (
            <option key={domain} value={domain}>
              {getEngineDomainMeta(domain)?.label ?? domain} ({count})
            </option>
          ))}
        </select>
      </div>

      {error && (
        <div className="p-2.5 rounded-lg bg-rose-950/50 border border-rose-500/30 text-xs text-rose-300">
          {error}
        </div>
      )}

      {loading && records.length === 0 ? (
        <div className="p-8 text-center text-xs text-slate-500">
          Loading persisted engine evaluations from SQLite WAL...
        </div>
      ) : filteredRecords.length === 0 ? (
        <div className="p-6 text-center text-xs text-slate-500 bg-slate-950/60 rounded-xl border border-slate-800">
          No engine evaluations match the current filter for {shipmentId}.
        </div>
      ) : (
        <div className="space-y-2.5">
          {filteredRecords.map((rec) => {
            const meta = getEngineDomainMeta(rec.engineDomain);
            const deepLink = buildEngineModuleHref(
              rec.engineDomain,
              rec.shipmentId ?? shipmentId,
            );

            return (
              <div
                key={rec.id}
                data-testid={`engine-eval-card-${rec.id}`}
                className="p-3.5 rounded-xl bg-slate-950/80 border border-slate-800 space-y-2.5"
              >
                <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="px-2 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/30 text-[10px] font-bold text-emerald-300 font-mono">
                      {rec.engineDomain}
                    </span>
                    {meta && (
                      <span className="text-xs font-semibold text-slate-200">
                        {meta.label}
                      </span>
                    )}
                    <span className="text-[11px] font-mono text-indigo-300">
                      {rec.engineAction}
                    </span>
                    {rec.referenceCode && (
                      <span className="text-[11px] font-mono text-slate-400">
                        Ref: {rec.referenceCode}
                      </span>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      aria-label={`Status for ${rec.id}`}
                      value={rec.status}
                      disabled={updatingId === rec.id}
                      onChange={(e) =>
                        void handleStatusChange(
                          rec.id,
                          e.target.value as EngineEvaluationStatus,
                        )
                      }
                      className={`px-2 py-1 rounded border text-[11px] font-semibold focus:outline-none cursor-pointer ${STATUS_STYLE_MAP[rec.status]}`}
                    >
                      {EVALUATION_STATUSES.map((st) => (
                        <option
                          key={st}
                          value={st}
                          className="bg-slate-950 text-slate-200"
                        >
                          {st}
                        </option>
                      ))}
                    </select>

                    {deepLink && (
                      <Link
                        to={deepLink}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-indigo-500/15 hover:bg-indigo-500/25 border border-indigo-500/30 text-[11px] font-semibold text-indigo-300 transition-colors"
                      >
                        Open Engine Tab
                        <ExternalLink className="w-3 h-3" />
                      </Link>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-400 font-mono">
                  <span>ID: {rec.id}</span>
                  <span>•</span>
                  <span>
                    Created: {new Date(rec.createdAt).toLocaleString()}
                  </span>
                  {rec.auditSealSha256 && (
                    <>
                      <span>•</span>
                      <span
                        title={rec.auditSealSha256}
                        className="inline-flex items-center gap-1 text-emerald-300"
                      >
                        <ShieldCheck className="w-3 h-3" />
                        SHA-256: {rec.auditSealSha256.slice(0, 14)}...
                      </span>
                    </>
                  )}
                  {rec.linkedEntityTable && rec.linkedEntityId && (
                    <>
                      <span>•</span>
                      <span className="inline-flex items-center gap-1 text-cyan-300">
                        <Database className="w-3 h-3" />
                        {rec.linkedEntityTable}:{rec.linkedEntityId}
                      </span>
                    </>
                  )}
                </div>

                <div className="flex flex-wrap gap-3 text-[11px]">
                  <details className="flex-1 min-w-[220px]">
                    <summary className="cursor-pointer text-slate-400 hover:text-slate-200 font-mono">
                      Result Payload JSON
                    </summary>
                    <pre className="mt-1.5 p-2 rounded bg-slate-900 border border-slate-800 overflow-x-auto text-[10px] text-slate-300 max-h-56">
                      {JSON.stringify(rec.resultPayload, null, 2)}
                    </pre>
                  </details>

                  <details className="flex-1 min-w-[220px]">
                    <summary className="cursor-pointer text-slate-400 hover:text-slate-200 font-mono">
                      Input Payload JSON
                    </summary>
                    <pre className="mt-1.5 p-2 rounded bg-slate-900 border border-slate-800 overflow-x-auto text-[10px] text-slate-400 max-h-56">
                      {JSON.stringify(rec.inputPayload, null, 2)}
                    </pre>
                  </details>

                  {rec.xmlEnvelope && (
                    <details className="w-full">
                      <summary className="cursor-pointer text-amber-300 hover:text-amber-200 font-mono">
                        Regulatory XML / Envelope
                      </summary>
                      <pre className="mt-1.5 p-2 rounded bg-slate-900 border border-slate-800 overflow-x-auto text-[10px] text-amber-200/90 max-h-56">
                        {rec.xmlEnvelope}
                      </pre>
                    </details>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
};
