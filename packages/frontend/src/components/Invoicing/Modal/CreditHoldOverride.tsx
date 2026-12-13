/**
 * @file CreditHoldOverride.tsx
 * @description Audited Finance Manager / Admin credit-hold override modal (ADR 0085).
 * Records a time-bounded override (`1..720` hours) with mandatory audit reason.
 * @module @atlas/frontend/components/Invoicing/Modal/CreditHoldOverride
 * @see {@link docs/adr/0085-order-to-cash-ar-collections-dunning-and-credit-hold.md}
 */

import React, { useEffect, useState } from "react";
import { X, ShieldAlert, AlertCircle } from "lucide-react";
import { Button, Input } from "@atlas/ui";
import { apiFetch } from "../../../hooks/useApiQuery";
import type { CompanyAgingSummary } from "../types";

export interface CreditHoldOverrideModalProps {
  company: CompanyAgingSummary;
  onClose: () => void;
  onSuccess: (message: string) => void;
}

export const CreditHoldOverrideModal: React.FC<
  CreditHoldOverrideModalProps
> = ({ company, onClose, onSuccess }) => {
  const [reason, setReason] = useState<string>("");
  const [expiresInHours, setExpiresInHours] = useState<string>("24");
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanReason = reason.trim();
    if (cleanReason.length < 5) {
      setError("Please provide an audit reason (minimum 5 characters).");
      return;
    }
    const ttl = Number.parseInt(expiresInHours, 10);
    if (!Number.isFinite(ttl) || ttl < 1 || ttl > 720) {
      setError("Override duration must be between 1 and 720 hours.");
      return;
    }

    try {
      setSubmitting(true);
      setError(null);
      await apiFetch(
        `/finance/o2c/credit-hold/${encodeURIComponent(company.companyId)}/override`,
        {
          method: "POST",
          body: JSON.stringify({
            reason: cleanReason,
            expiresInHours: ttl,
          }),
        },
      );
      onSuccess(
        `Audited credit-hold override granted for ${company.companyName} (${ttl}h).`,
      );
    } catch (err: unknown) {
      setError(
        err instanceof Error
          ? err.message
          : "Failed to record credit-hold override.",
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="credit-hold-override-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 backdrop-blur-sm p-4"
    >
      <div className="w-full max-w-md rounded-2xl border border-white/15 bg-slate-900 text-slate-100 shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 border-b border-white/10">
          <div className="flex items-center gap-2.5">
            <span className="p-2 rounded-lg bg-amber-500/15 text-amber-300 border border-amber-500/30">
              <ShieldAlert className="w-4 h-4" />
            </span>
            <div>
              <h3
                id="credit-hold-override-title"
                className="text-sm font-bold text-white"
              >
                Credit-Hold Override
              </h3>
              <p className="text-xs text-slate-400">{company.companyName}</p>
            </div>
          </div>
          <button
            type="button"
            aria-label="Close credit-hold override modal"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/10"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4">
          {error && (
            <div
              role="alert"
              className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-200 text-xs flex items-start gap-2"
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          <div>
            <label
              htmlFor="o2c-override-reason"
              className="block text-xs font-semibold text-slate-300 mb-1.5"
            >
              Audit Justification (required)
            </label>
            <textarea
              id="o2c-override-reason"
              rows={3}
              required
              minLength={5}
              maxLength={500}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="e.g. Confirmed SWIFT wire transfer proof received from customer treasury"
              className="w-full rounded-xl bg-white/5 border border-white/15 px-3 py-2 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-amber-500"
            />
          </div>

          <div>
            <label
              htmlFor="o2c-override-ttl"
              className="block text-xs font-semibold text-slate-300 mb-1.5"
            >
              Override Expiration (hours, 1–720)
            </label>
            <Input
              id="o2c-override-ttl"
              type="number"
              min="1"
              max="720"
              value={expiresInHours}
              onChange={(e) => setExpiresInHours(e.target.value)}
              required
            />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="ghost"
              onClick={onClose}
              disabled={submitting}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={submitting}
              className="bg-amber-600 hover:bg-amber-500 text-white"
            >
              {submitting ? "Recording Override..." : "Approve Override"}
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
};
