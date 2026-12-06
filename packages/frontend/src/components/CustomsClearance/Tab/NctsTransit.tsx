/**
 * @file NctsTransit.tsx
 * @description High-contrast industrial cockpit for EU NCTS Phase 5 Transit Operations (T1/T2),
 * Common Transit Convention (CTC) tracking, guarantee bond exposure monitoring, and electronic DTI presentation.
 * @module @atlas/frontend/components/CustomsClearance/Tab
 * @see {@link docs/adr/0044-ncts-phase-5-transit-gateway-and-guarantee-ledger.md}
 */

import { useState, useEffect, useCallback } from "react";
import {
  Truck,
  Shield,
  FileCode,
  ArrowRight,
  CheckCircle2,
  Clock,
  Send,
  Copy,
  Check,
  RefreshCw,
  Plus,
  Box,
} from "lucide-react";
import {
  CANONICAL_FALLBACK_SHIPMENT_ID,
  formatShipmentOptionLabel,
  resolveDefaultEntityId,
  useShipments,
} from "../../../hooks/useShipments";
import { authFetch } from "../../../lib/api";

export interface NctsTransitOp {
  id: string;
  shipmentId: string;
  lrn: string;
  mrn?: string | null;
  declarationType: "T1" | "T2" | "T2F" | "TIR";
  transitStatus:
    | "DRAFT"
    | "SUBMITTED"
    | "RELEASED_FOR_TRANSIT"
    | "ARRIVED_AT_DESTINATION"
    | "UNDER_INSPECTION"
    | "DISCHARGED_COMPLETED"
    | "REJECTED";
  customsOfficeOfDeparture: string;
  customsOfficeOfDestination: string;
  guaranteeReferenceNumber?: string | null;
  guaranteeAmountEur: number;
  holderOfTransitEori: string;
  holderOfTransitName: string;
  totalGrossMassKg: number;
  numberOfPackages: number;
  containerNumber?: string | null;
  sealNumber?: string | null;
  departureDate?: string | null;
  dischargeDate?: string | null;
  createdAt: string;
}

export function NctsTransit() {
  const { data: shipments = [] } = useShipments();
  const [operations, setOperations] = useState<NctsTransitOp[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [selectedOp, setSelectedOp] = useState<NctsTransitOp | null>(null);
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [copiedField, setCopiedField] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<string>("ALL");
  const [showCreateModal, setShowCreateModal] = useState<boolean>(false);

  // Form state for creating draft transit
  const [formData, setFormData] = useState<{
    shipmentId: string;
    declarationType: "T1" | "T2" | "T2F" | "TIR";
    customsOfficeOfDeparture: string;
    customsOfficeOfDestination: string;
    holderOfTransitEori: string;
    holderOfTransitName: string;
    guaranteeAmountEur: number;
    totalGrossMassKg: number;
    totalNetMassKg: number;
    numberOfPackages: number;
    containerNumber: string;
    sealNumber: string;
    notes: string;
  }>({
    shipmentId: "",
    declarationType: "T1",
    customsOfficeOfDeparture: "ES000801",
    customsOfficeOfDestination: "FR000240",
    holderOfTransitEori: "ESA12345678",
    holderOfTransitName: "Atlas Forwarding Iberia SL",
    guaranteeAmountEur: 18500,
    totalGrossMassKg: 19500,
    totalNetMassKg: 18200,
    numberOfPackages: 28,
    containerNumber: "MSKU9284712",
    sealNumber: "SEAL-ES-2026-9912",
    notes: "Multimodal rail-road bonded transit corridor",
  });

  useEffect(() => {
    const resolved = resolveDefaultEntityId(
      shipments,
      formData.shipmentId,
      CANONICAL_FALLBACK_SHIPMENT_ID,
    );
    if (resolved && resolved !== formData.shipmentId) {
      setFormData((prev) => ({ ...prev, shipmentId: resolved }));
    }
  }, [shipments, formData.shipmentId]);

  const fetchOperations = useCallback(async () => {
    setIsLoading(true);
    try {
      const res = await authFetch("/api/customs/ncts/operations");
      if (res.ok) {
        const json = await res.json();
        setOperations(json.data || []);
        if (json.data && json.data.length > 0 && !selectedOp) {
          setSelectedOp(json.data[0]);
        }
      }
    } catch (err) {
      console.error("Error loading NCTS operations:", err);
    } finally {
      setIsLoading(false);
    }
  }, [selectedOp]);

  useEffect(() => {
    fetchOperations();
  }, [fetchOperations]);

  const handleCopy = (text: string, fieldId: string) => {
    navigator.clipboard.writeText(text);
    setCopiedField(fieldId);
    setTimeout(() => setCopiedField(null), 2000);
  };

  const handleCreateOperation = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSubmitting(true);
    try {
      const res = await authFetch("/api/customs/ncts/operations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(formData),
      });
      if (res.ok) {
        setShowCreateModal(false);
        await fetchOperations();
      }
    } catch (err) {
      console.error("Failed to create transit operation:", err);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleSubmitDeparture = async (opId: string) => {
    setIsSubmitting(true);
    try {
      const res = await authFetch(
        `/api/customs/ncts/operations/${opId}/submit-departure`,
        { method: "POST" },
      );
      if (res.ok) {
        await fetchOperations();
      }
    } catch (err) {
      console.error("Failed to submit departure:", err);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleNotifyArrival = async (opId: string) => {
    setIsSubmitting(true);
    try {
      const res = await authFetch(
        `/api/customs/ncts/operations/${opId}/notify-arrival`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ sealsIntact: true }),
        },
      );
      if (res.ok) {
        await fetchOperations();
      }
    } catch (err) {
      console.error("Failed to notify arrival:", err);
    } finally {
      setIsSubmitting(false);
    }
  };

  // KPIs
  const totalOps = operations.length;
  const activeReleased = operations.filter(
    (o) => o.transitStatus === "RELEASED_FOR_TRANSIT",
  ).length;
  const totalDischarged = operations.filter(
    (o) => o.transitStatus === "DISCHARGED_COMPLETED",
  ).length;
  const totalGuaranteeCovered = operations.reduce(
    (acc, o) =>
      acc +
      (o.transitStatus !== "DISCHARGED_COMPLETED" ? o.guaranteeAmountEur : 0),
    0,
  );

  const filteredOps = operations.filter((op) => {
    if (statusFilter === "ALL") return true;
    return op.transitStatus === statusFilter;
  });

  return (
    <div className="flex-1 flex flex-col h-full bg-slate-950 overflow-hidden text-slate-100">
      {/* 1. HERO KPI CARDS */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 p-4 border-b border-slate-800 shrink-0">
        <div className="bg-slate-900 border border-slate-800 p-4 rounded-xl flex items-center gap-3">
          <div className="p-2.5 rounded-lg bg-blue-500/10 text-blue-400">
            <Truck className="w-5 h-5" />
          </div>
          <div>
            <div className="text-xs text-slate-400 font-medium">
              Expediciones T1/T2
            </div>
            <div className="text-xl font-bold text-white">{totalOps}</div>
          </div>
        </div>

        <div className="bg-slate-900 border border-slate-800 p-4 rounded-xl flex items-center gap-3">
          <div className="p-2.5 rounded-lg bg-amber-500/10 text-amber-400">
            <Clock className="w-5 h-5" />
          </div>
          <div>
            <div className="text-xs text-slate-400 font-medium">
              En Tránsito Activo
            </div>
            <div className="text-xl font-bold text-amber-300">
              {activeReleased}
            </div>
          </div>
        </div>

        <div className="bg-slate-900 border border-slate-800 p-4 rounded-xl flex items-center gap-3">
          <div className="p-2.5 rounded-lg bg-emerald-500/10 text-emerald-400">
            <CheckCircle2 className="w-5 h-5" />
          </div>
          <div>
            <div className="text-xs text-slate-400 font-medium">
              Ultimados / Descargados
            </div>
            <div className="text-xl font-bold text-emerald-300">
              {totalDischarged}
            </div>
          </div>
        </div>

        <div className="bg-slate-900 border border-slate-800 p-4 rounded-xl flex items-center gap-3">
          <div className="p-2.5 rounded-lg bg-indigo-500/10 text-indigo-400">
            <Shield className="w-5 h-5" />
          </div>
          <div>
            <div className="text-xs text-slate-400 font-medium">
              Aval Comprometido (GRN)
            </div>
            <div className="text-xl font-bold text-indigo-300">
              €
              {totalGuaranteeCovered.toLocaleString("es-ES", {
                minimumFractionDigits: 2,
              })}
            </div>
          </div>
        </div>
      </div>

      {/* 2. MAIN WORKSPACE: SPLIT TABLE & DETAIL */}
      <div className="flex-1 flex flex-col lg:flex-row overflow-hidden">
        {/* Left: Operations Table */}
        <div className="flex-1 flex flex-col border-r border-slate-800 overflow-hidden">
          {/* Action Bar */}
          <div className="p-3 bg-slate-900/60 border-b border-slate-800 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <span className="text-xs text-slate-400">Filtro:</span>
              <select
                aria-label="Filtro de estado de tránsito"
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className="bg-slate-800 text-xs text-slate-200 border border-slate-700 rounded-lg px-2.5 py-1.5 focus:outline-none"
              >
                <option value="ALL">Todos los Estados</option>
                <option value="DRAFT">Borrador</option>
                <option value="RELEASED_FOR_TRANSIT">
                  En Tránsito (CC029C)
                </option>
                <option value="DISCHARGED_COMPLETED">Ultimado (CC025A)</option>
              </select>
            </div>

            <div className="flex items-center gap-2">
              <button
                onClick={fetchOperations}
                disabled={isLoading}
                className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 transition-colors"
                title="Actualizar lista"
              >
                <RefreshCw
                  className={`w-4 h-4 ${isLoading ? "animate-spin" : ""}`}
                />
              </button>
              <button
                onClick={() => setShowCreateModal(true)}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium transition-colors"
              >
                <Plus className="w-4 h-4" />
                Nuevo Tránsito T1/T2
              </button>
            </div>
          </div>

          {/* Table */}
          <div className="flex-1 overflow-y-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead className="bg-slate-900 sticky top-0 text-slate-400 border-b border-slate-800 z-10">
                <tr>
                  <th className="p-3 font-semibold">LRN / MRN</th>
                  <th className="p-3 font-semibold">Régimen</th>
                  <th className="p-3 font-semibold">Salida / Destino</th>
                  <th className="p-3 font-semibold">Estado NCTS</th>
                  <th className="p-3 font-semibold text-right">Aval (€)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60">
                {filteredOps.map((op) => {
                  const isSelected = selectedOp?.id === op.id;
                  return (
                    <tr
                      key={op.id}
                      onClick={() => setSelectedOp(op)}
                      className={`cursor-pointer transition-colors ${
                        isSelected
                          ? "bg-blue-950/40 text-blue-200"
                          : "hover:bg-slate-900/50 text-slate-300"
                      }`}
                    >
                      <td className="p-3">
                        <div className="font-mono font-medium text-white">
                          {op.lrn}
                        </div>
                        {op.mrn && (
                          <div className="text-[11px] font-mono text-emerald-400">
                            MRN: {op.mrn}
                          </div>
                        )}
                      </td>
                      <td className="p-3">
                        <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-indigo-500/20 text-indigo-300 border border-indigo-500/30">
                          {op.declarationType}
                        </span>
                      </td>
                      <td className="p-3">
                        <div className="flex items-center gap-1 font-mono text-slate-300">
                          <span>{op.customsOfficeOfDeparture}</span>
                          <ArrowRight className="w-3 h-3 text-slate-500" />
                          <span>{op.customsOfficeOfDestination}</span>
                        </div>
                      </td>
                      <td className="p-3">
                        <span
                          className={`px-2 py-0.5 rounded text-[10px] font-semibold border ${
                            op.transitStatus === "DISCHARGED_COMPLETED"
                              ? "bg-emerald-500/10 text-emerald-300 border-emerald-500/30"
                              : op.transitStatus === "RELEASED_FOR_TRANSIT"
                                ? "bg-amber-500/10 text-amber-300 border-amber-500/30"
                                : "bg-slate-700/30 text-slate-300 border-slate-700"
                          }`}
                        >
                          {op.transitStatus === "RELEASED_FOR_TRANSIT"
                            ? "RELEASED (CC029C)"
                            : op.transitStatus === "DISCHARGED_COMPLETED"
                              ? "DISCHARGED (CC025A)"
                              : op.transitStatus}
                        </span>
                      </td>
                      <td className="p-3 text-right font-mono font-medium text-slate-200">
                        €
                        {op.guaranteeAmountEur.toLocaleString("es-ES", {
                          minimumFractionDigits: 2,
                        })}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>

        {/* Right: Operational Detail Cockpit */}
        <div className="w-full lg:w-96 bg-slate-900/80 p-5 flex flex-col gap-4 overflow-y-auto">
          {selectedOp ? (
            <>
              <div className="border-b border-slate-800 pb-3 flex items-center justify-between">
                <div>
                  <h3 className="text-sm font-bold text-white flex items-center gap-2">
                    <FileCode className="w-4 h-4 text-blue-400" />
                    Expediente {selectedOp.lrn}
                  </h3>
                  <div className="text-xs text-slate-400">
                    Régimen {selectedOp.declarationType}
                  </div>
                </div>
                <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-blue-500/20 text-blue-300 border border-blue-500/30">
                  {selectedOp.declarationType}
                </span>
              </div>

              {/* MRN Card */}
              <div className="p-3 rounded-lg bg-slate-950 border border-slate-800">
                <div className="text-[11px] text-slate-400">
                  Movement Reference Number (MRN)
                </div>
                <div className="flex items-center justify-between mt-1">
                  <span className="font-mono text-sm text-emerald-400 font-bold">
                    {selectedOp.mrn || "Pendiente de asignación aduanera"}
                  </span>
                  {selectedOp.mrn && (
                    <button
                      onClick={() => handleCopy(selectedOp.mrn!, "mrn")}
                      className="text-slate-400 hover:text-white"
                      title="Copiar MRN"
                    >
                      {copiedField === "mrn" ? (
                        <Check className="w-4 h-4 text-emerald-400" />
                      ) : (
                        <Copy className="w-4 h-4" />
                      )}
                    </button>
                  )}
                </div>
              </div>

              {/* Data Grid */}
              <div className="grid grid-cols-2 gap-2 text-xs">
                <div className="p-2.5 rounded bg-slate-950 border border-slate-800/80">
                  <div className="text-slate-400 text-[10px]">
                    Aduana Salida
                  </div>
                  <div className="font-mono text-slate-200 mt-0.5">
                    {selectedOp.customsOfficeOfDeparture}
                  </div>
                </div>
                <div className="p-2.5 rounded bg-slate-950 border border-slate-800/80">
                  <div className="text-slate-400 text-[10px]">
                    Aduana Destino
                  </div>
                  <div className="font-mono text-slate-200 mt-0.5">
                    {selectedOp.customsOfficeOfDestination}
                  </div>
                </div>
                <div className="p-2.5 rounded bg-slate-950 border border-slate-800/80">
                  <div className="text-slate-400 text-[10px]">Contenedor</div>
                  <div className="font-mono text-slate-200 mt-0.5">
                    {selectedOp.containerNumber || "N/A"}
                  </div>
                </div>
                <div className="p-2.5 rounded bg-slate-950 border border-slate-800/80">
                  <div className="text-slate-400 text-[10px]">Precinto</div>
                  <div className="font-mono text-slate-200 mt-0.5">
                    {selectedOp.sealNumber || "N/A"}
                  </div>
                </div>
              </div>

              {/* Holder & Guarantee */}
              <div className="p-3 rounded-lg bg-slate-950 border border-slate-800 text-xs">
                <div className="text-slate-400 text-[10px]">
                  Titular del Régimen (EORI)
                </div>
                <div className="font-medium text-white mt-0.5">
                  {selectedOp.holderOfTransitName}
                </div>
                <div className="font-mono text-slate-400 text-[11px]">
                  {selectedOp.holderOfTransitEori}
                </div>
                <div className="mt-2 pt-2 border-t border-slate-800/80 flex items-center justify-between">
                  <span className="text-slate-400">Aval Garantizado:</span>
                  <span className="font-mono font-bold text-indigo-300">
                    €
                    {selectedOp.guaranteeAmountEur.toLocaleString("es-ES", {
                      minimumFractionDigits: 2,
                    })}
                  </span>
                </div>
              </div>

              {/* Action Buttons */}
              <div className="mt-auto flex flex-col gap-2 pt-3 border-t border-slate-800">
                {selectedOp.transitStatus === "DRAFT" && (
                  <button
                    onClick={() => handleSubmitDeparture(selectedOp.id)}
                    disabled={isSubmitting}
                    className="w-full flex items-center justify-center gap-2 py-2.5 px-3 rounded-lg bg-blue-600 hover:bg-blue-500 text-white font-medium text-xs transition-colors"
                  >
                    <Send className="w-4 h-4" />
                    Declarar Salida NCTS (CC015C)
                  </button>
                )}

                {selectedOp.transitStatus === "RELEASED_FOR_TRANSIT" && (
                  <button
                    onClick={() => handleNotifyArrival(selectedOp.id)}
                    disabled={isSubmitting}
                    className="w-full flex items-center justify-center gap-2 py-2.5 px-3 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-medium text-xs transition-colors"
                  >
                    <CheckCircle2 className="w-4 h-4" />
                    Notificar Llegada y Descargar (CC007A)
                  </button>
                )}

                {selectedOp.transitStatus === "DISCHARGED_COMPLETED" && (
                  <div className="p-3 rounded-lg bg-emerald-500/10 border border-emerald-500/30 text-emerald-300 text-xs flex items-center gap-2">
                    <CheckCircle2 className="w-4 h-4 shrink-0" />
                    <span>
                      Tránsito ultimado oficialmente. Aval restituido en el
                      libro mayor.
                    </span>
                  </div>
                )}
              </div>
            </>
          ) : (
            <div className="flex-1 flex flex-col items-center justify-center text-slate-500 text-xs text-center p-6">
              <Box className="w-8 h-8 mb-2 opacity-40" />
              Seleccione una operación de tránsito para inspeccionar su
              trazabilidad o despachar mensajes NCTS.
            </div>
          )}
        </div>
      </div>

      {/* 3. MODAL: CREATE TRANSIT OPERATION */}
      {showCreateModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
          <div className="bg-slate-900 border border-slate-800 rounded-xl w-full max-w-lg p-5 flex flex-col gap-4 text-xs shadow-2xl">
            <div className="border-b border-slate-800 pb-3 flex items-center justify-between">
              <h3 className="text-sm font-bold text-white flex items-center gap-2">
                <Plus className="w-4 h-4 text-blue-400" />
                Nueva Declaración de Tránsito NCTS Phase 5
              </h3>
              <button
                onClick={() => setShowCreateModal(false)}
                className="text-slate-400 hover:text-white"
              >
                ✕
              </button>
            </div>

            <form
              onSubmit={handleCreateOperation}
              className="flex flex-col gap-3"
            >
              <div>
                <label className="text-slate-400 font-medium">
                  Expediente / Envío (Shipment)
                </label>
                {shipments.length > 0 ? (
                  <select
                    value={formData.shipmentId}
                    onChange={(e) =>
                      setFormData({ ...formData, shipmentId: e.target.value })
                    }
                    className="w-full mt-1 bg-slate-950 border border-slate-800 rounded-lg p-2 text-white font-mono"
                  >
                    {shipments.map((s) => (
                      <option key={s.id} value={s.id}>
                        {formatShipmentOptionLabel(s)}
                      </option>
                    ))}
                  </select>
                ) : (
                  <input
                    type="text"
                    value={formData.shipmentId}
                    onChange={(e) =>
                      setFormData({ ...formData, shipmentId: e.target.value })
                    }
                    placeholder="Shipment ID"
                    className="w-full mt-1 bg-slate-950 border border-slate-800 rounded-lg p-2 text-white font-mono"
                    required
                  />
                )}
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-slate-400 font-medium">Régimen</label>
                  <select
                    value={formData.declarationType}
                    onChange={(e) =>
                      setFormData({
                        ...formData,
                        declarationType: e.target.value as
                          "T1" | "T2" | "T2F" | "TIR",
                      })
                    }
                    className="w-full mt-1 bg-slate-950 border border-slate-800 rounded-lg p-2 text-white"
                  >
                    <option value="T1">T1 - No comunitario</option>
                    <option value="T2">T2 - Comunitario</option>
                  </select>
                </div>
                <div>
                  <label className="text-slate-400 font-medium">
                    Importe Aval (€)
                  </label>
                  <input
                    type="number"
                    value={formData.guaranteeAmountEur}
                    onChange={(e) =>
                      setFormData({
                        ...formData,
                        guaranteeAmountEur: parseFloat(e.target.value) || 0,
                      })
                    }
                    className="w-full mt-1 bg-slate-950 border border-slate-800 rounded-lg p-2 text-white font-mono"
                    required
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-slate-400 font-medium">
                    Aduana Salida
                  </label>
                  <input
                    type="text"
                    value={formData.customsOfficeOfDeparture}
                    onChange={(e) =>
                      setFormData({
                        ...formData,
                        customsOfficeOfDeparture: e.target.value,
                      })
                    }
                    className="w-full mt-1 bg-slate-950 border border-slate-800 rounded-lg p-2 text-white font-mono"
                    required
                  />
                </div>
                <div>
                  <label className="text-slate-400 font-medium">
                    Aduana Destino
                  </label>
                  <input
                    type="text"
                    value={formData.customsOfficeOfDestination}
                    onChange={(e) =>
                      setFormData({
                        ...formData,
                        customsOfficeOfDestination: e.target.value,
                      })
                    }
                    className="w-full mt-1 bg-slate-950 border border-slate-800 rounded-lg p-2 text-white font-mono"
                    required
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-slate-400 font-medium">
                    Contenedor ISO
                  </label>
                  <input
                    type="text"
                    value={formData.containerNumber}
                    onChange={(e) =>
                      setFormData({
                        ...formData,
                        containerNumber: e.target.value,
                      })
                    }
                    className="w-full mt-1 bg-slate-950 border border-slate-800 rounded-lg p-2 text-white font-mono"
                  />
                </div>
                <div>
                  <label className="text-slate-400 font-medium">Precinto</label>
                  <input
                    type="text"
                    value={formData.sealNumber}
                    onChange={(e) =>
                      setFormData({ ...formData, sealNumber: e.target.value })
                    }
                    className="w-full mt-1 bg-slate-950 border border-slate-800 rounded-lg p-2 text-white font-mono"
                  />
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-800">
                <button
                  type="button"
                  onClick={() => setShowCreateModal(false)}
                  className="px-3 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 font-medium"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white font-semibold flex items-center gap-1.5"
                >
                  <Check className="w-4 h-4" />
                  Crear Borrador T1/T2
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
