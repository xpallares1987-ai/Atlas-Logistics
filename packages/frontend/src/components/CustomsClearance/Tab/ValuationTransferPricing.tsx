/**
 * @file ValuationTransferPricing.tsx
 * @description Interactive industrial cockpit for WTO Customs Valuation (Articles 1–7),
 * Article 8 statutory additions/deductions (assists, royalties, commissions, freight/insurance),
 * and OECD Transfer Pricing year-end true-up reconciliation across historical customs entry declarations.
 * @module @atlas/frontend/components/CustomsClearance/Tab
 * @see {@link docs/adr/0052-autonomous-customs-valuation-and-transfer-pricing-reconciler.md}
 */

import { Scale } from "lucide-react";
import { EngineContextBar } from "../../shared/EngineContextBar";
import { DossierPanel } from "./ValuationTransferPricing/Panel/Dossier";
import { TpReconcilerPanel } from "./ValuationTransferPricing/Panel/TpReconciler";
import { WtoValuationPanel } from "./ValuationTransferPricing/Panel/WtoValuation";
import { useValuationCockpit } from "./ValuationTransferPricing/useCockpit";

export function ValuationTransferPricing() {
  const vtp = useValuationCockpit();
  const {
    activeSubTab,
    setActiveSubTab,
    shipments,
    loadingShipments,
    selectedShipmentId,
    setSelectedShipmentId,
    activeShipment,
    evaluations,
    loadingHistory,
    refreshHistory,
    updateStatus,
    lastPersistedMeta,
    handleLoadSavedEvaluation,
  } = vtp;

  return (
    <div className="flex-1 flex flex-col p-4 md:p-6 overflow-y-auto space-y-6 text-slate-100">
      <EngineContextBar
        engineLabel="ADR 0052 WTO Valuation & TP"
        shipments={shipments}
        loadingShipments={loadingShipments}
        selectedShipmentId={selectedShipmentId}
        onSelectShipmentId={setSelectedShipmentId}
        activeShipment={activeShipment}
        evaluations={evaluations}
        loadingHistory={loadingHistory}
        onRefreshHistory={() => void refreshHistory()}
        onLoadEvaluation={handleLoadSavedEvaluation}
        onUpdateStatus={updateStatus}
        lastPersistedMeta={lastPersistedMeta}
      />

      {/* Top Banner and Sub-navigation */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 pb-4 border-b border-slate-800">
        <div>
          <div className="flex items-center gap-2">
            <span className="px-2 py-0.5 rounded text-[10px] font-bold tracking-wider uppercase bg-emerald-500/20 text-emerald-400 border border-emerald-500/30">
              ADR 0052 Sovereign Engine
            </span>
            <span className="px-2 py-0.5 rounded text-[10px] font-bold tracking-wider uppercase bg-indigo-500/20 text-indigo-400 border border-indigo-500/30">
              WTO Articles 1–7 & OECD True-Up
            </span>
          </div>
          <h2 className="text-xl font-black text-white mt-1 flex items-center gap-2">
            <Scale className="w-5 h-5 text-emerald-400" />
            Valoración Aduanera OMC y Reconciliación de Precios de Transferencia
          </h2>
          <p className="text-xs text-slate-400 mt-0.5">
            Determinación jerárquica de valor en aduana, imputación de
            cánones/assists (Art. 8) y cuadre de ajustes fin de año bajo
            Comentario 23.1 OMA.
          </p>
        </div>

        <div className="flex items-center gap-1.5 p-1 bg-slate-900 border border-slate-800 rounded-xl">
          <button
            onClick={() => setActiveSubTab("wto_valuation")}
            className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${
              activeSubTab === "wto_valuation"
                ? "bg-emerald-600 text-white shadow-md shadow-emerald-600/30"
                : "text-slate-400 hover:text-white"
            }`}
          >
            Valoración OMC (Arts 1–7)
          </button>
          <button
            onClick={() => setActiveSubTab("tp_reconciler")}
            className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${
              activeSubTab === "tp_reconciler"
                ? "bg-indigo-600 text-white shadow-md shadow-indigo-600/30"
                : "text-slate-400 hover:text-white"
            }`}
          >
            True-Up Transfer Pricing
          </button>
          <button
            onClick={() => setActiveSubTab("dossier")}
            className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${
              activeSubTab === "dossier"
                ? "bg-blue-600 text-white shadow-md shadow-blue-600/30"
                : "text-slate-400 hover:text-white"
            }`}
          >
            Expediente Oficial & XML
          </button>
        </div>
      </div>

      {/* SUB-TAB 1: WTO Valuation Determination */}
      {activeSubTab === "wto_valuation" && <WtoValuationPanel vtp={vtp} />}

      {/* SUB-TAB 2: OECD Transfer Pricing True-Up Reconciler */}
      {activeSubTab === "tp_reconciler" && <TpReconcilerPanel vtp={vtp} />}

      {/* SUB-TAB 3: Formal Dossier & XML Output */}
      {activeSubTab === "dossier" && <DossierPanel vtp={vtp} />}
    </div>
  );
}

export default ValuationTransferPricing;
