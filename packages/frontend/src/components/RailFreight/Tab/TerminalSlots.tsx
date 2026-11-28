/**
 * @file TerminalSlots.tsx
 * @description Intermodal rail terminal slot reservation board and gate-in/gate-out appointment tracker.
 * @module @atlas/frontend/components/RailFreight/Tab
 * @see {@link docs/adr/0020-modular-file-size-guardrails.md}
 */

import React, { useState } from "react";
import {
  CalendarClock,
  Truck,
  TrainTrack,
  CheckCircle2,
  Clock,
  ArrowDownRight,
  ArrowUpRight,
  RefreshCw,
} from "lucide-react";
import type {
  RailTerminalSlot,
  RailTerminal,
} from "../../../types/rail-freight.types";

export interface TerminalSlotsProps {
  slots: RailTerminalSlot[];
  terminals: RailTerminal[];
  loading: boolean;
  onRefresh: () => void;
}

export const TerminalSlots: React.FC<TerminalSlotsProps> = ({
  slots,
  terminals,
  loading,
  onRefresh,
}) => {
  const [selectedTerminal, setSelectedTerminal] = useState<string>("ALL");
  const [statusFilter, setStatusFilter] = useState<string>("ALL");

  const filteredSlots = slots.filter((s) => {
    if (selectedTerminal !== "ALL" && s.terminalId !== selectedTerminal) {
      return false;
    }
    if (statusFilter !== "ALL" && s.status !== statusFilter) {
      return false;
    }
    return true;
  });

  const getTerminalName = (id: string) => {
    const t = terminals.find((term) => term.id === id);
    return t ? t.name : id;
  };

  const getStatusBadge = (status: string) => {
    switch (status) {
      case "GATE_IN":
        return (
          <span className="px-2.5 py-1 rounded-full text-xs font-bold bg-amber-500/20 text-amber-400 border border-amber-500/30 flex items-center gap-1.5">
            <Clock className="w-3.5 h-3.5" /> GATE-IN EN TERMINAL
          </span>
        );
      case "GATE_OUT":
        return (
          <span className="px-2.5 py-1 rounded-full text-xs font-bold bg-emerald-500/20 text-emerald-400 border border-emerald-500/30 flex items-center gap-1.5">
            <CheckCircle2 className="w-3.5 h-3.5" /> GATE-OUT COMPLETADO
          </span>
        );
      case "CONFIRMED":
        return (
          <span className="px-2.5 py-1 rounded-full text-xs font-bold bg-blue-500/20 text-blue-400 border border-blue-500/30 flex items-center gap-1.5">
            <CheckCircle2 className="w-3.5 h-3.5" /> CONFIRMADO
          </span>
        );
      case "RESERVED":
      default:
        return (
          <span className="px-2.5 py-1 rounded-full text-xs font-bold bg-slate-500/20 text-slate-400 border border-slate-500/30 flex items-center gap-1.5">
            <CalendarClock className="w-3.5 h-3.5" /> RESERVADO
          </span>
        );
    }
  };

  return (
    <div className="p-4 md:p-8 space-y-6">
      {/* Filters and Actions */}
      <div className="flex flex-col md:flex-row items-start md:items-center justify-between gap-4 bg-white/5 backdrop-blur-xl p-4 rounded-2xl border border-white/10">
        <div className="flex flex-wrap items-center gap-3">
          <div>
            <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1">
              Terminal Intermodal
            </label>
            <select
              value={selectedTerminal}
              onChange={(e) => setSelectedTerminal(e.target.value)}
              className="bg-slate-900 border border-white/10 text-white rounded-xl px-3 py-1.5 text-xs font-semibold focus:outline-none focus:border-blue-500"
            >
              <option value="ALL">Todas las Terminales</option>
              {terminals.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1">
              Estado Operativo
            </label>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="bg-slate-900 border border-white/10 text-white rounded-xl px-3 py-1.5 text-xs font-semibold focus:outline-none focus:border-blue-500"
            >
              <option value="ALL">Todos los Estados</option>
              <option value="RESERVED">Reservado</option>
              <option value="CONFIRMED">Confirmado</option>
              <option value="GATE_IN">Gate-In</option>
              <option value="LOADING_UNLOADING">Carga / Descarga</option>
              <option value="GATE_OUT">Gate-Out</option>
            </select>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={onRefresh}
            className="p-2 rounded-xl bg-white/5 hover:bg-white/10 text-slate-300 border border-white/10 transition-colors"
            title="Refrescar slots"
          >
            <RefreshCw
              className={`w-4 h-4 ${loading ? "animate-spin text-blue-400" : ""}`}
            />
          </button>
        </div>
      </div>

      {/* Slots Table */}
      <div className="bg-white/5 backdrop-blur-xl rounded-2xl border border-white/10 overflow-hidden shadow-2xl">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-white/10 bg-slate-950/40 text-[11px] font-bold text-slate-400 uppercase tracking-wider">
                <th className="py-3.5 px-4">Referencia Slot</th>
                <th className="py-3.5 px-4">Terminal & Vía / Carril</th>
                <th className="py-3.5 px-4">Contenedor & Booking</th>
                <th className="py-3.5 px-4">Modo & Dirección</th>
                <th className="py-3.5 px-4">Ventana Horaria</th>
                <th className="py-3.5 px-4">Transportista / Conductor</th>
                <th className="py-3.5 px-4">Estado</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/5 text-xs">
              {filteredSlots.length === 0 ? (
                <tr>
                  <td
                    colSpan={7}
                    className="py-12 text-center text-slate-500 font-semibold"
                  >
                    No se encontraron slots de terminal intermodal registrados.
                  </td>
                </tr>
              ) : (
                filteredSlots.map((slot) => (
                  <tr
                    key={slot.id}
                    className="hover:bg-white/5 transition-colors group"
                  >
                    <td className="py-3.5 px-4 font-mono font-bold text-blue-400">
                      {slot.slotReference}
                    </td>
                    <td className="py-3.5 px-4">
                      <div className="font-semibold text-slate-200">
                        {getTerminalName(slot.terminalId)}
                      </div>
                      <div className="text-[11px] text-slate-400">
                        {slot.assignedTrackOrLane ||
                          "Vía de maniobra pendiente"}
                      </div>
                    </td>
                    <td className="py-3.5 px-4">
                      <div className="font-mono font-bold text-slate-200">
                        {slot.containerIsoCode}
                      </div>
                      <div className="text-[11px] text-slate-400">
                        Bkg: {slot.bookingReference}
                      </div>
                    </td>
                    <td className="py-3.5 px-4">
                      <div className="flex items-center gap-1.5 font-semibold text-slate-300">
                        {slot.transportMode === "RAIL_WAGON" ? (
                          <TrainTrack className="w-4 h-4 text-indigo-400" />
                        ) : (
                          <Truck className="w-4 h-4 text-amber-400" />
                        )}
                        <span>{slot.transportMode}</span>
                      </div>
                      <div className="flex items-center gap-1 text-[11px] text-slate-400 mt-0.5">
                        {slot.direction === "GATE_IN" ? (
                          <ArrowDownRight className="w-3.5 h-3.5 text-emerald-400" />
                        ) : (
                          <ArrowUpRight className="w-3.5 h-3.5 text-blue-400" />
                        )}
                        <span>{slot.direction}</span>
                      </div>
                    </td>
                    <td className="py-3.5 px-4 font-mono text-slate-300">
                      {new Date(slot.slotTime).toLocaleString("es-ES", {
                        dateStyle: "short",
                        timeStyle: "short",
                      })}
                    </td>
                    <td className="py-3.5 px-4">
                      <div className="font-semibold text-slate-300">
                        {slot.drayageHaulier || "Sin asignar"}
                      </div>
                      {slot.tractorPlate && (
                        <div className="text-[11px] font-mono text-slate-400">
                          Matrícula: {slot.tractorPlate}
                        </div>
                      )}
                    </td>
                    <td className="py-3.5 px-4">
                      {getStatusBadge(slot.status)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
