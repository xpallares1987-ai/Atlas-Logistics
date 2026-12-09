/**
 * @file Details.tsx
 * @description Step 1 panel of QuoteBookingModal: route/carrier summary,
 * optional port drayage preview, and operational shipper/cargo form inputs.
 * @module @atlas/ui/components/Modal/QuoteBooking/Panel/Details
 */

import React from "react";
import {
  Ship,
  ArrowRight,
  Box,
  Calendar,
  Building2,
  Scale,
  Truck,
} from "lucide-react";
import type { QuoteBookingModalProps } from "../../QuoteBooking";

export interface QuoteBookingDetailsProps {
  quote: QuoteBookingModalProps["quote"];
  currencySymbol: string;
  shipperName: string;
  setShipperName: (val: string) => void;
  consigneeName: string;
  setConsigneeName: (val: string) => void;
  commodityDescription: string;
  setCommodityDescription: (val: string) => void;
  grossWeightKg: string;
  setGrossWeightKg: (val: string) => void;
  specialInstructions: string;
  setSpecialInstructions: (val: string) => void;
  onSubmitNext: (e: React.FormEvent) => void;
  onClose: () => void;
}

export function QuoteBookingDetails({
  quote,
  currencySymbol,
  shipperName,
  setShipperName,
  consigneeName,
  setConsigneeName,
  commodityDescription,
  setCommodityDescription,
  grossWeightKg,
  setGrossWeightKg,
  specialInstructions,
  setSpecialInstructions,
  onSubmitNext,
  onClose,
}: QuoteBookingDetailsProps) {
  return (
    <form onSubmit={onSubmitNext} className="space-y-6">
      {/* Route & Carrier Summary Card */}
      <div className="p-5 rounded-2xl bg-slate-800/40 border border-slate-700/50 grid grid-cols-1 md:grid-cols-4 gap-4">
        <div>
          <span className="text-[10px] uppercase font-bold tracking-wider text-slate-400">
            Ruta Marítima
          </span>
          <div className="text-sm font-bold text-white mt-1 flex items-center gap-2">
            <span>{quote.origin}</span>
            <ArrowRight className="w-3.5 h-3.5 text-indigo-400" />
            <span>{quote.destination}</span>
          </div>
        </div>
        <div>
          <span className="text-[10px] uppercase font-bold tracking-wider text-slate-400">
            Naviera & Equipo
          </span>
          <div className="text-sm font-bold text-white mt-1 flex items-center gap-2">
            <Ship className="w-3.5 h-3.5 text-indigo-400" />
            <span>
              {quote.carrier} · {quote.equipment}
            </span>
          </div>
        </div>
        <div>
          <span className="text-[10px] uppercase font-bold tracking-wider text-slate-400">
            Tránsito Estimado
          </span>
          <div className="text-sm font-bold text-white mt-1 flex items-center gap-2">
            <Calendar className="w-3.5 h-3.5 text-indigo-400" />
            <span>{quote.transitDays || 28} días</span>
          </div>
        </div>
        <div>
          <span className="text-[10px] uppercase font-bold tracking-wider text-slate-400">
            Tarifa Acordada
          </span>
          <div className="text-base font-black text-emerald-400 font-mono mt-1">
            {currencySymbol}
            {quote.sellRateTotal.toLocaleString(undefined, {
              minimumFractionDigits: 2,
              maximumFractionDigits: 2,
            })}
          </div>
        </div>
      </div>

      {/* Port Drayage Leg Overview if included */}
      {quote.drayageQuote && (
        <div className="p-4 rounded-xl bg-indigo-950/40 border border-indigo-500/30 flex items-center justify-between text-xs">
          <div className="flex items-center gap-3">
            <div className="p-2 rounded-lg bg-indigo-500/20 text-indigo-400">
              <Truck className="w-4 h-4" />
            </div>
            <div>
              <div className="font-bold text-white flex items-center gap-2">
                <span>Acarreo Portuario (Port-to-Door / Última Milla)</span>
                <span className="text-[10px] px-1.5 py-0.5 rounded bg-indigo-500/20 text-indigo-300 font-mono">
                  ISO 14083 / GLEC v3.0
                </span>
              </div>
              <div className="text-[11px] text-slate-400 mt-0.5">
                {quote.destination} ➔ Destino Interior · Distancia:{" "}
                {quote.drayageQuote.distanceKm} km · Emisiones:{" "}
                {quote.drayageQuote.co2WtwKg ??
                  quote.drayageQuote.conventionalDieselKgCO2e}{" "}
                kg CO₂
              </div>
            </div>
          </div>
          <div className="text-right">
            <span className="text-xs font-mono font-bold text-indigo-400">
              +
              {quote.drayageQuote.totalGrossCost ??
                quote.drayageQuote.totalGross}{" "}
              EUR
            </span>
          </div>
        </div>
      )}

      {/* Form Fields */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div>
          <label
            htmlFor="shipperNameInput"
            className="block text-xs font-semibold text-slate-300 mb-1.5"
          >
            Cargador / Shipper
          </label>
          <div className="relative">
            <Building2 className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
            <input
              id="shipperNameInput"
              name="shipperName"
              type="text"
              required
              value={shipperName}
              onChange={(e) => setShipperName(e.target.value)}
              aria-label="Nombre del Cargador o Shipper"
              className="w-full pl-10 pr-3 py-2.5 bg-slate-800/80 border border-slate-700 rounded-xl text-sm text-white focus:outline-none focus:border-indigo-500"
            />
          </div>
        </div>

        <div>
          <label
            htmlFor="consigneeNameInput"
            className="block text-xs font-semibold text-slate-300 mb-1.5"
          >
            Consignatario / Consignee
          </label>
          <div className="relative">
            <Building2 className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
            <input
              id="consigneeNameInput"
              name="consigneeName"
              type="text"
              required
              value={consigneeName}
              onChange={(e) => setConsigneeName(e.target.value)}
              aria-label="Nombre del Consignatario o Consignee"
              className="w-full pl-10 pr-3 py-2.5 bg-slate-800/80 border border-slate-700 rounded-xl text-sm text-white focus:outline-none focus:border-indigo-500"
            />
          </div>
        </div>

        <div>
          <label
            htmlFor="commodityInput"
            className="block text-xs font-semibold text-slate-300 mb-1.5"
          >
            Descripción de Mercancía
          </label>
          <div className="relative">
            <Box className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
            <input
              id="commodityInput"
              name="commodityDescription"
              type="text"
              required
              value={commodityDescription}
              onChange={(e) => setCommodityDescription(e.target.value)}
              aria-label="Descripción de la mercancía"
              className="w-full pl-10 pr-3 py-2.5 bg-slate-800/80 border border-slate-700 rounded-xl text-sm text-white focus:outline-none focus:border-indigo-500"
            />
          </div>
        </div>

        <div>
          <label
            htmlFor="weightInput"
            className="block text-xs font-semibold text-slate-300 mb-1.5"
          >
            Peso Bruto Estimado (kg)
          </label>
          <div className="relative">
            <Scale className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
            <input
              id="weightInput"
              name="grossWeightKg"
              type="number"
              required
              min={100}
              max={32000}
              value={grossWeightKg}
              onChange={(e) => setGrossWeightKg(e.target.value)}
              aria-label="Peso bruto estimado en kilogramos"
              className="w-full pl-10 pr-3 py-2.5 bg-slate-800/80 border border-slate-700 rounded-xl text-sm text-white focus:outline-none focus:border-indigo-500"
            />
          </div>
        </div>

        <div className="md:col-span-2">
          <label
            htmlFor="instructionsInput"
            className="block text-xs font-semibold text-slate-300 mb-1.5"
          >
            Instrucciones Especiales de Embarque (Opcional)
          </label>
          <input
            id="instructionsInput"
            name="specialInstructions"
            type="text"
            value={specialInstructions}
            onChange={(e) => setSpecialInstructions(e.target.value)}
            aria-label="Instrucciones especiales de embarque"
            className="w-full px-4 py-2.5 bg-slate-800/80 border border-slate-700 rounded-xl text-sm text-white focus:outline-none focus:border-indigo-500"
          />
        </div>
      </div>

      <div className="flex justify-end gap-3 pt-4 border-t border-slate-800">
        <button
          type="button"
          onClick={onClose}
          className="px-5 py-2.5 rounded-xl border border-slate-700 text-slate-300 text-xs font-bold hover:bg-slate-800 transition-colors"
        >
          Cancelar
        </button>
        <button
          type="submit"
          className="px-6 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold transition-all shadow-lg shadow-indigo-600/30 flex items-center gap-2"
        >
          Continuar al Pago
          <ArrowRight className="w-4 h-4" />
        </button>
      </div>
    </form>
  );
}
