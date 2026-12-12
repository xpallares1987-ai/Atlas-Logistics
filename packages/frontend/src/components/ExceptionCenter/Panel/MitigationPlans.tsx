/**
 * @file MitigationPlans.tsx
 * @description Role-gated panel for reviewing, approving/executing, or rejecting
 * proposed autonomous disruption mitigation plans in Exception Center and Shipment 360 (ADR 0036, ADR 0082 §5).
 * @module @atlas/frontend/components/ExceptionCenter/Panel
 * @see {@link docs/adr/0082-unified-operational-cohesion-event-backbone.md}
 */

import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  DollarSign,
  Lock,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  XCircle,
} from "lucide-react";
import { authFetch } from "../../../lib/api";
import { useAuth } from "../../../contexts/AuthContext";

// ============================================================================
// 1. TYPES & RBAC HELPER
// ============================================================================

export interface DisruptionMitigationPlan {
  id: string;
  tenantId: string;
  exceptionId: string;
  poId: string;
  bookingId?: string | null;
  shipmentId?: string | null;
  planType: string;
  status: string;
  confidenceScore: string;
  recommendationRank: number;
  estimatedTransitDays: number;
  transitTimeDeltaHours: number;
  costDeltaAmount: string;
  costDeltaCurrency: string;
  carbonDeltaKgCo2?: string | null;
  justification: string;
  approvedBy?: string | null;
  executedAt?: string | number | null;
  createdAt?: string | number;
}

export interface MitigationPlansPanelProps {
  shipmentId?: string;
  compact?: boolean;
  onPlanMutated?: (message: string) => void;
}

const MITIGATION_APPROVER_ROLES = new Set([
  "ADMIN",
  "SYSTEM_ADMIN",
  "SUPER_ADMIN",
  "OPERATIONS",
  "OPERATOR",
  "ROLE_OCEAN_OPERATOR",
  "ROLE_AIR_DISPATCHER",
  "ROLE_DRAYAGE_CONTROLLER",
  "MANAGEMENT",
  "MANAGER",
  "DIRECTOR",
  "ROLE_BRANCH_DIRECTOR",
]);

function canApproveMitigation(role?: string | null): boolean {
  if (!role) return false;
  return MITIGATION_APPROVER_ROLES.has(role.trim().toUpperCase());
}

function formatPlanType(planType: string): string {
  return planType
    .replace(/_/g, " ")
    .toLowerCase()
    .replace(/\b\w/g, (ch) => ch.toUpperCase());
}

function formatCostDelta(amount: string, currency: string): string {
  const num = Number.parseFloat(amount);
  if (!Number.isFinite(num)) return `${amount} ${currency}`;
  const sign = num > 0 ? "+" : "";
  return `${sign}${num.toFixed(0)} ${currency}`;
}

// ============================================================================
// 2. COMPONENT
// ============================================================================

export function MitigationPlansPanel({
  shipmentId,
  compact = false,
  onPlanMutated,
}: MitigationPlansPanelProps) {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const isApprover = canApproveMitigation(user?.role);

  const [pendingAction, setPendingAction] = useState<{
    mode: "execute" | "reject";
    plan: DisruptionMitigationPlan;
  } | null>(null);
  const [rejectReason, setRejectReason] = useState("");
  const [feedbackError, setFeedbackError] = useState<string | null>(null);
  const [feedbackSuccess, setFeedbackSuccess] = useState<string | null>(null);

  useEffect(() => {
    if (!pendingAction) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setPendingAction(null);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [pendingAction]);

  const queryKey = ["disruption-plans", shipmentId ?? "ALL"] as const;

  const {
    data: plans = [],
    isLoading,
    isError,
    error,
    refetch,
  } = useQuery<DisruptionMitigationPlan[]>({
    queryKey,
    queryFn: async () => {
      const url = shipmentId
        ? `/api/scm/disruptions/plans?shipmentId=${encodeURIComponent(shipmentId)}`
        : "/api/scm/disruptions/plans";
      const res = await authFetch(url);
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        const msg =
          body && typeof body === "object" && "error" in body
            ? String(body.error)
            : `Failed to fetch mitigation plans (HTTP ${res.status})`;
        throw new Error(msg);
      }
      const data: unknown = await res.json();
      return Array.isArray(data) ? (data as DisruptionMitigationPlan[]) : [];
    },
  });

  const invalidateRelated = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["disruption-plans"] }),
      queryClient.invalidateQueries({ queryKey: ["exceptions"] }),
      queryClient.invalidateQueries({ queryKey: ["clientShipments"] }),
      ...(shipmentId
        ? [
            queryClient.invalidateQueries({
              queryKey: ["shipment-360", shipmentId],
            }),
          ]
        : []),
    ]);
  };

  const executeMutation = useMutation({
    mutationFn: async (plan: DisruptionMitigationPlan) => {
      const res = await authFetch(
        `/api/scm/disruptions/plans/${encodeURIComponent(plan.id)}/execute`,
        { method: "POST", body: JSON.stringify({}) },
      );
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        const msg =
          body && typeof body === "object" && "error" in body
            ? String(body.error)
            : `Execution failed (HTTP ${res.status})`;
        throw new Error(msg);
      }
      return plan;
    },
    onSuccess: async (plan) => {
      const msg = `Mitigation plan '${formatPlanType(plan.planType)}' approved & executed. Linked exception resolved.`;
      setFeedbackError(null);
      setFeedbackSuccess(msg);
      setPendingAction(null);
      await invalidateRelated();
      onPlanMutated?.(msg);
    },
    onError: (err: unknown) => {
      setFeedbackError(
        err instanceof Error
          ? err.message
          : "Failed to execute mitigation plan",
      );
    },
  });

  const rejectMutation = useMutation({
    mutationFn: async (input: {
      plan: DisruptionMitigationPlan;
      reason: string;
    }) => {
      const res = await authFetch(
        `/api/scm/disruptions/plans/${encodeURIComponent(input.plan.id)}/reject`,
        {
          method: "POST",
          body: JSON.stringify({
            reason:
              input.reason.trim() ||
              "Rejected by operations during exception triage",
          }),
        },
      );
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        const msg =
          body && typeof body === "object" && "error" in body
            ? String(body.error)
            : `Rejection failed (HTTP ${res.status})`;
        throw new Error(msg);
      }
      return input.plan;
    },
    onSuccess: async (plan) => {
      const msg = `Mitigation plan '${formatPlanType(plan.planType)}' rejected.`;
      setFeedbackError(null);
      setFeedbackSuccess(msg);
      setRejectReason("");
      setPendingAction(null);
      await invalidateRelated();
      onPlanMutated?.(msg);
    },
    onError: (err: unknown) => {
      setFeedbackError(
        err instanceof Error ? err.message : "Failed to reject mitigation plan",
      );
    },
  });

  const proposedPlans = plans.filter((p) => p.status === "PROPOSED");
  const isSubmitting = executeMutation.isPending || rejectMutation.isPending;

  if (compact && !isLoading && proposedPlans.length === 0 && !isError) {
    return null;
  }

  return (
    <section
      aria-label="Proposed Mitigation Plans"
      className="rounded-2xl bg-slate-900 border border-indigo-500/30 p-5 space-y-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="p-2 rounded-xl bg-indigo-500/15 text-indigo-300 border border-indigo-500/30">
            <Sparkles className="w-4 h-4" aria-hidden="true" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-sm font-bold text-slate-100">
                Proposed Mitigation Plans
              </h2>
              <span className="text-[10px] px-2 py-0.5 rounded font-bold uppercase bg-indigo-500/20 text-indigo-200 border border-indigo-500/30">
                {proposedPlans.length} Awaiting Approval
              </span>
            </div>
            <p className="text-xs text-slate-400">
              Safe-draft proposals generated from active disruptions. Execution
              requires explicit Operations or Management approval.
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => void refetch()}
          disabled={isLoading}
          className="px-3 py-1.5 text-xs font-medium rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 flex items-center gap-1.5 transition disabled:opacity-50"
        >
          <RefreshCw
            className={`w-3.5 h-3.5 ${isLoading ? "animate-spin" : ""}`}
            aria-hidden="true"
          />
          Refresh Plans
        </button>
      </div>

      {!isApprover && (
        <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 text-xs text-amber-200 flex items-center gap-2">
          <Lock
            className="w-4 h-4 text-amber-300 shrink-0"
            aria-hidden="true"
          />
          <span>
            Read-only review mode: approving or rejecting mitigation plans
            requires an <strong>OPERATIONS</strong> or{" "}
            <strong>MANAGEMENT</strong> role.
          </span>
        </div>
      )}

      {feedbackSuccess && (
        <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/30 flex items-center justify-between text-xs text-emerald-200">
          <div className="flex items-center gap-2">
            <CheckCircle2
              className="w-4 h-4 text-emerald-400 shrink-0"
              aria-hidden="true"
            />
            <span>{feedbackSuccess}</span>
          </div>
          <button
            type="button"
            aria-label="Dismiss success notice"
            onClick={() => setFeedbackSuccess(null)}
            className="text-emerald-300 hover:text-emerald-100 font-bold ml-3"
          >
            ✕
          </button>
        </div>
      )}

      {(feedbackError || isError) && (
        <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 flex items-center justify-between text-xs text-rose-200">
          <div className="flex items-center gap-2">
            <AlertCircle
              className="w-4 h-4 text-rose-400 shrink-0"
              aria-hidden="true"
            />
            <span>
              {feedbackError ||
                (error instanceof Error
                  ? error.message
                  : "Unable to load mitigation plans")}
            </span>
          </div>
          {feedbackError && (
            <button
              type="button"
              aria-label="Dismiss error notice"
              onClick={() => setFeedbackError(null)}
              className="text-rose-300 hover:text-rose-100 font-bold ml-3"
            >
              ✕
            </button>
          )}
        </div>
      )}

      {isLoading ? (
        <div className="p-6 text-center text-xs text-slate-400">
          Loading proposed mitigation plans...
        </div>
      ) : proposedPlans.length === 0 ? (
        <div className="p-5 text-center text-xs text-slate-400 bg-slate-950/50 rounded-xl border border-slate-800">
          No proposed mitigation plans pending approval.
        </div>
      ) : (
        <div className="space-y-3">
          {proposedPlans.map((plan) => (
            <div
              key={plan.id}
              data-testid={`mitigation-plan-${plan.id}`}
              className="p-4 rounded-xl bg-slate-950/70 border border-slate-800 hover:border-indigo-500/40 transition flex flex-col lg:flex-row lg:items-center justify-between gap-4"
            >
              <div className="space-y-1.5 flex-1">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-xs font-bold text-slate-100">
                    {formatPlanType(plan.planType)}
                  </span>
                  <span className="text-[10px] px-2 py-0.5 rounded font-bold uppercase bg-amber-500/20 text-amber-200 border border-amber-500/30">
                    {plan.status}
                  </span>
                  <span className="text-[10px] px-2 py-0.5 rounded bg-slate-800 text-slate-300 font-mono">
                    Rank #{plan.recommendationRank}
                  </span>
                  <span className="text-[10px] px-2 py-0.5 rounded bg-indigo-500/15 text-indigo-200 font-mono">
                    Confidence {plan.confidenceScore}%
                  </span>
                </div>

                <p className="text-xs text-slate-300 leading-relaxed">
                  {plan.justification}
                </p>

                <div className="flex items-center gap-4 flex-wrap text-[11px] text-slate-400">
                  {plan.shipmentId && (
                    <span className="font-mono text-slate-300">
                      Shipment: {plan.shipmentId}
                    </span>
                  )}
                  <span className="flex items-center gap-1">
                    <DollarSign
                      className="w-3 h-3 text-slate-400"
                      aria-hidden="true"
                    />
                    Cost Delta:{" "}
                    {formatCostDelta(
                      plan.costDeltaAmount,
                      plan.costDeltaCurrency,
                    )}
                  </span>
                  <span className="flex items-center gap-1">
                    <Clock
                      className="w-3 h-3 text-slate-400"
                      aria-hidden="true"
                    />
                    Transit Delta: {plan.transitTimeDeltaHours > 0 ? "+" : ""}
                    {plan.transitTimeDeltaHours}h ({plan.estimatedTransitDays}d
                    est.)
                  </span>
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0 justify-end">
                <button
                  type="button"
                  disabled={!isApprover || isSubmitting}
                  title={
                    isApprover
                      ? "Approve and execute this mitigation plan"
                      : "Requires OPERATIONS or MANAGEMENT role"
                  }
                  onClick={() => {
                    setFeedbackError(null);
                    setPendingAction({ mode: "execute", plan });
                  }}
                  className="px-3.5 py-2 text-xs font-bold rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white flex items-center gap-1.5 shadow-sm transition disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
                  Approve &amp; Execute
                </button>
                <button
                  type="button"
                  disabled={!isApprover || isSubmitting}
                  title={
                    isApprover
                      ? "Reject this mitigation proposal"
                      : "Requires OPERATIONS or MANAGEMENT role"
                  }
                  onClick={() => {
                    setFeedbackError(null);
                    setRejectReason("");
                    setPendingAction({ mode: "reject", plan });
                  }}
                  className="px-3 py-2 text-xs font-semibold rounded-xl bg-slate-800 hover:bg-rose-950/70 text-slate-200 hover:text-rose-200 border border-slate-700 hover:border-rose-500/40 flex items-center gap-1.5 transition disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  <XCircle className="w-3.5 h-3.5" aria-hidden="true" />
                  Reject
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Accessible Confirmation Modal */}
      {pendingAction && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4"
          role="presentation"
          onClick={(e) => {
            if (e.target === e.currentTarget && !isSubmitting) {
              setPendingAction(null);
            }
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="mitigation-confirm-title"
            className="w-full max-w-lg rounded-2xl bg-slate-900 border border-slate-700 p-6 shadow-2xl space-y-4"
          >
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <div className="flex items-center gap-2">
                {pendingAction.mode === "execute" ? (
                  <ShieldCheck
                    className="w-5 h-5 text-emerald-400"
                    aria-hidden="true"
                  />
                ) : (
                  <XCircle
                    className="w-5 h-5 text-rose-400"
                    aria-hidden="true"
                  />
                )}
                <h3
                  id="mitigation-confirm-title"
                  className="text-base font-bold text-white"
                >
                  {pendingAction.mode === "execute"
                    ? "Confirm Mitigation Execution"
                    : "Reject Mitigation Plan"}
                </h3>
              </div>
              <button
                type="button"
                aria-label="Close confirmation dialog"
                disabled={isSubmitting}
                onClick={() => setPendingAction(null)}
                className="text-slate-400 hover:text-slate-200 text-sm font-bold px-2 py-1 rounded"
              >
                ✕
              </button>
            </div>

            <div className="p-3.5 rounded-xl bg-slate-950/70 border border-slate-800 text-xs space-y-1.5">
              <div className="font-bold text-slate-100">
                {formatPlanType(pendingAction.plan.planType)}
              </div>
              <p className="text-slate-300">
                {pendingAction.plan.justification}
              </p>
              <div className="text-[11px] text-slate-400 font-mono pt-1">
                Cost Delta:{" "}
                {formatCostDelta(
                  pendingAction.plan.costDeltaAmount,
                  pendingAction.plan.costDeltaCurrency,
                )}{" "}
                • Transit Delta: {pendingAction.plan.transitTimeDeltaHours}h
              </div>
            </div>

            {pendingAction.mode === "execute" ? (
              <p className="text-xs text-slate-300 leading-relaxed">
                Executing this plan commits the mitigation action, marks the
                linked operational exception as <strong>RESOLVED</strong>, and
                propagates sanitized status updates to the Customer Portal via
                the Outbox event bus.
              </p>
            ) : (
              <div className="space-y-1.5">
                <label
                  htmlFor="mitigation-reject-reason"
                  className="block text-xs font-semibold text-slate-300"
                >
                  Rejection Reason
                </label>
                <textarea
                  id="mitigation-reject-reason"
                  rows={3}
                  value={rejectReason}
                  onChange={(e) => setRejectReason(e.target.value)}
                  placeholder="Specify why this proposed mitigation should not be executed..."
                  className="w-full rounded-xl bg-slate-950 border border-slate-700 px-3 py-2 text-xs text-slate-100 placeholder-slate-500 focus:outline-none focus:border-rose-400"
                />
              </div>
            )}

            <div className="flex items-center justify-end gap-3 pt-3 border-t border-slate-800">
              <button
                type="button"
                disabled={isSubmitting}
                onClick={() => setPendingAction(null)}
                className="px-4 py-2 text-xs font-semibold rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 transition"
              >
                Cancel
              </button>
              {pendingAction.mode === "execute" ? (
                <button
                  type="button"
                  disabled={isSubmitting}
                  onClick={() => executeMutation.mutate(pendingAction.plan)}
                  className="px-5 py-2 text-xs font-bold rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white flex items-center gap-1.5 transition disabled:opacity-50"
                >
                  {isSubmitting ? (
                    <>
                      <RefreshCw
                        className="w-3.5 h-3.5 animate-spin"
                        aria-hidden="true"
                      />
                      Executing...
                    </>
                  ) : (
                    <>
                      <ShieldCheck className="w-4 h-4" aria-hidden="true" />
                      Approve &amp; Execute
                    </>
                  )}
                </button>
              ) : (
                <button
                  type="button"
                  disabled={isSubmitting}
                  onClick={() =>
                    rejectMutation.mutate({
                      plan: pendingAction.plan,
                      reason: rejectReason,
                    })
                  }
                  className="px-5 py-2 text-xs font-bold rounded-lg bg-rose-600 hover:bg-rose-500 text-white flex items-center gap-1.5 transition disabled:opacity-50"
                >
                  {isSubmitting ? (
                    <>
                      <RefreshCw
                        className="w-3.5 h-3.5 animate-spin"
                        aria-hidden="true"
                      />
                      Rejecting...
                    </>
                  ) : (
                    <>
                      <XCircle className="w-4 h-4" aria-hidden="true" />
                      Confirm Rejection
                    </>
                  )}
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
