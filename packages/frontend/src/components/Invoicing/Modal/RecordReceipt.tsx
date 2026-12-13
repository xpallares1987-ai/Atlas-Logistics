/**
 * @file RecordReceipt.tsx
 * @description Modal for recording partial or full ISO 20022 CRDT customer receipts
 * against an open AR invoice (ADR 0085), triggering GL 101000/120000 sync and credit-hold re-evaluation.
 * @module @atlas/frontend/components/Invoicing/Modal/RecordReceipt
 * @see {@link docs/adr/0085-order-to-cash-ar-collections-dunning-and-credit-hold.md}
 */

import React, { useEffect, useState } from "react";
import { X, CreditCard, AlertCircle } from "lucide-react";
import { Button, Input } from "@atlas/ui";
import { apiFetch } from "../../../hooks/useApiQuery";
import {
  formatMinorUnits,
  type AgingInvoiceAssessment,
  type ApplyArReceiptResponse,
} from "../types";

export interface RecordReceiptModalProps {
  invoice: AgingInvoiceAssessment;
  onClose: () => void;
  onSuccess: (res: ApplyArReceiptResponse) => void;
}

export const RecordReceiptModal: React.FC<RecordReceiptModalProps> = ({
  invoice,
  onClose,
  onSuccess,
}) => {
  const [amountInput, setAmountInput] = useState<string>(
    (invoice.outstandingCents / 100).toFixed(2),
  );
  const [reference, setReference] = useState<string>(
    `CRDT-${invoice.invoiceNumber}`,
  );
  const [iso20022Ref, setIso20022Ref] = useState<string>("");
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
    const parsedMajor = Number.parseFloat(amountInput);
    if (!Number.isFinite(parsedMajor) || parsedMajor <= 0) {
      setError("Enter a valid positive receipt amount.");
      return;
    }
    const amountCents = Math.round(parsedMajor * 100);
    if (amountCents > invoice.outstandingCents) {
      setError(
        `Receipt cannot exceed remaining balance (${formatMinorUnits(invoice.outstandingCents, invoice.currency)}).`,
      );
      return;
    }

    try {
      setSubmitting(true);
      setError(null);
      const res = await apiFetch<ApplyArReceiptResponse>(
        "/finance/o2c/receipts",
        {
          method: "POST",
          body: JSON.stringify({
            invoiceId: invoice.invoiceId,
            amountCents,
            reference: reference.trim() || undefined,
            iso20022Ref: iso20022Ref.trim() || undefined,
          }),
        },
      );
      onSuccess(res);
    } catch (err: unknown) {
      setError(
        err instanceof Error
          ? err.message
          : "Failed to apply customer receipt.",
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="record-receipt-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 backdrop-blur-sm p-4"
    >
      <div className="w-full max-w-md rounded-2xl border border-white/15 bg-slate-900 text-slate-100 shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 border-b border-white/10">
          <div className="flex items-center gap-2.5">
            <span className="p-2 rounded-lg bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
              <CreditCard className="w-4 h-4" />
            </span>
            <div>
              <h3
                id="record-receipt-title"
                className="text-sm font-bold text-white"
              >
                Record CRDT Customer Receipt
              </h3>
              <p className="text-xs text-slate-400">
                {invoice.invoiceNumber} — Outstanding{" "}
                {formatMinorUnits(invoice.outstandingCents, invoice.currency)}
              </p>
            </div>
          </div>
          <button
            type="button"
            aria-label="Close receipt modal"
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
              htmlFor="o2c-receipt-amount"
              className="block text-xs font-semibold text-slate-300 mb-1.5"
            >
              Receipt Amount ({invoice.currency})
            </label>
            <Input
              id="o2c-receipt-amount"
              type="number"
              step="0.01"
              min="0.01"
              max={(invoice.outstandingCents / 100).toFixed(2)}
              value={amountInput}
              onChange={(e) => setAmountInput(e.target.value)}
              required
            />
          </div>

          <div>
            <label
              htmlFor="o2c-receipt-ref"
              className="block text-xs font-semibold text-slate-300 mb-1.5"
            >
              Payment Reference
            </label>
            <Input
              id="o2c-receipt-ref"
              type="text"
              value={reference}
              onChange={(e) => setReference(e.target.value)}
              placeholder="e.g. WIRE-2026-0091"
            />
          </div>

          <div>
            <label
              htmlFor="o2c-receipt-iso"
              className="block text-xs font-semibold text-slate-300 mb-1.5"
            >
              ISO 20022 camt.053 / CRDT Reference (optional)
            </label>
            <Input
              id="o2c-receipt-iso"
              type="text"
              value={iso20022Ref}
              onChange={(e) => setIso20022Ref(e.target.value)}
              placeholder="e.g. CAMT053-CRDT-20261213-01"
            />
          </div>

          <div className="rounded-xl bg-white/5 border border-white/10 p-3 text-xs text-slate-300">
            Posts balanced GL entry: <strong>101000 Cash (DR)</strong> /{" "}
            <strong>120000 Accounts Receivable (CR)</strong> and re-evaluates
            customer credit hold.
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
              className="bg-emerald-600 hover:bg-emerald-500 text-white"
            >
              {submitting ? "Applying Receipt..." : "Apply Receipt"}
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
};
