import React, { useState } from "react";
import { motion, Variants } from "framer-motion";
import {
  Truck,
  Download,
  Search,
  Calculator,
  Building,
  Clock,
  Flame,
  CheckCircle2,
  Layers,
  MapPin,
  ShieldCheck,
} from "lucide-react";
import { useApiQuery } from "../hooks/useApiQuery";
import { Input } from "@atlas/ui";
import { UneceTransportBenchmarkWidget } from "../components/Analytics";
import {
  SignEcmrDialog,
  RouteAdrSimulator,
  MobilityCompliance,
  EpodClosure,
} from "../components/RoadFreight";
import { getInitialUrlTab } from "../utils/engine-domain-links";

const VALID_ROAD_FREIGHT_VIEWS = [
  "CONSIGNMENTS",
  "MOBILITY_PACKAGE",
  "EPOD_CLOSURE",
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

interface RoadConsignmentRecord {
  id: string;
  consignmentNumber: string;
  consignmentType: string;
  originCity: string;
  destinationCity: string;
  totalDistanceKm: number;
  grossWeightKg?: number;
  totalGrossWeightKg?: number;
  palletCount?: number;
  totalPallets?: number;
  totalFreightCostEur?: number;
  carrierName?: string;
  carrierVat?: string;
  driverName?: string;
  driverLicense?: string;
  vehiclePlate?: string;
  tractorPlate?: string;
  trailerPlate?: string;
  status?: string;
  isAdrHazardous?: boolean;
  trailerFloorUtilizationPct?: number;
  senderName?: string;
  senderCountry?: string;
  consigneeName?: string;
  consigneeCountry?: string;
  goodsDescription?: string;
  adrTotalPoints?: number;
  orangePlatesRequired?: boolean;
  tunnelRestrictionCode?: string;
  estimatedDrivingHours?: number;
  requiredRestBreaksCount?: number;
  pickupDate?: string;
  specialInstructions?: string;
  [key: string]: unknown;
}

export default function RoadFreightModule() {
  const [activeView, setActiveView] = useState<
    "CONSIGNMENTS" | "MOBILITY_PACKAGE" | "EPOD_CLOSURE"
  >(() => getInitialUrlTab(VALID_ROAD_FREIGHT_VIEWS, "CONSIGNMENTS"));
  const [activeFilter, setActiveFilter] = useState<string>("ALL");
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedConsignment, setSelectedConsignment] =
    useState<RoadConsignmentRecord | null>(null);

  const [showPlannerModal, setShowPlannerModal] = useState(false);
  const [showSignModal, setShowSignModal] = useState(false);

  // Fetch Consignments
  const {
    data: consignments = [],
    isLoading,
    refetch,
  } = useApiQuery<RoadConsignmentRecord[]>(
    ["road-consignments", activeFilter, searchQuery],
    `/road-freight/consignments?type=${activeFilter}&q=${encodeURIComponent(searchQuery)}`,
  );

  // Auto-select first consignment
  React.useEffect(() => {
    if (consignments.length > 0 && !selectedConsignment) {
      setSelectedConsignment(consignments[0]);
    }
  }, [consignments, selectedConsignment]);

  // KPIs
  const totalConsignmentsCount = consignments.length;
  const totalTonnage =
    consignments.reduce((acc, c) => acc + (c.totalGrossWeightKg || 0), 0) /
    1000;
  const avgUtilizationPct =
    consignments.length > 0
      ? consignments.reduce(
          (acc, c) => acc + (c.trailerFloorUtilizationPct || 0),
          0,
        ) / consignments.length
      : 0;
  const adrConsignmentsCount = consignments.filter(
    (c) => c.isAdrHazardous,
  ).length;

  return (
    <div className="h-full flex flex-col bg-slate-950 text-slate-100 overflow-y-auto font-sans relative">
      {/* Gradients */}
      <div className="absolute top-0 right-1/3 w-[600px] h-[300px] bg-amber-500/10 blur-[130px] rounded-full pointer-events-none" />
      <div className="absolute bottom-10 left-10 w-[500px] h-[300px] bg-emerald-500/10 blur-[140px] rounded-full pointer-events-none" />

      {/* Header & KPI Summary */}
      <div className="p-4 md:p-8 pb-4 shrink-0 z-10 relative">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 mb-6">
          <div>
            <div className="flex items-center gap-3 mb-1">
              <div className="p-2.5 rounded-2xl bg-amber-500/20 text-amber-400 border border-amber-500/30 shadow-[0_0_20px_rgba(245,158,11,0.2)]">
                <Truck className="w-6 h-6" />
              </div>
              <h1 className="text-2xl md:text-3xl font-black tracking-tight text-white flex items-center gap-2">
                Transporte Terrestre & e-CMR
                <span className="text-xs px-2.5 py-0.5 rounded-full font-bold uppercase tracking-wider bg-amber-500/20 text-amber-300 border border-amber-500/30">
                  IRU 24 Cajas & Carta de Porte
                </span>
              </h1>
            </div>
            <p className="text-sm text-slate-400">
              Despacho de cargas FTL/LTL, Carta de Porte Nacional (Ley 15/2009 &
              RDL 3/2022), evaluación ADR 1.1.3.6 (1.000 puntos) y tacógrafo CE
              561/2006.
            </p>
          </div>

          <div className="flex items-center gap-3">
            <button
              onClick={() => setShowPlannerModal(true)}
              className="px-4 py-2.5 rounded-xl font-bold text-sm bg-gradient-to-r from-amber-600 to-emerald-600 hover:from-amber-500 hover:to-emerald-500 text-white shadow-lg shadow-amber-600/25 hover:shadow-amber-600/40 transition-all flex items-center gap-2"
            >
              <Calculator className="w-4 h-4" />
              Planificador ADR & Tacógrafo
            </button>
          </div>
        </div>

        {/* Workspace View Tabs */}
        <div className="flex flex-wrap gap-2 mb-5">
          <button
            onClick={() => setActiveView("CONSIGNMENTS")}
            className={`px-4 py-2 rounded-xl text-xs font-bold border transition-all flex items-center gap-2 cursor-pointer ${
              activeView === "CONSIGNMENTS"
                ? "bg-amber-500/20 text-amber-300 border-amber-500/30 shadow-lg"
                : "bg-white/5 text-slate-400 border-white/10 hover:text-white"
            }`}
          >
            <Truck className="w-4 h-4" />
            Expediciones & e-CMR
          </button>
          <button
            onClick={() => setActiveView("MOBILITY_PACKAGE")}
            className={`px-4 py-2 rounded-xl text-xs font-bold border transition-all flex items-center gap-2 cursor-pointer ${
              activeView === "MOBILITY_PACKAGE"
                ? "bg-indigo-500/20 text-indigo-300 border-indigo-500/30 shadow-lg"
                : "bg-white/5 text-slate-400 border-white/10 hover:text-white"
            }`}
          >
            <ShieldCheck className="w-4 h-4" />
            Mobility Package I (ADR 0078)
          </button>
          <button
            onClick={() => setActiveView("EPOD_CLOSURE")}
            className={`px-4 py-2 rounded-xl text-xs font-bold border transition-all flex items-center gap-2 cursor-pointer ${
              activeView === "EPOD_CLOSURE"
                ? "bg-emerald-500/20 text-emerald-300 border-emerald-500/30 shadow-lg"
                : "bg-white/5 text-slate-400 border-white/10 hover:text-white"
            }`}
          >
            <CheckCircle2 className="w-4 h-4" />
            e-POD &amp; AR Closure (ADR 0087)
          </button>
        </div>

        {/* KPI Cards */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="p-4 rounded-2xl bg-white/5 backdrop-blur-xl border border-white/10 shadow-xl">
            <div className="flex justify-between items-start">
              <div>
                <p className="text-xs font-semibold text-slate-400 uppercase tracking-wider">
                  Expediciones Activas
                </p>
                <h3 className="text-2xl font-black text-white mt-1">
                  {totalConsignmentsCount}
                </h3>
              </div>
              <div className="p-2 rounded-xl bg-amber-500/10 text-amber-400 border border-amber-500/20">
                <Truck className="w-5 h-5" />
              </div>
            </div>
            <p className="text-xs text-slate-400 mt-2">
              e-CMR y Cartas de Porte
            </p>
          </div>

          <div className="p-4 rounded-2xl bg-white/5 backdrop-blur-xl border border-white/10 shadow-xl">
            <div className="flex justify-between items-start">
              <div>
                <p className="text-xs font-semibold text-slate-400 uppercase tracking-wider">
                  Carga Despachada
                </p>
                <h3 className="text-2xl font-black text-white mt-1">
                  {totalTonnage.toFixed(1)} t
                </h3>
              </div>
              <div className="p-2 rounded-xl bg-sky-500/10 text-sky-400 border border-sky-500/20">
                <Layers className="w-5 h-5" />
              </div>
            </div>
            <p className="text-xs text-slate-400 mt-2">
              Toneladas transportadas
            </p>
          </div>

          <div className="p-4 rounded-2xl bg-white/5 backdrop-blur-xl border border-white/10 shadow-xl">
            <div className="flex justify-between items-start">
              <div>
                <p className="text-xs font-semibold text-slate-400 uppercase tracking-wider">
                  Ocupación Semirremolque
                </p>
                <h3 className="text-2xl font-black text-white mt-1">
                  {avgUtilizationPct.toFixed(1)}%
                </h3>
              </div>
              <div className="p-2 rounded-xl bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
                <CheckCircle2 className="w-5 h-5" />
              </div>
            </div>
            <p className="text-xs text-slate-400 mt-2">
              Base 33 Euro-pallets por trailer
            </p>
          </div>

          <div className="p-4 rounded-2xl bg-white/5 backdrop-blur-xl border border-white/10 shadow-xl">
            <div className="flex justify-between items-start">
              <div>
                <p className="text-xs font-semibold text-slate-400 uppercase tracking-wider">
                  Expediciones ADR
                </p>
                <h3 className="text-2xl font-black text-white mt-1">
                  {adrConsignmentsCount}
                </h3>
              </div>
              <div className="p-2 rounded-xl bg-rose-500/10 text-rose-400 border border-rose-500/20">
                <Flame className="w-5 h-5" />
              </div>
            </div>
            <p className="text-xs text-slate-400 mt-2">
              Mercancías Peligrosas ADR
            </p>
          </div>
        </div>
      </div>

      {/* Main Workspace View */}
      {activeView === "MOBILITY_PACKAGE" ? (
        <MobilityCompliance />
      ) : activeView === "EPOD_CLOSURE" ? (
        <EpodClosure
          consignments={consignments}
          initialConsignmentId={selectedConsignment?.id}
        />
      ) : (
        <div className="flex-1 px-4 md:px-8 pb-6 flex flex-col lg:flex-row gap-6 min-h-[540px] z-10 relative">
          {/* Left Column: Consignments List */}
          <div className="w-full lg:w-1/3 flex flex-col bg-white/5 backdrop-blur-xl border border-white/10 rounded-3xl overflow-hidden shadow-2xl min-h-[400px] lg:min-h-0">
            <div className="p-4 border-b border-white/10 space-y-3">
              <Input
                type="text"
                placeholder="Buscar e-CMR, Carta Porte, Matrícula, Conductor..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                leftIcon={<Search size={16} />}
              />
              <div className="flex gap-2 overflow-x-auto no-scrollbar">
                {(
                  ["ALL", "INTERNATIONAL_CMR", "NATIONAL_CARTA_PORTE"] as const
                ).map((filter) => (
                  <button
                    key={filter}
                    onClick={() => setActiveFilter(filter)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all whitespace-nowrap border ${
                      activeFilter === filter
                        ? "bg-amber-500/20 text-amber-300 border-amber-500/30 shadow-[0_0_10px_rgba(245,158,11,0.15)]"
                        : "bg-transparent text-slate-400 border-transparent hover:bg-white/5 hover:text-slate-200"
                    }`}
                  >
                    {filter === "ALL"
                      ? "Todos"
                      : filter === "INTERNATIONAL_CMR"
                        ? "e-CMR Internacional"
                        : "Carta de Porte Nacional"}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-3 space-y-2">
              {isLoading ? (
                <div className="flex items-center justify-center h-48">
                  <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-amber-400"></div>
                </div>
              ) : consignments.length === 0 ? (
                <div className="text-center py-12 text-slate-500 text-sm">
                  No se encontraron expediciones de transporte terrestre.
                </div>
              ) : (
                <motion.div
                  variants={containerVariants}
                  initial="hidden"
                  animate="show"
                  className="space-y-2"
                  key={activeFilter + searchQuery}
                >
                  {consignments.map((c) => {
                    const isSelected = selectedConsignment?.id === c.id;
                    return (
                      <motion.div
                        key={c.id}
                        variants={itemVariants}
                        onClick={() => setSelectedConsignment(c)}
                        className={`w-full text-left p-3.5 rounded-2xl border transition-all duration-200 cursor-pointer ${
                          isSelected
                            ? "bg-white/10 border-white/20 shadow-lg"
                            : "bg-transparent border-transparent hover:bg-white/5 hover:border-white/10"
                        }`}
                      >
                        <div className="flex justify-between items-start">
                          <div className="flex items-start gap-3">
                            <div className="p-2 rounded-xl bg-amber-500/10 text-amber-400 border border-amber-500/20 mt-0.5">
                              <Truck className="w-4 h-4" />
                            </div>
                            <div>
                              <div className="flex items-center gap-2">
                                <p className="font-bold text-white text-sm tracking-wide">
                                  {c.consignmentNumber}
                                </p>
                                <span
                                  className={`text-[10px] px-2 py-0.5 rounded-full font-bold ${
                                    c.status === "DELIVERED"
                                      ? "bg-emerald-500/20 text-emerald-300 border border-emerald-500/30"
                                      : c.status === "IN_TRANSIT"
                                        ? "bg-sky-500/20 text-sky-300 border border-sky-500/30"
                                        : "bg-amber-500/20 text-amber-300 border border-amber-500/30"
                                  }`}
                                >
                                  {c.status}
                                </span>
                              </div>
                              <p className="text-xs text-slate-300 font-medium truncate max-w-[220px] mt-0.5">
                                {c.originCity} ➔ {c.destinationCity}
                              </p>
                              <p className="text-[11px] text-slate-400 truncate max-w-[220px]">
                                Tractora: {c.tractorPlate} | {c.driverName}
                              </p>
                            </div>
                          </div>

                          <div className="flex flex-col items-end">
                            <span className="text-xs font-bold text-amber-300">
                              {c.totalPallets}/33 Pallets
                            </span>
                            <span className="text-[10px] text-slate-400 mt-1">
                              {c.totalGrossWeightKg?.toLocaleString()} kg
                            </span>
                            {c.isAdrHazardous && (
                              <span className="text-[9px] px-1.5 py-0.5 rounded bg-rose-500/20 text-rose-300 border border-rose-500/30 font-bold mt-1">
                                ADR
                              </span>
                            )}
                          </div>
                        </div>
                      </motion.div>
                    );
                  })}
                </motion.div>
              )}
            </div>
          </div>

          {/* Right Column: e-CMR & Carta de Porte Inspector */}
          <div className="w-full lg:w-2/3 flex flex-col bg-white/5 backdrop-blur-xl border border-white/10 rounded-3xl overflow-hidden shadow-2xl min-h-[500px]">
            {selectedConsignment ? (
              <div className="flex flex-col h-full overflow-y-auto">
                {/* Header */}
                <div className="p-4 md:p-6 border-b border-white/10 flex flex-col md:flex-row md:items-center justify-between gap-4 bg-slate-900/40">
                  <div>
                    <div className="flex items-center gap-3">
                      <span className="px-2.5 py-1 rounded-lg text-xs font-black bg-amber-500/20 text-amber-400 border border-amber-500/30">
                        {selectedConsignment.consignmentType}
                      </span>
                      <h2 className="text-xl font-black text-white tracking-wide">
                        {selectedConsignment.consignmentNumber}
                      </h2>
                    </div>
                    <p className="text-xs text-slate-400 mt-1 flex items-center gap-2">
                      <MapPin size={12} className="text-amber-400" />
                      {selectedConsignment.originCity} ➔{" "}
                      {selectedConsignment.destinationCity} (
                      {selectedConsignment.totalDistanceKm} km)
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      onClick={() => setShowSignModal(true)}
                      className="px-3.5 py-2 rounded-xl text-xs font-bold bg-indigo-500/20 hover:bg-indigo-500/30 text-indigo-300 border border-indigo-500/30 transition-colors flex items-center gap-1.5 shadow-sm"
                    >
                      Firma eIDAS (e-CMR)
                    </button>
                    <a
                      href={`/api/road-freight/consignments/${selectedConsignment.id}/cmr-pdf`}
                      target="_blank"
                      rel="noreferrer"
                      className="px-3.5 py-2 rounded-xl text-xs font-bold bg-amber-500/20 hover:bg-amber-500/30 text-amber-300 border border-amber-500/30 transition-colors flex items-center gap-1.5 shadow-sm"
                    >
                      <Download size={14} />
                      e-CMR (24 Cajas PDF)
                    </a>
                    <a
                      href={`/api/road-freight/consignments/${selectedConsignment.id}/carta-porte-pdf`}
                      target="_blank"
                      rel="noreferrer"
                      className="px-3.5 py-2 rounded-xl text-xs font-bold bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-300 border border-emerald-500/30 transition-colors flex items-center gap-1.5 shadow-sm"
                    >
                      <Download size={14} />
                      Carta de Porte (PDF)
                    </a>
                  </div>
                </div>

                {/* 4-Panel Inspector */}
                <div className="p-4 md:p-6 space-y-4">
                  {/* Panel 1: Parties & Vehicle Data */}
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div className="p-4 rounded-2xl bg-white/5 border border-white/10 space-y-1">
                      <span className="text-[10px] font-black tracking-wider text-amber-400 uppercase flex items-center gap-1.5">
                        <Building size={12} /> Expedidor & Destinatario
                      </span>
                      <p className="text-xs text-slate-300">
                        <strong>Expedidor:</strong>{" "}
                        {selectedConsignment.senderName} (
                        {selectedConsignment.senderCountry})
                      </p>
                      <p className="text-xs text-slate-300">
                        <strong>Destinatario:</strong>{" "}
                        {selectedConsignment.consigneeName} (
                        {selectedConsignment.consigneeCountry})
                      </p>
                      <p className="text-xs text-slate-400 pt-1 border-t border-white/5">
                        Porteador: {selectedConsignment.carrierName} (
                        {selectedConsignment.carrierVat})
                      </p>
                    </div>

                    <div className="p-4 rounded-2xl bg-white/5 border border-white/10 space-y-1">
                      <span className="text-[10px] font-black tracking-wider text-sky-400 uppercase flex items-center gap-1.5">
                        <Truck size={12} /> Vehículo y Conductor Asignado
                      </span>
                      <div className="grid grid-cols-2 gap-2 text-xs text-slate-300 pt-1">
                        <div>
                          <span className="text-slate-400">Tractora:</span>
                          <p className="font-bold text-white">
                            {selectedConsignment.tractorPlate}
                          </p>
                        </div>
                        <div>
                          <span className="text-slate-400">Semirremolque:</span>
                          <p className="font-bold text-white">
                            {selectedConsignment.trailerPlate}
                          </p>
                        </div>
                        <div>
                          <span className="text-slate-400">Conductor:</span>
                          <p className="font-bold text-white">
                            {selectedConsignment.driverName}
                          </p>
                        </div>
                        <div>
                          <span className="text-slate-400">Permiso / DNI:</span>
                          <p className="font-bold text-slate-300">
                            {selectedConsignment.driverLicense}
                          </p>
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Panel 2: Capacity & Floor Utilization Meter */}
                  <div className="p-4 rounded-2xl bg-white/5 border border-white/10 space-y-3">
                    <div className="flex justify-between items-center">
                      <span className="text-[10px] font-black tracking-wider text-emerald-400 uppercase flex items-center gap-1.5">
                        <Layers size={12} /> Ocupación del Semirremolque
                        (Trailer 13,6 m / 33 Pallets)
                      </span>
                      <span className="text-xs font-bold text-emerald-300">
                        {selectedConsignment.trailerFloorUtilizationPct}%
                        Superficie
                      </span>
                    </div>

                    {/* Progress Bar */}
                    <div className="w-full bg-slate-900 rounded-full h-3 overflow-hidden p-0.5 border border-white/10">
                      <div
                        className="bg-gradient-to-r from-emerald-500 to-amber-500 h-full rounded-full transition-all duration-500"
                        style={{
                          width: `${Math.min(100, selectedConsignment.trailerFloorUtilizationPct || 0)}%`,
                        }}
                      />
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs pt-1">
                      <div>
                        <span className="text-slate-400">
                          Pallets Cargados:
                        </span>
                        <p className="text-sm font-bold text-white">
                          {selectedConsignment.totalPallets} / 33
                        </p>
                      </div>
                      <div>
                        <span className="text-slate-400">Peso Bruto:</span>
                        <p className="text-sm font-bold text-sky-400">
                          {selectedConsignment.totalGrossWeightKg?.toLocaleString()}{" "}
                          kg
                        </p>
                      </div>
                      <div>
                        <span className="text-slate-400">Carga Útil Máx:</span>
                        <p className="text-sm font-bold text-slate-300">
                          24.000 kg
                        </p>
                      </div>
                      <div>
                        <span className="text-slate-400">
                          Utilización Carga:
                        </span>
                        <p className="text-sm font-bold text-emerald-400">
                          {(
                            ((selectedConsignment.totalGrossWeightKg || 0) /
                              24000) *
                            100
                          ).toFixed(1)}
                          %
                        </p>
                      </div>
                    </div>
                  </div>

                  {/* Panel 3: ADR 1.1.3.6 Hazard Panel */}
                  <div
                    className={`p-4 rounded-2xl border space-y-2 ${
                      selectedConsignment.isAdrHazardous
                        ? "bg-rose-950/20 border-rose-500/30"
                        : "bg-white/5 border-white/10"
                    }`}
                  >
                    <div className="flex justify-between items-center">
                      <span className="text-[10px] font-black tracking-wider text-rose-300 uppercase flex items-center gap-1.5">
                        <Flame size={12} /> Clasificación de Mercancías
                        Peligrosas (ADR 2025)
                      </span>
                      <span
                        className={`text-xs font-bold px-2 py-0.5 rounded-full ${
                          selectedConsignment.isAdrHazardous
                            ? selectedConsignment.orangePlatesRequired
                              ? "bg-rose-500/20 text-rose-300 border border-rose-500/30"
                              : "bg-emerald-500/20 text-emerald-300 border border-emerald-500/30"
                            : "bg-slate-800 text-slate-400"
                        }`}
                      >
                        {selectedConsignment.isAdrHazardous
                          ? selectedConsignment.orangePlatesRequired
                            ? "ADR Completo (Placas Naranja)"
                            : "Exención 1.1.3.6 (Sin Placas)"
                          : "No Peligroso"}
                      </span>
                    </div>

                    <p className="text-xs text-slate-200">
                      {selectedConsignment.goodsDescription}
                    </p>

                    {selectedConsignment.isAdrHazardous && (
                      <div className="grid grid-cols-3 gap-2 pt-2 border-t border-white/5 text-xs">
                        <div>
                          <span className="text-slate-400">Puntos ADR:</span>
                          <p className="font-bold text-amber-300">
                            {selectedConsignment.adrTotalPoints} pts
                          </p>
                        </div>
                        <div>
                          <span className="text-slate-400">
                            Placas Naranja:
                          </span>
                          <p className="font-bold text-rose-400">
                            {selectedConsignment.orangePlatesRequired
                              ? "Obligatorias"
                              : "Exento"}
                          </p>
                        </div>
                        <div>
                          <span className="text-slate-400">Túneles:</span>
                          <p className="font-bold text-sky-400">
                            {selectedConsignment.tunnelRestrictionCode ||
                              "Sin restricción"}
                          </p>
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Panel 4: Tachograph Itinerary Timeline */}
                  <div className="p-4 rounded-2xl bg-white/5 border border-white/10 space-y-3">
                    <span className="text-[10px] font-black tracking-wider text-slate-400 uppercase flex items-center gap-1.5">
                      <Clock size={12} /> Tacógrafo Digital CE 561/2006 &
                      Paradas de Descanso
                    </span>

                    <div className="flex items-center gap-4 text-xs text-slate-300 bg-slate-900/60 p-3 rounded-xl border border-white/5">
                      <div>
                        <span className="text-slate-400">
                          Tiempo de Conducción:
                        </span>
                        <p className="font-bold text-white">
                          {selectedConsignment.estimatedDrivingHours} h
                        </p>
                      </div>
                      <div>
                        <span className="text-slate-400">
                          Pausas de 45 min:
                        </span>
                        <p className="font-bold text-amber-400">
                          {selectedConsignment.requiredRestBreaksCount}{" "}
                          obligatorias
                        </p>
                      </div>
                      <div>
                        <span className="text-slate-400">Salida:</span>
                        <p className="font-bold text-slate-300">
                          {selectedConsignment.pickupDate
                            ? new Date(
                                selectedConsignment.pickupDate,
                              ).toLocaleDateString()
                            : "N/A"}
                        </p>
                      </div>
                    </div>

                    <p className="text-[11px] text-slate-400 italic">
                      {selectedConsignment.specialInstructions}
                    </p>
                  </div>
                </div>
              </div>
            ) : (
              <div className="flex flex-col items-center justify-center h-full text-slate-500 text-sm">
                <Truck className="w-12 h-12 mb-2 stroke-1 opacity-40" />
                Seleccione una expedición terrestre para ver los detalles del
                e-CMR
              </div>
            )}
          </div>
        </div>
      )}

      <RouteAdrSimulator
        show={showPlannerModal}
        onClose={() => setShowPlannerModal(false)}
      />

      {/* Embedded Official UNECE Road Freight Benchmark (STAT__40-TRTRANS) */}
      <div className="px-4 md:px-8 pb-8 shrink-0 z-10 relative">
        <UneceTransportBenchmarkWidget variant="ROAD" defaultCountry="ES" />
      </div>

      {selectedConsignment && (
        <SignEcmrDialog
          show={showSignModal}
          onClose={() => setShowSignModal(false)}
          consignmentId={selectedConsignment.id}
          consignmentNumber={selectedConsignment.consignmentNumber}
          currentStatus={selectedConsignment.status || "PLANNED"}
          onSigned={() => {
            refetch();
          }}
        />
      )}
    </div>
  );
}
