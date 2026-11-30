/**
 * @file SubmitBidModal.tsx
 * @description Accessible modal dialog for carriers to submit spot freight offers against active RFQs.
 * @module @atlas/frontend/components/SpotMarketplace/Modal
 * @see {@link docs/adr/0057-autonomous-multimodal-freight-marketplace-and-dynamic-spot-surcharges.md}
 */

import React, { useState } from "react";
import { X, CheckCircle, DollarSign } from "lucide-react";

export interface SubmitBidModalProps {
  isOpen: boolean;
  rfqId: string;
  rfqNumber: string;
  onClose: () => void;
  onSubmit: (bidData: Record<string, unknown>) => Promise<void>;
}

export function SubmitBidModal({
  isOpen,
  rfqId,
  rfqNumber,
  onClose,
  onSubmit,
}: SubmitBidModalProps) {
  const [carrierId, setCarrierId] = useState("carrier-hapag-lloyd");
  const [carrierName, setCarrierName] = useState("Hapag-Lloyd AG");
  const [totalBuyAmount, setTotalBuyAmount] = useState("2550.0000");
  const [currency, setCurrency] = useState("USD");
  const [transitTimeHours, setTransitTimeHours] = useState(288);
  const [reliabilityScore, setReliabilityScore] = useState(0.92);
  const [validUntil, setValidUntil] = useState("2026-12-08T00:00:00Z");
  const [isSubmitting, setIsSubmitting] = useState(false);

  if (!isOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSubmitting(true);
    try {
      await onSubmit({
        rfqId,
        carrierId,
        carrierName,
        totalBuyAmount,
        currency,
        transitTimeHours: Number(transitTimeHours),
        reliabilityScore: Number(reliabilityScore),
        validUntil,
      });
      onClose();
    } catch (err) {
      console.error("Failed to submit bid", err);
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
      <div className="relative w-full max-w-lg rounded-xl border border-slate-700 bg-slate-900 p-6 shadow-2xl text-slate-100">
        <div className="flex items-center justify-between border-b border-slate-800 pb-4 mb-4">
          <div>
            <h3 className="text-lg font-bold text-white flex items-center gap-2">
              <DollarSign className="w-5 h-5 text-emerald-400" />
              Submit Carrier Spot Bid
            </h3>
            <p className="text-xs text-slate-400 mt-0.5">
              RFQ Reference:{" "}
              <span className="font-mono text-indigo-400">{rfqNumber}</span>
            </p>
          </div>
          <button
            onClick={onClose}
            className="rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-white transition"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4 text-xs">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-slate-300 font-medium mb-1">
                Carrier ID
              </label>
              <input
                type="text"
                value={carrierId}
                onChange={(e) => setCarrierId(e.target.value)}
                className="w-full bg-slate-800 border border-slate-700 rounded px-2.5 py-1.5 text-slate-100 focus:outline-none focus:border-indigo-500 font-mono"
                required
              />
            </div>
            <div>
              <label className="block text-slate-300 font-medium mb-1">
                Carrier Commercial Name
              </label>
              <input
                type="text"
                value={carrierName}
                onChange={(e) => setCarrierName(e.target.value)}
                className="w-full bg-slate-800 border border-slate-700 rounded px-2.5 py-1.5 text-slate-100 focus:outline-none focus:border-indigo-500"
                required
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-slate-300 font-medium mb-1">
                Total Buy Rate
              </label>
              <input
                type="number"
                step="0.01"
                value={totalBuyAmount}
                onChange={(e) => setTotalBuyAmount(e.target.value)}
                className="w-full bg-slate-800 border border-slate-700 rounded px-2.5 py-1.5 text-slate-100 focus:outline-none focus:border-indigo-500 font-mono"
                required
              />
            </div>
            <div>
              <label className="block text-slate-300 font-medium mb-1">
                Currency
              </label>
              <select
                value={currency}
                onChange={(e) => setCurrency(e.target.value)}
                className="w-full bg-slate-800 border border-slate-700 rounded px-2.5 py-1.5 text-slate-100 focus:outline-none focus:border-indigo-500"
              >
                <option value="USD">USD</option>
                <option value="EUR">EUR</option>
                <option value="GBP">GBP</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-slate-300 font-medium mb-1">
                Transit Time (Hours)
              </label>
              <input
                type="number"
                value={transitTimeHours}
                onChange={(e) => setTransitTimeHours(Number(e.target.value))}
                className="w-full bg-slate-800 border border-slate-700 rounded px-2.5 py-1.5 text-slate-100 focus:outline-none focus:border-indigo-500"
                required
              />
            </div>
            <div>
              <label className="block text-slate-300 font-medium mb-1">
                Historical Reliability (0-1)
              </label>
              <input
                type="number"
                step="0.01"
                min="0"
                max="1"
                value={reliabilityScore}
                onChange={(e) => setReliabilityScore(Number(e.target.value))}
                className="w-full bg-slate-800 border border-slate-700 rounded px-2.5 py-1.5 text-slate-100 focus:outline-none focus:border-indigo-500"
                required
              />
            </div>
          </div>

          <div>
            <label className="block text-slate-300 font-medium mb-1">
              Bid Validity Deadline
            </label>
            <input
              type="text"
              value={validUntil}
              onChange={(e) => setValidUntil(e.target.value)}
              className="w-full bg-slate-800 border border-slate-700 rounded px-2.5 py-1.5 text-slate-100 focus:outline-none focus:border-indigo-500 font-mono"
              required
            />
          </div>

          <div className="flex justify-end gap-2 pt-4 border-t border-slate-800 mt-6">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-2 rounded-lg bg-slate-800 text-slate-300 hover:bg-slate-700 transition"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSubmitting}
              className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-medium flex items-center gap-1.5 shadow-lg shadow-emerald-500/20 disabled:opacity-50 transition"
            >
              <CheckCircle className="w-3.5 h-3.5" />
              {isSubmitting ? "Submitting..." : "Submit Spot Bid"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
