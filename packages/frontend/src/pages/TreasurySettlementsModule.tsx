/**
 * @file TreasurySettlementsModule.tsx
 * @description Orchestrator page for Treasury & Settlements: carrier invoice 3-way match, FX exposure monitor and disputes center.
 * @module @atlas/frontend/pages/TreasurySettlementsModule
 * @see {@link docs/adr/0020-frontend-modular-decomposition.md}
 */

import {
  BadgeDollarSign,
  Calculator,
  CheckCircle2,
  AlertTriangle,
  FileSpreadsheet,
} from "lucide-react";
import {
  ReconciliationSimulatorModal,
  ThreeWayMatch,
  FxTreasury,
  Disputes,
  useTreasurySettlements,
} from "../components/Treasury";

export default function TreasurySettlementsModule() {
  const treasury = useTreasurySettlements();
  const {
    activeTab,
    setActiveTab,
    showSimModal,
    setShowSimModal,
    simChargeCode,
    setSimChargeCode,
    simDescription,
    setSimDescription,
    simDocNumber,
    setSimDocNumber,
    simBilledAmount,
    setSimBilledAmount,
    simExpectedAmount,
    setSimExpectedAmount,
    simResult,
    runSimulation,
    totalInvoicesCount,
    totalBilledEur,
    totalDisputedEur,
    matchedCount,
  } = treasury;

  return (
    <div className="h-full flex flex-col bg-slate-950 text-slate-100 overflow-hidden font-sans">
      {/* Background Gradients */}
      <div className="absolute top-0 right-1/4 w-[600px] h-[300px] bg-emerald-500/10 blur-[130px] rounded-full pointer-events-none" />
      <div className="absolute bottom-10 left-10 w-[500px] h-[300px] bg-sky-500/10 blur-[140px] rounded-full pointer-events-none" />

      {/* Header & KPI Summary */}
      <div className="p-4 md:p-8 pb-4 shrink-0 z-10 relative">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 mb-6">
          <div>
            <div className="flex items-center gap-3 mb-1">
              <div className="p-2.5 rounded-2xl bg-emerald-500/20 text-emerald-400 border border-emerald-500/30 shadow-[0_0_20px_rgba(16,185,129,0.2)]">
                <BadgeDollarSign className="w-6 h-6" />
              </div>
              <h1 className="text-2xl md:text-3xl font-black tracking-tight text-white flex items-center gap-2">
                Tesorería Multidivisa & CASS / Navieras
                <span className="text-xs px-2.5 py-0.5 rounded-full font-bold uppercase tracking-wider bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">
                  3-Way Match & Riesgo FX
                </span>
              </h1>
            </div>
            <p className="text-sm text-slate-400">
              Reconciliación de facturas de porteadores (CASS, Navieras,
              Carretera), casación 3-Way Match con tolerancia configurable (±1%
              o ±5€), monitor de exposición FX y Notas de Cargo.
            </p>
          </div>

          <div className="flex items-center gap-3">
            <button
              onClick={() => {
                setShowSimModal(true);
                if (!simResult) runSimulation();
              }}
              className="px-4 py-2.5 rounded-xl font-bold text-sm bg-gradient-to-r from-emerald-600 to-sky-600 hover:from-emerald-500 hover:to-sky-500 text-white shadow-lg shadow-emerald-600/25 transition-all flex items-center gap-2"
            >
              <Calculator className="w-4 h-4" />
              Motor de Casación 3-Way Match
            </button>
          </div>
        </div>

        {/* Top KPI Cards */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="p-4 rounded-2xl bg-white/5 backdrop-blur-xl border border-white/10 shadow-xl">
            <div className="flex justify-between items-start">
              <div>
                <p className="text-xs font-semibold text-slate-400 uppercase tracking-wider">
                  Facturas Porteadores
                </p>
                <h3 className="text-2xl font-black text-white mt-1">
                  {totalInvoicesCount}
                </h3>
              </div>
              <div className="p-2 rounded-xl bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
                <FileSpreadsheet className="w-5 h-5" />
              </div>
            </div>
            <p className="text-xs text-slate-400 mt-2">
              CASS, Navieras & Carretera
            </p>
          </div>

          <div className="p-4 rounded-2xl bg-white/5 backdrop-blur-xl border border-white/10 shadow-xl">
            <div className="flex justify-between items-start">
              <div>
                <p className="text-xs font-semibold text-slate-400 uppercase tracking-wider">
                  Volumen Facturado
                </p>
                <h3 className="text-2xl font-black text-white mt-1">
                  {totalBilledEur.toLocaleString("es-ES", {
                    maximumFractionDigits: 0,
                  })}{" "}
                  €
                </h3>
              </div>
              <div className="p-2 rounded-xl bg-sky-500/10 text-sky-400 border border-sky-500/20">
                <BadgeDollarSign className="w-5 h-5" />
              </div>
            </div>
            <p className="text-xs text-slate-400 mt-2">
              Total en base EUR consolidada
            </p>
          </div>

          <div className="p-4 rounded-2xl bg-white/5 backdrop-blur-xl border border-white/10 shadow-xl">
            <div className="flex justify-between items-start">
              <div>
                <p className="text-xs font-semibold text-slate-400 uppercase tracking-wider">
                  Tasa de Casación OK
                </p>
                <h3 className="text-2xl font-black text-white mt-1">
                  {totalInvoicesCount > 0
                    ? ((matchedCount / totalInvoicesCount) * 100).toFixed(0)
                    : 0}
                  %
                </h3>
              </div>
              <div className="p-2 rounded-xl bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
                <CheckCircle2 className="w-5 h-5" />
              </div>
            </div>
            <p className="text-xs text-slate-400 mt-2">
              3-Way Match dentro de tolerancia
            </p>
          </div>

          <div className="p-4 rounded-2xl bg-white/5 backdrop-blur-xl border border-white/10 shadow-xl">
            <div className="flex justify-between items-start">
              <div>
                <p className="text-xs font-semibold text-slate-400 uppercase tracking-wider">
                  Sobrecargos en Disputa
                </p>
                <h3 className="text-2xl font-black text-rose-400 mt-1">
                  {totalDisputedEur.toLocaleString("es-ES", {
                    maximumFractionDigits: 0,
                  })}{" "}
                  €
                </h3>
              </div>
              <div className="p-2 rounded-xl bg-rose-500/10 text-rose-400 border border-rose-500/20">
                <AlertTriangle className="w-5 h-5" />
              </div>
            </div>
            <p className="text-xs text-slate-400 mt-2">
              Notas de cargo emitidas / pendientes
            </p>
          </div>
        </div>

        {/* Tab Selector */}
        <div className="flex gap-2 mt-6 border-b border-white/10 pb-2">
          {(
            [
              {
                id: "3WAY_MATCH",
                label: "Conciliador 3-Way Match (CASS & Navieras)",
              },
              {
                id: "FX_TREASURY",
                label: "Monitor de Riesgo FX & Flujo de Caja",
              },
              { id: "DISPUTES", label: "Centro de Disputas & Notas de Cargo" },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              onClick={() => setActiveTab(tab.id)}
              className={`px-4 py-2 rounded-xl text-xs font-bold transition-all border ${
                activeTab === tab.id
                  ? "bg-emerald-500/20 text-emerald-300 border-emerald-500/30 shadow-lg shadow-emerald-500/10"
                  : "bg-transparent text-slate-400 border-transparent hover:bg-white/5 hover:text-slate-200"
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* Tab 1: 3-Way Match Reconciliation */}
      {activeTab === "3WAY_MATCH" && <ThreeWayMatch treasury={treasury} />}

      {activeTab === "FX_TREASURY" && <FxTreasury treasury={treasury} />}

      {activeTab === "DISPUTES" && <Disputes treasury={treasury} />}

      {/* Reconciliation Simulator Modal */}
      <ReconciliationSimulatorModal
        showSimModal={showSimModal}
        onClose={() => setShowSimModal(false)}
        simChargeCode={simChargeCode}
        onSimChargeCodeChange={setSimChargeCode}
        simDocNumber={simDocNumber}
        onSimDocNumberChange={setSimDocNumber}
        simDescription={simDescription}
        onSimDescriptionChange={setSimDescription}
        simBilledAmount={simBilledAmount}
        onSimBilledAmountChange={setSimBilledAmount}
        simExpectedAmount={simExpectedAmount}
        onSimExpectedAmountChange={setSimExpectedAmount}
        onRunSimulation={runSimulation}
        simResult={simResult}
      />
    </div>
  );
}
