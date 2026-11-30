/**
 * @file SpotRequestsList.tsx
 * @description Cockpit table displaying active spot RFQs, countdown timers, bidding states, and evaluated carrier offers.
 * @module @atlas/frontend/components/SpotMarketplace/Tab
 * @see {@link docs/adr/0057-autonomous-multimodal-freight-marketplace-and-dynamic-spot-surcharges.md}
 */

import { useState } from "react";
import { Plus } from "lucide-react";
import { CreateRfqModal } from "../Modal/CreateRfq";
import { SubmitBidModal } from "../Modal/SubmitBid";

export interface SpotRfqItem {
  id: string;
  requestNumber: string;
  shipperId: string;
  stationCode: string;
  transportMode: string;
  originUnlocode: string;
  destinationUnlocode: string;
  equipmentType: string;
  cargoWeightKg: string;
  biddingExpiresAt: string;
  targetRateAmount?: string;
  status: "OPEN_FOR_BIDS" | "EVALUATING" | "AWARDED" | "EXPIRED" | "CANCELLED";
  bidsCount?: number;
  lowestBidAmount?: number;
}

export function SpotRequestsList() {
  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [selectedRfqForBid, setSelectedRfqForBid] =
    useState<SpotRfqItem | null>(null);

  const [rfqs, setRfqs] = useState<SpotRfqItem[]>([
    {
      id: "rfq-demo-1",
      requestNumber: "RFQ-SPOT-2026-0911",
      shipperId: "shipper-citrus-corp",
      stationCode: "VLC-HQ",
      transportMode: "OCEAN_FCL",
      originUnlocode: "ESVLC",
      destinationUnlocode: "USNYC",
      equipmentType: "40HC",
      cargoWeightKg: "22000",
      biddingExpiresAt: "2026-12-05T18:00:00Z",
      targetRateAmount: "2800.00",
      status: "OPEN_FOR_BIDS",
      bidsCount: 3,
      lowestBidAmount: 2600.0,
    },
    {
      id: "rfq-demo-2",
      requestNumber: "RFQ-SPOT-2026-0884",
      shipperId: "shipper-pharma-direct",
      stationCode: "AMS-HQ",
      transportMode: "AIR",
      originUnlocode: "NLAMS",
      destinationUnlocode: "JPTYO",
      equipmentType: "AKE",
      cargoWeightKg: "1200",
      biddingExpiresAt: "2026-12-03T12:00:00Z",
      targetRateAmount: "4500.00",
      status: "OPEN_FOR_BIDS",
      bidsCount: 2,
      lowestBidAmount: 4350.0,
    },
  ]);

  const handleCreateRfq = async (data: Record<string, unknown>) => {
    const newRfq: SpotRfqItem = {
      id: `rfq-${Date.now()}`,
      requestNumber: `RFQ-SPOT-${Date.now().toString(36).toUpperCase()}`,
      shipperId: String(data.shipperId ?? ""),
      stationCode: String(data.stationCode ?? ""),
      transportMode: String(data.transportMode ?? ""),
      originUnlocode: String(data.originUnlocode ?? ""),
      destinationUnlocode: String(data.destinationUnlocode ?? ""),
      equipmentType: String(data.equipmentType ?? ""),
      cargoWeightKg: String(data.cargoWeightKg ?? ""),
      biddingExpiresAt: String(data.biddingExpiresAt ?? ""),
      targetRateAmount: String(data.targetRateAmount ?? ""),
      status: "OPEN_FOR_BIDS",
      bidsCount: 0,
    };
    setRfqs([newRfq, ...rfqs]);
  };

  const handleAddBid = async (bidData: Record<string, unknown>) => {
    setRfqs(
      rfqs.map((r) =>
        r.id === bidData.rfqId
          ? {
              ...r,
              bidsCount: (r.bidsCount ?? 0) + 1,
              lowestBidAmount: r.lowestBidAmount
                ? Math.min(
                    r.lowestBidAmount,
                    parseFloat(String(bidData.totalBuyAmount ?? "0")),
                  )
                : parseFloat(String(bidData.totalBuyAmount ?? "0")),
            }
          : r,
      ),
    );
  };

  return (
    <div className="space-y-4">
      {/* Action Header */}
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-sm font-semibold text-white">
            Active Spot Freight RFQs
          </h2>
          <p className="text-xs text-slate-400">
            Real-time reverse-auction marketplace with atomic validity locks
          </p>
        </div>
        <div className="flex gap-2">
          <button
            onClick={() => setIsCreateOpen(true)}
            className="flex items-center gap-1.5 px-3 py-1.5 bg-indigo-600 hover:bg-indigo-500 text-white rounded-lg text-xs font-medium shadow-md shadow-indigo-600/20 transition"
          >
            <Plus className="w-3.5 h-3.5" />
            Publish Spot RFQ
          </button>
        </div>
      </div>

      {/* RFQ Cards Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        {rfqs.map((rfq) => (
          <div
            key={rfq.id}
            className="rounded-xl border border-slate-800 bg-slate-900/60 backdrop-blur p-4 hover:border-slate-700 transition"
          >
            <div className="flex items-center justify-between pb-3 border-b border-slate-800/80">
              <div className="flex items-center gap-2">
                <span className="font-mono text-xs font-bold text-indigo-400">
                  {rfq.requestNumber}
                </span>
                <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
                  {rfq.status}
                </span>
              </div>
              <span className="text-[11px] text-slate-400 font-mono">
                {rfq.stationCode}
              </span>
            </div>

            <div className="grid grid-cols-3 gap-2 py-3 text-xs">
              <div>
                <span className="text-[10px] text-slate-500 block uppercase">
                  Routing
                </span>
                <span className="font-mono font-bold text-slate-200">
                  {rfq.originUnlocode} &rarr; {rfq.destinationUnlocode}
                </span>
              </div>
              <div>
                <span className="text-[10px] text-slate-500 block uppercase">
                  Cargo
                </span>
                <span className="text-slate-300">
                  {rfq.equipmentType} ({rfq.cargoWeightKg} kg)
                </span>
              </div>
              <div>
                <span className="text-[10px] text-slate-500 block uppercase">
                  Mode
                </span>
                <span className="text-slate-300">{rfq.transportMode}</span>
              </div>
            </div>

            <div className="flex items-center justify-between pt-3 border-t border-slate-800/80 text-xs">
              <div>
                <span className="text-[10px] text-slate-500 block">
                  Best Buy Offer
                </span>
                <span className="font-mono font-bold text-emerald-400">
                  {rfq.lowestBidAmount
                    ? `$${rfq.lowestBidAmount.toFixed(2)}`
                    : "Awaiting Bids"}
                </span>
                <span className="text-[10px] text-slate-500 ml-1">
                  ({rfq.bidsCount ?? 0} bids)
                </span>
              </div>

              <div className="flex items-center gap-2">
                <button
                  onClick={() => setSelectedRfqForBid(rfq)}
                  className="px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium transition"
                >
                  Submit Offer
                </button>
              </div>
            </div>
          </div>
        ))}
      </div>

      <CreateRfqModal
        isOpen={isCreateOpen}
        onClose={() => setIsCreateOpen(false)}
        onSubmit={handleCreateRfq}
      />

      {selectedRfqForBid && (
        <SubmitBidModal
          isOpen={!!selectedRfqForBid}
          rfqId={selectedRfqForBid.id}
          rfqNumber={selectedRfqForBid.requestNumber}
          onClose={() => setSelectedRfqForBid(null)}
          onSubmit={handleAddBid}
        />
      )}
    </div>
  );
}
