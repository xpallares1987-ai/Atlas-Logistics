/**
 * @file ConvertToEcmrDialog.tsx
 * @description Modal dialog for Intermodal Rail-to-Road handoff, converting a CIM Rail Consignment into an e-CMR / Carta de Porte road drayage order.
 * @module @atlas/frontend/components/RailFreight/Modal
 * @see {@link docs/adr/0020-modular-file-size-guardrails.md}
 */

import React, { useState } from "react";
import {
  Truck,
  TrainTrack,
  ArrowRight,
  ShieldCheck,
  AlertTriangle,
  X,
  MapPin,
  CheckCircle2,
} from "lucide-react";
import type {
  RailConsignment,
  RailTerminalSlot,
} from "../../../types/rail-freight.types";

export interface HandoffSuccessResult {
  message: string;
  roadConsignment: {
    id: string;
    consignmentNumber: string;
    status: string;
    adrPointsTotal?: number;
    adrExempt?: boolean;
    qrVerificationUrl?: string;
  };
  terminalSlot?: {
    id?: string;
    slotReference?: string;
    status?: string;
    tractorPlate?: string;
  };
  terminalSlotStatus?: string;
  slotId?: string;
}

export interface ConvertToEcmrDialogProps {
  isOpen: boolean;
  onClose: () => void;
  consignment: RailConsignment | null;
  terminalSlots?: RailTerminalSlot[];
  onSuccess?: (result: unknown) => void;
}

export const ConvertToEcmrDialog: React.FC<ConvertToEcmrDialogProps> = ({
  isOpen,
  onClose,
  consignment,
  terminalSlots = [],
  onSuccess,
}) => {
  const [carrierName, setCarrierName] = useState(
    "Trans-Intermodal Express S.L.",
  );
  const [carrierVat, setCarrierVat] = useState("ESB99887766");
  const [tractorPlate, setTractorPlate] = useState("4589-MKB");
  const [trailerPlate, setTrailerPlate] = useState("R-1245-BCD");
  const [driverName, setDriverName] = useState("Carlos Ruiz Morales");
  const [driverLicense, setDriverLicense] = useState("B2-99881122");
  const [driverPhone, setDriverPhone] = useState("+34 611 223 344");
  const [destinationCity, setDestinationCity] = useState("Barcelona");
  const [destinationAddress, setDestinationAddress] = useState(
    "Pol. Ind. Zona Franca, Sector B, C/ 3, Nave 12",
  );
  const [totalDistanceKm, setTotalDistanceKm] = useState(45);
  const [selectedSlotId, setSelectedSlotId] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successResult, setSuccessResult] =
    useState<HandoffSuccessResult | null>(null);

  if (!isOpen || !consignment) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSubmitting(true);
    setErrorMessage(null);

    try {
      const response = await fetch(
        `/api/rail/consignments/${consignment.id}/convert-to-ecmr`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            consignmentType: "NATIONAL_CARTA_PORTE",
            carrierName,
            carrierVat,
            tractorPlate,
            trailerPlate,
            driverName,
            driverLicense,
            driverPhone,
            destinationCity,
            destinationAddress,
            totalDistanceKm,
            terminalSlotId: selectedSlotId || undefined,
          }),
        },
      );

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}));
        throw new Error(
          errorData.message ||
            errorData.error ||
            "Error al convertir el envío ferroviario a e-CMR",
        );
      }

      const data = await response.json();
      setSuccessResult(data);
      if (onSuccess) {
        onSuccess(data);
      }
    } catch (err: unknown) {
      setErrorMessage(
        err instanceof Error ? err.message : "Error desconocido en el handoff",
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm animate-fade-in">
      <div className="bg-slate-900 border border-slate-700/80 rounded-2xl w-full max-w-2xl overflow-hidden shadow-2xl text-slate-100 flex flex-col max-h-[92vh]">
        {/* Header */}
        <div className="px-6 py-4 bg-gradient-to-r from-blue-900/40 via-indigo-900/30 to-slate-900 border-b border-slate-700/60 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="p-2.5 rounded-xl bg-blue-500/20 text-blue-400 border border-blue-500/30">
              <ArrowRight size={20} className="text-blue-400" />
            </div>
            <div>
              <h3 className="text-base font-bold text-white flex items-center gap-2">
                Handoff Intermodal: Ferrocarril (CIM){" "}
                <ArrowRight size={14} className="text-slate-400" /> Carretera
                (e-CMR)
              </h3>
              <p className="text-xs text-slate-400">
                Envío CIM:{" "}
                <span className="text-blue-300 font-mono font-medium">
                  {consignment.cimNumber}
                </span>
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-white rounded-lg hover:bg-slate-800 transition-colors"
          >
            <X size={18} />
          </button>
        </div>

        {/* Content */}
        <div className="p-6 overflow-y-auto space-y-5 text-xs">
          {successResult ? (
            <div className="space-y-4 py-4 text-center">
              <div className="inline-flex p-3 rounded-full bg-emerald-500/20 text-emerald-400 border border-emerald-500/30 mb-2">
                <CheckCircle2 size={36} />
              </div>
              <h4 className="text-base font-bold text-white">
                ¡Orden de Transporte Terrestre Generada con Éxito!
              </h4>
              <p className="text-slate-300 max-w-md mx-auto">
                Se ha emitido la Carta de Porte / e-CMR con identificador:{" "}
                <span className="text-emerald-400 font-mono font-bold">
                  {successResult.roadConsignment?.consignmentNumber}
                </span>
                . Las partes comerciales y datos ADR se han sincronizado.
              </p>

              {successResult.terminalSlot && (
                <div className="p-3 bg-white/5 rounded-xl border border-white/10 text-left max-w-md mx-auto text-[11px] text-slate-300">
                  <span className="font-semibold text-blue-300 block mb-1">
                    Slot de Terminal Actualizado:
                  </span>
                  <div>
                    Slot Ref: {successResult.terminalSlot.slotReference}
                  </div>
                  <div>
                    Estado:{" "}
                    <span className="text-emerald-400 font-bold">GATE_IN</span>
                  </div>
                  <div>Tractora: {successResult.terminalSlot.tractorPlate}</div>
                </div>
              )}

              <div className="pt-4 flex justify-center gap-3">
                <button
                  onClick={onClose}
                  className="px-5 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-white font-bold transition-colors"
                >
                  Cerrar
                </button>
              </div>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-4">
              {errorMessage && (
                <div className="p-3 rounded-xl bg-red-500/10 border border-red-500/30 text-red-300 flex items-center gap-2">
                  <AlertTriangle size={16} className="shrink-0 text-red-400" />
                  <span>{errorMessage}</span>
                </div>
              )}

              {/* Heredado de CIM */}
              <div className="p-3.5 bg-slate-800/60 rounded-xl border border-slate-700/60 space-y-2">
                <span className="font-bold text-slate-200 block text-[11px] flex items-center gap-1.5">
                  <TrainTrack size={14} className="text-indigo-400" /> Datos
                  Heredados del Envío Ferroviario
                </span>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-slate-300">
                  <div>
                    <span className="text-slate-500 block text-[10px]">
                      CIM Number
                    </span>
                    <span className="font-mono font-medium text-slate-200">
                      {consignment.cimNumber}
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-500 block text-[10px]">
                      Mercancía (NHM)
                    </span>
                    <span className="font-medium text-slate-200">
                      {consignment.nhmCommodityCode} -{" "}
                      {consignment.declaredGoodsDescription}
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-500 block text-[10px]">
                      Masa Bruta Total
                    </span>
                    <span className="font-medium text-slate-200">
                      {consignment.totalGrossMassTonnes} t (~
                      {Math.round(consignment.totalGrossMassTonnes * 1000)} kg)
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-500 block text-[10px]">
                      Remitente (Expedidor)
                    </span>
                    <span className="font-medium text-slate-200">
                      {consignment.senderName}
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-500 block text-[10px]">
                      Destinatario
                    </span>
                    <span className="font-medium text-slate-200">
                      {consignment.consigneeName}
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-500 block text-[10px]">
                      Clase RID Peligrosa
                    </span>
                    <span className="font-medium text-amber-300">
                      {consignment.ridHazardousClass || "No peligrosa"}
                    </span>
                  </div>
                </div>
              </div>

              {/* Terminal Slot Selector */}
              {terminalSlots.length > 0 && (
                <div className="space-y-1">
                  <label className="text-slate-300 font-medium block">
                    Vincular Cita / Slot en Terminal Intermodal (Opcional)
                  </label>
                  <select
                    value={selectedSlotId}
                    onChange={(e) => setSelectedSlotId(e.target.value)}
                    className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-slate-200 focus:outline-none focus:border-blue-500"
                  >
                    <option value="">
                      -- Sin slot asignado (Crear solo orden de carretera) --
                    </option>
                    {terminalSlots.map((slot) => (
                      <option key={slot.id} value={slot.id}>
                        {slot.slotReference} | Cont: {slot.containerIsoCode} |
                        Estado: {slot.status} ({slot.slotTime})
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {/* Haulier & Driver */}
              <div className="space-y-3 pt-1">
                <span className="font-bold text-slate-200 block text-[11px] flex items-center gap-1.5">
                  <Truck size={14} className="text-blue-400" /> Transportista de
                  Drayage & Vehículo
                </span>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="text-slate-400 block mb-1">
                      Empresa Transportista (Haulier)
                    </label>
                    <input
                      type="text"
                      required
                      value={carrierName}
                      onChange={(e) => setCarrierName(e.target.value)}
                      className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-slate-200 focus:outline-none focus:border-blue-500"
                    />
                  </div>
                  <div>
                    <label className="text-slate-400 block mb-1">
                      NIF / CIF Transportista
                    </label>
                    <input
                      type="text"
                      required
                      value={carrierVat}
                      onChange={(e) => setCarrierVat(e.target.value)}
                      className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-slate-200 focus:outline-none focus:border-blue-500"
                    />
                  </div>
                  <div>
                    <label className="text-slate-400 block mb-1">
                      Matrícula Tractora
                    </label>
                    <input
                      type="text"
                      required
                      value={tractorPlate}
                      onChange={(e) => setTractorPlate(e.target.value)}
                      className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-slate-200 focus:outline-none focus:border-blue-500"
                    />
                  </div>
                  <div>
                    <label className="text-slate-400 block mb-1">
                      Matrícula Semirremolque
                    </label>
                    <input
                      type="text"
                      required
                      value={trailerPlate}
                      onChange={(e) => setTrailerPlate(e.target.value)}
                      className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-slate-200 focus:outline-none focus:border-blue-500"
                    />
                  </div>
                  <div>
                    <label className="text-slate-400 block mb-1">
                      Nombre Conductor
                    </label>
                    <input
                      type="text"
                      required
                      value={driverName}
                      onChange={(e) => setDriverName(e.target.value)}
                      className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-slate-200 focus:outline-none focus:border-blue-500"
                    />
                  </div>
                  <div>
                    <label className="text-slate-400 block mb-1">
                      DNI / Permiso Conductor
                    </label>
                    <input
                      type="text"
                      required
                      value={driverLicense}
                      onChange={(e) => setDriverLicense(e.target.value)}
                      className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-slate-200 focus:outline-none focus:border-blue-500"
                    />
                  </div>
                  <div>
                    <label className="text-slate-400 block mb-1">
                      Teléfono Conductor
                    </label>
                    <input
                      type="text"
                      value={driverPhone}
                      onChange={(e) => setDriverPhone(e.target.value)}
                      className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-slate-200 focus:outline-none focus:border-blue-500"
                    />
                  </div>
                  <div>
                    <label className="text-slate-400 block mb-1">
                      Distancia Carretera (km)
                    </label>
                    <input
                      type="number"
                      required
                      min={1}
                      value={totalDistanceKm}
                      onChange={(e) =>
                        setTotalDistanceKm(Number(e.target.value))
                      }
                      className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-slate-200 focus:outline-none focus:border-blue-500"
                    />
                  </div>
                </div>
              </div>

              {/* Destination & Route */}
              <div className="space-y-3 pt-1">
                <span className="font-bold text-slate-200 block text-[11px] flex items-center gap-1.5">
                  <MapPin size={14} className="text-emerald-400" /> Entrega de
                  Última Milla
                </span>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="text-slate-400 block mb-1">
                      Ciudad Destino
                    </label>
                    <input
                      type="text"
                      required
                      value={destinationCity}
                      onChange={(e) => setDestinationCity(e.target.value)}
                      className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-slate-200 focus:outline-none focus:border-blue-500"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="text-slate-400 block mb-1">
                      Dirección de Entrega
                    </label>
                    <input
                      type="text"
                      required
                      value={destinationAddress}
                      onChange={(e) => setDestinationAddress(e.target.value)}
                      className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-slate-200 focus:outline-none focus:border-blue-500"
                    />
                  </div>
                </div>
              </div>

              {/* Actions */}
              <div className="pt-3 border-t border-slate-800 flex items-center justify-end gap-3">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 font-bold transition-colors"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="px-5 py-2 rounded-xl bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-500 hover:to-indigo-500 text-white font-bold transition-all shadow-md flex items-center gap-2 disabled:opacity-50"
                >
                  {isSubmitting ? (
                    <span>Convirtiendo...</span>
                  ) : (
                    <>
                      <ShieldCheck size={16} />
                      <span>Generar Carta de Porte / e-CMR</span>
                    </>
                  )}
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
};
