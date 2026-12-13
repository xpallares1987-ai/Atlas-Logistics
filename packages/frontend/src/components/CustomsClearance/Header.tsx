/**
 * @file Header.tsx
 * @description Top header bar for Customs Clearance & TARIC Tariff Engine.
 * @module @atlas/frontend/components/CustomsClearance
 */

import { ShieldCheck, Calculator } from "lucide-react";

interface HeaderProps {
  onOpenCalculator: () => void;
  activeMainTab?:
    "declarations" | "transit" | "valuation" | "pca" | "guarantee" | "release";
  onTabChange?: (
    tab:
      | "declarations"
      | "transit"
      | "valuation"
      | "pca"
      | "guarantee"
      | "release",
  ) => void;
}

export function Header({
  onOpenCalculator,
  activeMainTab = "declarations",
  onTabChange,
}: HeaderProps) {
  return (
    <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 mb-6">
      <div>
        <h1 className="text-3xl md:text-4xl font-black text-white tracking-tight flex items-center gap-3">
          <ShieldCheck className="w-8 h-8 text-rose-500" />
          Despacho Aduanero y Tránsitos NCTS Phase 5
        </h1>
        <p className="text-slate-400 mt-2 text-sm">
          Gestión de DUA / DDA / ADT, tránsitos T1/T2 bajo el Convenio de
          Tránsito Común, cálculo TARIC y pasarela mTLS con la AEAT y DG TAXUD.
        </p>

        {onTabChange && (
          <div className="flex items-center gap-2 mt-4">
            <button
              onClick={() => onTabChange("declarations")}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition-all ${
                activeMainTab === "declarations"
                  ? "bg-rose-600 text-white shadow-md shadow-rose-600/30"
                  : "bg-slate-900 border border-slate-800 text-slate-400 hover:text-slate-200"
              }`}
            >
              Declaraciones DUA / SAD (54 Casillas)
            </button>
            <button
              onClick={() => onTabChange("transit")}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition-all ${
                activeMainTab === "transit"
                  ? "bg-blue-600 text-white shadow-md shadow-blue-600/30"
                  : "bg-slate-900 border border-slate-800 text-slate-400 hover:text-slate-200"
              }`}
            >
              NCTS Phase 5 Tránsitos T1/T2 & Avales
            </button>
            <button
              onClick={() => onTabChange("valuation")}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition-all ${
                activeMainTab === "valuation"
                  ? "bg-emerald-600 text-white shadow-md shadow-emerald-600/30"
                  : "bg-slate-900 border border-slate-800 text-slate-400 hover:text-slate-200"
              }`}
            >
              Valoración OMC & Precios Transferencia
            </button>
            <button
              onClick={() => onTabChange("pca")}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition-all ${
                activeMainTab === "pca"
                  ? "bg-amber-600 text-white shadow-md shadow-amber-600/30"
                  : "bg-slate-900 border border-slate-800 text-slate-400 hover:text-slate-200"
              }`}
            >
              Auditoría PCA & Prior Disclosure (1592)
            </button>
            <button
              onClick={() => onTabChange("guarantee")}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition-all ${
                activeMainTab === "guarantee"
                  ? "bg-purple-600 text-white shadow-md shadow-purple-600/30"
                  : "bg-slate-900 border border-slate-800 text-slate-400 hover:text-slate-200"
              }`}
            >
              Monitor Garantías GRN (ADR 0068)
            </button>
            <button
              onClick={() => onTabChange("release")}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition-all ${
                activeMainTab === "release"
                  ? "bg-teal-600 text-white shadow-md shadow-teal-600/30"
                  : "bg-slate-900 border border-slate-800 text-slate-400 hover:text-slate-200"
              }`}
            >
              Release Readiness &amp; CBAM (ADR 0086)
            </button>
          </div>
        )}
      </div>

      <div className="flex items-center gap-3">
        <button
          onClick={onOpenCalculator}
          className="flex items-center gap-2 px-4 py-2.5 bg-rose-600 hover:bg-rose-500 text-white font-bold rounded-xl shadow-lg shadow-rose-600/30 transition-all active:scale-95"
        >
          <Calculator className="w-4 h-4" /> Calculador Arancelario TARIC / Alta
          Despacho
        </button>
      </div>
    </div>
  );
}
