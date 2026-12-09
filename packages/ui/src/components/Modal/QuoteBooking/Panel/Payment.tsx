/**
 * @file Payment.tsx
 * @description Step 2 panel of QuoteBookingModal: Escrow Smart Contract vs
 * Net-30 commercial credit selection and booking confirmation trigger.
 * @module @atlas/ui/components/Modal/QuoteBooking/Panel/Payment
 */

import { Lock, FileText, Loader2, CheckCircle2 } from "lucide-react";

export interface QuoteBookingPaymentProps {
  paymentMode: "ESCROW_SMART_CONTRACT" | "NET_30_CREDIT";
  setPaymentMode: (mode: "ESCROW_SMART_CONTRACT" | "NET_30_CREDIT") => void;
  sellRateTotal: number;
  currencySymbol: string;
  isSubmitting: boolean;
  onBack: () => void;
  onConfirmAndBook: () => void;
}

export function QuoteBookingPayment({
  paymentMode,
  setPaymentMode,
  sellRateTotal,
  currencySymbol,
  isSubmitting,
  onBack,
  onConfirmAndBook,
}: QuoteBookingPaymentProps) {
  return (
    <div className="space-y-6">
      <div>
        <h3 className="text-base font-bold text-white">
          Selecciona la Modalidad de Pago y Custodia
        </h3>
        <p className="text-xs text-slate-400 mt-1">
          Atlas Logistics ERP conecta la tesorería corporativa con Smart
          Contracts en Ethereum/Hyperledger o crédito comercial diferido.
        </p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {/* Option A: Escrow Smart Contract */}
        <button
          type="button"
          onClick={() => setPaymentMode("ESCROW_SMART_CONTRACT")}
          className={`w-full text-left cursor-pointer p-5 rounded-2xl border-2 transition-all relative ${
            paymentMode === "ESCROW_SMART_CONTRACT"
              ? "border-emerald-500 bg-emerald-950/20 shadow-[0_0_20px_rgba(16,185,129,0.2)]"
              : "border-slate-800 bg-slate-850 hover:border-slate-700"
          }`}
        >
          <div className="flex items-center justify-between mb-3">
            <div className="p-2 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-400">
              <Lock className="w-5 h-5" />
            </div>
            {paymentMode === "ESCROW_SMART_CONTRACT" && (
              <span className="px-2.5 py-0.5 rounded-full bg-emerald-500 text-slate-950 text-[10px] font-black uppercase">
                Seleccionado
              </span>
            )}
          </div>
          <h4 className="text-sm font-black text-white flex items-center gap-2">
            Smart Contract Escrow
            <span className="text-[10px] px-1.5 py-0.2 bg-emerald-500/20 text-emerald-300 rounded font-mono">
              Seguridad Máxima
            </span>
          </h4>
          <p className="text-xs text-slate-400 mt-2 leading-relaxed">
            Bloqueo de fondos en custodia dentro del ledger inmutable con hash
            SHA-256. Liberación automatizada por oráculo DCSA al completarse los
            hitos de desembarque y despacho aduanero.
          </p>
          <div className="mt-4 pt-3 border-t border-slate-700/50 flex justify-between items-center text-xs">
            <span className="text-slate-400">Monto en Custodia:</span>
            <span className="font-mono font-bold text-emerald-400">
              {currencySymbol}
              {sellRateTotal.toFixed(2)}
            </span>
          </div>
        </button>

        {/* Option B: Net-30 Credit */}
        <button
          type="button"
          onClick={() => setPaymentMode("NET_30_CREDIT")}
          className={`w-full text-left cursor-pointer p-5 rounded-2xl border-2 transition-all relative ${
            paymentMode === "NET_30_CREDIT"
              ? "border-indigo-500 bg-indigo-950/20 shadow-[0_0_20px_rgba(99,102,241,0.2)]"
              : "border-slate-800 bg-slate-850 hover:border-slate-700"
          }`}
        >
          <div className="flex items-center justify-between mb-3">
            <div className="p-2 rounded-xl bg-indigo-500/10 border border-indigo-500/30 text-indigo-400">
              <FileText className="w-5 h-5" />
            </div>
            {paymentMode === "NET_30_CREDIT" && (
              <span className="px-2.5 py-0.5 rounded-full bg-indigo-500 text-white text-[10px] font-black uppercase">
                Seleccionado
              </span>
            )}
          </div>
          <h4 className="text-sm font-black text-white flex items-center gap-2">
            Crédito Comercial (Net-30)
            <span className="text-[10px] px-1.5 py-0.2 bg-indigo-500/20 text-indigo-300 rounded font-mono">
              Proforma
            </span>
          </h4>
          <p className="text-xs text-slate-400 mt-2 leading-relaxed">
            Emisión instantánea de factura proforma con condiciones de pago a 30
            días de la fecha de embarque (B/L On Board). Sin inmovilización
            inmediata de capital bancario.
          </p>
          <div className="mt-4 pt-3 border-t border-slate-700/50 flex justify-between items-center text-xs">
            <span className="text-slate-400">Término de Pago:</span>
            <span className="font-mono font-bold text-indigo-400">
              30 Días Vista B/L
            </span>
          </div>
        </button>
      </div>

      <div className="flex justify-between items-center pt-4 border-t border-slate-800">
        <button
          type="button"
          onClick={onBack}
          disabled={isSubmitting}
          className="px-5 py-2.5 rounded-xl border border-slate-700 text-slate-300 text-xs font-bold hover:bg-slate-800 transition-colors"
        >
          Volver
        </button>
        <button
          type="button"
          disabled={isSubmitting}
          onClick={onConfirmAndBook}
          className="px-6 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold transition-all shadow-lg shadow-emerald-600/30 flex items-center gap-2"
        >
          {isSubmitting ? (
            <>
              <Loader2 className="w-4 h-4 animate-spin" />
              Emitiendo Reserva y Bloqueando Fondos...
            </>
          ) : (
            <>
              <CheckCircle2 className="w-4 h-4" />
              Confirmar y Emitir Reserva Oficial
            </>
          )}
        </button>
      </div>
    </div>
  );
}
