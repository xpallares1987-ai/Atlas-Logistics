/**
 * @file DefinitiveSettlement.tsx
 * @description ADR 0090 EU CBAM Definitive Quarterly Reconciliation, 50 t De
 * Minimis Guard, FIFO Certificate Lot Allocation, Shortfall NCA Quote, and
 * Article 8 Verifier SHA-256 Surrender Execution Panel.
 * @module @atlas/frontend/components/Cbam/Panel/DefinitiveSettlement
 * @see {@link docs/adr/0090-cbam-definitive-quarterly-reconciliation-fifo-surrender.md}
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
import type { CbamDeclaration } from "../../../types/cbam.types";

// ==== 1. TYPES ====

interface ReconciledCbamLine {
  lineId: string;
  hsCode: string;
  sector: string;
  unit: "TONNES" | "MWH";
  quantity: number;
  deMinimisEligible: boolean;
  certificatesExact: number;
  netLiabilityCents: number;
}

interface FifoLotAllocationPlan {
  lotId: string;
  lotReference: string;
  purchaseDate: string;
  quantityAllocated: number;
  remainingAfterAllocation: number;
  unitPriceEur: number;
  allocatedCostCents: number;
}

interface CbamSettlementAssessment {
  declarationId: string;
  declarationNumber: string;
  reportingPeriod: string;
  verdict:
    | "ALREADY_SURRENDERED"
    | "DE_MINIMIS_EXEMPT"
    | "SHORTFALL_BLOCKED"
    | "READY_TO_SURRENDER";
  canExecuteSurrender: boolean;
  deMinimis: {
    eligible: boolean;
    exemptApplied: boolean;
    totalTonnesMass: number;
    thresholdTonnes: 50;
    disqualifyingSectors: string[];
  };
  reconciledLines: ReconciledCbamLine[];
  certificatesRequired: number;
  certificatesAvailableFifo: number;
  shortfallCertificates: number;
  ncaPurchaseQuoteCents: number;
  totalFifoCostCents: number;
  eexBenchmarkPriceEur: number;
  currency: "EUR";
  fifoAllocations: FifoLotAllocationPlan[];
  reason: string;
}

interface CbamSettlementReadinessResponse {
  declarationId: string;
  declarationNumber: string;
  reportingPeriod: string;
  declarationStatus: string;
  importerName: string;
  assessment: CbamSettlementAssessment;
}

interface ExecuteSurrenderResponse {
  surrenderReference: string;
  surrenderPayloadHashSha256: string;
  totalCertificatesSurrendered: number;
  totalCostEur: number;
  deMinimisExempt: boolean;
}

export interface DefinitiveSettlementProps {
  declarations: CbamDeclaration[];
  initialDeclarationId?: string;
}

// ==== 2. HELPERS ====

function formatEur(cents: number): string {
  return new Intl.NumberFormat("en-IE", {
    style: "currency",
    currency: "EUR",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format((Number.isFinite(cents) ? cents : 0) / 100);
}

async function fetchSettlementReadiness(
  declarationId: string,
): Promise<CbamSettlementReadinessResponse> {
  const res = await fetch(
    resolveApiUrl(
      `/cbam/definitive-settlement/${encodeURIComponent(declarationId)}/readiness`,
    ),
    { credentials: "include" },
  );
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(body.error || `HTTP ${res.status}`);
  }
  return (await res.json()) as CbamSettlementReadinessResponse;
}

async function postExecuteSurrender(
  declarationId: string,
  payload: {
    verifierName: string;
    verifierAccreditationNumber: string;
    verificationReportId: string;
  },
): Promise<ExecuteSurrenderResponse> {
  const res = await fetch(
    resolveApiUrl(
      `/cbam/definitive-settlement/${encodeURIComponent(declarationId)}/execute`,
    ),
    {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    },
  );
  const body = (await res
    .json()
    .catch(() => ({}))) as ExecuteSurrenderResponse & {
    error?: string;
  };
  if (!res.ok) {
    throw new Error(body.error || `Surrender blocked (HTTP ${res.status})`);
  }
  return body;
}

// ==== 3. COMPONENT ====

export function DefinitiveSettlement({
  declarations,
  initialDeclarationId,
}: DefinitiveSettlementProps) {
  const queryClient = useQueryClient();
  const [selectedId, setSelectedId] = useState<string>(
    initialDeclarationId || declarations[0]?.id || "",
  );
  const [verifierName, setVerifierName] = useState<string>(
    "AENOR / ENAC Accredited Verifier",
  );
  const [accreditation, setAccreditation] = useState<string>("ENAC-045/V-012");
  const [reportId, setReportId] = useState<string>("VER-2026-Q4-001");
  const [feedback, setFeedback] = useState<{
    kind: "success" | "error";
    text: string;
  } | null>(null);

  useEffect(() => {
    if (!selectedId && declarations.length > 0) {
      setSelectedId(declarations[0].id);
    }
  }, [declarations, selectedId]);

  const {
    data: readiness,
    isLoading,
    isFetching,
    error,
    refetch,
  } = useQuery({
    queryKey: ["cbam-definitive-settlement", selectedId],
    queryFn: () => fetchSettlementReadiness(selectedId),
    enabled: Boolean(selectedId),
  });

  const executeMutation = useMutation({
    mutationFn: () =>
      postExecuteSurrender(selectedId, {
        verifierName: verifierName.trim(),
        verifierAccreditationNumber: accreditation.trim(),
        verificationReportId: reportId.trim(),
      }),
    onSuccess: (res) => {
      setFeedback({
        kind: "success",
        text: `Surrender ${res.surrenderReference} sealed (SHA-256: ${res.surrenderPayloadHashSha256.slice(0, 14)}…). Surrendered ${res.totalCertificatesSurrendered} cert(s) (${res.deMinimisExempt ? "50 t De Minimis Exempt" : `€${res.totalCostEur.toFixed(2)} FIFO cost`}).`,
      });
      void queryClient.invalidateQueries({
        queryKey: ["cbam-definitive-settlement"],
      });
      void queryClient.invalidateQueries({ queryKey: ["cbam-declarations"] });
      void queryClient.invalidateQueries({ queryKey: ["cbam-inventory"] });
    },
    onError: (err: Error) => {
      setFeedback({
        kind: "error",
        text: err.message || "Failed to execute CBAM certificate surrender.",
      });
    },
  });

  const assessment = readiness?.assessment;

  return (
    <div
      className="flex-1 px-4 md:px-8 pb-8 min-h-0 overflow-y-auto z-10 relative"
      data-testid="cbam-definitive-settlement-panel"
    >
      <div className="bg-slate-900/70 backdrop-blur-2xl border border-white/10 rounded-3xl p-6 shadow-2xl space-y-6">
        {/* Header & Declaration Selector */}
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b border-white/10 pb-5">
          <div>
            <h2 className="text-xl font-bold text-white flex items-center gap-2">
              <Leaf className="w-5 h-5 text-emerald-400" />
              CBAM Definitive Reconciliation &amp; FIFO Surrender (ADR 0090)
            </h2>
            <p className="text-xs text-slate-400 mt-1">
              Audits quarterly lines under EU Reg. 2023/956 Annex I &amp; II,
              checks the 50 t/year de minimis guard, allocates FIFO certificate
              lots, and seals Art. 8 Verifier surrenders with SHA-256.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <label className="text-xs text-slate-400 flex items-center gap-2">
              <span>Declaration</span>
              <select
                aria-label="Select CBAM quarterly declaration"
                value={selectedId}
                onChange={(e) => {
                  setSelectedId(e.target.value);
                  setFeedback(null);
                }}
                className="bg-slate-950 border border-slate-700 rounded-lg px-3 py-1.5 text-xs text-white font-mono"
              >
                {declarations.length === 0 ? (
                  <option value="">No declarations available</option>
                ) : (
                  declarations.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.declarationNumber} ({d.reportingPeriod}) [{d.status}]
                    </option>
                  ))
                )}
              </select>
            </label>

            <button
              type="button"
              onClick={() => void refetch()}
              disabled={isFetching || !selectedId}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-slate-200 border border-slate-700 disabled:opacity-50"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${isFetching ? "animate-spin" : ""}`}
              />
              Reconcile
            </button>
          </div>
        </div>

        {/* Feedback Banner */}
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

        {/* Loading / Error / Assessment */}
        {!selectedId ? (
          <div className="py-8 text-center text-xs text-slate-400">
            Select a CBAM declaration to evaluate Annex I/II reconciliation and
            FIFO surrender readiness.
          </div>
        ) : isLoading ? (
          <div className="flex items-center justify-center py-10 text-slate-400 gap-2 text-sm">
            <Loader2 className="w-4 h-4 animate-spin" />
            Running Annex I &amp; II reconciliation and FIFO lot planning...
          </div>
        ) : error ? (
          <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-4 text-xs text-rose-200">
            Unable to reconcile declaration:{" "}
            {error instanceof Error ? error.message : "Unknown error"}
          </div>
        ) : assessment ? (
          <>
            {/* KPI Strip */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="rounded-2xl bg-slate-950/70 border border-white/10 p-4">
                <div className="text-[11px] uppercase tracking-wider text-slate-400">
                  Settlement Verdict
                </div>
                <div className="mt-2">
                  {assessment.canExecuteSurrender ? (
                    <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-bold bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      {assessment.verdict}
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-bold bg-rose-500/20 text-rose-300 border border-rose-500/30">
                      <XCircle className="w-3.5 h-3.5" />
                      {assessment.verdict}
                    </span>
                  )}
                </div>
              </div>

              <div className="rounded-2xl bg-slate-950/70 border border-white/10 p-4">
                <div className="text-[11px] uppercase tracking-wider text-slate-400">
                  Certificates Required / FIFO Avail.
                </div>
                <div className="mt-1 text-xl font-black text-white font-mono">
                  {assessment.certificatesRequired} /{" "}
                  {assessment.certificatesAvailableFifo}
                </div>
                <div className="text-[11px] text-slate-400 mt-0.5">
                  Shortfall: {assessment.shortfallCertificates} cert(s)
                </div>
              </div>

              <div className="rounded-2xl bg-slate-950/70 border border-white/10 p-4">
                <div className="text-[11px] uppercase tracking-wider text-slate-400">
                  FIFO Surrender / NCA Quote
                </div>
                <div className="mt-1 text-xl font-black text-emerald-300 font-mono">
                  {assessment.shortfallCertificates > 0
                    ? formatEur(assessment.ncaPurchaseQuoteCents)
                    : formatEur(assessment.totalFifoCostCents)}
                </div>
                <div className="text-[11px] text-slate-400 mt-0.5">
                  EEX: €{assessment.eexBenchmarkPriceEur.toFixed(2)}/tCO2e
                </div>
              </div>

              <div className="rounded-2xl bg-slate-950/70 border border-white/10 p-4">
                <div className="text-[11px] uppercase tracking-wider text-slate-400">
                  50 t/yr De Minimis Guard
                </div>
                <div className="mt-1 text-sm font-bold text-white font-mono">
                  {assessment.deMinimis.totalTonnesMass.toFixed(2)} t / 50 t
                </div>
                <div className="text-[11px] text-slate-400 mt-0.5">
                  {assessment.deMinimis.exemptApplied
                    ? "EXEMPT APPLIED (0 certs)"
                    : assessment.deMinimis.disqualifyingSectors.length > 0
                      ? `Excluded: ${assessment.deMinimis.disqualifyingSectors.join(", ")}`
                      : "Full CBAM obligation"}
                </div>
              </div>
            </div>

            {/* Verifier Seal & Execution Form */}
            <div className="rounded-2xl bg-slate-950/60 border border-white/10 p-5 space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <label className="flex flex-col gap-1 text-xs text-slate-300">
                  <span>Art. 8 Accredited Verifier Name</span>
                  <input
                    type="text"
                    value={verifierName}
                    onChange={(e) => setVerifierName(e.target.value)}
                    className="bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-xs text-white"
                  />
                </label>
                <label className="flex flex-col gap-1 text-xs text-slate-300">
                  <span>Accreditation Number</span>
                  <input
                    type="text"
                    value={accreditation}
                    onChange={(e) => setAccreditation(e.target.value)}
                    className="bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-xs text-white font-mono"
                  />
                </label>
                <label className="flex flex-col gap-1 text-xs text-slate-300">
                  <span>Verification Report ID</span>
                  <input
                    type="text"
                    value={reportId}
                    onChange={(e) => setReportId(e.target.value)}
                    className="bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-xs text-white font-mono"
                  />
                </label>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-white/10">
                <span className="text-xs text-slate-400">
                  {assessment.reason}
                </span>

                <button
                  type="button"
                  onClick={() => executeMutation.mutate()}
                  disabled={
                    !assessment.canExecuteSurrender || executeMutation.isPending
                  }
                  data-testid="execute-cbam-surrender-btn"
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-xs font-bold text-white shadow-lg shadow-emerald-600/20 disabled:opacity-40 disabled:cursor-not-allowed transition-all"
                >
                  {executeMutation.isPending ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : assessment.canExecuteSurrender ? (
                    <ShieldCheck className="w-4 h-4" />
                  ) : (
                    <Lock className="w-4 h-4" />
                  )}
                  Execute FIFO Surrender &amp; Seal SHA-256
                </button>
              </div>
            </div>
          </>
        ) : null}
      </div>
    </div>
  );
}
