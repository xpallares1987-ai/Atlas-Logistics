/**
 * @file RecordPayment.tsx
 * @description Accessible modal to record an explicit PAID_IN_FULL event with effective date and optional due date via POST /api/einvoicing/documents/:id/status.
 * @module @atlas/frontend/components/Einvoicing/Modal/RecordPayment
 * @see docs/superpowers/specs/2026-12-26-b2b-einvoicing-phase-4-status-design.md
 */
import { useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";

export interface RecordPaymentProps {
  documentId: string;
  defaultEffectiveDate?: string;
  defaultDueDate?: string | null;
  onClose: () => void;
  onRecorded: () => void;
}

export function RecordPayment({
  documentId,
  defaultEffectiveDate,
  defaultDueDate,
  onClose,
  onRecorded,
}: RecordPaymentProps) {
  const { t } = useTranslation();
  const [effectiveDate, setEffectiveDate] = useState(
    defaultEffectiveDate ?? new Date().toISOString().slice(0, 10),
  );
  const [dueDate, setDueDate] = useState(defaultDueDate ?? "");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const titleId = "einvoicing-payment-title";
  const paidDateId = "einvoicing-payment-date";
  const dueDateId = "einvoicing-payment-due-date";

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const res = await fetch(
        `/api/einvoicing/documents/${encodeURIComponent(documentId)}/status`,
        {
          method: "POST",
          credentials: "include",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            eventType: "PAID_IN_FULL",
            effectiveDate,
            dueDate: dueDate || null,
            source: "USER",
          }),
        },
      );
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as {
          message?: string;
        };
        setError(body.message ?? t("einvoicing.status.errors.requestFailed"));
        return;
      }
      onRecorded();
    } catch {
      setError(t("einvoicing.status.errors.requestFailed"));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4"
    >
      <div className="w-full max-w-md rounded-2xl border border-slate-700 bg-slate-900 p-5 shadow-xl space-y-4">
        <div className="flex items-center justify-between gap-2">
          <h3 id={titleId} className="text-base font-bold text-slate-100">
            {t("einvoicing.status.modal.paymentTitle")}
          </h3>
          <button
            type="button"
            onClick={onClose}
            aria-label={t("einvoicing.status.modal.close")}
            className="rounded-lg px-2 py-1 text-sm font-semibold text-slate-300 hover:bg-slate-800 focus:outline-none focus:ring-2 focus:ring-slate-400"
          >
            ×
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-1">
            <label
              htmlFor={paidDateId}
              className="block text-xs font-semibold text-slate-200"
            >
              {t("einvoicing.status.modal.effectiveDate")}
            </label>
            <input
              id={paidDateId}
              type="date"
              required
              value={effectiveDate}
              onChange={(e) => setEffectiveDate(e.target.value)}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 focus:border-teal-500 focus:outline-none focus:ring-2 focus:ring-teal-500"
            />
          </div>

          <div className="space-y-1">
            <label
              htmlFor={dueDateId}
              className="block text-xs font-semibold text-slate-200"
            >
              {t("einvoicing.status.modal.dueDateOptional")}
            </label>
            <input
              id={dueDateId}
              type="date"
              value={dueDate}
              onChange={(e) => setDueDate(e.target.value)}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 focus:border-teal-500 focus:outline-none focus:ring-2 focus:ring-teal-500"
            />
          </div>

          {error && (
            <p role="alert" className="text-xs font-medium text-rose-300">
              {error}
            </p>
          )}

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg bg-slate-800 px-3 py-2 text-xs font-semibold text-slate-100 hover:bg-slate-700 focus:outline-none focus:ring-2 focus:ring-slate-400"
            >
              {t("einvoicing.status.modal.cancel")}
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="rounded-lg bg-teal-800 px-3 py-2 text-xs font-semibold text-white hover:bg-teal-700 disabled:opacity-60 focus:outline-none focus:ring-2 focus:ring-teal-400"
            >
              {t("einvoicing.status.actions.recordPayment")}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

export default RecordPayment;
