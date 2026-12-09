/**
 * @file DispatchBoard.tsx
 * @description Active drayage dispatch board tab displaying container legs, status transitions, and digital gate vouchers.
 * @module @atlas/frontend/components/drayage/Tab
 */

import { Anchor, Building, QrCode, RefreshCw } from "lucide-react";
import { Button } from "@atlas/ui";
import type { DrayageOrderDetails } from "../Modal/DigitalGatePass";

const BOARD_STATUSES = [
  "ALL",
  "DISPATCHED",
  "ACCEPTED",
  "GATE_IN",
  "IN_TRANSIT",
  "DELIVERED",
] as const;

interface DispatchBoardTabProps {
  orders: DrayageOrderDetails[];
  statusFilter: string;
  onStatusFilterChange: (status: string) => void;
  onRefresh: () => void;
  onOpenGatePass: (order: DrayageOrderDetails) => void;
  onStatusUpdate: (orderId: string, newStatus: string) => void;
}

export function DispatchBoardTab({
  orders,
  statusFilter,
  onStatusFilterChange,
  onRefresh,
  onOpenGatePass,
  onStatusUpdate,
}: DispatchBoardTabProps) {
  return (
    <div className="space-y-5">
      {/* Status Filter Bar */}
      <div className="flex flex-wrap items-center justify-between gap-4 bg-slate-900 border border-slate-800 p-4 rounded-2xl">
        <div
          className="flex flex-wrap items-center gap-2"
          role="group"
          aria-label="Filter dispatch orders by status"
        >
          {BOARD_STATUSES.map((status) => (
            <button
              key={status}
              type="button"
              onClick={() => onStatusFilterChange(status)}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all ${
                statusFilter === status
                  ? "bg-indigo-600 text-white shadow-md shadow-indigo-600/30"
                  : "bg-slate-950 text-slate-400 hover:text-white border border-slate-800"
              }`}
            >
              {status}
            </button>
          ))}
        </div>

        <Button
          variant="outline"
          size="sm"
          onClick={onRefresh}
          className="text-slate-300 border-slate-700 hover:bg-slate-800 flex items-center gap-1.5"
        >
          <RefreshCw size={14} aria-hidden="true" />
          <span>Refresh Board</span>
        </Button>
      </div>

      {/* Orders Grid / Cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
        {orders.map((order) => (
          <div
            key={order.id}
            className="bg-slate-900 border border-slate-800 rounded-3xl p-5 shadow-xl hover:border-indigo-500/50 transition-all flex flex-col justify-between space-y-4"
          >
            <div>
              <div className="flex items-center justify-between mb-2">
                <span className="text-xs font-mono font-bold text-indigo-400 bg-indigo-500/10 px-2 py-0.5 rounded-lg border border-indigo-500/20">
                  {order.orderNumber}
                </span>
                <span className="px-2.5 py-0.5 rounded-full text-[10px] font-extrabold uppercase tracking-wider bg-slate-800 text-slate-200 border border-slate-700">
                  {order.status}
                </span>
              </div>

              <div className="flex items-center justify-between text-xs text-white font-bold mb-3">
                <div className="font-mono text-emerald-400">
                  {order.containerNumber || "UNASSIGNED"}
                </div>
                <div className="text-slate-400 font-medium">
                  {order.containerType} • {order.cargoWeightKg.toLocaleString()}{" "}
                  kg
                </div>
              </div>

              {/* Route Summary */}
              <div className="space-y-1.5 text-xs text-slate-300 border-t border-slate-800/80 pt-3">
                <div className="flex items-center gap-1.5 text-slate-400">
                  <Anchor
                    size={14}
                    className="text-indigo-400 shrink-0"
                    aria-hidden="true"
                  />
                  <span className="truncate">{order.origin?.companyName}</span>
                </div>
                <div className="flex items-center gap-1.5 text-slate-400">
                  <Building
                    size={14}
                    className="text-emerald-400 shrink-0"
                    aria-hidden="true"
                  />
                  <span className="truncate">
                    {order.destination?.companyName}
                  </span>
                </div>
              </div>

              <div className="mt-3 flex items-center justify-between text-xs text-slate-400 pt-2 border-t border-slate-800/60">
                <div>
                  Haulier:{" "}
                  <span className="text-slate-200 font-semibold">
                    {order.haulier?.companyName}
                  </span>
                </div>
                <div className="font-bold text-emerald-400">
                  {order.totalGrossCost.toFixed(2)} {order.currency}
                </div>
              </div>
            </div>

            <div className="flex items-center gap-2 pt-2 border-t border-slate-800">
              <Button
                size="sm"
                variant="outline"
                onClick={() => onOpenGatePass(order)}
                className="flex-1 text-slate-300 border-slate-700 hover:bg-slate-800 flex items-center justify-center gap-1.5"
              >
                <QrCode size={14} aria-hidden="true" />
                <span>Gate Voucher</span>
              </Button>

              {order.status === "DISPATCHED" && (
                <Button
                  size="sm"
                  onClick={() => onStatusUpdate(order.id, "ACCEPTED")}
                  className="bg-indigo-600 hover:bg-indigo-700 text-white"
                >
                  Accept
                </Button>
              )}
              {order.status === "ACCEPTED" && (
                <Button
                  size="sm"
                  onClick={() => onStatusUpdate(order.id, "GATE_IN")}
                  className="bg-cyan-600 hover:bg-cyan-700 text-white"
                >
                  Gate In
                </Button>
              )}
              {order.status === "GATE_IN" && (
                <Button
                  size="sm"
                  onClick={() => onStatusUpdate(order.id, "IN_TRANSIT")}
                  className="bg-amber-600 hover:bg-amber-700 text-white"
                >
                  Transit
                </Button>
              )}
              {order.status === "IN_TRANSIT" && (
                <Button
                  size="sm"
                  onClick={() => onStatusUpdate(order.id, "DELIVERED")}
                  className="bg-emerald-600 hover:bg-emerald-700 text-white"
                >
                  Delivered
                </Button>
              )}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
