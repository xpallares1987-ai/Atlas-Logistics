/**
 * @file Hauliers.tsx
 * @description Drayage haulier partner directory tab showcasing fleet certifications and dispatch contacts.
 * @module @atlas/frontend/components/drayage/Tab
 */

import { Leaf, ShieldAlert, Truck, Zap } from "lucide-react";

export interface HaulierDirectoryEntry {
  id: string;
  companyName: string;
  city: string;
  taxId?: string;
  carrierScac?: string;
  primaryContact?: {
    fullName?: string;
    email?: string;
    phone?: string;
    [key: string]: unknown;
  };
  [key: string]: unknown;
}

interface HauliersTabProps {
  hauliers: HaulierDirectoryEntry[];
}

export function HauliersTab({ hauliers }: HauliersTabProps) {
  return (
    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
      {hauliers.map((h) => (
        <div
          key={h.id}
          className="bg-slate-900 border border-slate-800 rounded-3xl p-6 shadow-xl space-y-4"
        >
          <div className="flex items-center gap-3">
            <div className="w-12 h-12 rounded-2xl bg-indigo-500/10 border border-indigo-500/20 text-indigo-400 flex items-center justify-center font-black text-lg">
              {h.companyName.substring(0, 2).toUpperCase()}
            </div>
            <div>
              <h4 className="text-sm font-bold text-white">{h.companyName}</h4>
              <p className="text-xs text-slate-400">
                Tax ID: {h.taxId || "ES-B99214401"} • {h.city || "Depot"}
              </p>
            </div>
          </div>

          {/* Fleet Badges */}
          <div className="flex flex-wrap gap-1.5">
            <span className="px-2 py-0.5 rounded-lg text-[10px] font-bold bg-amber-500/10 text-amber-300 border border-amber-500/20 flex items-center gap-1">
              <ShieldAlert size={12} aria-hidden="true" /> ADR Hazmat
            </span>
            <span className="px-2 py-0.5 rounded-lg text-[10px] font-bold bg-cyan-500/10 text-cyan-300 border border-cyan-500/20 flex items-center gap-1">
              <Zap size={12} aria-hidden="true" /> Reefer Genset
            </span>
            <span className="px-2 py-0.5 rounded-lg text-[10px] font-bold bg-emerald-500/10 text-emerald-300 border border-emerald-500/20 flex items-center gap-1">
              <Truck size={12} aria-hidden="true" /> Side-Loader
            </span>
            <span className="px-2 py-0.5 rounded-lg text-[10px] font-bold bg-indigo-500/10 text-indigo-300 border border-indigo-500/20 flex items-center gap-1">
              <Leaf size={12} aria-hidden="true" /> GLEC Partner
            </span>
          </div>

          {/* Contact Card */}
          <div className="bg-slate-950/60 border border-slate-800/80 rounded-2xl p-3.5 space-y-1 text-xs">
            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 block">
              Primary Dispatch Contact
            </span>
            <div className="text-slate-200 font-semibold">
              {h.primaryContact?.fullName || "Central Dispatch Operator"}
            </div>
            <div className="text-slate-400 font-mono text-[11px]">
              {h.primaryContact?.email || "dispatch@haulier-logistics.es"}
            </div>
            <div className="text-slate-400 text-[11px]">
              Tel: {h.primaryContact?.phone || "+34 963 88 12 00"}
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}
