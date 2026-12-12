/**
 * @file ApWorkbenchActions.tsx
 * @description Modular ADR 0083 Procure-to-Pay (AP) 3-Way Match, Variance Audit,
 * Role-Gated Accounting Approval (GL 600000), and ISO 20022 `pain.001` Disbursement
 * action banner for `InvoicingModule`.
 * @module @atlas/frontend/features/invoicing/components/Banner/ApWorkbenchActions
 * @see {@link docs/adr/0083-procure-to-pay-financial-closure-and-execution-cohesion.md}
 */

import { useEffect, useState } from "react";
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  Landmark,
  Lock,
  RefreshCw,
  ShieldCheck,
} from "lucide-react";
import { useAuth } from "../../../../contexts/AuthContext";
import { resolveApiUrl } from "../../../../hooks/useApiQuery";

// ============================================================================
// TYPES & RBAC
// ============================================================================

export interface ApWorkbenchInvoiceSummary {
  id: string;
  invoiceNumber: string;
  type: string;
  status: string;
  amount: number;
  currency: string;
  matchStatus?: string | null;
  expectedAccrualCents?: number | null;
  varianceCents?: number | null;
  approvedByUserId?: string | null;
  approvedAt?: string | null;
  payoutTransmissionId?: string | null;
}

export interface ApWorkbenchBannerProps {
  invoice: ApWorkbenchInvoiceSummary;
  onActionCompleted: (invoiceId: string, message: string) => void;
  onError: (message: string) => void;
}

const ACCOUNTING_ROLES = new Set([
  "ADMIN",
  "SYSTEM_ADMIN",
  "SUPER_ADMIN",
  "ACCOUNTING",
  "FINANCE",
  "CONTROLLING",
  "TREASURY",
  "ROLE_FINANCIAL_CONTROLLER",
]);

function formatMoney(amount: number, currency: string): string {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: currency || "EUR",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(amount);
}

// ============================================================================
// COMPONENT
// ============================================================================

export function ApWorkbenchBanner({
  invoice,
  onActionCompleted,
  onError,
}: ApWorkbenchBannerProps) {
  const { user } = useAuth();
  const canAccount = ACCOUNTING_ROLES.has(
    (user?.role || "").trim().toUpperCase(),
  );

  const [pendingAction, setPendingAction] = useState<
    "approve_ap" | "generate_pain001" | null
  >(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!pendingAction) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !submitting) setPendingAction(null);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [pendingAction, submitting]);

  if ((invoice.type || "").toUpperCase() !== "AP") {
    return null;
  }

  const matchStatus = (invoice.matchStatus || "UNMATCHED").trim().toUpperCase();
  const isPaid =
    matchStatus === "PAID" ||
    (invoice.status || "").trim().toUpperCase() === "PAID";
  const isDisputed = matchStatus === "VARIANCE_DISPUTED";
  const isPendingApproval = matchStatus === "MATCHED_PENDING_APPROVAL";
  const isApproved = matchStatus === "APPROVED_FOR_PAYMENT";
  const hasPayoutTransmission = Boolean(invoice.payoutTransmissionId);

  const expectedAccrual =
    typeof invoice.expectedAccrualCents === "number"
      ? invoice.expectedAccrualCents / 100
      : null;
  const varianceAmount =
    typeof invoice.varianceCents === "number"
      ? invoice.varianceCents / 100
      : null;

  const badgeStyle = isPaid
    ? "bg-emerald-900/70 text-emerald-100 border-emerald-500/50"
    : isApproved
      ? "bg-indigo-900/70 text-indigo-100 border-indigo-400/50"
      : isDisputed
        ? "bg-rose-900/80 text-rose-100 border-rose-500/50"
        : isPendingApproval
          ? "bg-amber-900/80 text-amber-100 border-amber-500/50"
          : "bg-slate-800 text-slate-200 border-slate-600";

  const executeAction = async (mode: "approve_ap" | "generate_pain001") => {
    setSubmitting(true);
    try {
      if (mode === "approve_ap") {
        const res = await fetch(
          resolveApiUrl(
            `/api/invoices/${encodeURIComponent(invoice.id)}/approve-ap`,
          ),
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            credentials: "include",
            body: JSON.stringify({}),
          },
        );
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          throw new Error(
            data?.error ||
              data?.message ||
              `Failed to approve AP bill (HTTP ${res.status})`,
          );
        }
        setPendingAction(null);
        onActionCompleted(
          invoice.id,
          `AP bill ${invoice.invoiceNumber} approved for payment, accruals reconciled, and GL 600000 enqueued.`,
        );
        return;
      }

      const res = await fetch(
        resolveApiUrl("/api/financial/iso20022/ap/generate"),
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
          body: JSON.stringify({ invoiceId: invoice.id }),
        },
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(
          data?.message ||
            data?.error ||
            `Failed to generate ISO 20022 pain.001 payout (HTTP ${res.status})`,
        );
      }
      setPendingAction(null);
      onActionCompleted(
        invoice.id,
        `ISO 20022 pain.001 disbursement ${data?.payoutTransmissionId || ""} generated for ${invoice.invoiceNumber}.`,
      );
    } catch (err: unknown) {
      onError(
        err instanceof Error ? err.message : "Failed to execute AP action",
      );
      setPendingAction(null);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      data-testid="ap-workbench-banner"
      className="border-b border-white/10 bg-slate-950/90 px-6 py-3 space-y-2.5 text-xs"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        {/* AP 3-Way Match Telemetry */}
        <div className="flex flex-wrap items-center gap-2.5">
          <span className="text-[11px] font-bold uppercase tracking-wider text-slate-300">
            AP 3-Way Match:
          </span>
          <span
            data-testid="ap-match-status-badge"
            className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md border font-mono font-semibold ${badgeStyle}`}
          >
            {isDisputed ? (
              <AlertTriangle className="w-3.5 h-3.5" aria-hidden="true" />
            ) : isPaid || isApproved ? (
              <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
            ) : (
              <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
            )}
            {matchStatus}
          </span>

          {expectedAccrual !== null && (
            <span className="text-slate-300 font-mono">
              Expected: {formatMoney(expectedAccrual, invoice.currency)}
            </span>
          )}
          {varianceAmount !== null && (
            <span
              data-testid="ap-variance-amount"
              className={`font-mono font-semibold ${
                Math.abs(varianceAmount) > 0
                  ? isDisputed
                    ? "text-rose-300"
                    : "text-amber-300"
                  : "text-emerald-300"
              }`}
            >
              Variance: {varianceAmount >= 0 ? "+" : ""}
              {formatMoney(varianceAmount, invoice.currency)}
            </span>
          )}

          {hasPayoutTransmission && (
            <span
              data-testid="ap-payout-transmission-badge"
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-indigo-950 text-indigo-200 border border-indigo-500/40 font-mono"
            >
              <Landmark className="w-3 h-3" aria-hidden="true" />
              pain.001: {invoice.payoutTransmissionId}
            </span>
          )}
        </div>

        {/* Role-Gated AP Controls */}
        <div className="flex flex-wrap items-center gap-2">
          {isDisputed && (
            <span
              data-testid="ap-disputed-block-notice"
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-rose-950 text-rose-100 border border-rose-500/50 font-medium"
            >
              <AlertTriangle className="w-3.5 h-3.5" aria-hidden="true" />
              Blocked from GL &amp; Payout (Carrier Variance Dispute)
            </span>
          )}

          {!canAccount &&
            (isPendingApproval || (isApproved && !hasPayoutTransmission)) && (
              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-800 text-slate-200 border border-slate-700">
                <Lock className="w-3.5 h-3.5" aria-hidden="true" />
                Accounting role required
              </span>
            )}

          {canAccount && isPendingApproval && (
            <button
              type="button"
              data-testid="approve-ap-btn"
              disabled={submitting}
              onClick={() => setPendingAction("approve_ap")}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-600 text-white font-semibold transition-colors disabled:opacity-50"
            >
              <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
              Approve AP &amp; Post GL 600000
            </button>
          )}

          {canAccount && isApproved && !hasPayoutTransmission && !isPaid && (
            <button
              type="button"
              data-testid="generate-ap-pain001-btn"
              disabled={submitting}
              onClick={() => setPendingAction("generate_pain001")}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-700 hover:bg-indigo-600 text-white font-semibold transition-colors disabled:opacity-50"
            >
              <Building2 className="w-3.5 h-3.5" aria-hidden="true" />
              Generate ISO 20022 pain.001
            </button>
          )}
        </div>
      </div>

      {/* Inline Confirmation Strip (Zero native confirm/alert) */}
      {pendingAction && (
        <div
          role="region"
          aria-label="Confirm AP financial action"
          data-testid="ap-action-confirm-bar"
          className="rounded-xl border border-indigo-500/40 bg-slate-900 px-4 py-2.5 flex flex-wrap items-center justify-between gap-3"
        >
          <p className="text-slate-100">
            {pendingAction === "approve_ap"
              ? `Approve ${invoice.invoiceNumber} (${formatMoney(invoice.amount, invoice.currency)}), reconcile shipment accruals, and enqueue GL 600000/475000?`
              : `Generate ISO 20022 pain.001.001.09 wire disbursement for ${invoice.invoiceNumber} (${formatMoney(invoice.amount, invoice.currency)})?`}
          </p>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={submitting}
              onClick={() => setPendingAction(null)}
              className="px-3 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-100 border border-slate-600 font-medium"
            >
              Cancel
            </button>
            <button
              type="button"
              data-testid="confirm-ap-action-btn"
              disabled={submitting}
              onClick={() => void executeAction(pendingAction)}
              className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-emerald-700 hover:bg-emerald-600 text-white font-semibold disabled:opacity-50"
            >
              {submitting && (
                <RefreshCw
                  className="w-3.5 h-3.5 animate-spin"
                  aria-hidden="true"
                />
              )}
              {pendingAction === "approve_ap"
                ? "Confirm AP Approval"
                : "Confirm pain.001 Generation"}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
