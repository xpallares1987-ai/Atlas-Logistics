/**
 * @file ReleaseReadiness.tsx
 * @description ADR 0086 Customs & EU CBAM 4-Gate Cargo Release Readiness Panel
 * with dynamic SQLite shipment selector, Annex I CN verification diagnostics,
 * planned duty/CBAM accrual ledger, and one-click Cargo Release authorization.
 * @module @atlas/frontend/components/CustomsClearance/Panel/ReleaseReadiness
 * @see {@link docs/adr/0086-customs-cbam-duty-accrual-and-cargo-release-cohesion.md}
 */

import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  CheckCircle2,
  Leaf,
  Loader2,
  Lock,
  RefreshCw,
  ShieldCheck,
  XCircle,
} from "lucide-react";
import { resolveApiUrl } from "../../../hooks/useApiQuery";

// ==== 1. TYPES ====

interface ShipmentOption {
  id: string;
  trackingNumber?: string | null;
  status?: string;
  origin?: string | null;
  destination?: string | null;
}

interface ReleaseGateEvaluation {
  gate:
    | "CUSTOMS_CLEARANCE"
    | "CBAM_CN_VERIFICATION"
    | "ZERO_MARKUP_DISBURSEMENTS"
    | "CREDIT_HOLD";
  status: "PASS" | "BLOCKED" | "NOT_APPLICABLE";
  code: string;
  message: string;
}

interface PlannedCostAccrual {
  costCategory: "CUSTOMS_DUTY" | "CBAM_LIABILITY";
  sourceType: "CUSTOMS_CLEARANCE";
  sourceEntityId: string;
  description: string;
  amountCents: number;
  currency: "EUR";
}

interface CargoReleaseAssessment {
  shipmentId: string;
  companyId: string;
  overallStatus: "READY" | "BLOCKED";
  canAuthorizeRelease: boolean;
  blockingCodes: string[];
  gates: ReleaseGateEvaluation[];
  cbamRequired: boolean;
  matchedCbamCnCodes: string[];
  plannedAccruals: PlannedCostAccrual[];
  totals: {
    dutyAndVatCents: number;
    cbamLiabilityCents: number;
    totalLandedComplianceCents: number;
    currency: "EUR";
  };
}

interface ShipmentReleaseReadinessResponse {
  shipmentId: string;
  companyId: string;
  shipmentStatus: string;
  trackingNumber: string | null;
  eexCarbonPriceEur: number | null;
  existingAccruedCostCount: number;
  assessment: CargoReleaseAssessment;
}

interface AuthorizeReleaseResponse {
  shipmentId: string;
  authorized: boolean;
  authorizedAt: string;
  postedCostIds: string[];
  skippedExistingCostIds: string[];
}

export interface ReleaseReadinessProps {
  initialShipmentId?: string;
}

// ==== 2. HELPERS ====

const GATE_LABELS: Record<ReleaseGateEvaluation["gate"], string> = {
  CUSTOMS_CLEARANCE: "1. Customs DUA / MRN Levante",
  CBAM_CN_VERIFICATION: "2. EU CBAM Annex I CN Verification",
  ZERO_MARKUP_DISBURSEMENTS: "3. Zero-Markup Disbursements (Suplidos)",
  CREDIT_HOLD: "4. O2C Credit-Hold Soft-Gate (ADR 0085)",
};

function formatEurFromCents(cents: number): string {
  return new Intl.NumberFormat("en-IE", {
    style: "currency",
    currency: "EUR",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format((Number.isFinite(cents) ? cents : 0) / 100);
}

async function fetchShipmentsList(): Promise<ShipmentOption[]> {
  const res = await fetch(resolveApiUrl("/shipments"), {
    credentials: "include",
  });
  if (!res.ok) {
    return [];
  }
  const data = (await res.json()) as
    | ShipmentOption[]
    | { data?: ShipmentOption[]; shipments?: ShipmentOption[] };
  if (Array.isArray(data)) return data;
  if (Array.isArray(data.data)) return data.data;
  if (Array.isArray(data.shipments)) return data.shipments;
  return [];
}

async function fetchReleaseReadiness(
  shipmentId: string,
): Promise<ShipmentReleaseReadinessResponse> {
  const res = await fetch(
    resolveApiUrl(
      `/customs/release-readiness/${encodeURIComponent(shipmentId)}`,
    ),
    { credentials: "include" },
  );
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(body.error || `HTTP ${res.status}`);
  }
  return (await res.json()) as ShipmentReleaseReadinessResponse;
}

async function postAuthorizeRelease(
  shipmentId: string,
): Promise<AuthorizeReleaseResponse> {
  const res = await fetch(
    resolveApiUrl(
      `/customs/release-readiness/${encodeURIComponent(shipmentId)}/authorize-release`,
    ),
    {
      method: "POST",
      credentials: "include",
    },
  );
  const body = (await res
    .json()
    .catch(() => ({}))) as AuthorizeReleaseResponse & {
    error?: string;
  };
  if (!res.ok) {
    throw new Error(body.error || `Release blocked (HTTP ${res.status})`);
  }
  return body;
}

// ==== 3. COMPONENT ====

export function ReleaseReadiness({ initialShipmentId }: ReleaseReadinessProps) {
  const queryClient = useQueryClient();
  const [selectedShipmentId, setSelectedShipmentId] = useState<string>(
    initialShipmentId || "sh_demo_01",
  );
  const [feedback, setFeedback] = useState<{
    kind: "success" | "error";
    text: string;
  } | null>(null);

  useEffect(() => {
    if (initialShipmentId) {
      setSelectedShipmentId(initialShipmentId);
    }
  }, [initialShipmentId]);

  const { data: shipments = [] } = useQuery({
    queryKey: ["shipments", "release-readiness-selector"],
    queryFn: fetchShipmentsList,
  });

  const {
    data: readiness,
    isLoading,
    isFetching,
    error,
    refetch,
  } = useQuery({
    queryKey: ["customs-release-readiness", selectedShipmentId],
    queryFn: () => fetchReleaseReadiness(selectedShipmentId),
    enabled: Boolean(selectedShipmentId),
  });

  const authorizeMutation = useMutation({
    mutationFn: () => postAuthorizeRelease(selectedShipmentId),
    onSuccess: (res) => {
      setFeedback({
        kind: "success",
        text: `Cargo release authorized for ${res.shipmentId}. Posted ${res.postedCostIds.length} new accrual(s) (${res.skippedExistingCostIds.length} already accrued).`,
      });
      void queryClient.invalidateQueries({
        queryKey: ["customs-release-readiness"],
      });
      void queryClient.invalidateQueries({ queryKey: ["shipment-job-pnl"] });
      void queryClient.invalidateQueries({ queryKey: ["shipments"] });
    },
    onError: (err: Error) => {
      setFeedback({
        kind: "error",
        text: err.message || "Failed to authorize cargo release.",
      });
    },
  });

  const assessment = readiness?.assessment;

  return (
    <div
      className="flex flex-col gap-6 p-6 text-slate-100"
      data-testid="customs-release-readiness-panel"
    >
      {/* Header & Shipment Selector */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b border-white/10 pb-5">
        <div>
          <h2 className="text-xl font-bold text-white flex items-center gap-2">
            <ShieldCheck className="w-5 h-5 text-emerald-400" />
            Customs &amp; EU CBAM Cargo Release Readiness (ADR 0086)
          </h2>
          <p className="text-xs text-slate-400 mt-1">
            4-gate compliance evaluator linking DUA Levante, CBAM Annex I CN
            verification, zero-markup disbursements, ADR 0085 credit hold, and
            idempotent Job P&amp;L accruals.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <label className="text-xs text-slate-400 flex items-center gap-2">
            <span>Shipment</span>
            <select
              aria-label="Select shipment for cargo release readiness"
              value={selectedShipmentId}
              onChange={(e) => {
                setSelectedShipmentId(e.target.value);
                setFeedback(null);
              }}
              className="bg-slate-900 border border-slate-700 rounded-lg px-3 py-1.5 text-xs text-white font-mono focus:outline-none focus:ring-2 focus:ring-emerald-500"
            >
              {shipments.length === 0 ? (
                <option value="sh_demo_01">sh_demo_01 (Canonical Demo)</option>
              ) : (
                shipments.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.id}
                    {s.trackingNumber ? ` — ${s.trackingNumber}` : ""}
                    {s.status ? ` [${s.status}]` : ""}
                  </option>
                ))
              )}
            </select>
          </label>

          <button
            type="button"
            onClick={() => void refetch()}
            disabled={isFetching}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-slate-200 border border-slate-700 disabled:opacity-50"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 ${isFetching ? "animate-spin" : ""}`}
            />
            Re-evaluate
          </button>

          <button
            type="button"
            onClick={() => authorizeMutation.mutate()}
            disabled={
              !assessment?.canAuthorizeRelease || authorizeMutation.isPending
            }
            data-testid="authorize-cargo-release-btn"
            className="inline-flex items-center gap-2 px-4 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-xs font-bold text-white shadow-lg shadow-emerald-600/20 disabled:opacity-40 disabled:cursor-not-allowed transition-all"
          >
            {authorizeMutation.isPending ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : assessment?.canAuthorizeRelease ? (
              <ShieldCheck className="w-3.5 h-3.5" />
            ) : (
              <Lock className="w-3.5 h-3.5" />
            )}
            Authorize Cargo Release &amp; Post Accruals
          </button>
        </div>
      </div>

      {/* Action Feedback */}
      {feedback && (
        <div
          role="alert"
          className={`rounded-xl border px-4 py-3 text-xs flex items-center gap-2 ${
            feedback.kind === "success"
              ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-200"
              : "bg-rose-500/10 border-rose-500/30 text-rose-200"
          }`}
        >
          {feedback.kind === "success" ? (
            <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-400" />
          ) : (
            <AlertTriangle className="w-4 h-4 shrink-0 text-rose-400" />
          )}
          <span>{feedback.text}</span>
        </div>
      )}

      {/* Loading / Error State */}
      {isLoading ? (
        <div className="flex items-center justify-center py-12 text-slate-400 gap-2 text-sm">
          <Loader2 className="w-4 h-4 animate-spin" />
          Evaluating 4-gate customs &amp; CBAM readiness...
        </div>
      ) : error ? (
        <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-4 text-xs text-rose-200">
          Unable to load release readiness for{" "}
          <span className="font-mono">{selectedShipmentId}</span>:{" "}
          {error instanceof Error ? error.message : "Unknown error"}
        </div>
      ) : assessment ? (
        <>
          {/* Summary KPI Strip */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="rounded-2xl bg-slate-900/80 border border-white/10 p-4">
              <div className="text-[11px] uppercase tracking-wider text-slate-400">
                Overall Release Verdict
              </div>
              <div className="mt-2 flex items-center gap-2">
                {assessment.overallStatus === "READY" ? (
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-bold bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    READY FOR RELEASE
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-bold bg-rose-500/20 text-rose-300 border border-rose-500/30">
                    <XCircle className="w-3.5 h-3.5" />
                    BLOCKED ({assessment.blockingCodes.length})
                  </span>
                )}
              </div>
            </div>

            <div className="rounded-2xl bg-slate-900/80 border border-white/10 p-4">
              <div className="text-[11px] uppercase tracking-wider text-slate-400">
                Customs Duty &amp; VAT Accrual
              </div>
              <div className="mt-1 text-xl font-black text-white font-mono">
                {formatEurFromCents(assessment.totals.dutyAndVatCents)}
              </div>
              <div className="text-[11px] text-slate-400 mt-0.5">
                Posted costs on file: {readiness.existingAccruedCostCount}
              </div>
            </div>

            <div className="rounded-2xl bg-slate-900/80 border border-white/10 p-4">
              <div className="text-[11px] uppercase tracking-wider text-slate-400 flex items-center gap-1">
                <Leaf className="w-3.5 h-3.5 text-emerald-400" />
                EU CBAM Liability
              </div>
              <div className="mt-1 text-xl font-black text-emerald-300 font-mono">
                {formatEurFromCents(assessment.totals.cbamLiabilityCents)}
              </div>
              <div className="text-[11px] text-slate-400 mt-0.5">
                EEX benchmark:{" "}
                {readiness.eexCarbonPriceEur !== null
                  ? `€${readiness.eexCarbonPriceEur.toFixed(2)}/tCO2e`
                  : "N/A"}
              </div>
            </div>

            <div className="rounded-2xl bg-slate-900/80 border border-white/10 p-4">
              <div className="text-[11px] uppercase tracking-wider text-slate-400">
                Total Landed Compliance
              </div>
              <div className="mt-1 text-xl font-black text-indigo-300 font-mono">
                {formatEurFromCents(
                  assessment.totals.totalLandedComplianceCents,
                )}
              </div>
              <div className="text-[11px] text-slate-400 mt-0.5">
                CBAM CN matches:{" "}
                {assessment.matchedCbamCnCodes.length > 0
                  ? assessment.matchedCbamCnCodes.join(", ")
                  : "None"}
              </div>
            </div>
          </div>

          {/* 4-Gate Compliance Grid */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {assessment.gates.map((gate) => {
              const badgeClass =
                gate.status === "PASS"
                  ? "bg-emerald-500/20 text-emerald-300 border-emerald-500/30"
                  : gate.status === "NOT_APPLICABLE"
                    ? "bg-slate-700/60 text-slate-300 border-slate-600"
                    : "bg-rose-500/20 text-rose-300 border-rose-500/30";
              return (
                <div
                  key={gate.gate}
                  className="rounded-2xl bg-slate-900/70 border border-white/10 p-4 flex flex-col gap-2"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-white">
                      {GATE_LABELS[gate.gate]}
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${badgeClass}`}
                    >
                      {gate.status}
                    </span>
                  </div>
                  <div className="text-xs text-slate-300">{gate.message}</div>
                  <div className="text-[10px] font-mono text-slate-500">
                    CODE: {gate.code}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Planned Job P&L Accruals Table */}
          <div className="rounded-2xl bg-slate-900/70 border border-white/10 overflow-hidden">
            <div className="px-4 py-3 border-b border-white/10 flex items-center justify-between">
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-300">
                Planned Job P&amp;L Cost Accruals (Idempotent)
              </h3>
              <span className="text-[11px] text-slate-400">
                {assessment.plannedAccruals.length} line(s)
              </span>
            </div>

            {assessment.plannedAccruals.length === 0 ? (
              <div className="p-6 text-xs text-slate-400 text-center">
                No duty or CBAM liability accruals are currently due for this
                shipment.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-950/60 text-slate-400 uppercase text-[10px]">
                    <tr>
                      <th className="px-4 py-2.5">Category</th>
                      <th className="px-4 py-2.5">Source Entity</th>
                      <th className="px-4 py-2.5">Description</th>
                      <th className="px-4 py-2.5 text-right">Amount (EUR)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/5">
                    {assessment.plannedAccruals.map((accrual) => (
                      <tr
                        key={`${accrual.costCategory}-${accrual.sourceEntityId}`}
                        className="hover:bg-white/5"
                      >
                        <td className="px-4 py-2.5 font-mono font-semibold text-indigo-300">
                          {accrual.costCategory}
                        </td>
                        <td className="px-4 py-2.5 font-mono text-slate-300">
                          {accrual.sourceEntityId}
                        </td>
                        <td className="px-4 py-2.5 text-slate-200">
                          {accrual.description}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono font-bold text-white">
                          {formatEurFromCents(accrual.amountCents)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      ) : null}
    </div>
  );
}
