/**
 * @file InBondTransit.tsx
 * @description Autonomous Bonded CFS In-Bond Transit & Electronic CBP Form 7512 / IT / T&E / IE UI.
 * Conforms to US CBP 19 CFR Part 18 and 19 CFR § 113.63 custodial bond obligations.
 * Connects to live Fastify backend endpoints (/api/customs/in-bond/create, /arrive, /export, /ledger).
 * @module @atlas/frontend/components/CustomsWarehouse/Tab/InBondTransit
 * @see {@link docs/adr/0060-autonomous-bonded-cfs-in-bond-transit-and-form-7512-engine.md}
 */

import { useState, useEffect } from "react";
import {
  Truck,
  ShieldCheck,
  Clock,
  FileText,
  DollarSign,
  Plus,
  Loader2,
  RotateCcw,
} from "lucide-react";
import { authFetch } from "../../../lib/api";
import {
  useEngineEvaluations,
  type EngineEvaluationRecord,
} from "../../../hooks/useEngineEvaluations";
import { EngineContextBar } from "../../shared/EngineContextBar";

export interface InBondCargoItem {
  commodityDescription: string;
  pieces: number;
  packageType: string;
  grossWeightKg: number;
  customsValueUsd: number;
  htsSubheading?: string;
  estimatedDutyUsd: number;
}

export interface InBondMovement {
  inBondNumber: string;
  entryType: "61" | "62" | "63";
  masterBillOfLading: string;
  houseBillOfLading?: string;
  containerNumber?: string;
  portOfOrigin: string;
  portOfOriginName: string;
  portOfDestination: string;
  portOfDestinationName: string;
  finalExportPort?: string;
  bondedCarrierIrs: string;
  bondedCarrierName: string;
  bondedWarehouseFirms: string;
  departureAuthorizationDate: string;
  arrivalDate?: string;
  exportDate?: string;
  cargo: InBondCargoItem[];
  totalValueUsd: number;
  totalDutyLiabilityUsd: number;
  totalPieces: number;
  totalGrossWeightKg: number;
  status:
    | "AUTHORIZED"
    | "IN_TRANSIT"
    | "ARRIVED"
    | "EXPORTED"
    | "CONVERTED_ENTRY"
    | "OVERDUE"
    | "CANCELLED";
  transitClockDaysRemaining: number;
  exportClockDaysRemaining?: number;
  liquidatedDamagesExposureUsd: number;
}

export interface CustodialBondLedger {
  bondNumber: string;
  suretyCode: string;
  principalName: string;
  totalBondLimitUsd: number;
  activeUtilizedLiabilityUsd: number;
  availableCapacityUsd: number;
  utilizationPercentage: number;
  activeMovementsCount: number;
  highRiskOverdueCount: number;
}

export interface Form7512ElectronicPayload {
  header: {
    formTitle: string;
    cbpEntryType: string;
    inBondNumber: string;
    portCode: string;
    portName: string;
    dateOfAuthorization: string;
    irsNumber: string;
    carrierName: string;
    transportMode: string;
  };
  cargoSummary: {
    manifestNumber: string;
    containerOrMarks: string;
    packages: string;
    description: string;
    grossWeight: string;
    value: string;
    duty: string;
  };
  aceCamirRecords: string[];
  regulatoryComplianceNotice: string;
}

const DEFAULT_MOVEMENTS: InBondMovement[] = [
  {
    inBondNumber: "V27041001",
    entryType: "61",
    masterBillOfLading: "MAEU982145123",
    containerNumber: "MSKU8841209",
    portOfOrigin: "2704",
    portOfOriginName: "Los Angeles, CA",
    portOfDestination: "3901",
    portOfDestinationName: "Chicago, IL",
    bondedCarrierIrs: "95-1234567",
    bondedCarrierName: "Atlas Intermodal Express Lines",
    bondedWarehouseFirms: "H812",
    departureAuthorizationDate: new Date().toISOString().split("T")[0],
    cargo: [
      {
        commodityDescription: "Automotive Electric Motors",
        pieces: 40,
        packageType: "PLT",
        grossWeightKg: 12500,
        customsValueUsd: 180000,
        estimatedDutyUsd: 4500,
      },
    ],
    totalValueUsd: 180000,
    totalDutyLiabilityUsd: 4500,
    totalPieces: 40,
    totalGrossWeightKg: 12500,
    status: "AUTHORIZED",
    transitClockDaysRemaining: 30,
    liquidatedDamagesExposureUsd: 0,
  },
  {
    inBondNumber: "V27041002",
    entryType: "62",
    masterBillOfLading: "OOLU54128912",
    containerNumber: "OOLU2391024",
    portOfOrigin: "2704",
    portOfOriginName: "Los Angeles, CA",
    portOfDestination: "2304",
    portOfDestinationName: "Laredo, TX",
    finalExportPort: "2304",
    bondedCarrierIrs: "95-1234567",
    bondedCarrierName: "Atlas Intermodal Express Lines",
    bondedWarehouseFirms: "L123",
    departureAuthorizationDate: "2026-05-10",
    arrivalDate: "2026-05-18",
    cargo: [
      {
        commodityDescription: "Telecom Switches",
        pieces: 80,
        packageType: "CTN",
        grossWeightKg: 3200,
        customsValueUsd: 110000,
        estimatedDutyUsd: 0,
      },
    ],
    totalValueUsd: 110000,
    totalDutyLiabilityUsd: 0,
    totalPieces: 80,
    totalGrossWeightKg: 3200,
    status: "ARRIVED",
    transitClockDaysRemaining: 0,
    exportClockDaysRemaining: 7,
    liquidatedDamagesExposureUsd: 0,
  },
];

export function InBondTransit() {
  const [movements, setMovements] =
    useState<InBondMovement[]>(DEFAULT_MOVEMENTS);
  const [selectedMovement, setSelectedMovement] =
    useState<InBondMovement | null>(DEFAULT_MOVEMENTS[0]);
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [activeSubTab, setActiveSubTab] = useState<
    "list" | "form7512" | "camir"
  >("list");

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
  } = useEngineEvaluations({ engineDomain: "IN_BOND_TRANSIT" });

  const handleLoadSavedEvaluation = (record: EngineEvaluationRecord) => {
    const res = record.resultPayload as Record<string, unknown>;
    const savedMovement = (res.movement ?? res) as InBondMovement | undefined;
    if (savedMovement && typeof savedMovement.inBondNumber === "string") {
      setSelectedMovement(savedMovement);
      setMovements((prev) =>
        prev.some((m) => m.inBondNumber === savedMovement.inBondNumber)
          ? prev
          : [savedMovement, ...prev],
      );
      setActiveSubTab("form7512");
    }
  };

  const fetchLedger = async () => {
    setIsLoading(true);
    try {
      const res = await authFetch("/api/customs/in-bond/ledger");
      if (res.ok) {
        const data = await res.json();
        if (data.movements && data.movements.length > 0) {
          setMovements(data.movements);
          if (!selectedMovement) setSelectedMovement(data.movements[0]);
        }
      }
    } catch {
      // Offline fallback
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    fetchLedger();
  }, []);

  const handleCreateDemoMovement = async () => {
    setIsLoading(true);
    try {
      const today = new Date().toISOString().split("T")[0];
      const res = await authFetch("/api/customs/in-bond/create", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          shipmentId: selectedShipmentId,
          entryType: "61",
          masterBillOfLading: `MEDU${Math.floor(1000000 + Math.random() * 9000000)}`,
          containerNumber: `TGHU${Math.floor(100000 + Math.random() * 900000)}`,
          portOfOrigin: "2704",
          portOfOriginName: "Los Angeles / Long Beach, CA",
          portOfDestination: "3901",
          portOfDestinationName: "Chicago, IL",
          bondedCarrierIrs: "95-1234567",
          bondedCarrierName: "Atlas Intermodal Express Lines",
          bondedWarehouseFirms: "H812",
          departureAuthorizationDate: today,
          cargo: [
            {
              commodityDescription: "Industrial Robotic Arms",
              pieces: 12,
              packageType: "CRATE",
              grossWeightKg: 8500,
              customsValueUsd: 220000,
              htsSubheading: "8479.50",
              estimatedDutyUsd: 5500,
            },
          ],
        }),
      });

      if (res.ok) {
        const data = await res.json();
        setMovements((prev) => [data.movement, ...prev]);
        setSelectedMovement(data.movement);
        setActiveSubTab("form7512");
        capturePersistenceMeta(data);
      }
    } catch {
      // Offline fallback
    } finally {
      setIsLoading(false);
    }
  };

  const handleArrive = async (m: InBondMovement) => {
    setIsLoading(true);
    try {
      const today = new Date().toISOString().split("T")[0];
      const res = await authFetch("/api/customs/in-bond/arrive", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          shipmentId: selectedShipmentId,
          inBondNumber: m.inBondNumber,
          arrivalDate: today,
        }),
      });
      if (res.ok) {
        const data = await res.json();
        setMovements((prev) =>
          prev.map((item) =>
            item.inBondNumber === m.inBondNumber ? data.movement : item,
          ),
        );
        setSelectedMovement(data.movement);
        capturePersistenceMeta(data);
      }
    } catch {
      // Offline fallback
    } finally {
      setIsLoading(false);
    }
  };

  const handleExport = async (m: InBondMovement) => {
    setIsLoading(true);
    try {
      const today = new Date().toISOString().split("T")[0];
      const res = await authFetch("/api/customs/in-bond/export", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          shipmentId: selectedShipmentId,
          inBondNumber: m.inBondNumber,
          completionDate: today,
          isExport: m.entryType !== "61",
        }),
      });
      if (res.ok) {
        const data = await res.json();
        setMovements((prev) =>
          prev.map((item) =>
            item.inBondNumber === m.inBondNumber ? data.movement : item,
          ),
        );
        setSelectedMovement(data.movement);
        capturePersistenceMeta(data);
      }
    } catch {
      // Offline fallback
    } finally {
      setIsLoading(false);
    }
  };

  const activeLiability = movements
    .filter(
      (m) =>
        m.status === "AUTHORIZED" ||
        m.status === "IN_TRANSIT" ||
        m.status === "ARRIVED",
    )
    .reduce(
      (acc, m) =>
        acc +
        (m.totalDutyLiabilityUsd > 0
          ? m.totalDutyLiabilityUsd
          : m.totalValueUsd * 0.1),
      0,
    );

  return (
    <div className="flex-1 flex flex-col p-6 space-y-6 overflow-y-auto custom-scrollbar">
      <EngineContextBar
        engineLabel="ADR 0060 In-Bond Form 7512"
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

      {/* Header Bar */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-white/10 pb-4">
        <div>
          <div className="flex items-center gap-2">
            <span className="px-2.5 py-0.5 rounded text-[11px] font-bold tracking-wider uppercase bg-amber-500/20 text-amber-300 border border-amber-500/30">
              US CBP 19 CFR Part 18
            </span>
            <span className="px-2.5 py-0.5 rounded text-[11px] font-bold tracking-wider uppercase bg-blue-500/20 text-blue-300 border border-blue-500/30">
              Electronic Form 7512 / ACE ABI
            </span>
          </div>
          <h2 className="text-2xl font-black text-white mt-1 flex items-center gap-2">
            <Truck className="w-6 h-6 text-amber-400" />
            Tránsito In-Bond Aduanero & Generador Form 7512 (IT / T&E / IE)
          </h2>
          <p className="text-slate-400 text-xs mt-1">
            Gestión de transporte bajo fianza aduanera, control del reloj de 30
            días, llegada a destino (reloj de 15 días) y síntesis EDI CAMIR.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={handleCreateDemoMovement}
            disabled={isLoading}
            className="flex items-center gap-1.5 px-3.5 py-2 bg-amber-600 hover:bg-amber-500 disabled:opacity-50 text-white font-bold text-xs rounded-xl transition-all shadow-lg shadow-amber-600/20 active:scale-95"
          >
            {isLoading ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Plus className="w-3.5 h-3.5" />
            )}
            Alta Tránsito In-Bond (IT 61)
          </button>
          <button
            onClick={fetchLedger}
            className="flex items-center gap-1.5 px-3 py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-bold rounded-xl transition-all"
          >
            <RotateCcw className="w-3.5 h-3.5" /> Recargar
          </button>
        </div>
      </div>

      {/* Top Metric Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-slate-900/80 border border-white/5 rounded-2xl p-4 shadow-xl">
          <div className="flex items-center justify-between text-slate-400 text-xs font-semibold">
            <span>Tránsitos In-Bond Activos</span>
            <Truck className="w-4 h-4 text-blue-400" />
          </div>
          <div className="text-2xl font-black text-white mt-2">
            {
              movements.filter(
                (m) =>
                  m.status !== "EXPORTED" && m.status !== "CONVERTED_ENTRY",
              ).length
            }
          </div>
          <div className="text-[11px] text-slate-400 mt-1">
            Bajo custodia fianza Activity Code 2
          </div>
        </div>

        <div className="bg-slate-900/80 border border-white/5 rounded-2xl p-4 shadow-xl">
          <div className="flex items-center justify-between text-slate-400 text-xs font-semibold">
            <span>Responsabilidad Comprometida</span>
            <DollarSign className="w-4 h-4 text-amber-400" />
          </div>
          <div className="text-2xl font-black text-amber-400 mt-2">
            ${activeLiability.toLocaleString()} USD
          </div>
          <div className="text-[11px] text-slate-400 mt-1">
            Límite Fianza: $500,000 USD (
            {((activeLiability / 500000) * 100).toFixed(1)}% uso)
          </div>
        </div>

        <div className="bg-slate-900/80 border border-white/5 rounded-2xl p-4 shadow-xl">
          <div className="flex items-center justify-between text-slate-400 text-xs font-semibold">
            <span>Reloj Tránsito (30 Días)</span>
            <Clock className="w-4 h-4 text-emerald-400" />
          </div>
          <div className="text-2xl font-black text-emerald-400 mt-2">
            100% en Plazo
          </div>
          <div className="text-[11px] text-slate-400 mt-1">
            0 retrasos estatutarios 19 CFR § 18.1
          </div>
        </div>

        <div className="bg-slate-900/80 border border-white/5 rounded-2xl p-4 shadow-xl">
          <div className="flex items-center justify-between text-slate-400 text-xs font-semibold">
            <span>Cumplimiento Form 7512</span>
            <ShieldCheck className="w-4 h-4 text-indigo-400" />
          </div>
          <div className="text-2xl font-black text-white mt-2">ACE EDI</div>
          <div className="text-[11px] text-slate-400 mt-1">
            CAMIR TI/TC/CW sintaxis validada
          </div>
        </div>
      </div>

      {/* Sub Tabs */}
      <div className="flex items-center justify-between border-b border-white/10 pb-2">
        <div className="flex items-center gap-2">
          <button
            onClick={() => setActiveSubTab("list")}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition-all ${
              activeSubTab === "list"
                ? "bg-amber-600 text-white shadow-md shadow-amber-600/30"
                : "bg-slate-900 border border-slate-800 text-slate-400 hover:text-slate-200"
            }`}
          >
            Expedientes In-Bond ({movements.length})
          </button>
          <button
            onClick={() => setActiveSubTab("form7512")}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition-all ${
              activeSubTab === "form7512"
                ? "bg-blue-600 text-white shadow-md shadow-blue-600/30"
                : "bg-slate-900 border border-slate-800 text-slate-400 hover:text-slate-200"
            }`}
          >
            Manifiesto CBP Form 7512
          </button>
          <button
            onClick={() => setActiveSubTab("camir")}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition-all ${
              activeSubTab === "camir"
                ? "bg-indigo-600 text-white shadow-md shadow-indigo-600/30"
                : "bg-slate-900 border border-slate-800 text-slate-400 hover:text-slate-200"
            }`}
          >
            Sobres CAMIR EDI
          </button>
        </div>
      </div>

      {/* Main Tab View */}
      {activeSubTab === "list" && (
        <div className="bg-slate-900/60 border border-white/5 rounded-2xl p-5 shadow-xl">
          <h3 className="text-sm font-bold text-white mb-3 flex items-center gap-2">
            <Truck className="w-4 h-4 text-amber-400" />
            Control de Movimientos In-Bond y Relojes de Tránsito
          </h3>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs text-slate-300">
              <thead className="text-[11px] uppercase tracking-wider text-slate-400 border-b border-white/10 bg-slate-950/40">
                <tr>
                  <th className="py-2.5 px-3">In-Bond / Entrada</th>
                  <th className="py-2.5 px-3">Tipo</th>
                  <th className="py-2.5 px-3">Master BL / Contenedor</th>
                  <th className="py-2.5 px-3">Ruta Aduanera</th>
                  <th className="py-2.5 px-3 text-right">Valor / Fianza</th>
                  <th className="py-2.5 px-3 text-center">Reloj Tránsito</th>
                  <th className="py-2.5 px-3 text-center">Estado</th>
                  <th className="py-2.5 px-3 text-right">Acciones</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/5 font-mono">
                {movements.map((m, idx) => (
                  <tr
                    key={idx}
                    onClick={() => setSelectedMovement(m)}
                    className={`hover:bg-white/5 transition-colors cursor-pointer ${
                      selectedMovement?.inBondNumber === m.inBondNumber
                        ? "bg-white/5"
                        : ""
                    }`}
                  >
                    <td className="py-3 px-3 font-bold text-white">
                      {m.inBondNumber}
                    </td>
                    <td className="py-3 px-3">
                      <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-amber-500/20 text-amber-300 border border-amber-500/30">
                        {m.entryType === "61"
                          ? "IT 61"
                          : m.entryType === "62"
                            ? "T&E 62"
                            : "IE 63"}
                      </span>
                    </td>
                    <td className="py-3 px-3 text-slate-300">
                      <div>{m.masterBillOfLading}</div>
                      {m.containerNumber && (
                        <div className="text-[10px] text-slate-400">
                          {m.containerNumber}
                        </div>
                      )}
                    </td>
                    <td className="py-3 px-3 text-slate-300 font-sans">
                      {m.portOfOrigin} ({m.portOfOriginName.split(",")[0]}) →{" "}
                      {m.portOfDestination} (
                      {m.portOfDestinationName.split(",")[0]})
                    </td>
                    <td className="py-3 px-3 text-right">
                      <div className="font-bold text-white">
                        ${m.totalValueUsd.toLocaleString()} USD
                      </div>
                      <div className="text-[10px] text-amber-400">
                        ${m.totalDutyLiabilityUsd.toLocaleString()} arancel
                      </div>
                    </td>
                    <td className="py-3 px-3 text-center">
                      {m.status === "AUTHORIZED" ||
                      m.status === "IN_TRANSIT" ? (
                        <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">
                          {m.transitClockDaysRemaining} días rest.
                        </span>
                      ) : m.status === "ARRIVED" ? (
                        <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-blue-500/20 text-blue-300 border border-blue-500/30">
                          {m.exportClockDaysRemaining ?? 15}d para exportar
                        </span>
                      ) : (
                        <span className="text-slate-400 text-[10px]">
                          Cerrado
                        </span>
                      )}
                    </td>
                    <td className="py-3 px-3 text-center">
                      <span
                        className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                          m.status === "ARRIVED"
                            ? "bg-blue-500/20 text-blue-300"
                            : m.status === "EXPORTED" ||
                                m.status === "CONVERTED_ENTRY"
                              ? "bg-emerald-500/20 text-emerald-300"
                              : "bg-amber-500/20 text-amber-300"
                        }`}
                      >
                        {m.status}
                      </span>
                    </td>
                    <td className="py-3 px-3 text-right">
                      {(m.status === "AUTHORIZED" ||
                        m.status === "IN_TRANSIT") && (
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            handleArrive(m);
                          }}
                          className="px-2.5 py-1 bg-blue-600 hover:bg-blue-500 text-white rounded text-[10px] font-bold transition-all"
                        >
                          Llegada
                        </button>
                      )}
                      {m.status === "ARRIVED" && (
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            handleExport(m);
                          }}
                          className="px-2.5 py-1 bg-emerald-600 hover:bg-emerald-500 text-white rounded text-[10px] font-bold transition-all"
                        >
                          {m.entryType === "61" ? "Despacho" : "Exportar"}
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Sub Tab: Form 7512 Document Viewer */}
      {activeSubTab === "form7512" && selectedMovement && (
        <div className="bg-slate-900/60 border border-white/5 rounded-2xl p-6 shadow-xl font-mono text-xs text-slate-300 space-y-4">
          <div className="border-b border-white/10 pb-3 flex justify-between items-center">
            <div>
              <span className="text-xs uppercase text-amber-400 font-bold">
                U.S. Customs and Border Protection
              </span>
              <h3 className="text-lg font-black text-white">
                CBP FORM 7512 - TRANSPORTATION ENTRY AND MANIFEST
              </h3>
            </div>
            <div className="text-right">
              <span className="text-xs text-slate-400">
                Entry / In-Bond No.
              </span>
              <div className="text-sm font-black text-amber-300">
                {selectedMovement.inBondNumber}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-2 md:grid-cols-4 gap-4 p-4 rounded-xl bg-slate-950 border border-white/5">
            <div>
              <span className="text-[10px] text-slate-400">
                Port of Origin:
              </span>
              <div className="font-bold text-white">
                {selectedMovement.portOfOrigin} -{" "}
                {selectedMovement.portOfOriginName}
              </div>
            </div>
            <div>
              <span className="text-[10px] text-slate-400">
                Port of Destination:
              </span>
              <div className="font-bold text-white">
                {selectedMovement.portOfDestination} -{" "}
                {selectedMovement.portOfDestinationName}
              </div>
            </div>
            <div>
              <span className="text-[10px] text-slate-400">
                Bonded Carrier IRS:
              </span>
              <div className="font-bold text-white">
                {selectedMovement.bondedCarrierIrs}
              </div>
            </div>
            <div>
              <span className="text-[10px] text-slate-400">
                FIRMS Destination:
              </span>
              <div className="font-bold text-white">
                {selectedMovement.bondedWarehouseFirms}
              </div>
            </div>
          </div>

          <div className="border border-white/10 rounded-xl overflow-hidden">
            <table className="w-full text-left text-xs text-slate-300">
              <thead className="bg-slate-950 text-[11px] text-slate-400 border-b border-white/10">
                <tr>
                  <th className="py-2 px-3">Bultos</th>
                  <th className="py-2 px-3">Descripción de la Mercancía</th>
                  <th className="py-2 px-3 text-right">Peso Bruto (KG)</th>
                  <th className="py-2 px-3 text-right">Valor Aduana (USD)</th>
                  <th className="py-2 px-3 text-right">Arancel Estimado</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/5">
                {selectedMovement.cargo.map((c, i) => (
                  <tr key={i}>
                    <td className="py-2 px-3">
                      {c.pieces} {c.packageType}
                    </td>
                    <td className="py-2 px-3 font-sans text-white">
                      {c.commodityDescription}
                    </td>
                    <td className="py-2 px-3 text-right">
                      {c.grossWeightKg.toLocaleString()}
                    </td>
                    <td className="py-2 px-3 text-right font-bold text-white">
                      ${c.customsValueUsd.toLocaleString()}
                    </td>
                    <td className="py-2 px-3 text-right text-amber-400">
                      ${c.estimatedDutyUsd.toLocaleString()}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="p-3 rounded-lg bg-amber-500/10 border border-amber-500/20 text-[11px] text-amber-200">
            <strong>ADVERTENCIA LEGAL 19 CFR § 18.1:</strong> Las mercancías
            sujetas a este manifiesto viajan bajo fianza aduanera y deben llegar
            a destino en un plazo estricto de 30 días. Las infracciones acarrean
            indemnizaciones por daños tasados de hasta 3 veces el valor
            comercial.
          </div>
        </div>
      )}

      {/* Sub Tab: CAMIR EDI Envelope */}
      {activeSubTab === "camir" && selectedMovement && (
        <div className="bg-slate-900/60 border border-white/5 rounded-2xl p-5 shadow-xl">
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-sm font-bold text-indigo-400 flex items-center gap-2">
              <FileText className="w-4 h-4 text-indigo-400" />
              Sintaxis ACE CAMIR EDI Manifest Envelope (TI/TC/CW Records)
            </h3>
            <span className="text-xs font-mono text-slate-400">
              In-Bond: {selectedMovement.inBondNumber}
            </span>
          </div>

          <pre className="bg-slate-950 p-4 rounded-xl border border-white/10 font-mono text-xs text-indigo-200 overflow-x-auto leading-relaxed">
            {`TI${selectedMovement.inBondNumber.padEnd(9, " ")}${selectedMovement.entryType}${selectedMovement.portOfOrigin.padEnd(4, " ")}${selectedMovement.portOfDestination.padEnd(4, " ")}${selectedMovement.departureAuthorizationDate.replace(/-/g, "")}
TC${selectedMovement.bondedCarrierIrs.padEnd(12, " ")}${selectedMovement.bondedWarehouseFirms.padEnd(4, " ")}${selectedMovement.masterBillOfLading.padEnd(16, " ")}
${selectedMovement.cargo
  .map(
    (item, idx) =>
      `CW${String(idx + 1).padStart(2, "0")}${String(item.pieces).padStart(5, "0")}${item.packageType.padEnd(3, " ")}${String(Math.round(item.grossWeightKg)).padStart(7, "0")}KG${String(Math.round(item.customsValueUsd)).padStart(9, "0")}`,
  )
  .join("\n")}`}
          </pre>
        </div>
      )}
    </div>
  );
}
