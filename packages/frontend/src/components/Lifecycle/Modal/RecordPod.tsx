/**
 * @file RecordPod.tsx
 * @description Accessible modal dialog for recording Proof of Delivery (POD) on a shipment
 * via `POST /api/shipments/:id/deliver`, surfacing structured 409 blocking invariants
 * (Customs HOLD / OPEN blocking exceptions) and optional ADMIN-only emergency override (ADR 0082 Wave 4).
 * @module @atlas/frontend/components/Lifecycle/Modal/RecordPod
 * @see {@link docs/adr/0082-unified-operational-cohesion-event-backbone.md}
 */

import { useEffect, useState, type FormEvent } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardCheck,
  RefreshCw,
  ShieldAlert,
} from "lucide-react";
import { authFetch } from "../../../lib/api";
import { useAuth } from "../../../contexts/AuthContext";

// ============================================================================
// TYPES
// ============================================================================

export interface PodBlockerItem {
  type: "CUSTOMS_HOLD" | "BLOCKING_EXCEPTION" | "SHIPMENT_STATUS" | string;
  id: string;
  reference: string;
  detail: string;
}

export interface RecordPodResponse {
  success: boolean;
  shipmentId: string;
  status: string;
  deliveredAt: string;
  idempotent?: boolean;
  alreadyDelivered?: boolean;
}

export interface RecordPodModalProps {
  isOpen: boolean;
  shipmentId: string;
  trackingNumber?: string | null;
  blockingExceptionsCount?: number;
  onClose: () => void;
  onDelivered?: (result: RecordPodResponse) => void;
}

const ADMIN_ROLES = new Set(["ADMIN", "SYSTEM_ADMIN", "SUPER_ADMIN"]);

class DeliveryBlockedError extends Error {
  public readonly blockers: PodBlockerItem[];
  public readonly code: string;

  constructor(message: string, code: string, blockers: PodBlockerItem[]) {
    super(message);
    this.name = "DeliveryBlockedError";
    this.code = code;
    this.blockers = blockers;
  }
}

// ============================================================================
// COMPONENT
// ============================================================================

export function RecordPodModal({
  isOpen,
  shipmentId,
  trackingNumber,
  blockingExceptionsCount = 0,
  onClose,
  onDelivered,
}: RecordPodModalProps) {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const isAdmin = ADMIN_ROLES.has((user?.role || "").trim().toUpperCase());

  const [signedBy, setSignedBy] = useState("");
  const [podReference, setPodReference] = useState("");
  const [location, setLocation] = useState("");
  const [notes, setNotes] = useState("");
  const [forceOverride, setForceOverride] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [blockers, setBlockers] = useState<PodBlockerItem[]>([]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isOpen, onClose]);

  const deliverMutation = useMutation({
    mutationFn: async () => {
      const signer = signedBy.trim() || "Consignee Receiver";
      const res = await authFetch(
        `/api/shipments/${encodeURIComponent(shipmentId)}/deliver`,
        {
          method: "POST",
          body: JSON.stringify({
            signedBy: signer,
            receiverName: signer,
            ...(podReference.trim()
              ? { podReference: podReference.trim() }
              : {}),
            ...(location.trim() ? { location: location.trim() } : {}),
            ...(notes.trim() ? { notes: notes.trim() } : {}),
            ...(isAdmin && forceOverride ? { forceOverride: true } : {}),
          }),
        },
      );

      const body = await res.json().catch(() => null);
      if (res.status === 409 && body && typeof body === "object") {
        const record = body as {
          error?: string;
          code?: string;
          blockers?: PodBlockerItem[];
        };
        throw new DeliveryBlockedError(
          record.error ||
            "Delivery blocked by active Customs HOLD or blocking operational exception.",
          record.code || "DELIVERY_BLOCKED",
          Array.isArray(record.blockers) ? record.blockers : [],
        );
      }

      if (!res.ok) {
        const msg =
          body && typeof body === "object" && "error" in body
            ? String((body as { error: unknown }).error)
            : `Failed to record POD (HTTP ${res.status})`;
        throw new Error(msg);
      }

      return body as RecordPodResponse;
    },
    onSuccess: async (result) => {
      setErrorMessage(null);
      setBlockers([]);
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: ["shipment-lifecycle", shipmentId],
        }),
        queryClient.invalidateQueries({
          queryKey: ["shipment-360", shipmentId],
        }),
        queryClient.invalidateQueries({ queryKey: ["shipments"] }),
        queryClient.invalidateQueries({ queryKey: ["invoices"] }),
        queryClient.invalidateQueries({ queryKey: ["clientShipments"] }),
      ]);
      onDelivered?.(result);
      onClose();
    },
    onError: (err: unknown) => {
      if (err instanceof DeliveryBlockedError) {
        setErrorMessage(err.message);
        setBlockers(err.blockers);
      } else {
        setErrorMessage(
          err instanceof Error ? err.message : "Failed to record POD",
        );
        setBlockers([]);
      }
    },
  });

  if (!isOpen) return null;

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    setErrorMessage(null);
    deliverMutation.mutate();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 backdrop-blur-sm p-4"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget && !deliverMutation.isPending) {
          onClose();
        }
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="record-pod-modal-title"
        data-testid="record-pod-modal"
        className="w-full max-w-lg rounded-2xl bg-slate-900 border border-slate-700 p-6 shadow-2xl space-y-4 text-slate-100"
      >
        <div className="flex items-center justify-between border-b border-slate-800 pb-3">
          <div className="flex items-center gap-2.5">
            <ClipboardCheck
              className="w-5 h-5 text-emerald-400"
              aria-hidden="true"
            />
            <div>
              <h2
                id="record-pod-modal-title"
                className="text-base font-bold text-white"
              >
                Record Proof of Delivery (POD)
              </h2>
              <p className="text-xs text-slate-400 font-mono">
                Shipment: {trackingNumber || shipmentId}
              </p>
            </div>
          </div>
          <button
            type="button"
            aria-label="Close Record POD modal"
            disabled={deliverMutation.isPending}
            onClick={onClose}
            className="text-slate-400 hover:text-slate-100 text-sm font-bold px-2 py-1 rounded focus:outline-none focus:ring-2 focus:ring-emerald-400"
          >
            ✕
          </button>
        </div>

        <p className="text-xs text-slate-300 leading-relaxed">
          Recording POD transitions this shipment to <strong>DELIVERED</strong>{" "}
          and emits{" "}
          <code className="text-emerald-300">shipment.delivered_pod</code> to
          automatically draft an AR invoice seeded from locked quote rates and
          released customs disbursements (Suplidos).
        </p>

        {blockingExceptionsCount > 0 && blockers.length === 0 && (
          <div className="p-3 rounded-xl bg-amber-500/15 border border-amber-500/40 text-xs text-amber-200 flex items-start gap-2">
            <AlertTriangle
              className="w-4 h-4 text-amber-300 shrink-0 mt-0.5"
              aria-hidden="true"
            />
            <span>
              This shipment currently reports{" "}
              <strong>{blockingExceptionsCount}</strong> blocking exception(s).
              POD confirmation is blocked until active holds/exceptions are
              resolved.
            </span>
          </div>
        )}

        {errorMessage && (
          <div
            role="alert"
            className="p-3.5 rounded-xl bg-rose-500/15 border border-rose-500/40 text-xs text-rose-200 space-y-2"
          >
            <div className="flex items-start gap-2 font-semibold">
              <ShieldAlert
                className="w-4 h-4 text-rose-300 shrink-0 mt-0.5"
                aria-hidden="true"
              />
              <span>{errorMessage}</span>
            </div>
            {blockers.length > 0 && (
              <ul className="pl-6 list-disc space-y-1 text-[11px] text-rose-100">
                {blockers.map((b) => (
                  <li key={`${b.type}-${b.id}`}>
                    <span className="font-mono font-bold">[{b.type}]</span>{" "}
                    {b.reference}: {b.detail}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-3.5">
          <div>
            <label
              htmlFor="pod-signed-by"
              className="block text-xs font-semibold text-slate-200 mb-1"
            >
              Receiver / Signer Name
            </label>
            <input
              id="pod-signed-by"
              name="signedBy"
              type="text"
              required
              value={signedBy}
              onChange={(e) => setSignedBy(e.target.value)}
              placeholder="e.g. Elena Martinez (Warehouse Manager)"
              className="w-full rounded-xl bg-slate-950 border border-slate-700 px-3 py-2 text-xs text-slate-100 placeholder-slate-400 focus:outline-none focus:border-emerald-400"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label
                htmlFor="pod-reference"
                className="block text-xs font-semibold text-slate-200 mb-1"
              >
                POD Reference (optional)
              </label>
              <input
                id="pod-reference"
                name="podReference"
                type="text"
                value={podReference}
                onChange={(e) => setPodReference(e.target.value)}
                placeholder="e.g. POD-ESBCN-0042"
                className="w-full rounded-xl bg-slate-950 border border-slate-700 px-3 py-2 text-xs text-slate-100 placeholder-slate-400 focus:outline-none focus:border-emerald-400"
              />
            </div>

            <div>
              <label
                htmlFor="pod-location"
                className="block text-xs font-semibold text-slate-200 mb-1"
              >
                Delivery Location (optional)
              </label>
              <input
                id="pod-location"
                name="location"
                type="text"
                value={location}
                onChange={(e) => setLocation(e.target.value)}
                placeholder="e.g. Barcelona ZAL Dock 4"
                className="w-full rounded-xl bg-slate-950 border border-slate-700 px-3 py-2 text-xs text-slate-100 placeholder-slate-400 focus:outline-none focus:border-emerald-400"
              />
            </div>
          </div>

          <div>
            <label
              htmlFor="pod-notes"
              className="block text-xs font-semibold text-slate-200 mb-1"
            >
              Delivery Notes (optional)
            </label>
            <textarea
              id="pod-notes"
              name="notes"
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Cargo received in good order, seal intact..."
              className="w-full rounded-xl bg-slate-950 border border-slate-700 px-3 py-2 text-xs text-slate-100 placeholder-slate-400 focus:outline-none focus:border-emerald-400"
            />
          </div>

          {isAdmin && (blockers.length > 0 || blockingExceptionsCount > 0) && (
            <label className="flex items-start gap-2.5 p-3 rounded-xl bg-rose-950/50 border border-rose-500/40 text-xs text-rose-100 cursor-pointer">
              <input
                type="checkbox"
                checked={forceOverride}
                onChange={(e) => setForceOverride(e.target.checked)}
                className="mt-0.5 rounded border-rose-400 bg-slate-950 text-rose-500 focus:ring-rose-400"
              />
              <span>
                <strong>Admin Emergency Override</strong> — bypass blocking
                exception / Customs HOLD checks and record POD immediately
                (audited).
              </span>
            </label>
          )}

          <div className="flex items-center justify-end gap-3 pt-3 border-t border-slate-800">
            <button
              type="button"
              disabled={deliverMutation.isPending}
              onClick={onClose}
              className="px-4 py-2 text-xs font-semibold rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 transition"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={deliverMutation.isPending}
              data-testid="confirm-record-pod-btn"
              className="px-5 py-2 text-xs font-bold rounded-lg bg-emerald-700 hover:bg-emerald-600 text-white flex items-center gap-1.5 shadow-md shadow-emerald-700/20 transition disabled:opacity-50"
            >
              {deliverMutation.isPending ? (
                <>
                  <RefreshCw
                    className="w-3.5 h-3.5 animate-spin"
                    aria-hidden="true"
                  />
                  Recording POD...
                </>
              ) : (
                <>
                  <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
                  Confirm Delivery (POD)
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
