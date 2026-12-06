/**
 * @file ThreeWayMatch.tsx
 * @description Carrier invoice 3-way match reconciliation tab: invoice queue, line-by-line billed vs. expected variance inspector, approve/dispute actions.
 * @module @atlas/frontend/components/Treasury/Tab
 * @see {@link docs/adr/0020-frontend-modular-decomposition.md}
 */

import { Download, Search, Building, FileSpreadsheet } from "lucide-react";
import { motion, type Variants } from "framer-motion";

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

import { Input } from "@atlas/ui";
import type { TreasurySettlementsState } from "../hooks/useTreasurySettlements";
import type { TreasuryInvoiceLine } from "../types";

interface ThreeWayMatchProps {
  treasury: TreasurySettlementsState;
}

export function ThreeWayMatch({ treasury }: ThreeWayMatchProps) {
  const {
    activeModeFilter,
    setActiveModeFilter,
    searchQuery,
    setSearchQuery,
    selectedInvoice,
    setSelectedInvoice,
    handleApproveInvoice,
    handleDisputeInvoice,
    currentInvoice,
    invoices,
    loadingInvoices,
  } = treasury;

  return (
    <div className="flex-1 px-4 md:px-8 pb-8 flex flex-col lg:flex-row gap-6 min-h-0 z-10 relative overflow-y-auto lg:overflow-hidden">
      {/* Left Column: Invoice List */}
      <div className="w-full lg:w-1/3 flex flex-col bg-white/5 backdrop-blur-xl border border-white/10 rounded-3xl overflow-hidden shadow-2xl min-h-[400px] lg:min-h-0">
        <div className="p-4 border-b border-white/10 space-y-3">
          <Input
            type="text"
            placeholder="Buscar Factura, Naviera, CASS..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            leftIcon={<Search size={16} />}
          />
          <div className="flex gap-2 overflow-x-auto no-scrollbar">
            {(["ALL", "OCEAN_FCL", "AIR_CARGO", "ROAD_FREIGHT"] as const).map(
              (mode) => (
                <button
                  key={mode}
                  onClick={() => setActiveModeFilter(mode)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all whitespace-nowrap border ${
                    activeModeFilter === mode
                      ? "bg-emerald-500/20 text-emerald-300 border-emerald-500/30 shadow-[0_0_10px_rgba(16,185,129,0.15)]"
                      : "bg-transparent text-slate-400 border-transparent hover:bg-white/5 hover:text-slate-200"
                  }`}
                >
                  {mode === "ALL"
                    ? "Todos"
                    : mode === "OCEAN_FCL"
                      ? "Marítimo (Navieras)"
                      : mode === "AIR_CARGO"
                        ? "Aéreo (IATA CASS)"
                        : "Carretera"}
                </button>
              ),
            )}
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-3 space-y-2">
          {loadingInvoices ? (
            <div className="flex items-center justify-center h-48">
              <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-emerald-400"></div>
            </div>
          ) : invoices.length === 0 ? (
            <div className="text-center py-12 text-slate-500 text-sm">
              No se encontraron facturas de porteadores.
            </div>
          ) : (
            <motion.div
              variants={containerVariants}
              initial="hidden"
              animate="show"
              className="space-y-2"
              key={activeModeFilter + searchQuery}
            >
              {invoices.map((inv) => {
                const isSelected = selectedInvoice?.id === inv.id;
                return (
                  <motion.div
                    key={inv.id}
                    variants={itemVariants}
                    onClick={() => setSelectedInvoice(inv)}
                    className={`w-full text-left p-3.5 rounded-2xl border transition-all duration-200 cursor-pointer ${
                      isSelected
                        ? "bg-white/10 border-white/20 shadow-lg"
                        : "bg-transparent border-transparent hover:bg-white/5 hover:border-white/10"
                    }`}
                  >
                    <div className="flex justify-between items-start">
                      <div>
                        <div className="flex items-center gap-2">
                          <p className="font-bold text-white text-sm tracking-wide">
                            {inv.invoiceNumber}
                          </p>
                          <span
                            className={`text-[10px] px-2 py-0.5 rounded-full font-bold ${
                              inv.reconciliationStatus === "AUTO_MATCHED"
                                ? "bg-emerald-500/20 text-emerald-300 border border-emerald-500/30"
                                : inv.reconciliationStatus ===
                                    "APPROVED_FOR_PAYMENT"
                                  ? "bg-sky-500/20 text-sky-300 border border-sky-500/30"
                                  : "bg-rose-500/20 text-rose-300 border border-rose-500/30"
                            }`}
                          >
                            {inv.reconciliationStatus}
                          </span>
                        </div>
                        <p className="text-xs text-slate-300 font-medium truncate max-w-[220px] mt-0.5">
                          {inv.carrierName}
                        </p>
                        <p className="text-[11px] text-slate-400">
                          Vencimiento: {inv.dueDate} | {inv.mode}
                        </p>
                      </div>

                      <div className="flex flex-col items-end">
                        <span className="text-sm font-black text-white">
                          {inv.totalAmount?.toLocaleString()} {inv.currency}
                        </span>
                        {inv.disputedAmount > 0 && (
                          <span className="text-[10px] text-rose-400 font-bold mt-1">
                            Disputa: +{inv.disputedAmount} {inv.currency}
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

      {/* Right Column: 3-Way Match Line Inspector */}
      <div className="w-full lg:w-2/3 flex flex-col bg-white/5 backdrop-blur-xl border border-white/10 rounded-3xl overflow-hidden shadow-2xl min-h-[500px]">
        {currentInvoice ? (
          <div className="flex flex-col h-full overflow-y-auto">
            {/* Header */}
            <div className="p-4 md:p-6 border-b border-white/10 flex flex-col md:flex-row md:items-center justify-between gap-4 bg-slate-900/40">
              <div>
                <div className="flex items-center gap-3">
                  <span className="px-2.5 py-1 rounded-lg text-xs font-black bg-emerald-500/20 text-emerald-400 border border-emerald-500/30">
                    {currentInvoice.mode}
                  </span>
                  <h2 className="text-xl font-black text-white tracking-wide">
                    {currentInvoice.invoiceNumber}
                  </h2>
                </div>
                <p className="text-xs text-slate-400 mt-1 flex items-center gap-2">
                  <Building size={12} className="text-emerald-400" />
                  {currentInvoice.carrierName} (
                  {currentInvoice.carrierVat || "N/A"})
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <a
                  href={`/api/treasury/invoices/${currentInvoice.id}/settlement-pdf`}
                  target="_blank"
                  rel="noreferrer"
                  className="px-3.5 py-2 rounded-xl text-xs font-bold bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-300 border border-emerald-500/30 transition-colors flex items-center gap-1.5 shadow-sm"
                >
                  <Download size={14} />
                  Estado de Liquidación (PDF)
                </a>
                {currentInvoice.disputedAmount > 0 && (
                  <a
                    href={`/api/treasury/invoices/${currentInvoice.id}/dispute-pdf`}
                    target="_blank"
                    rel="noreferrer"
                    className="px-3.5 py-2 rounded-xl text-xs font-bold bg-rose-500/20 hover:bg-rose-500/30 text-rose-300 border border-rose-500/30 transition-colors flex items-center gap-1.5 shadow-sm"
                  >
                    <Download size={14} />
                    Nota de Cargo / Disputa (PDF)
                  </a>
                )}
              </div>
            </div>

            {/* Body: Line-by-Line Match Comparison */}
            <div className="p-4 md:p-6 space-y-4">
              {/* Summary Bar */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 p-4 rounded-2xl bg-white/5 border border-white/10">
                <div>
                  <span className="text-[10px] text-slate-400 block">
                    Total Facturado
                  </span>
                  <p className="text-base font-bold text-white">
                    {currentInvoice.totalAmount?.toLocaleString()}{" "}
                    {currentInvoice.currency}
                  </p>
                </div>
                <div>
                  <span className="text-[10px] text-slate-400 block">
                    Importe Casado (OK)
                  </span>
                  <p className="text-base font-bold text-emerald-400">
                    {currentInvoice.matchedAmount?.toLocaleString()}{" "}
                    {currentInvoice.currency}
                  </p>
                </div>
                <div>
                  <span className="text-[10px] text-slate-400 block">
                    Sobrecargo Disputado
                  </span>
                  <p className="text-base font-bold text-rose-400">
                    {currentInvoice.disputedAmount?.toLocaleString()}{" "}
                    {currentInvoice.currency}
                  </p>
                </div>
                <div>
                  <span className="text-[10px] text-slate-400 block">
                    Acción / Estado
                  </span>
                  <div className="flex gap-1.5 mt-0.5">
                    <button
                      onClick={() => handleApproveInvoice(currentInvoice.id)}
                      className="px-2 py-1 bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-[10px] rounded-lg"
                    >
                      Aprobar Pago
                    </button>
                    <button
                      onClick={() => handleDisputeInvoice(currentInvoice.id)}
                      className="px-2 py-1 bg-rose-600 hover:bg-rose-500 text-white font-bold text-[10px] rounded-lg"
                    >
                      Disputar
                    </button>
                  </div>
                </div>
              </div>

              {/* Lines Table */}
              <div className="rounded-2xl border border-white/10 overflow-hidden">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-900/80 text-slate-400 border-b border-white/10">
                    <tr>
                      <th className="p-3">Doc. Transporte</th>
                      <th className="p-3">Concepto</th>
                      <th className="p-3 text-right">Facturado</th>
                      <th className="p-3 text-right">Pactado</th>
                      <th className="p-3 text-right">Varianza</th>
                      <th className="p-3 text-center">Estado 3-Way</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/5">
                    {(currentInvoice.lines || []).map(
                      (line: TreasuryInvoiceLine) => (
                        <tr
                          key={line.id}
                          className="hover:bg-white/5 transition-colors"
                        >
                          <td className="p-3 font-bold text-white">
                            {line.documentNumber}
                            {line.bookingNumber && (
                              <span className="block text-[10px] text-slate-400 font-normal">
                                {line.bookingNumber}
                              </span>
                            )}
                          </td>
                          <td className="p-3 text-slate-300">
                            {line.description}
                            {line.disputeReason && (
                              <span className="block text-[10px] text-rose-300 italic mt-0.5">
                                {line.disputeReason}
                              </span>
                            )}
                          </td>
                          <td className="p-3 text-right font-medium text-white">
                            {line.billedAmount?.toLocaleString()}{" "}
                            {currentInvoice.currency}
                          </td>
                          <td className="p-3 text-right text-slate-400">
                            {line.expectedAmount?.toLocaleString()}{" "}
                            {currentInvoice.currency}
                          </td>
                          <td
                            className={`p-3 text-right font-bold ${
                              (line.varianceAmount ?? 0) > 0
                                ? "text-rose-400"
                                : "text-emerald-400"
                            }`}
                          >
                            {(line.varianceAmount ?? 0) > 0
                              ? `+${line.varianceAmount}`
                              : "0.00"}{" "}
                            {currentInvoice.currency}
                          </td>
                          <td className="p-3 text-center">
                            <span
                              className={`text-[10px] px-2 py-0.5 rounded-full font-bold ${
                                line.isWithinTolerance
                                  ? "bg-emerald-500/20 text-emerald-300 border border-emerald-500/30"
                                  : "bg-rose-500/20 text-rose-300 border border-rose-500/30"
                              }`}
                            >
                              {line.isWithinTolerance
                                ? "VERIFICADO"
                                : "SOBRECARGO"}
                            </span>
                          </td>
                        </tr>
                      ),
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        ) : (
          <div className="flex flex-col items-center justify-center h-full text-slate-500 text-sm">
            <FileSpreadsheet className="w-12 h-12 mb-2 stroke-1 opacity-40" />
            Seleccione una factura de porteador para inspeccionar el 3-Way Match
          </div>
        )}
      </div>
    </div>
  );
}
