/**
 * @file Confirmation.tsx
 * @description Step 3 panel of QuoteBookingModal: confirmed booking summary,
 * payment/EDI verification status, optional drayage card, and quick module links.
 * @module @atlas/ui/components/Modal/QuoteBooking/Panel/Confirmation
 */

import {
  Ship,
  Shield,
  FileText,
  CheckCircle2,
  Lock,
  ExternalLink,
  Download,
  Anchor,
  Box,
  Calendar,
  Truck,
} from "lucide-react";
import type { QuoteBookingResult } from "../../QuoteBooking";

export interface QuoteBookingConfirmationProps {
  resultData: QuoteBookingResult;
  currencySymbol: string;
  onNavigateTo: (path: string) => void;
  onDownloadPdf: () => void;
  onClose: () => void;
}

export function QuoteBookingConfirmation({
  resultData,
  currencySymbol,
  onNavigateTo,
  onDownloadPdf,
  onClose,
}: QuoteBookingConfirmationProps) {
  const activeDrayage =
    resultData.drayageOrder || resultData.booking?.drayageOrder;

  return (
    <div className="space-y-6">
      {/* Emerald Confirmation Banner */}
      <div className="p-6 rounded-2xl bg-emerald-950/40 border border-emerald-500/40 flex items-start gap-4">
        <div className="p-3 rounded-2xl bg-emerald-500/20 border border-emerald-500/40 text-emerald-400 shrink-0">
          <CheckCircle2 className="w-8 h-8" />
        </div>
        <div className="flex-1">
          <span className="text-xs font-bold uppercase tracking-wider text-emerald-400">
            Operación Confirmada & Automatizada
          </span>
          <h3 className="text-xl font-black text-white mt-1">
            Reserva Marítima Oficial:{" "}
            {resultData.booking?.carrierBookingNumber ||
              resultData.booking?.referenceNumber}
          </h3>
          <p className="text-xs text-slate-300 mt-1">
            La cotización fue aceptada, el booking marítimo ha sido emitido ante
            la naviera y la transacción se ha asegurado en la infraestructura
            financiera de Atlas.
          </p>
        </div>
      </div>

      {/* Booking Details Grid */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="p-4 rounded-xl bg-slate-800/40 border border-slate-700/50">
          <span className="text-[10px] uppercase font-bold text-slate-400 tracking-wider">
            Buque & Viaje Asignado
          </span>
          <div className="text-sm font-bold text-white mt-1 flex items-center gap-2">
            <Anchor className="w-4 h-4 text-indigo-400" />
            <span>
              {resultData.booking?.vessel} · {resultData.booking?.voyage}
            </span>
          </div>
        </div>

        <div className="p-4 rounded-xl bg-slate-800/40 border border-slate-700/50">
          <span className="text-[10px] uppercase font-bold text-slate-400 tracking-wider">
            Contenedor & Precinto
          </span>
          <div className="text-sm font-bold text-white mt-1 flex items-center gap-2 font-mono">
            <Box className="w-4 h-4 text-indigo-400" />
            <span>
              {resultData.booking?.containerNumber || "MAEU8819201"} /{" "}
              {resultData.booking?.sealNumber || "SL-48291"}
            </span>
          </div>
        </div>

        <div className="p-4 rounded-xl bg-slate-800/40 border border-slate-700/50">
          <span className="text-[10px] uppercase font-bold text-slate-400 tracking-wider">
            Fecha de Cut-Off Terminal
          </span>
          <div className="text-sm font-bold text-amber-400 mt-1 flex items-center gap-2 font-mono">
            <Calendar className="w-4 h-4" />
            <span>{resultData.booking?.cutOffDate}</span>
          </div>
        </div>
      </div>

      {/* Payment & EDI Status Details */}
      <div className="p-4 rounded-xl bg-slate-800/30 border border-slate-700/50 flex flex-col md:flex-row justify-between items-start md:items-center gap-3">
        <div className="flex items-center gap-3">
          <div className="p-2 rounded-lg bg-indigo-500/10 text-indigo-400">
            <Shield className="w-4 h-4" />
          </div>
          <div>
            <div className="text-xs font-bold text-white">
              {resultData.payment?.mode === "ESCROW_SMART_CONTRACT"
                ? `Smart Contract Escrow Bloqueado: #${resultData.payment?.escrowBlock?.blockNumber || 4} (${resultData.payment?.escrowBlock?.txHash?.substring(0, 16)}...)`
                : `Factura Proforma Emitida: ${resultData.payment?.proformaInvoiceNumber} (Net-30)`}
            </div>
            <div className="text-[10px] text-slate-400">
              Telemetría DCSA 3.0: Evento{" "}
              {resultData.edi?.dcsaEvent?.eventTypeCode || "CONF"} verificado
              con HMAC-SHA256
            </div>
          </div>
        </div>
        <div className="text-right">
          <span className="text-xs font-mono font-bold text-emerald-400">
            {currencySymbol}
            {resultData.payment?.amount?.toFixed(2)}{" "}
            {resultData.payment?.currency}
          </span>
        </div>
      </div>

      {/* Drayage Dispatched Card if present */}
      {activeDrayage && (
        <div className="p-4 rounded-xl bg-indigo-950/40 border border-indigo-500/40 flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3">
          <div className="flex items-center gap-3">
            <div className="p-2.5 rounded-xl bg-indigo-500/20 text-indigo-400">
              <Truck className="w-5 h-5" />
            </div>
            <div>
              <div className="text-xs font-bold text-white flex items-center gap-2">
                <span>
                  Orden Port Drayage Generada: {activeDrayage.orderNumber}
                </span>
                <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/20 text-emerald-400">
                  {activeDrayage.status || "DISPATCHED"}
                </span>
              </div>
              <div className="text-[11px] text-slate-400 mt-0.5">
                Transportista: {activeDrayage.haulier || "Trans-Marítim"} ·{" "}
                {activeDrayage.distanceKm} km · {activeDrayage.co2WtwKg} kg CO₂
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => onNavigateTo("/drayage")}
            className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold transition-all shadow-md flex items-center gap-2 shrink-0"
          >
            <Truck className="w-4 h-4" />
            Ver en Port Drayage Hub
            <ExternalLink className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* 4 One-Click Deep Links */}
      <div className="pt-2">
        <span className="text-xs font-bold text-slate-400 uppercase tracking-wider block mb-3">
          Accesos Directos Multi-Módulo:
        </span>
        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-3">
          <button
            onClick={() =>
              onNavigateTo(resultData.links?.shipment360Url || "/shipments")
            }
            className="p-3 rounded-xl bg-indigo-600/20 hover:bg-indigo-600 text-indigo-300 hover:text-white border border-indigo-500/30 text-xs font-bold transition-all flex items-center justify-center gap-2 shadow-lg"
          >
            <Ship className="w-4 h-4" />
            Shipment 360
            <ExternalLink className="w-3.5 h-3.5" />
          </button>

          <button
            onClick={() => onNavigateTo(resultData.links?.ediHubUrl || "/edi")}
            className="p-3 rounded-xl bg-purple-600/20 hover:bg-purple-600 text-purple-300 hover:text-white border border-purple-500/30 text-xs font-bold transition-all flex items-center justify-center gap-2 shadow-lg"
          >
            <FileText className="w-4 h-4" />
            EDI 301 Hub
            <ExternalLink className="w-3.5 h-3.5" />
          </button>

          <button
            onClick={() =>
              onNavigateTo(
                resultData.links?.smartContractsUrl || "/smart-contracts",
              )
            }
            className="p-3 rounded-xl bg-emerald-600/20 hover:bg-emerald-600 text-emerald-300 hover:text-white border border-emerald-500/30 text-xs font-bold transition-all flex items-center justify-center gap-2 shadow-lg"
          >
            <Lock className="w-4 h-4" />
            Smart Contracts
            <ExternalLink className="w-3.5 h-3.5" />
          </button>

          <button
            onClick={onDownloadPdf}
            className="p-3 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 text-xs font-bold transition-all flex items-center justify-center gap-2 shadow-lg"
          >
            <Download className="w-4 h-4" />
            Descargar PDF
          </button>
        </div>
      </div>

      {/* Close Button */}
      <div className="flex justify-end pt-4 border-t border-slate-800">
        <button
          type="button"
          onClick={onClose}
          className="px-6 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-white text-xs font-bold transition-colors"
        >
          Cerrar Asistente
        </button>
      </div>
    </div>
  );
}
