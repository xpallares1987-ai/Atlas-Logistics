/**
 * @file UnionRegistry.tsx
 * @description Tab 4: EU ETS Union Registry (Reg. 2019/1122), Maritime Operator Holding Account (MOHA) & EUA Surrender Gateway.
 * @module @atlas/frontend/components/FuelEu/Tab
 * @see {@link docs/adr/0020-modular-decomposition-guardrails.md}
 */

import { useState } from "react";
import {
  Landmark,
  ShieldCheck,
  FileCode,
  ArrowUpRight,
  CheckCircle2,
  AlertTriangle,
  Coins,
} from "lucide-react";
import { Input } from "@atlas/ui";
import type { UnionRegistryTabProps } from "../../../types/fueleu.types";

export function UnionRegistry({
  accounts = [],
  transactions = [],
  voyages = [],
  onExecuteSurrender,
  onDepositEua,
  onDownloadXml,
}: UnionRegistryTabProps) {
  const primaryAccount = accounts[0] || null;
  const [selectedVoyageId, setSelectedVoyageId] = useState(
    voyages[0]?.id || "voy_2026_01",
  );
  const [depositAmount, setDepositAmount] = useState(1000);
  const [isSurrendering, setIsSurrendering] = useState(false);
  const [isDepositing, setIsDepositing] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const selectedVoyage =
    voyages.find((v) => v.id === selectedVoyageId) || voyages[0] || null;
  const requiredEua = selectedVoyage
    ? selectedVoyage.etsApplicableScopeEmissionsTco2eq
    : 0;
  const hasSufficient = primaryAccount
    ? primaryAccount.euaActiveBalanceTonnes >= requiredEua
    : false;

  const handleSurrender = async () => {
    if (!selectedVoyage || !onExecuteSurrender) return;
    setErrorMsg(null);
    setIsSurrendering(true);
    try {
      await onExecuteSurrender({
        voyageId: selectedVoyage.id,
        sourceAccountId: primaryAccount?.id,
      });
    } catch (err: unknown) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : "Error al ejecutar la entrega de derechos EUA",
      );
    } finally {
      setIsSurrendering(false);
    }
  };

  const handleDeposit = async () => {
    if (!primaryAccount || !onDepositEua) return;
    setErrorMsg(null);
    setIsDepositing(true);
    try {
      await onDepositEua({
        accountId: primaryAccount.id,
        amountTonnes: depositAmount,
      });
    } catch (err: unknown) {
      setErrorMsg(
        err instanceof Error ? err.message : "Error al depositar derechos EUA",
      );
    } finally {
      setIsDepositing(false);
    }
  };

  return (
    <div className="flex-1 px-4 md:px-8 pb-8 space-y-6 overflow-y-auto z-10 relative">
      {/* Top Status & Balance KPIs */}
      <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
        <div className="p-5 rounded-3xl bg-slate-900/80 border border-white/10">
          <div className="flex items-center justify-between text-slate-400 mb-1 text-xs">
            <span>Saldo Activo Disponible</span>
            <Coins size={16} className="text-emerald-400" />
          </div>
          <p className="text-2xl font-black text-emerald-400">
            {primaryAccount
              ? primaryAccount.euaActiveBalanceTonnes.toLocaleString("es-ES", {
                  minimumFractionDigits: 2,
                })
              : "0.00"}{" "}
            <span className="text-xs font-bold text-slate-400">EUA (t)</span>
          </p>
          <span className="text-[10px] text-slate-400">
            Cuenta:{" "}
            {primaryAccount?.accountIdentifier || "Sin Cuenta Configurada"}
          </span>
        </div>

        <div className="p-5 rounded-3xl bg-slate-900/80 border border-white/10">
          <div className="flex items-center justify-between text-slate-400 mb-1 text-xs">
            <span>Total Entregado (Surrendered)</span>
            <CheckCircle2 size={16} className="text-cyan-400" />
          </div>
          <p className="text-2xl font-black text-cyan-400">
            {primaryAccount
              ? primaryAccount.euaSurrenderedTotalTonnes.toLocaleString(
                  "es-ES",
                  { minimumFractionDigits: 2 },
                )
              : "0.00"}{" "}
            <span className="text-xs font-bold text-slate-400">EUA (t)</span>
          </p>
          <span className="text-[10px] text-slate-400">
            Obligaciones estatutarias satisfechas
          </span>
        </div>

        <div className="p-5 rounded-3xl bg-slate-900/80 border border-white/10">
          <div className="flex items-center justify-between text-slate-400 mb-1 text-xs">
            <span>Estado de Conformidad</span>
            <ShieldCheck size={16} className="text-amber-400" />
          </div>
          <p className="text-2xl font-black text-white">
            {primaryAccount?.complianceStatus || "COMPLIANT"}
          </p>
          <span className="text-[10px] text-emerald-400 font-semibold">
            ● Registro Activo ({primaryAccount?.registryStatus || "ACTIVE_OPEN"}
            )
          </span>
        </div>

        <div className="p-5 rounded-3xl bg-slate-900/80 border border-white/10">
          <div className="flex items-center justify-between text-slate-400 mb-1 text-xs">
            <span>Autoridad Administradora</span>
            <Landmark size={16} className="text-purple-400" />
          </div>
          <p className="text-sm font-black text-white truncate">
            {primaryAccount?.administeringAuthorityName || "MITECO (España)"}
          </p>
          <span className="text-[10px] text-slate-400">
            Estado Miembro: {primaryAccount?.administeringMemberState || "ES"}
          </span>
        </div>
      </div>

      {errorMsg && (
        <div className="p-4 rounded-2xl bg-rose-500/10 border border-rose-500/30 flex items-center gap-3 text-xs text-rose-300">
          <AlertTriangle size={18} className="text-rose-400 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* Main Operations Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Surrender Execution Panel */}
        <div className="p-6 rounded-3xl bg-white/5 backdrop-blur-xl border border-white/10 space-y-4 lg:col-span-2">
          <h3 className="text-base font-black text-white flex items-center gap-2">
            <ArrowUpRight size={18} className="text-cyan-400" />
            Liquidación Oficial de Entrega de Derechos (Surrender Gateway)
          </h3>
          <p className="text-xs text-slate-400">
            Entrega atómica de derechos de emisión EUA en el Registro de la
            Unión conforme al Art. 12 de la Directiva 2003/87/CE.
          </p>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
            <div>
              <label className="text-slate-300 block mb-1">
                Seleccionar Travesía Auditada
              </label>
              <select
                value={selectedVoyageId}
                onChange={(e) => setSelectedVoyageId(e.target.value)}
                className="w-full bg-slate-800 border border-white/10 rounded-xl px-3 py-2 text-xs text-white"
              >
                {voyages.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.voyageReferenceNumber} — {v.departurePortName} ➔{" "}
                    {v.arrivalPortName} ({v.etsApplicableScopeEmissionsTco2eq}{" "}
                    EUA)
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="text-slate-300 block mb-1">
                Cuenta de Destino (Surrender Escrow)
              </label>
              <input
                type="text"
                disabled
                value="EU-SURRENDER-ACCOUNT-ES"
                className="w-full bg-slate-800/50 border border-white/10 rounded-xl px-3 py-2 text-xs text-slate-400 font-mono"
              />
            </div>
          </div>

          {selectedVoyage && (
            <div className="p-4 rounded-2xl bg-slate-900/60 border border-white/10 text-xs space-y-2">
              <div className="flex justify-between items-center">
                <span className="text-slate-400">Buque / Matrícula IMO:</span>
                <span className="font-bold text-white">
                  {selectedVoyage.vessel?.vesselName || "Atlas Mediterranean"}{" "}
                  (IMO: {selectedVoyage.vessel?.imoNumber || "9811012"})
                </span>
              </div>
              <div className="flex justify-between items-center">
                <span className="text-slate-400">
                  Obligación de Entrega Estatutaria:
                </span>
                <span className="font-black text-amber-400 text-sm">
                  {selectedVoyage.etsApplicableScopeEmissionsTco2eq.toFixed(2)}{" "}
                  EUA
                </span>
              </div>
              <div className="flex justify-between items-center">
                <span className="text-slate-400">
                  Valor Económico Estimado (@ 75.00 €/EUA):
                </span>
                <span className="font-bold text-white">
                  {(
                    selectedVoyage.etsApplicableScopeEmissionsTco2eq * 75.0
                  ).toLocaleString("es-ES", { minimumFractionDigits: 2 })}{" "}
                  €
                </span>
              </div>
              <div className="flex justify-between items-center pt-2 border-t border-white/10">
                <span className="text-slate-400">
                  Verificación de Saldo MOHA:
                </span>
                {hasSufficient ? (
                  <span className="text-emerald-400 font-bold flex items-center gap-1">
                    <CheckCircle2 size={14} /> Saldo Suficiente Disponible
                  </span>
                ) : (
                  <span className="text-rose-400 font-bold flex items-center gap-1">
                    <AlertTriangle size={14} /> Saldo Insuficiente en MOHA
                  </span>
                )}
              </div>
            </div>
          )}

          <button
            onClick={handleSurrender}
            disabled={!hasSufficient || isSurrendering}
            className="w-full py-2.5 bg-cyan-600 hover:bg-cyan-500 text-white font-bold text-xs rounded-xl transition-all shadow-md shadow-cyan-600/20 disabled:opacity-50"
          >
            {isSurrendering
              ? "Emitiendo Transacción URTI & Firmando XML..."
              : "Ejecutar Entrega Oficial EUA en Registro"}
          </button>
        </div>

        {/* EUA Acquisition / Secondary Market Deposit */}
        <div className="p-6 rounded-3xl bg-white/5 backdrop-blur-xl border border-white/10 space-y-4">
          <h3 className="text-base font-black text-white flex items-center gap-2">
            <Coins size={18} className="text-emerald-400" />
            Adquisición / Depósito EUA
          </h3>
          <p className="text-xs text-slate-400">
            Ingreso de derechos subastados en EEX (Leipzig) o mercado secundario
            OTC hacia la cuenta MOHA.
          </p>

          <div className="space-y-3 text-xs">
            <div>
              <label className="text-slate-300 block mb-1">
                Cantidad a Adquirir (Toneladas EUA)
              </label>
              <Input
                type="number"
                min={1}
                value={depositAmount}
                onChange={(e) => setDepositAmount(Number(e.target.value))}
              />
            </div>

            <div className="p-3 rounded-xl bg-slate-900/60 border border-white/10 space-y-1 text-slate-400 text-[11px]">
              <div className="flex justify-between">
                <span>Precio Referencia EUA:</span>
                <span className="font-bold text-white">75.00 €/t</span>
              </div>
              <div className="flex justify-between">
                <span>Inversión Total:</span>
                <span className="font-black text-emerald-400">
                  {(depositAmount * 75.0).toLocaleString("es-ES", {
                    minimumFractionDigits: 2,
                  })}{" "}
                  €
                </span>
              </div>
            </div>

            <button
              onClick={handleDeposit}
              disabled={isDepositing || depositAmount <= 0}
              className="w-full py-2 bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs rounded-xl transition-all shadow-md shadow-emerald-600/20 disabled:opacity-50"
            >
              {isDepositing ? "Depositando..." : "Ingresar Derechos en MOHA"}
            </button>
          </div>
        </div>
      </div>

      {/* Transactions & URTI Ledger Table */}
      <div className="p-6 rounded-3xl bg-white/5 backdrop-blur-xl border border-white/10 space-y-4">
        <h3 className="text-base font-black text-white flex items-center gap-2">
          <Landmark size={18} className="text-cyan-400" />
          Libro Mayor de Transacciones del Registro de la Unión (URTI Ledger)
        </h3>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-white/10 text-slate-400 font-semibold">
                <th className="py-2 px-3">URTI Identificador</th>
                <th className="py-2 px-3">Tipo Transacción</th>
                <th className="py-2 px-3 text-right">Volumen (EUA)</th>
                <th className="py-2 px-3 text-right">Precio Unit.</th>
                <th className="py-2 px-3 text-right">Valor Total (€)</th>
                <th className="py-2 px-3 text-center">Estado</th>
                <th className="py-2 px-3 text-center">Digest SHA-256</th>
                <th className="py-2 px-3 text-center">XML Certificado</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/5">
              {transactions.length > 0 ? (
                transactions.map((tx) => (
                  <tr key={tx.id} className="hover:bg-white/5">
                    <td className="py-2.5 px-3 font-mono text-[11px] text-cyan-400 font-bold">
                      {tx.transactionReference}
                    </td>
                    <td className="py-2.5 px-3">
                      <span className="font-semibold text-white block">
                        {tx.transactionType}
                      </span>
                      <span className="text-[10px] text-slate-400">
                        {tx.settledAt.slice(0, 10)}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 text-right font-black text-white">
                      {tx.euaAmountTonnes.toFixed(2)}
                    </td>
                    <td className="py-2.5 px-3 text-right text-slate-300">
                      {tx.euaUnitPriceEur.toFixed(2)} €
                    </td>
                    <td className="py-2.5 px-3 text-right font-bold text-emerald-400">
                      {tx.totalFinancialValueEur.toLocaleString("es-ES", {
                        minimumFractionDigits: 2,
                      })}{" "}
                      €
                    </td>
                    <td className="py-2.5 px-3 text-center">
                      <span className="inline-block px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">
                        {tx.executionStatus}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 text-center font-mono text-[10px] text-slate-400">
                      {tx.xmlAuditDigestSha256.slice(0, 8)}...
                      {tx.xmlAuditDigestSha256.slice(-6)}
                    </td>
                    <td className="py-2.5 px-3 text-center">
                      <button
                        onClick={() =>
                          onDownloadXml(tx.id, tx.transactionReference)
                        }
                        className="inline-flex items-center gap-1 text-[11px] text-cyan-400 hover:text-cyan-300 font-bold"
                      >
                        <FileCode size={13} /> XML
                      </button>
                    </td>
                  </tr>
                ))
              ) : (
                <tr>
                  <td colSpan={8} className="text-center py-6 text-slate-500">
                    No hay transacciones registradas en el libro mayor.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
