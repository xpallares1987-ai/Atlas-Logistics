/**
 * @file Disputes.tsx
 * @description Carrier invoice disputes center tab.
 * @module @atlas/frontend/components/Treasury/Tab
 * @see {@link docs/adr/0020-frontend-modular-decomposition.md}
 */

import { Download, AlertTriangle } from "lucide-react";
import type { TreasurySettlementsState } from "../hooks/useTreasurySettlements";

interface DisputesProps {
  treasury: TreasurySettlementsState;
}

export function Disputes({ treasury }: DisputesProps) {
  const { invoices } = treasury;

  return (
    <div className="flex-1 px-4 md:px-8 pb-8 space-y-4 overflow-y-auto z-10 relative">
      <div className="p-6 rounded-3xl bg-white/5 backdrop-blur-xl border border-white/10 space-y-4">
        <h3 className="text-base font-black text-white flex items-center gap-2">
          <AlertTriangle size={18} className="text-rose-400" />
          Expedientes de Disputa & Cartas de Reclamación a Porteadores
        </h3>

        <div className="space-y-3">
          {invoices
            .filter(
              (inv) =>
                inv.disputedAmount > 0 ||
                inv.reconciliationStatus === "DISPUTED",
            )
            .map((inv) => (
              <div
                key={inv.id}
                className="p-4 rounded-2xl bg-rose-950/20 border border-rose-500/30 flex flex-col md:flex-row md:items-center justify-between gap-4"
              >
                <div>
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-black text-rose-300">
                      {inv.invoiceNumber}
                    </span>
                    <span className="text-[10px] px-2 py-0.5 rounded-full bg-rose-500/20 text-rose-300 border border-rose-500/30 font-bold">
                      SOBRECARGO: {inv.disputedAmount} {inv.currency}
                    </span>
                  </div>
                  <p className="text-xs text-white font-bold mt-1">
                    {inv.carrierName} ({inv.mode})
                  </p>
                  <p className="text-xs text-slate-400 italic mt-0.5">
                    {inv.notes}
                  </p>
                </div>

                <div className="flex items-center gap-2">
                  <a
                    href={`/api/treasury/invoices/${inv.id}/dispute-pdf`}
                    target="_blank"
                    rel="noreferrer"
                    className="px-4 py-2 rounded-xl text-xs font-bold bg-rose-600 hover:bg-rose-500 text-white shadow-lg shadow-rose-600/25 transition-all flex items-center gap-1.5"
                  >
                    <Download size={14} />
                    Descargar Carta de Reclamación (PDF)
                  </a>
                </div>
              </div>
            ))}
        </div>
      </div>
    </div>
  );
}
