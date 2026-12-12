/**
 * @file ConvertToBooking.tsx
 * @description Accessible WCAG 2.1 AA confirmation dialog to lock a commercial quote's rate snapshot
 * and convert it idempotently into a PENDING operational booking (`POST /api/quotes/:id/convert-to-booking`).
 * @module @atlas/frontend/components/Lifecycle/Modal/ConvertToBooking
 * @see {@link docs/adr/0082-unified-operational-cohesion-event-backbone.md}
 */

import React, { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import {
  AlertCircle,
  CheckCircle2,
  ExternalLink,
  Lock,
  Package,
  X,
} from "lucide-react";
import { authFetch } from "../../../lib/api";

// ============================================================================
// TYPES
// ============================================================================

export interface ConvertibleQuoteSummary {
  id: string;
  quoteNumber: string;
  equipment: string;
  buyRateTotal: number;
  sellRateTotal: number;
  status: string;
  validTo: string | Date;
  originLocationId?: string | null;
  destinationLocationId?: string | null;
  convertedBookingId?: string | null;
}

export interface ConvertToBookingModalProps {
  quote: ConvertibleQuoteSummary | null;
  isOpen: boolean;
  onClose: () => void;
  onConverted?: (bookingId: string) => void;
}

// ============================================================================
// COMPONENT
// ============================================================================

export function ConvertToBookingModal({
  quote,
  isOpen,
  onClose,
  onConverted,
}: ConvertToBookingModalProps) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { t } = useTranslation();

  const [carrier, setCarrier] = useState("Maersk");
  const [commodity, setCommodity] = useState("General Commercial Merchandise");
  const [poNumber, setPoNumber] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [resultBooking, setResultBooking] = useState<{
    id: string;
    referenceNumber?: string;
    alreadyConverted?: boolean;
  } | null>(null);

  useEffect(() => {
    if (!isOpen) {
      setError(null);
      setResultBooking(null);
      return;
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen || !quote) return null;

  const validToLabel = new Date(quote.validTo).toLocaleDateString();

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setError(null);

    try {
      const res = await authFetch(
        `/api/quotes/${quote.id}/convert-to-booking`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            carrier,
            commodity,
            poNumber: poNumber.trim() || undefined,
            equipment: quote.equipment,
          }),
        },
      );

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || `Conversion failed (HTTP ${res.status})`);
      }

      const bookingId = data.booking?.id as string | undefined;
      if (bookingId) {
        setResultBooking({
          id: bookingId,
          referenceNumber: data.booking?.referenceNumber,
          alreadyConverted: Boolean(data.alreadyConverted),
        });
        void queryClient.invalidateQueries({ queryKey: ["quotes"] });
        void queryClient.invalidateQueries({ queryKey: ["bookings"] });
        void queryClient.invalidateQueries({ queryKey: ["/api/bookings"] });
        void queryClient.invalidateQueries({ queryKey: ["cockpit"] });
        onConverted?.(bookingId);
      }
    } catch (err: unknown) {
      setError(
        err instanceof Error
          ? err.message
          : "Failed to convert quote to booking",
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="convert-quote-modal-title"
    >
      <div className="w-full max-w-lg rounded-2xl border border-slate-700 bg-slate-900 text-slate-100 shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-800 px-5 py-4">
          <div className="flex items-center gap-2.5">
            <Lock className="w-5 h-5 text-indigo-400" aria-hidden="true" />
            <h2
              id="convert-quote-modal-title"
              className="text-base font-bold text-white"
            >
              {t("lifecycle.convertModal.title", {
                defaultValue: "Lock Rate & Convert Quote to Booking",
              })}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t("common.close", { defaultValue: "Close modal" })}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-3.5 text-xs space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-slate-400">
                {t("lifecycle.convertModal.quoteNumber", {
                  defaultValue: "Quote Reference",
                })}
              </span>
              <span className="font-mono font-bold text-indigo-300">
                {quote.quoteNumber}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-slate-400">
                {t("lifecycle.convertModal.equipment", {
                  defaultValue: "Equipment",
                })}
              </span>
              <span className="font-mono text-slate-200">
                {quote.equipment}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-slate-400">
                {t("lifecycle.convertModal.sellRate", {
                  defaultValue: "Locked Sell Rate",
                })}
              </span>
              <span className="font-mono font-semibold text-emerald-300">
                USD {Number(quote.sellRateTotal).toLocaleString()}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-slate-400">
                {t("lifecycle.convertModal.validUntil", {
                  defaultValue: "Rate Valid Until",
                })}
              </span>
              <span className="font-mono text-slate-200">{validToLabel}</span>
            </div>
          </div>

          {error && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-xl border border-rose-500/40 bg-rose-950/50 p-3 text-xs text-rose-200"
            >
              <AlertCircle
                className="w-4 h-4 text-rose-400 shrink-0 mt-0.5"
                aria-hidden="true"
              />
              <span>{error}</span>
            </div>
          )}

          {resultBooking ? (
            <div className="space-y-4">
              <div className="flex items-start gap-2.5 rounded-xl border border-emerald-500/40 bg-emerald-950/40 p-3.5 text-xs text-emerald-200">
                <CheckCircle2
                  className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5"
                  aria-hidden="true"
                />
                <div>
                  <p className="font-semibold text-emerald-300">
                    {resultBooking.alreadyConverted
                      ? t("lifecycle.convertModal.alreadyConverted", {
                          defaultValue:
                            "Quote was already converted (idempotent replay).",
                        })
                      : t("lifecycle.convertModal.convertedSuccess", {
                          defaultValue:
                            "Rate locked and PENDING operational booking created.",
                        })}
                  </p>
                  <p className="mt-1 font-mono text-slate-200">
                    Booking: {resultBooking.referenceNumber || resultBooking.id}
                  </p>
                </div>
              </div>
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="rounded-lg border border-slate-700 bg-slate-800 px-3.5 py-2 text-xs font-semibold text-slate-200 hover:bg-slate-700"
                >
                  {t("common.close", { defaultValue: "Close" })}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    navigate("/bookings");
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-500"
                >
                  <Package className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>
                    {t("lifecycle.convertModal.openBookings", {
                      defaultValue: "Open Bookings Pipeline",
                    })}
                  </span>
                  <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              </div>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-3">
              <div>
                <label
                  htmlFor="convert-carrier"
                  className="block text-xs font-medium text-slate-300 mb-1"
                >
                  {t("lifecycle.convertModal.carrier", {
                    defaultValue: "Preferred Carrier",
                  })}
                </label>
                <input
                  id="convert-carrier"
                  type="text"
                  value={carrier}
                  onChange={(e) => setCarrier(e.target.value)}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100 focus:border-indigo-500 focus:outline-none"
                />
              </div>

              <div>
                <label
                  htmlFor="convert-commodity"
                  className="block text-xs font-medium text-slate-300 mb-1"
                >
                  {t("lifecycle.convertModal.commodity", {
                    defaultValue: "Commodity Description",
                  })}
                </label>
                <input
                  id="convert-commodity"
                  type="text"
                  value={commodity}
                  onChange={(e) => setCommodity(e.target.value)}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100 focus:border-indigo-500 focus:outline-none"
                />
              </div>

              <div>
                <label
                  htmlFor="convert-po-number"
                  className="block text-xs font-medium text-slate-300 mb-1"
                >
                  {t("lifecycle.convertModal.poOptional", {
                    defaultValue: "Purchase Order Reference (optional)",
                  })}
                </label>
                <input
                  id="convert-po-number"
                  type="text"
                  value={poNumber}
                  onChange={(e) => setPoNumber(e.target.value)}
                  placeholder="PO-2026-001"
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100 focus:border-indigo-500 focus:outline-none"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={onClose}
                  disabled={submitting}
                  className="rounded-lg border border-slate-700 bg-slate-800 px-3.5 py-2 text-xs font-semibold text-slate-200 hover:bg-slate-700 disabled:opacity-50"
                >
                  {t("common.cancel", { defaultValue: "Cancel" })}
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-500 disabled:opacity-50"
                >
                  <Lock className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>
                    {submitting
                      ? t("lifecycle.convertModal.converting", {
                          defaultValue: "Locking & Creating...",
                        })
                      : t("lifecycle.convertModal.confirm", {
                          defaultValue: "Lock Rate & Convert to Booking",
                        })}
                  </span>
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
