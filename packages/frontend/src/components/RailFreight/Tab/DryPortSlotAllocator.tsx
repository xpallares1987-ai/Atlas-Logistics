/**
 * @file DryPortSlotAllocator.tsx
 * @description Autonomous Inland Logistics Hub Dry Port (ICD) Rail-Sea Intermodal Slot Allocator Cockpit (ADR 0072).
 * Enables real-time allocation of candidate export/import containers to rail shuttles, evaluates
 * customs bonded status (ADT clearance vs T1 transit), and calculates strict closing cut-off margins.
 * @module @atlas/frontend/components/RailFreight/Tab/DryPortSlotAllocator
 * @see {@link docs/adr/0072-autonomous-dry-port-intermodal-slot-allocator.md}
 */

import React, { useState } from "react";
import {
  TrainTrack,
  Anchor,
  Clock,
  ShieldCheck,
  AlertTriangle,
  Play,
  CheckCircle2,
  XCircle,
  Truck,
  PlusCircle,
} from "lucide-react";
import { authFetch } from "../../../lib/api";
import {
  useEngineEvaluations,
  type EngineEvaluationRecord,
} from "../../../hooks/useEngineEvaluations";
import { EngineContextBar } from "../../shared/EngineContextBar";

interface CandidateRow {
  containerNumber: string;
  sizeTeu: 1 | 2;
  grossWeightKg: number;
  vesselName: string;
  vesselClosingTime: string;
  destinationPort: "ESVLC" | "ESBCN" | "ESALG" | "NLRTM";
  customsStatus: "ADT_CLEARED" | "CUSTOMS_HOLD" | "T1_TRANSIT_ACTIVE";
  bookingRef: string;
}

interface AllocationResultState {
  serviceId: string;
  dryPortOrigin: string;
  seaportDestination: string;
  scheduledDeparture: string;
  estimatedArrivalAtPort: string;
  totalTeuAllocated: number;
  totalTeuCapacity: number;
  teuUtilizationPercent: number;
  totalGrossMassTonnes: number;
  maxGrossMassTonnes: number;
  overallStatus:
    "OPTIMAL_SCHEDULED" | "EXPEDITE_REQUIRED" | "OVERCAPACITY_REJECTED";
  allocatedContainers: Array<{
    containerNumber: string;
    sizeTeu: 1 | 2;
    grossWeightKg: number;
    vesselClosingTime: string;
    hoursToCutOff: number;
    windowStatus: "SCHEDULED_SAFE" | "TIGHT_WINDOW_EXPEDITE" | "CUT_OFF_BREACH";
    assignedWagonIndex: number;
    customsCleared: boolean;
  }>;
  rejectedContainers: Array<{
    containerNumber: string;
    rejectionReason: string;
  }>;
  outboxDirectives: string[];
}

const DEFAULT_CANDIDATES: CandidateRow[] = [
  {
    containerNumber: "MSKU9284712",
    sizeTeu: 2,
    grossWeightKg: 28500,
    vesselName: "MSC Oscar",
    vesselClosingTime: "2026-06-02T16:00:00Z",
    destinationPort: "ESVLC",
    customsStatus: "ADT_CLEARED",
    bookingRef: "BK-2026-67116",
  },
  {
    containerNumber: "CMAU7712390",
    sizeTeu: 2,
    grossWeightKg: 26100,
    vesselName: "CMA CGM Palais Royal",
    vesselClosingTime: "2026-06-02T14:00:00Z",
    destinationPort: "ESVLC",
    customsStatus: "ADT_CLEARED",
    bookingRef: "BK-2026-88190",
  },
  {
    containerNumber: "HLCU1190245",
    sizeTeu: 1,
    grossWeightKg: 19800,
    vesselName: "Hapag-Lloyd Berlin Express",
    vesselClosingTime: "2026-06-02T09:30:00Z",
    destinationPort: "ESVLC",
    customsStatus: "ADT_CLEARED",
    bookingRef: "BK-2026-99120",
  },
  {
    containerNumber: "ONEU5543120",
    sizeTeu: 2,
    grossWeightKg: 27400,
    vesselName: "ONE Apus",
    vesselClosingTime: "2026-06-02T07:00:00Z",
    destinationPort: "ESVLC",
    customsStatus: "CUSTOMS_HOLD",
    bookingRef: "BK-2026-33410",
  },
];

export const DryPortSlotAllocator: React.FC = () => {
  const [dryPortOrigin, setDryPortOrigin] = useState<
    "COSLADA_MADRID" | "TMZ_ZARAGOZA" | "AZUQUECA_HENARES" | "DUISBURG_DIT"
  >("COSLADA_MADRID");
  const [seaportDestination, setSeaportDestination] = useState<
    "ESVLC" | "ESBCN" | "ESALG" | "NLRTM"
  >("ESVLC");
  const [serviceId, setServiceId] = useState("SH-MAD-VLC-01");
  const [railwayUndertaking, setRailwayUndertaking] =
    useState("Renfe Mercancías");
  const [departureTime, setDepartureTime] = useState("2026-06-01T22:00:00Z");
  const [transitHours, setTransitHours] = useState(6.5);
  const [maxTeuCapacity, setMaxTeuCapacity] = useState(64);
  const [maxGrossWeightTonnes, setMaxGrossWeightTonnes] = useState(1350);

  const [candidates, setCandidates] =
    useState<CandidateRow[]>(DEFAULT_CANDIDATES);
  const [allocationResult, setAllocationResult] =
    useState<AllocationResultState | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // New Candidate Form State
  const [newContainer, setNewContainer] = useState("");
  const [newTeu, setNewTeu] = useState<1 | 2>(2);
  const [newWeight, setNewWeight] = useState(25000);
  const [newVessel, setNewVessel] = useState("Maersk Mc-Kinney Moller");
  const [newCutOff, setNewCutOff] = useState("2026-06-02T12:00:00Z");
  const [newCustoms, setNewCustoms] = useState<
    "ADT_CLEARED" | "CUSTOMS_HOLD" | "T1_TRANSIT_ACTIVE"
  >("ADT_CLEARED");
  const [newBooking, setNewBooking] = useState("BK-NEW-01");

  const {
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
    capturePersistenceMeta,
  } = useEngineEvaluations({ engineDomain: "DRY_PORT_ALLOCATOR" });

  const handleLoadSavedEvaluation = (record: EngineEvaluationRecord) => {
    const inp = record.inputPayload as Record<string, unknown>;
    const shuttle = inp.shuttleService as Record<string, unknown> | undefined;
    if (shuttle && typeof shuttle.serviceId === "string") {
      setServiceId(shuttle.serviceId);
    }
    const res = record.resultPayload as unknown as AllocationResultState;
    if (res && typeof res.serviceId === "string") {
      setAllocationResult(res);
    }
  };

  const handleAddCandidate = () => {
    if (!newContainer.trim()) return;
    setCandidates([
      ...candidates,
      {
        containerNumber: newContainer.trim().toUpperCase(),
        sizeTeu: newTeu,
        grossWeightKg: Number(newWeight),
        vesselName: newVessel,
        vesselClosingTime: newCutOff,
        destinationPort: seaportDestination,
        customsStatus: newCustoms,
        bookingRef: newBooking.trim().toUpperCase(),
      },
    ]);
    setNewContainer("");
  };

  const handleRunAllocation = async () => {
    setIsSubmitting(true);
    setErrorMessage(null);

    const payload = {
      shipmentId: selectedShipmentId,
      shuttleService: {
        serviceId,
        dryPortOrigin,
        seaportDestination,
        scheduledDepartureTime: departureTime,
        railTransitHours: Number(transitHours),
        maxTeuCapacity: Number(maxTeuCapacity),
        maxGrossWeightTonnes: Number(maxGrossWeightTonnes),
        railwayUndertaking,
      },
      candidates: candidates.map((c) => ({
        ...c,
        destinationPort: seaportDestination,
      })),
    };

    try {
      const res = await authFetch("/api/intermodal/dry-port/allocate-slots", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      if (!res.ok) {
        const errorData = await res.json().catch(() => ({}));
        throw new Error(
          errorData.error || `HTTP ${res.status}: Allocation failed`,
        );
      }

      const data = await res.json();
      setAllocationResult(data);
      capturePersistenceMeta(data);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Allocation error");
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="space-y-6">
      <EngineContextBar
        engineLabel="ADR 0072 Dry Port Allocator"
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

      {/* Header Banner */}
      <div className="rounded-xl border border-slate-700 bg-slate-900/60 p-6 shadow-xl backdrop-blur-md">
        <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
          <div className="flex items-center gap-4">
            <div className="rounded-lg bg-teal-500/10 p-3 ring-1 ring-teal-500/30">
              <TrainTrack className="h-8 w-8 text-teal-400" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-xl font-bold text-white">
                  Autonomous Dry Port (ICD) Rail-Sea Intermodal Slot Allocator
                </h2>
                <span className="rounded bg-teal-500/20 px-2 py-0.5 text-xs font-semibold text-teal-300">
                  ADR 0072
                </span>
              </div>
              <p className="text-sm text-slate-400">
                Inland container terminal dispatch, ADT bonded customs
                clearance, and vessel cut-off buffer verification.
              </p>
            </div>
          </div>
          <button
            onClick={handleRunAllocation}
            disabled={isSubmitting || candidates.length === 0}
            className="flex items-center justify-center gap-2 rounded-lg bg-teal-600 px-5 py-2.5 font-medium text-white shadow-lg transition hover:bg-teal-500 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Play className="h-4 w-4" />
            {isSubmitting ? "Allocating Slots..." : "Run Slot Allocation"}
          </button>
        </div>

        {errorMessage && (
          <div className="mt-4 flex items-center gap-2 rounded-lg border border-red-500/30 bg-red-500/10 p-3 text-sm text-red-400">
            <AlertTriangle className="h-5 w-5 shrink-0" />
            <span>{errorMessage}</span>
          </div>
        )}
      </div>

      {/* Configuration & Candidates Grid */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        {/* Rail Shuttle Configuration Panel */}
        <div className="rounded-xl border border-slate-700 bg-slate-900/40 p-5 shadow-lg backdrop-blur-sm lg:col-span-1">
          <h3 className="mb-4 flex items-center gap-2 text-base font-semibold text-slate-200">
            <Truck className="h-5 w-5 text-teal-400" />
            Rail Shuttle Parameters
          </h3>

          <div className="space-y-4 text-sm">
            <div>
              <label className="block text-xs font-medium text-slate-400">
                Service Identifier
              </label>
              <input
                type="text"
                value={serviceId}
                onChange={(e) => setServiceId(e.target.value)}
                className="mt-1 w-full rounded-md border border-slate-700 bg-slate-800 px-3 py-2 text-white shadow-sm focus:border-teal-500 focus:outline-none"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-400">
                  Dry Port Origin
                </label>
                <select
                  value={dryPortOrigin}
                  onChange={(e) =>
                    setDryPortOrigin(
                      e.target.value as
                        | "COSLADA_MADRID"
                        | "TMZ_ZARAGOZA"
                        | "AZUQUECA_HENARES"
                        | "DUISBURG_DIT",
                    )
                  }
                  className="mt-1 w-full rounded-md border border-slate-700 bg-slate-800 px-3 py-2 text-white shadow-sm focus:border-teal-500 focus:outline-none"
                >
                  <option value="COSLADA_MADRID">Coslada (Madrid)</option>
                  <option value="TMZ_ZARAGOZA">tmZ Zaragoza</option>
                  <option value="AZUQUECA_HENARES">Azuqueca de Henares</option>
                  <option value="DUISBURG_DIT">Duisburg DIT</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-400">
                  Seaport Destination
                </label>
                <select
                  value={seaportDestination}
                  onChange={(e) =>
                    setSeaportDestination(
                      e.target.value as "ESVLC" | "ESBCN" | "ESALG" | "NLRTM",
                    )
                  }
                  className="mt-1 w-full rounded-md border border-slate-700 bg-slate-800 px-3 py-2 text-white shadow-sm focus:border-teal-500 focus:outline-none"
                >
                  <option value="ESVLC">Valencia (ESVLC)</option>
                  <option value="ESBCN">Barcelona (ESBCN)</option>
                  <option value="ESALG">Algeciras (ESALG)</option>
                  <option value="NLRTM">Rotterdam (NLRTM)</option>
                </select>
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-400">
                Railway Undertaking
              </label>
              <input
                type="text"
                value={railwayUndertaking}
                onChange={(e) => setRailwayUndertaking(e.target.value)}
                className="mt-1 w-full rounded-md border border-slate-700 bg-slate-800 px-3 py-2 text-white shadow-sm focus:border-teal-500 focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-400">
                Scheduled Departure Time (UTC)
              </label>
              <input
                type="text"
                value={departureTime}
                onChange={(e) => setDepartureTime(e.target.value)}
                className="mt-1 w-full rounded-md border border-slate-700 bg-slate-800 px-3 py-2 text-white shadow-sm focus:border-teal-500 focus:outline-none"
              />
            </div>

            <div className="grid grid-cols-3 gap-2">
              <div>
                <label className="block text-xs font-medium text-slate-400">
                  Transit (h)
                </label>
                <input
                  type="number"
                  step="0.5"
                  value={transitHours}
                  onChange={(e) => setTransitHours(Number(e.target.value))}
                  className="mt-1 w-full rounded-md border border-slate-700 bg-slate-800 px-3 py-2 text-white shadow-sm focus:border-teal-500 focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-400">
                  Max TEU
                </label>
                <input
                  type="number"
                  value={maxTeuCapacity}
                  onChange={(e) => setMaxTeuCapacity(Number(e.target.value))}
                  className="mt-1 w-full rounded-md border border-slate-700 bg-slate-800 px-3 py-2 text-white shadow-sm focus:border-teal-500 focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-400">
                  Max Tonnes
                </label>
                <input
                  type="number"
                  value={maxGrossWeightTonnes}
                  onChange={(e) =>
                    setMaxGrossWeightTonnes(Number(e.target.value))
                  }
                  className="mt-1 w-full rounded-md border border-slate-700 bg-slate-800 px-3 py-2 text-white shadow-sm focus:border-teal-500 focus:outline-none"
                />
              </div>
            </div>
          </div>
        </div>

        {/* Candidate Container Roster */}
        <div className="rounded-xl border border-slate-700 bg-slate-900/40 p-5 shadow-lg backdrop-blur-sm lg:col-span-2">
          <div className="mb-4 flex items-center justify-between">
            <h3 className="flex items-center gap-2 text-base font-semibold text-slate-200">
              <Anchor className="h-5 w-5 text-teal-400" />
              Candidate Containers ({candidates.length})
            </h3>
            <span className="text-xs text-slate-400">
              Total TEU: {candidates.reduce((acc, c) => acc + c.sizeTeu, 0)} |
              Total Weight:{" "}
              {(
                candidates.reduce((acc, c) => acc + c.grossWeightKg, 0) / 1000
              ).toFixed(1)}{" "}
              t
            </span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs text-slate-300">
              <thead className="border-b border-slate-800 bg-slate-800/60 uppercase text-slate-400">
                <tr>
                  <th className="px-3 py-2">Container</th>
                  <th className="px-3 py-2">Size</th>
                  <th className="px-3 py-2">Weight</th>
                  <th className="px-3 py-2">Target Vessel</th>
                  <th className="px-3 py-2">Cargo Cut-Off (UTC)</th>
                  <th className="px-3 py-2">Customs Status</th>
                  <th className="px-3 py-2 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60 font-mono">
                {candidates.map((c, idx) => (
                  <tr key={idx} className="hover:bg-slate-800/40">
                    <td className="px-3 py-2 font-semibold text-white">
                      {c.containerNumber}
                    </td>
                    <td className="px-3 py-2">
                      <span className="rounded bg-slate-800 px-1.5 py-0.5 text-slate-300">
                        {c.sizeTeu === 1 ? "20ft (1 TEU)" : "40ft (2 TEU)"}
                      </span>
                    </td>
                    <td className="px-3 py-2">
                      {(c.grossWeightKg / 1000).toFixed(1)} t
                    </td>
                    <td className="px-3 py-2 text-slate-200">{c.vesselName}</td>
                    <td className="px-3 py-2 text-amber-300">
                      {c.vesselClosingTime.replace("T", " ").replace("Z", "")}
                    </td>
                    <td className="px-3 py-2">
                      <span
                        className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
                          c.customsStatus === "ADT_CLEARED"
                            ? "bg-emerald-500/20 text-emerald-300"
                            : c.customsStatus === "T1_TRANSIT_ACTIVE"
                              ? "bg-blue-500/20 text-blue-300"
                              : "bg-red-500/20 text-red-300"
                        }`}
                      >
                        {c.customsStatus}
                      </span>
                    </td>
                    <td className="px-3 py-2 text-right">
                      <button
                        onClick={() =>
                          setCandidates(candidates.filter((_, i) => i !== idx))
                        }
                        className="text-red-400 hover:text-red-300"
                      >
                        <XCircle className="h-4 w-4" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Quick Add Candidate Row */}
          <div className="mt-4 rounded-lg border border-slate-800 bg-slate-800/30 p-3">
            <div className="mb-2 text-xs font-semibold uppercase text-slate-400">
              Add Candidate Container
            </div>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-7">
              <input
                type="text"
                placeholder="Container ID"
                value={newContainer}
                onChange={(e) => setNewContainer(e.target.value)}
                className="rounded border border-slate-700 bg-slate-800 px-2 py-1 text-xs text-white"
              />
              <select
                value={newTeu}
                onChange={(e) => setNewTeu(Number(e.target.value) as 1 | 2)}
                className="rounded border border-slate-700 bg-slate-800 px-2 py-1 text-xs text-white"
              >
                <option value={1}>20ft (1 TEU)</option>
                <option value={2}>40ft (2 TEU)</option>
              </select>
              <input
                type="number"
                placeholder="Weight (kg)"
                value={newWeight}
                onChange={(e) => setNewWeight(Number(e.target.value))}
                className="rounded border border-slate-700 bg-slate-800 px-2 py-1 text-xs text-white"
              />
              <input
                type="text"
                placeholder="Vessel Name"
                value={newVessel}
                onChange={(e) => setNewVessel(e.target.value)}
                className="rounded border border-slate-700 bg-slate-800 px-2 py-1 text-xs text-white"
              />
              <input
                type="text"
                placeholder="Cut-Off ISO"
                value={newCutOff}
                onChange={(e) => setNewCutOff(e.target.value)}
                className="rounded border border-slate-700 bg-slate-800 px-2 py-1 text-xs text-white"
              />
              <select
                value={newCustoms}
                onChange={(e) =>
                  setNewCustoms(
                    e.target.value as
                      "ADT_CLEARED" | "T1_TRANSIT_ACTIVE" | "CUSTOMS_HOLD",
                  )
                }
                className="rounded border border-slate-700 bg-slate-800 px-2 py-1 text-xs text-white"
              >
                <option value="ADT_CLEARED">ADT Cleared</option>
                <option value="T1_TRANSIT_ACTIVE">T1 Transit Active</option>
                <option value="CUSTOMS_HOLD">Customs Hold</option>
              </select>
              <input
                type="text"
                placeholder="Booking Ref"
                value={newBooking}
                onChange={(e) => setNewBooking(e.target.value)}
                className="rounded border border-slate-700 bg-slate-800 px-2 py-1 text-xs text-white"
              />
              <button
                onClick={handleAddCandidate}
                className="flex items-center justify-center gap-1 rounded bg-teal-600 px-3 py-1 text-xs font-medium text-white hover:bg-teal-500"
              >
                <PlusCircle className="h-3.5 w-3.5" />
                Add
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Allocation Execution Results */}
      {allocationResult && (
        <div className="space-y-6">
          {/* Summary KPIs */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-4">
              <div className="text-xs font-medium text-slate-400">
                Total TEU Allocated
              </div>
              <div className="mt-1 flex items-baseline gap-2">
                <span className="text-2xl font-bold text-white">
                  {allocationResult.totalTeuAllocated}
                </span>
                <span className="text-xs text-slate-500">
                  / {allocationResult.totalTeuCapacity} TEU
                </span>
              </div>
              <div className="mt-2 text-xs font-semibold text-teal-400">
                {allocationResult.teuUtilizationPercent.toFixed(1)}% Train
                Utilization
              </div>
            </div>

            <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-4">
              <div className="text-xs font-medium text-slate-400">
                Gross Mass Loaded
              </div>
              <div className="mt-1 flex items-baseline gap-2">
                <span className="text-2xl font-bold text-white">
                  {allocationResult.totalGrossMassTonnes.toFixed(1)}
                </span>
                <span className="text-xs text-slate-500">
                  / {allocationResult.maxGrossMassTonnes} t
                </span>
              </div>
              <div className="mt-2 text-xs font-semibold text-blue-400">
                {(
                  (allocationResult.totalGrossMassTonnes /
                    allocationResult.maxGrossMassTonnes) *
                  100
                ).toFixed(1)}
                % Track Capacity
              </div>
            </div>

            <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-4">
              <div className="text-xs font-medium text-slate-400">
                Estimated Port Arrival
              </div>
              <div className="mt-1 text-sm font-bold text-white">
                {allocationResult.estimatedArrivalAtPort
                  .replace("T", " ")
                  .replace("Z", "")}
              </div>
              <div className="mt-2 flex items-center gap-1 text-xs text-slate-400">
                <Clock className="h-3.5 w-3.5 text-teal-400" />
                Transit: {transitHours}h
              </div>
            </div>

            <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-4">
              <div className="text-xs font-medium text-slate-400">
                Overall Feasibility Status
              </div>
              <div className="mt-1 flex items-center gap-2">
                {allocationResult.overallStatus === "OPTIMAL_SCHEDULED" ? (
                  <span className="flex items-center gap-1 text-base font-bold text-emerald-400">
                    <CheckCircle2 className="h-5 w-5" />
                    OPTIMAL SCHEDULED
                  </span>
                ) : allocationResult.overallStatus === "EXPEDITE_REQUIRED" ? (
                  <span className="flex items-center gap-1 text-base font-bold text-amber-400">
                    <AlertTriangle className="h-5 w-5" />
                    EXPEDITE REQUIRED
                  </span>
                ) : (
                  <span className="flex items-center gap-1 text-base font-bold text-red-400">
                    <XCircle className="h-5 w-5" />
                    OVERCAPACITY
                  </span>
                )}
              </div>
              <div className="mt-2 text-xs text-slate-400">
                {allocationResult.allocatedContainers.length} Loaded |{" "}
                {allocationResult.rejectedContainers.length} Rejected
              </div>
            </div>
          </div>

          {/* Allocation Breakdown Table */}
          <div className="rounded-xl border border-slate-700 bg-slate-900/40 p-5 shadow-lg backdrop-blur-sm">
            <h3 className="mb-4 flex items-center gap-2 text-base font-semibold text-slate-200">
              <ShieldCheck className="h-5 w-5 text-teal-400" />
              Allocated Wagon Slots & Vessel Cut-Off Margin
            </h3>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs text-slate-300">
                <thead className="border-b border-slate-800 bg-slate-800/60 uppercase text-slate-400">
                  <tr>
                    <th className="px-3 py-2">Wagon Pos</th>
                    <th className="px-3 py-2">Container</th>
                    <th className="px-3 py-2">Size</th>
                    <th className="px-3 py-2">Gross Weight</th>
                    <th className="px-3 py-2">Closing Cut-Off</th>
                    <th className="px-3 py-2">Cut-Off Buffer</th>
                    <th className="px-3 py-2">Feasibility Status</th>
                    <th className="px-3 py-2">Customs</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60 font-mono">
                  {allocationResult.allocatedContainers.map((item, idx) => (
                    <tr key={idx} className="hover:bg-slate-800/40">
                      <td className="px-3 py-2 text-teal-400 font-bold">
                        W-{item.assignedWagonIndex + 1}
                      </td>
                      <td className="px-3 py-2 font-semibold text-white">
                        {item.containerNumber}
                      </td>
                      <td className="px-3 py-2">
                        {item.sizeTeu === 1 ? "20ft" : "40ft"}
                      </td>
                      <td className="px-3 py-2">
                        {(item.grossWeightKg / 1000).toFixed(1)} t
                      </td>
                      <td className="px-3 py-2 text-slate-300">
                        {item.vesselClosingTime
                          .replace("T", " ")
                          .replace("Z", "")}
                      </td>
                      <td className="px-3 py-2 font-bold text-amber-300">
                        +{item.hoursToCutOff.toFixed(1)} hrs
                      </td>
                      <td className="px-3 py-2">
                        <span
                          className={`rounded px-2 py-0.5 text-[10px] font-bold ${
                            item.windowStatus === "SCHEDULED_SAFE"
                              ? "bg-emerald-500/20 text-emerald-300"
                              : item.windowStatus === "TIGHT_WINDOW_EXPEDITE"
                                ? "bg-amber-500/20 text-amber-300"
                                : "bg-red-500/20 text-red-300"
                          }`}
                        >
                          {item.windowStatus}
                        </span>
                      </td>
                      <td className="px-3 py-2">
                        <span className="rounded bg-emerald-500/20 px-1.5 py-0.5 text-[10px] text-emerald-300">
                          {item.customsCleared ? "CLEARED" : "HOLD"}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Rejection Log */}
            {allocationResult.rejectedContainers.length > 0 && (
              <div className="mt-4 rounded-lg border border-red-500/20 bg-red-950/20 p-4">
                <h4 className="flex items-center gap-2 text-xs font-bold uppercase text-red-400">
                  <AlertTriangle className="h-4 w-4" />
                  Rejected Containers (
                  {allocationResult.rejectedContainers.length})
                </h4>
                <div className="mt-2 space-y-1 text-xs text-red-300">
                  {allocationResult.rejectedContainers.map((rej, idx) => (
                    <div key={idx} className="flex items-center gap-2">
                      <span className="font-mono font-bold text-white">
                        {rej.containerNumber}:
                      </span>
                      <span>{rej.rejectionReason}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Outbox Event Directives */}
            <div className="mt-4 rounded-lg border border-slate-800 bg-slate-950/60 p-4">
              <div className="text-xs font-semibold uppercase text-slate-400">
                Dispatched Outbox Directives
              </div>
              <div className="mt-2 space-y-1 font-mono text-xs text-teal-300">
                {allocationResult.outboxDirectives.map((dir, idx) => (
                  <div key={idx} className="flex items-center gap-2">
                    <span className="text-slate-600">❯</span>
                    <span>{dir}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default DryPortSlotAllocator;
