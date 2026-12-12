/**
 * @file TraceabilityActions.tsx
 * @description Modular upstream lifecycle traceability bar (`Quote -> Booking -> Shipment`)
 * and role-gated Accounting issuance / GL sync / settlement controls for `InvoicingModule`
 * (ADR 0082 Wave 4).
 * @module @atlas/frontend/features/invoicing/components/Banner/TraceabilityActions
 * @see {@link docs/adr/0082-unified-operational-cohesion-event-backbone.md}
 */

import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  ArrowRight,
  CheckCircle2,
  ExternalLink,
  FileSpreadsheet,
  Lock,
  Package,
  RefreshCw,
  Send,
  Ship,
} from "lucide-react";
import { useAuth } from "../../../../contexts/AuthContext";
import { resolveApiUrl } from "../../../../hooks/useApiQuery";

// ============================================================================
// TYPES & RBAC
// ============================================================================

export interface InvoiceTraceability {
  quoteId: string | null;
  quoteNumber: string | null;
  bookingId: string | null;
  bookingReference: string | null;
  shipmentId: string | null;
  shipmentTrackingNumber: string | null;
}

export interface TraceableInvoiceSummary {
  id: string;
  invoiceNumber: string;
  type: string;
  status: string;
  amount: number;
  currency: string;
  shipmentId?: string | null;
  traceability?: InvoiceTraceability | null;
}

export interface InvoiceTraceabilityBannerProps {
  invoice: TraceableInvoiceSummary;
  onStatusChanged: (invoiceId: string, message: string) => void;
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

// ============================================================================
// COMPONENT
// ============================================================================

export function InvoiceTraceabilityBanner({
  invoice,
  onStatusChanged,
  onError,
}: InvoiceTraceabilityBannerProps) {
  const navigate = useNavigate();
  const { user } = useAuth();
  const canAccount = ACCOUNTING_ROLES.has(
    (user?.role || "").trim().toUpperCase(),
  );

  const [pendingAction, setPendingAction] = useState<
    "issue_and_gl" | "sync_gl" | "mark_paid" | null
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

  const normalizedStatus = (invoice.status || "").trim().toUpperCase();
  const isDraft = normalizedStatus === "DRAFT";
  const isPaid = normalizedStatus === "PAID";
  const canMarkPaid = !isDraft && !isPaid;

  const shipmentRefId =
    invoice.traceability?.shipmentId || invoice.shipmentId || null;
  const hasTraceability = Boolean(
    invoice.traceability?.quoteId ||
    invoice.traceability?.bookingId ||
    shipmentRefId,
  );

  const runAction = async (mode: "issue_and_gl" | "sync_gl" | "mark_paid") => {
    setSubmitting(true);
    try {
      if (mode === "issue_and_gl") {
        const issueRes = await fetch(
          resolveApiUrl(
            `/api/invoices/${encodeURIComponent(invoice.id)}/status`,
          ),
          {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            credentials: "include",
            body: JSON.stringify({ status: "Issued" }),
          },
        );
        const issueData = await issueRes.json().catch(() => ({}));
        if (!issueRes.ok) {
          throw new Error(
            issueData?.error ||
              issueData?.message ||
              `Failed to issue invoice (HTTP ${issueRes.status})`,
          );
        }

        const glRes = await fetch(
          resolveApiUrl(
            `/api/invoices/${encodeURIComponent(invoice.id)}/sync-gl`,
          ),
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            credentials: "include",
            body: JSON.stringify({}),
          },
        );
        const glData = await glRes.json().catch(() => ({}));
        if (!glRes.ok) {
          throw new Error(
            glData?.error ||
              glData?.message ||
              `Invoice issued, but GL sync failed (HTTP ${glRes.status})`,
          );
        }

        setPendingAction(null);
        onStatusChanged(
          invoice.id,
          `Invoice ${invoice.invoiceNumber} issued and enqueued for General Ledger synchronization.`,
        );
        return;
      }

      if (mode === "sync_gl") {
        const glRes = await fetch(
          resolveApiUrl(
            `/api/invoices/${encodeURIComponent(invoice.id)}/sync-gl`,
          ),
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            credentials: "include",
            body: JSON.stringify({}),
          },
        );
        const glData = await glRes.json().catch(() => ({}));
        if (!glRes.ok) {
          throw new Error(
            glData?.error ||
              glData?.message ||
              `Failed to sync GL (HTTP ${glRes.status})`,
          );
        }
        setPendingAction(null);
        onStatusChanged(
          invoice.id,
          `Invoice ${invoice.invoiceNumber} enqueued for GL ERP synchronization.`,
        );
        return;
      }

      const paidRes = await fetch(
        resolveApiUrl(`/api/invoices/${encodeURIComponent(invoice.id)}/status`),
        {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
          body: JSON.stringify({ status: "Paid" }),
        },
      );
      const paidData = await paidRes.json().catch(() => ({}));
      if (!paidRes.ok) {
        throw new Error(
          paidData?.error ||
            paidData?.message ||
            `Failed to settle invoice (HTTP ${paidRes.status})`,
        );
      }
      setPendingAction(null);
      onStatusChanged(
        invoice.id,
        `Invoice ${invoice.invoiceNumber} marked Paid and settled on the outbox ledger.`,
      );
    } catch (err: unknown) {
      onError(
        err instanceof Error ? err.message : "Failed to process invoice action",
      );
      setPendingAction(null);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <>
      <div
        data-testid="invoice-traceability-banner"
        className="border-b border-white/10 bg-slate-900/90 px-6 py-3 flex flex-wrap items-center justify-between gap-3 text-xs"
      >
        {/* Upstream Quote -> Booking -> Shipment Traceability Chips */}
        <div className="flex flex-wrap items-center gap-1.5 text-slate-300">
          <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 mr-1">
            Traceability:
          </span>
          {hasTraceability ? (
            <>
              {invoice.traceability?.quoteNumber && (
                <>
                  <button
                    type="button"
                    onClick={() => navigate("/pricing")}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 font-mono transition-colors"
                  >
                    <FileSpreadsheet
                      className="w-3 h-3 text-indigo-300"
                      aria-hidden="true"
                    />
                    {invoice.traceability.quoteNumber}
                  </button>
                  <ArrowRight
                    className="w-3 h-3 text-slate-500"
                    aria-hidden="true"
                  />
                </>
              )}
              {invoice.traceability?.bookingReference && (
                <>
                  <button
                    type="button"
                    onClick={() => navigate("/bookings")}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 font-mono transition-colors"
                  >
                    <Package
                      className="w-3 h-3 text-sky-300"
                      aria-hidden="true"
                    />
                    {invoice.traceability.bookingReference}
                  </button>
                  <ArrowRight
                    className="w-3 h-3 text-slate-500"
                    aria-hidden="true"
                  />
                </>
              )}
              {shipmentRefId && (
                <button
                  type="button"
                  data-testid="invoice-shipment-360-link"
                  onClick={() =>
                    navigate(
                      `/shipment-360?id=${encodeURIComponent(shipmentRefId)}`,
                    )
                  }
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-indigo-500/15 hover:bg-indigo-500/25 border border-indigo-500/40 text-indigo-200 font-mono transition-colors"
                >
                  <Ship className="w-3 h-3" aria-hidden="true" />
                  {invoice.traceability?.shipmentTrackingNumber ||
                    shipmentRefId.slice(0, 12)}
                  <ExternalLink className="w-2.5 h-2.5" aria-hidden="true" />
                </button>
              )}
            </>
          ) : (
            <span className="text-slate-400">Standalone manual invoice</span>
          )}
        </div>

        {/* Role-Gated Accounting Actions */}
        <div className="flex flex-wrap items-center gap-2">
          {!canAccount && !isPaid && (
            <span className="inline-flex items-center gap-1 text-[11px] text-amber-200">
              <Lock className="w-3 h-3" aria-hidden="true" />
              ACCOUNTING role required
            </span>
          )}

          {isDraft && (
            <button
              type="button"
              data-testid="issue-and-sync-gl-btn"
              disabled={!canAccount || submitting}
              title={
                canAccount
                  ? "Issue AR Invoice and enqueue General Ledger ERP sync"
                  : "Requires ACCOUNTING or ADMIN role"
              }
              onClick={() => setPendingAction("issue_and_gl")}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-bold bg-indigo-600 hover:bg-indigo-500 text-white shadow-sm transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
            >
              <Send className="w-3.5 h-3.5" aria-hidden="true" />
              Issue &amp; Sync GL
            </button>
          )}

          {canMarkPaid && (
            <>
              <button
                type="button"
                data-testid="sync-gl-btn"
                disabled={!canAccount || submitting}
                onClick={() => runAction("sync_gl")}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-semibold bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
              >
                <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                Sync GL
              </button>
              <button
                type="button"
                data-testid="mark-invoice-paid-btn"
                disabled={!canAccount || submitting}
                onClick={() => setPendingAction("mark_paid")}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-bold bg-emerald-700 hover:bg-emerald-600 text-white shadow-sm transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
              >
                <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                Mark Paid
              </button>
            </>
          )}
        </div>
      </div>

      {/* Accessible Confirmation Modal (zero native confirm()) */}
      {pendingAction && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 backdrop-blur-sm p-4"
          role="presentation"
          onClick={(e) => {
            if (e.target === e.currentTarget && !submitting) {
              setPendingAction(null);
            }
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="invoice-action-confirm-title"
            data-testid="invoice-action-confirm-modal"
            className="w-full max-w-md rounded-2xl bg-slate-900 border border-slate-700 p-6 shadow-2xl space-y-4 text-slate-100"
          >
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <h3
                id="invoice-action-confirm-title"
                className="text-base font-bold text-white"
              >
                {pendingAction === "issue_and_gl"
                  ? "Confirm Invoice Issuance & GL Sync"
                  : "Confirm Invoice Settlement (Paid)"}
              </h3>
              <button
                type="button"
                aria-label="Close invoice confirmation modal"
                disabled={submitting}
                onClick={() => setPendingAction(null)}
                className="text-slate-400 hover:text-white text-sm font-bold px-2 py-1 rounded"
              >
                ✕
              </button>
            </div>

            <p className="text-xs text-slate-300 leading-relaxed">
              {pendingAction === "issue_and_gl" ? (
                <>
                  Issuing{" "}
                  <strong className="font-mono text-white">
                    {invoice.invoiceNumber}
                  </strong>{" "}
                  ({invoice.currency} {invoice.amount.toLocaleString()}) locks
                  the Draft AR invoice, publishes{" "}
                  <code className="text-indigo-300">invoice.issued</code>, and
                  enqueues General Ledger ERP synchronization (freight revenue
                  GL 700000 / Suplidos GL 475000).
                </>
              ) : (
                <>
                  Marking{" "}
                  <strong className="font-mono text-white">
                    {invoice.invoiceNumber}
                  </strong>{" "}
                  as <strong>Paid</strong> is immutable, records the settlement
                  payment entry, and publishes{" "}
                  <code className="text-emerald-300">invoice.settled</code> on
                  the outbox ledger.
                </>
              )}
            </p>

            <div className="flex items-center justify-end gap-3 pt-3 border-t border-slate-800">
              <button
                type="button"
                disabled={submitting}
                onClick={() => setPendingAction(null)}
                className="px-4 py-2 text-xs font-semibold rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 transition"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={submitting}
                data-testid="confirm-invoice-action-btn"
                onClick={() => void runAction(pendingAction)}
                className={`px-5 py-2 text-xs font-bold rounded-lg text-white flex items-center gap-1.5 transition disabled:opacity-50 ${
                  pendingAction === "issue_and_gl"
                    ? "bg-indigo-600 hover:bg-indigo-500"
                    : "bg-emerald-700 hover:bg-emerald-600"
                }`}
              >
                {submitting ? (
                  <>
                    <RefreshCw
                      className="w-3.5 h-3.5 animate-spin"
                      aria-hidden="true"
                    />
                    Processing...
                  </>
                ) : pendingAction === "issue_and_gl" ? (
                  <>
                    <Send className="w-3.5 h-3.5" aria-hidden="true" />
                    Issue &amp; Sync GL
                  </>
                ) : (
                  <>
                    <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                    Confirm Settlement
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
