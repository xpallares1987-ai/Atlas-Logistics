/**
 * @file AirCargoModule.tsx
 * @description IATA e-Freight & Air Cargo (e-AWB) module with volumetric pricing and DGR/TCR compliance.
 * @module @atlas/frontend/pages
 * @see {@link docs/adr/0020-frontend-modular-decomposition.md}
 */

import { useState } from "react";
import { Variants } from "framer-motion";
import { Plane, Receipt, Box } from "lucide-react";
import { getInitialUrlTab } from "../utils/engine-domain-links";
import {
  useAirCargo,
  Header,
  AwbList,
  AwbDetail,
  SimulatorModal,
  CassAndCargoXml,
  UldContourDispatch,
} from "../components/AirCargo";

const VALID_AIR_CARGO_TABS = [
  "awb_operations",
  "cass_xml",
  "uld_dispatch",
] as const;

const containerVariants: Variants = {
  hidden: { opacity: 0 },
  show: {
    opacity: 1,
    transition: {
      staggerChildren: 0.05,
    },
  },
};

const itemVariants: Variants = {
  hidden: { opacity: 0, y: 15 },
  show: {
    opacity: 1,
    y: 0,
    transition: { type: "spring", stiffness: 300, damping: 24 },
  },
};

export default function AirCargoModule() {
  const [activeModuleTab, setActiveModuleTab] = useState<
    "awb_operations" | "cass_xml" | "uld_dispatch"
  >(() => getInitialUrlTab(VALID_AIR_CARGO_TABS, "awb_operations"));

  const {
    activeFilter,
    setActiveFilter,
    searchQuery,
    setSearchQuery,
    selectedAwb,
    setSelectedAwb,
    expandedMawbs,
    toggleMawbExpand,
    airwayBills,
    isLoading,
    totalAwbs,
    totalMawbs,
    totalChargeableKg,
    dgrSpecialCount,
    showSimulatorModal,
    setShowSimulatorModal,
    simOrigin,
    setSimOrigin,
    simDestination,
    setSimDestination,
    simPieces,
    setSimPieces,
    simActualWeight,
    setSimActualWeight,
    simGoods,
    setSimGoods,
    simUnNumber,
    setSimUnNumber,
    simTempControlled,
    setSimTempControlled,
    simTempRange,
    setSimTempRange,
    simRatingResult,
    simDgrResult,
    isCalculating,
    calculateSimulator,
  } = useAirCargo();

  return (
    <div className="h-full flex flex-col bg-slate-950 text-slate-100 overflow-hidden font-sans">
      {/* Background Gradients */}
      <div className="absolute top-0 right-1/4 w-[600px] h-[300px] bg-sky-500/10 blur-[130px] rounded-full pointer-events-none" />
      <div className="absolute bottom-10 left-10 w-[500px] h-[300px] bg-indigo-500/10 blur-[140px] rounded-full pointer-events-none" />

      {/* Header & KPI Summary */}
      <Header
        onOpenSimulator={() => {
          setShowSimulatorModal(true);
          if (!simRatingResult) calculateSimulator();
        }}
        totalAwbs={totalAwbs}
        totalMawbs={totalMawbs}
        totalChargeableKg={totalChargeableKg}
        dgrSpecialCount={dgrSpecialCount}
      />

      {/* Navigation Sub-Tabs */}
      <div className="px-4 md:px-8 pb-3 flex items-center gap-2 z-10 relative">
        <button
          onClick={() => setActiveModuleTab("awb_operations")}
          className={`flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-bold transition ${
            activeModuleTab === "awb_operations"
              ? "bg-sky-600 text-white shadow-md shadow-sky-500/20"
              : "text-slate-400 hover:text-slate-200 hover:bg-slate-900"
          }`}
        >
          <Plane className="w-4 h-4" />
          e-AWB Operations & Consolidation
        </button>
        <button
          onClick={() => setActiveModuleTab("cass_xml")}
          className={`flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-bold transition ${
            activeModuleTab === "cass_xml"
              ? "bg-indigo-600 text-white shadow-md shadow-indigo-500/20"
              : "text-slate-400 hover:text-slate-200 hover:bg-slate-900"
          }`}
        >
          <Receipt className="w-4 h-4" />
          CASS 3-Way Reconciler & Cargo-XML (ADR 0048)
        </button>
        <button
          onClick={() => setActiveModuleTab("uld_dispatch")}
          className={`flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-bold transition ${
            activeModuleTab === "uld_dispatch"
              ? "bg-amber-600 text-white shadow-md shadow-amber-500/20"
              : "text-slate-400 hover:text-slate-200 hover:bg-slate-900"
          }`}
        >
          <Box className="w-4 h-4" />
          Despachador ULD & Contornos (ADR 0067)
        </button>
      </div>

      {activeModuleTab === "cass_xml" ? (
        <div className="flex-1 px-4 md:px-8 pb-8 z-10 relative overflow-y-auto">
          <CassAndCargoXml />
        </div>
      ) : activeModuleTab === "uld_dispatch" ? (
        <div className="flex-1 px-4 md:px-8 pb-8 z-10 relative overflow-y-auto">
          <UldContourDispatch />
        </div>
      ) : (
        /* Main Split Pane */
        <div className="flex-1 px-4 md:px-8 pb-8 flex flex-col lg:flex-row gap-6 min-h-0 z-10 relative overflow-y-auto lg:overflow-hidden">
          <AwbList
            searchQuery={searchQuery}
            onSearchChange={setSearchQuery}
            activeFilter={activeFilter}
            onFilterChange={setActiveFilter}
            airwayBills={airwayBills}
            isLoading={isLoading}
            selectedAwb={selectedAwb}
            onSelectAwb={setSelectedAwb}
            expandedMawbs={expandedMawbs}
            onToggleMawbExpand={toggleMawbExpand}
            containerVariants={containerVariants}
            itemVariants={itemVariants}
          />

          <AwbDetail selectedAwb={selectedAwb} />
        </div>
      )}

      {/* Simulator Modal */}
      <SimulatorModal
        isOpen={showSimulatorModal}
        onClose={() => setShowSimulatorModal(false)}
        simOrigin={simOrigin}
        setSimOrigin={setSimOrigin}
        simDestination={simDestination}
        setSimDestination={setSimDestination}
        simGoods={simGoods}
        setSimGoods={setSimGoods}
        simTempRange={simTempRange}
        setSimTempRange={setSimTempRange}
        simPieces={simPieces}
        setSimPieces={setSimPieces}
        simActualWeight={simActualWeight}
        setSimActualWeight={setSimActualWeight}
        simUnNumber={simUnNumber}
        setSimUnNumber={setSimUnNumber}
        simTempControlled={simTempControlled}
        setSimTempControlled={setSimTempControlled}
        onCalculate={calculateSimulator}
        isCalculating={isCalculating}
        simRatingResult={simRatingResult}
        simDgrResult={simDgrResult}
      />
    </div>
  );
}
