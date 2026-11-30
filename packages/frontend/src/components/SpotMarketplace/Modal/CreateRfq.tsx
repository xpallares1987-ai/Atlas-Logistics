/**
 * @file CreateRfqModal.tsx
 * @description Accessible modal dialog for creating and publishing a new Multimodal Spot Rate RFQ request.
 * @module @atlas/frontend/components/SpotMarketplace/Modal
 * @see {@link docs/adr/0057-autonomous-multimodal-freight-marketplace-and-dynamic-spot-surcharges.md}
 */

import { useState } from "react";
import { X, Send, Anchor } from "lucide-react";

export interface CreateRfqModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSubmit: (rfqData: Record<string, unknown>) => Promise<void>;
}

export function CreateRfqModal({
  isOpen,
  onClose,
  onSubmit,
}: CreateRfqModalProps) {
  const [stationCode, setStationCode] = useState("VLC-HQ");
  const [shipperId, setShipperId] = useState("shipper-citrus-corp");
  const [transportMode, setTransportMode] = useState("OCEAN_FCL");
  const [originUnlocode, setOriginUnlocode] = useState("ESVLC");
  const [destinationUnlocode, setDestinationUnlocode] = useState("USNYC");
  const [equipmentType, setEquipmentType] = useState("40HC");
  const [cargoWeightKg, setCargoWeightKg] = useState("22000");
  const [cargoVolumeCbm, setCargoVolumeCbm] = useState("65");
  const [commodityDesc, setCommodityDesc] = useState(
    "Fresh Valencia Citrus Fruits",
  );
  const [etdWindowStart, setEtdWindowStart] = useState("2026-12-10T00:00:00Z");
  const [etdWindowEnd, setEtdWindowEnd] = useState("2026-12-15T00:00:00Z");
  const [biddingExpiresAt, setBiddingExpiresAt] = useState(
    "2026-12-05T18:00:00Z",
  );
  const [targetRateAmount, setTargetRateAmount] = useState("2800.00");
  const [targetCurrency, setTargetCurrency] = useState("USD");
  const [isSubmitting, setIsSubmitting] = useState(false);

  if (!isOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSubmitting(true);
    try {
      await onSubmit({
        stationCode,
        shipperId,
        transportMode,
        originUnlocode,
        destinationUnlocode,
        equipmentType,
        cargoWeightKg,
        cargoVolumeCbm,
        commodityDesc,
        etdWindowStart,
        etdWindowEnd,
        biddingExpiresAt,
        targetRateAmount,
        targetCurrency,
      });
      onClose();
    } catch (err) {
      console.error("Failed to publish RFQ", err);
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
      <div className="relative w-full max-w-2xl rounded-xl border border-slate-700 bg-slate-900 p-6 shadow-2xl text-slate-100">
        <div className="flex items-center justify-between border-b border-slate-800 pb-4 mb-4">
          <div>
            <h3 className="text-lg font-bold text-white flex items-center gap-2">
              <Anchor className="w-5 h-5 text-indigo-400" />
              Publish Spot Rate RFQ Request
            </h3>
            <p className="text-xs text-slate-400 mt-0.5">
              Initiate reverse auction bidding window for spot freight
              allocation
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
                Operational Station
              </label>
              <input
                type="text"
                value={stationCode}
                onChange={(e) => setStationCode(e.target.value)}
                className="w-full bg-slate-800 border border-slate-700 rounded px-2.5 py-1.5 text-slate-100 focus:outline-none focus:border-indigo-500"
                required
              />
            </div>
            <div>
              <label className="block text-slate-300 font-medium mb-1">
                Shipper Customer ID
              </label>
              <input
                type="text"
                value={shipperId}
                onChange={(e) => setShipperId(e.target.value)}
                className="w-full bg-slate-800 border border-slate-700 rounded px-2.5 py-1.5 text-slate-100 focus:outline-none focus:border-indigo-500"
                required
              />
            </div>
          </div>

          <div className="grid grid-cols-3 gap-3">
            <div>
              <label className="block text-slate-300 font-medium mb-1">
                Mode
              </label>
              <select
                value={transportMode}
                onChange={(e) => setTransportMode(e.target.value)}
                className="w-full bg-slate-800 border border-slate-700 rounded px-2.5 py-1.5 text-slate-100 focus:outline-none focus:border-indigo-500"
              >
                <option value="OCEAN_FCL">Ocean FCL</option>
                <option value="OCEAN_LCL">Ocean LCL</option>
                <option value="AIR">Air Cargo</option>
                <option value="ROAD_FTL">Road FTL</option>
                <option value="RAIL_INTERMODAL">Rail Intermodal</option>
              </select>
            </div>
            <div>
              <label className="block text-slate-300 font-medium mb-1">
                Origin UN/LOCODE
              </label>
              <input
                type="text"
                maxLength={5}
                value={originUnlocode}
                onChange={(e) =>
                  setOriginUnlocode(e.target.value.toUpperCase())
                }
                className="w-full bg-slate-800 border border-slate-700 rounded px-2.5 py-1.5 text-slate-100 focus:outline-none focus:border-indigo-500 font-mono"
                required
              />
            </div>
            <div>
              <label className="block text-slate-300 font-medium mb-1">
                Destination UN/LOCODE
              </label>
              <input
                type="text"
                maxLength={5}
                value={destinationUnlocode}
                onChange={(e) =>
                  setDestinationUnlocode(e.target.value.toUpperCase())
                }
                className="w-full bg-slate-800 border border-slate-700 rounded px-2.5 py-1.5 text-slate-100 focus:outline-none focus:border-indigo-500 font-mono"
                required
              />
            </div>
          </div>

          <div className="grid grid-cols-3 gap-3">
            <div>
              <label className="block text-slate-300 font-medium mb-1">
                Equipment
              </label>
              <input
                type="text"
                value={equipmentType}
                onChange={(e) => setEquipmentType(e.target.value)}
                className="w-full bg-slate-800 border border-slate-700 rounded px-2.5 py-1.5 text-slate-100 focus:outline-none focus:border-indigo-500 font-mono"
                required
              />
            </div>
            <div>
              <label className="block text-slate-300 font-medium mb-1">
                Weight (kg)
              </label>
              <input
                type="number"
                value={cargoWeightKg}
                onChange={(e) => setCargoWeightKg(e.target.value)}
                className="w-full bg-slate-800 border border-slate-700 rounded px-2.5 py-1.5 text-slate-100 focus:outline-none focus:border-indigo-500"
                required
              />
            </div>
            <div>
              <label className="block text-slate-300 font-medium mb-1">
                Volume (CBM)
              </label>
              <input
                type="number"
                value={cargoVolumeCbm}
                onChange={(e) => setCargoVolumeCbm(e.target.value)}
                className="w-full bg-slate-800 border border-slate-700 rounded px-2.5 py-1.5 text-slate-100 focus:outline-none focus:border-indigo-500"
                required
              />
            </div>
          </div>

          <div>
            <label className="block text-slate-300 font-medium mb-1">
              Commodity Description
            </label>
            <input
              type="text"
              value={commodityDesc}
              onChange={(e) => setCommodityDesc(e.target.value)}
              className="w-full bg-slate-800 border border-slate-700 rounded px-2.5 py-1.5 text-slate-100 focus:outline-none focus:border-indigo-500"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-slate-300 font-medium mb-1">
                Target Rate
              </label>
              <div className="flex gap-2">
                <input
                  type="number"
                  value={targetRateAmount}
                  onChange={(e) => setTargetRateAmount(e.target.value)}
                  className="w-full bg-slate-800 border border-slate-700 rounded px-2.5 py-1.5 text-slate-100 focus:outline-none focus:border-indigo-500"
                />
                <select
                  value={targetCurrency}
                  onChange={(e) => setTargetCurrency(e.target.value)}
                  className="bg-slate-800 border border-slate-700 rounded px-2 py-1.5 text-slate-100 focus:outline-none focus:border-indigo-500"
                >
                  <option value="USD">USD</option>
                  <option value="EUR">EUR</option>
                </select>
              </div>
            </div>
            <div>
              <label className="block text-slate-300 font-medium mb-1">
                Bidding Window Expiry
              </label>
              <input
                type="text"
                value={biddingExpiresAt}
                onChange={(e) => setBiddingExpiresAt(e.target.value)}
                className="w-full bg-slate-800 border border-slate-700 rounded px-2.5 py-1.5 text-slate-100 focus:outline-none focus:border-indigo-500 font-mono"
                required
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-slate-300 font-medium mb-1">
                ETD Window Start
              </label>
              <input
                type="text"
                value={etdWindowStart}
                onChange={(e) => setEtdWindowStart(e.target.value)}
                className="w-full bg-slate-800 border border-slate-700 rounded px-2.5 py-1.5 text-slate-100 focus:outline-none focus:border-indigo-500 font-mono"
                required
              />
            </div>
            <div>
              <label className="block text-slate-300 font-medium mb-1">
                ETD Window End
              </label>
              <input
                type="text"
                value={etdWindowEnd}
                onChange={(e) => setEtdWindowEnd(e.target.value)}
                className="w-full bg-slate-800 border border-slate-700 rounded px-2.5 py-1.5 text-slate-100 focus:outline-none focus:border-indigo-500 font-mono"
                required
              />
            </div>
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
              className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white font-medium flex items-center gap-1.5 shadow-lg shadow-indigo-500/20 disabled:opacity-50 transition"
            >
              <Send className="w-3.5 h-3.5" />
              {isSubmitting ? "Publishing..." : "Publish RFQ"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
