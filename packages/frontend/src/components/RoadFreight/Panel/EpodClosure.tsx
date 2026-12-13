/**
 * @file EpodClosure.tsx
 * @description ADR 0087 TMS Road Dispatch & e-POD Delivery Proof, Box 24 OS&D
 * Billing Hold, Job P&L Summary, and Safe-Draft AR Invoice Closure Panel.
 * @module @atlas/frontend/components/RoadFreight/Panel/EpodClosure
 * @see {@link docs/adr/0087-tms-road-dispatch-epod-billing-and-delivery-closure.md}
 */

import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  CheckCircle2,
  FileCheck2,
  Loader2,
  RefreshCw,
  ShieldAlert,
  Truck,
} from "lucide-react";
import { resolveApiUrl } from "../../../hooks/useApiQuery";

// ==== 1. TYPES ====

interface ConsignmentOption {
  id: string;
  consignmentNumber: string;
  originCity: string;
  destinationCity: string;
  status?: string;
}

interface EpodJobPnlSummary {
  totalLandedCostsCents: number;
  plannedNetRevenueCents: number;
  taxRate: number;
  taxAmountCents: number;
  plannedGrossInvoiceCents: number;
  grossMarginCents: number;
  grossMarginPct: number;
  currency: "EUR";
  costBreakdownByCategory: Record<string, number>;
}

interface EpodClosureAssessment {
  consignmentId: string;
  consignmentNumber: string;
  shipmentId: string | null;
  verdict:
    | "BLOCKED_CONSIGNMENT_CANCELLED"
    | "BLOCKED_NO_SHIPMENT_LINK"
    | "BILLING_HOLD_OSD"
    | "ALREADY_BILLED"
    | "READY_TO_DRAFT_AR";
  canConfirmDelivery: boolean;
  shouldCreateDraftInvoice: boolean;
  shouldOpenOsdException: boolean;
  osdDetected: boolean;
  osdMatchedKeywords: string[];
  hasConsigneeSignature: boolean;
  reason: string;
  jobPnl: EpodJobPnlSummary;
}

interface EpodClosureSummaryResponse {
  consignmentId: string;
  consignmentNumber: string;
  consignmentStatus: string;
  shipmentId: string | null;
  companyId: string;
  originCity: string;
  destinationCity: string;
  driverName: string;
  consigneeName: string;
  consigneeRemarks: string | null;
  signatureChainSha256: string | null;
  existingArInvoiceId: string | null;
  existingArInvoiceNumber: string | null;
  assessment: EpodClosureAssessment;
}

interface ConfirmEpodResponse {
  consignmentId: string;
  consignmentNumber: string;
  shipmentId: string;
  deliveredAt: string;
  deliveryProofSha256: string;
  draftArInvoice: {
    id: string;
    invoiceNumber: string;
    amountCents: number;
    currency: string;
    status: string;
    created: boolean;
  } | null;
  osdException: {
    id: string;
    dedupKey: string;
    category: string;
    severity: string;
    created: boolean;
  } | null;
}

export interface EpodClosureProps {
  consignments: ConsignmentOption[];
  initialConsignmentId?: string;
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

async function fetchEpodSummary(
  consignmentId: string,
): Promise<EpodClosureSummaryResponse> {
  const res = await fetch(
    resolveApiUrl(
      `/road-freight/epod-closure/${encodeURIComponent(consignmentId)}/summary`,
    ),
    { credentials: "include" },
  );
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(body.error || `HTTP ${res.status}`);
  }
  return (await res.json()) as EpodClosureSummaryResponse;
}

async function postConfirmEpod(
  consignmentId: string,
  payload: {
    signatoryName: string;
    consigneeRemarks?: string;
    hasDamageReservation: boolean;
  },
): Promise<ConfirmEpodResponse> {
  const res = await fetch(
    resolveApiUrl(
      `/road-freight/epod-closure/${encodeURIComponent(consignmentId)}/confirm-epod`,
    ),
    {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    },
  );
  const body = (await res.json().catch(() => ({}))) as ConfirmEpodResponse & {
    error?: string;
  };
  if (!res.ok) {
    throw new Error(
      body.error || `Failed to confirm e-POD (HTTP ${res.status})`,
    );
  }
  return body;
}

// ==== 3. COMPONENT ====

export function EpodClosure({
  consignments,
  initialConsignmentId,
}: EpodClosureProps) {
  const queryClient = useQueryClient();
  const [selectedId, setSelectedId] = useState<string>(
    initialConsignmentId || consignments[0]?.id || "",
  );
  const [signatoryName, setSignatoryName] = useState<string>("");
  const [consigneeRemarks, setConsigneeRemarks] = useState<string>("");
  const [hasDamageReservation, setHasDamageReservation] =
    useState<boolean>(false);
  const [feedback, setFeedback] = useState<{
    kind: "success" | "warning" | "error";
    text: string;
  } | null>(null);

  useEffect(() => {
    if (!selectedId && consignments.length > 0) {
      setSelectedId(consignments[0].id);
    }
  }, [consignments, selectedId]);

  const {
    data: summary,
    isLoading,
    isFetching,
    error,
    refetch,
  } = useQuery({
    queryKey: ["epod-closure-summary", selectedId],
    queryFn: () => fetchEpodSummary(selectedId),
    enabled: Boolean(selectedId),
  });

  const confirmMutation = useMutation({
    mutationFn: () =>
      postConfirmEpod(selectedId, {
        signatoryName:
          signatoryName.trim() ||
          summary?.consigneeName ||
          "Consignee Receiver",
        consigneeRemarks: consigneeRemarks.trim() || undefined,
        hasDamageReservation,
      }),
    onSuccess: (res) => {
      if (res.osdException) {
        setFeedback({
          kind: "warning",
          text: `e-POD recorded (${res.deliveryProofSha256.slice(0, 12)}…) with Box 24 OS&D billing hold. Exception ${res.osdException.id} opened (${res.osdException.category}).`,
        });
      } else if (res.draftArInvoice) {
        setFeedback({
          kind: "success",
          text: `e-POD confirmed (${res.deliveryProofSha256.slice(0, 12)}…). Shipment ${res.shipmentId} marked DELIVERED and Safe-Draft AR Invoice ${res.draftArInvoice.invoiceNumber} (${formatEur(res.draftArInvoice.amountCents)}) ${res.draftArInvoice.created ? "created" : "verified"}.`,
        });
      } else {
        setFeedback({
          kind: "success",
          text: `e-POD confirmed (${res.deliveryProofSha256.slice(0, 12)}…). Shipment ${res.shipmentId} marked DELIVERED.`,
        });
      }
      void queryClient.invalidateQueries({
        queryKey: ["epod-closure-summary"],
      });
      void queryClient.invalidateQueries({ queryKey: ["road-consignments"] });
      void queryClient.invalidateQueries({ queryKey: ["invoices"] });
      void queryClient.invalidateQueries({ queryKey: ["shipments"] });
    },
    onError: (err: Error) => {
      setFeedback({
        kind: "error",
        text: err.message || "Failed to confirm e-POD delivery closure.",
      });
    },
  });

  const assessment = summary?.assessment;

  return (
    <div
      className="flex-1 px-4 md:px-8 pb-8 z-10 relative"
      data-testid="road-epod-closure-panel"
    >
      <div className="bg-slate-900/70 backdrop-blur-2xl border border-white/10 rounded-3xl p-6 shadow-2xl space-y-6">
        {/* Header & Consignment Selector */}
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b border-white/10 pb-5">
          <div>
            <h2 className="text-xl font-bold text-white flex items-center gap-2">
              <FileCheck2 className="w-5 h-5 text-emerald-400" />
              e-POD Delivery Proof &amp; Safe-Draft AR Closure (ADR 0087)
            </h2>
            <p className="text-xs text-slate-400 mt-1">
              Confirms consignee e-CMR delivery proof, transitions the shipment
              to DELIVERED, and creates an idempotent DRAFT AR invoice — or
              places an OS&amp;D billing hold if Box 24 damage/shortage remarks
              are raised.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <label className="text-xs text-slate-400 flex items-center gap-2">
              <span>Consignment</span>
              <select
                aria-label="Select road consignment for e-POD closure"
                value={selectedId}
                onChange={(e) => {
                  setSelectedId(e.target.value);
                  setFeedback(null);
                }}
                className="bg-slate-950 border border-slate-700 rounded-lg px-3 py-1.5 text-xs text-white font-mono focus:outline-none focus:ring-2 focus:ring-emerald-500"
              >
                {consignments.length === 0 ? (
                  <option value="">No consignments available</option>
                ) : (
                  consignments.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.consignmentNumber} ({c.originCity} →{" "}
                      {c.destinationCity}){c.status ? ` [${c.status}]` : ""}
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
              Refresh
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
                : feedback.kind === "warning"
                  ? "bg-amber-500/10 border-amber-500/30 text-amber-200"
                  : "bg-rose-500/10 border-rose-500/30 text-rose-200"
            }`}
          >
            {feedback.kind === "success" ? (
              <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-400" />
            ) : feedback.kind === "warning" ? (
              <ShieldAlert className="w-4 h-4 shrink-0 text-amber-400" />
            ) : (
              <AlertTriangle className="w-4 h-4 shrink-0 text-rose-400" />
            )}
            <span>{feedback.text}</span>
          </div>
        )}

        {/* Loading / Error / Empty */}
        {!selectedId ? (
          <div className="py-10 text-center text-xs text-slate-400">
            Select a road consignment to inspect e-POD closure &amp; Job
            P&amp;L.
          </div>
        ) : isLoading ? (
          <div className="flex items-center justify-center py-12 text-slate-400 gap-2 text-sm">
            <Loader2 className="w-4 h-4 animate-spin" />
            Evaluating Job P&amp;L &amp; e-POD delivery readiness...
          </div>
        ) : error ? (
          <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-4 text-xs text-rose-200">
            Unable to load e-POD closure summary:{" "}
            {error instanceof Error ? error.message : "Unknown error"}
          </div>
        ) : summary && assessment ? (
          <>
            {/* Job P&L KPI Strip */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="rounded-2xl bg-slate-950/70 border border-white/10 p-4">
                <div className="text-[11px] uppercase tracking-wider text-slate-400">
                  Closure Verdict
                </div>
                <div className="mt-2 font-mono text-xs font-bold text-emerald-300">
                  {assessment.verdict}
                </div>
                <div className="text-[11px] text-slate-400 mt-1">
                  Shipment: {summary.shipmentId || "Unlinked"}
                </div>
              </div>

              <div className="rounded-2xl bg-slate-950/70 border border-white/10 p-4">
                <div className="text-[11px] uppercase tracking-wider text-slate-400">
                  Total Landed Costs
                </div>
                <div className="mt-1 text-xl font-black text-white font-mono">
                  {formatEur(assessment.jobPnl.totalLandedCostsCents)}
                </div>
                <div className="text-[11px] text-slate-400 mt-0.5">
                  Freight + D&amp;D + Customs/CBAM
                </div>
              </div>

              <div className="rounded-2xl bg-slate-950/70 border border-white/10 p-4">
                <div className="text-[11px] uppercase tracking-wider text-slate-400">
                  Planned Safe-Draft AR
                </div>
                <div className="mt-1 text-xl font-black text-emerald-300 font-mono">
                  {formatEur(assessment.jobPnl.plannedGrossInvoiceCents)}
                </div>
                <div className="text-[11px] text-slate-400 mt-0.5">
                  {summary.existingArInvoiceNumber
                    ? `Existing: ${summary.existingArInvoiceNumber}`
                    : "Status: DRAFT (Accounting review)"}
                </div>
              </div>

              <div className="rounded-2xl bg-slate-950/70 border border-white/10 p-4">
                <div className="text-[11px] uppercase tracking-wider text-slate-400">
                  Projected Gross Margin
                </div>
                <div className="mt-1 text-xl font-black text-indigo-300 font-mono">
                  {formatEur(assessment.jobPnl.grossMarginCents)} (
                  {assessment.jobPnl.grossMarginPct.toFixed(1)}%)
                </div>
                <div className="text-[11px] text-slate-400 mt-0.5">
                  Proof:{" "}
                  {summary.signatureChainSha256
                    ? `${summary.signatureChainSha256.slice(0, 12)}…`
                    : "Pending e-POD"}
                </div>
              </div>
            </div>

            {/* Consignee e-POD Confirmation Form */}
            <div className="rounded-2xl bg-slate-950/60 border border-white/10 p-5 space-y-4">
              <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-slate-300">
                <Truck className="w-4 h-4 text-amber-400" />
                Consignee e-POD Sign-Off &amp; Box 24 Reservations
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <label className="flex flex-col gap-1.5 text-xs text-slate-300">
                  <span>Consignee Signatory Name</span>
                  <input
                    type="text"
                    value={signatoryName}
                    onChange={(e) => setSignatoryName(e.target.value)}
                    placeholder={summary.consigneeName || "Warehouse Receiver"}
                    className="bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-xs text-white focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  />
                </label>

                <label className="flex flex-col gap-1.5 text-xs text-slate-300">
                  <span>Box 24 Consignee Remarks (Optional)</span>
                  <input
                    type="text"
                    value={consigneeRemarks}
                    onChange={(e) => setConsigneeRemarks(e.target.value)}
                    placeholder="e.g. Received intact, or 2 pallets damaged on arrival"
                    className="bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-xs text-white focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  />
                </label>
              </div>

              <label className="inline-flex items-center gap-2 text-xs text-amber-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={hasDamageReservation}
                  onChange={(e) => setHasDamageReservation(e.target.checked)}
                  className="rounded border-slate-600 bg-slate-900 text-amber-500 focus:ring-amber-500"
                />
                <span>
                  Flag Box 24 OS&amp;D Damage / Shortage Reservation (holds AR
                  auto-drafting &amp; opens OS&amp;D exception)
                </span>
              </label>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-white/10">
                <span className="text-xs text-slate-400">
                  {assessment.reason}
                </span>

                <button
                  type="button"
                  onClick={() => confirmMutation.mutate()}
                  disabled={
                    !assessment.canConfirmDelivery || confirmMutation.isPending
                  }
                  data-testid="confirm-epod-closure-btn"
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-xs font-bold text-white shadow-lg shadow-emerald-600/20 disabled:opacity-40 disabled:cursor-not-allowed transition-all"
                >
                  {confirmMutation.isPending ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <FileCheck2 className="w-4 h-4" />
                  )}
                  Confirm e-POD &amp; Execute Closure
                </button>
              </div>
            </div>
          </>
        ) : null}
      </div>
    </div>
  );
}
