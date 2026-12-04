/**
 * @file TransitGuaranteeMonitor.tsx
 * @description Customs Transit Guarantee Balance & Comprehensive Bond Quota Cockpit (ADR 0068).
 * Real-time UCC Art. 89-98 Reference Amount tracking, NCTS Phase 5 debt reservations, and 80%/100% quota threshold alerts.
 * @module @atlas/frontend/components/CustomsClearance/Tab/TransitGuaranteeMonitor
 * @see {@link docs/adr/0068-autonomous-customs-transit-guarantee-balance-monitor.md}
 */

import React, { useEffect, useState } from "react";
import {
  ShieldAlert,
  Coins,
  CheckCircle2,
  Lock,
  RefreshCw,
  PlusCircle,
  FileCheck2,
} from "lucide-react";
import { authFetch } from "../../../lib/api";
import {
  useEngineEvaluations,
  type EngineEvaluationRecord,
} from "../../../hooks/useEngineEvaluations";
import { EngineContextBar } from "../../shared/EngineContextBar";

interface GuaranteeAccountState {
  grn: string;
  holderEori: string;
  suretyProviderName: string;
  referenceAmountEur: number;
  currentReservedEur: number;
  officeLocode: string;
  validUntil: string;
}

interface TransitMovementState {
  mrn: string;
  grn: string;
  cifEur: number;
  potentialDebtEur: number;
  status: "ACTIVE_IN_TRANSIT" | "DISCHARGED_RELEASED";
  departureDate: string;
}

const DEFAULT_ACCOUNTS: GuaranteeAccountState[] = [
  {
    grn: "26ES0000012345678",
    holderEori: "ESA12345678",
    suretyProviderName: "Banco Santander S.A.",
    referenceAmountEur: 1500000,
    currentReservedEur: 480000,
    officeLocode: "ES002801",
    validUntil: "2027-12-31",
  },
  {
    grn: "26DE0000098765432",
    holderEori: "DE8899112233",
    suretyProviderName: "Deutsche Bank AG",
    referenceAmountEur: 2500000,
    currentReservedEur: 2150000, // 86% -> WARNING!
    officeLocode: "DE004001",
    validUntil: "2028-06-30",
  },
];

const DEFAULT_MOVEMENTS: TransitMovementState[] = [
  {
    mrn: "26ES000001234567T1",
    grn: "26ES0000012345678",
    cifEur: 120000,
    potentialDebtEur: 31200,
    status: "ACTIVE_IN_TRANSIT",
    departureDate: "2026-11-29",
  },
  {
    mrn: "26ES000009988776T1",
    grn: "26ES0000012345678",
    cifEur: 250000,
    potentialDebtEur: 65000,
    status: "ACTIVE_IN_TRANSIT",
    departureDate: "2026-11-30",
  },
  {
    mrn: "26DE000003344556T1",
    grn: "26DE0000098765432",
    cifEur: 850000,
    potentialDebtEur: 221000,
    status: "ACTIVE_IN_TRANSIT",
    departureDate: "2026-11-30",
  },
];

export const TransitGuaranteeMonitor: React.FC = () => {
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
  } = useEngineEvaluations({ engineDomain: "TRANSIT_GUARANTEE" });

  const [accounts, setAccounts] =
    useState<GuaranteeAccountState[]>(DEFAULT_ACCOUNTS);
  const [movements, setMovements] =
    useState<TransitMovementState[]>(DEFAULT_MOVEMENTS);
  const [selectedGrn, setSelectedGrn] = useState<string>("26ES0000012345678");
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);

  // Sync live guarantee accounts from Fastify endpoint on mount
  useEffect(() => {
    void (async () => {
      try {
        const res = await authFetch("/api/customs/transit-guarantee/accounts");
        if (res.ok) {
          const data = (await res.json()) as {
            accounts?: Array<{
              grn: string;
              holderEori: string;
              suretyProviderName: string;
              referenceAmount: number;
              currentReservedAmount: number;
              guaranteeOfficeLocode: string;
              validUntil: string;
            }>;
          };
          if (Array.isArray(data.accounts) && data.accounts.length > 0) {
            setAccounts(
              data.accounts.map((a) => ({
                grn: a.grn,
                holderEori: a.holderEori,
                suretyProviderName: a.suretyProviderName,
                referenceAmountEur: a.referenceAmount,
                currentReservedEur: a.currentReservedAmount,
                officeLocode: a.guaranteeOfficeLocode,
                validUntil: a.validUntil,
              })),
            );
          }
        }
      } catch {
        // Fallback to initial account definitions when offline
      }
    })();
  }, []);

  // Reservation Form State
  const [newMrn, setNewMrn] = useState<string>("");
  const [newCif, setNewCif] = useState<number>(50000);
  const [newDutyRate, setNewDutyRate] = useState<number>(4.5);
  const [newVatRate, setNewVatRate] = useState<number>(21.0);
  const [newExcise, setNewExcise] = useState<number>(0);

  const selectedAccount =
    accounts.find((a) => a.grn === selectedGrn) || accounts[0];

  // Live Debt Calculation
  const duty = Math.round(newCif * (newDutyRate / 100) * 100) / 100;
  const vat = Math.round((newCif + duty) * (newVatRate / 100) * 100) / 100;
  const computedPotentialDebt =
    Math.round((duty + vat + newExcise) * 100) / 100;

  const currentReserved = movements
    .filter(
      (m) => m.grn === selectedAccount.grn && m.status === "ACTIVE_IN_TRANSIT",
    )
    .reduce((sum, m) => sum + m.potentialDebtEur, 0);

  const availableBalance = Math.max(
    0,
    selectedAccount.referenceAmountEur - currentReserved,
  );
  const utilizationPercent =
    Math.round((currentReserved / selectedAccount.referenceAmountEur) * 1000) /
    10;

  const isWarning = utilizationPercent >= 80 && utilizationPercent < 100;
  const isLockedOut = utilizationPercent >= 100;

  const handleReserve = async () => {
    if (!newMrn.trim()) return;
    if (computedPotentialDebt > availableBalance) {
      alert("Saldo insuficiente en la garantía para realizar la reserva.");
      return;
    }

    const mrnUpper = newMrn.trim().toUpperCase();
    setIsSubmitting(true);
    try {
      const res = await authFetch("/api/customs/transit-guarantee/reserve", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          shipmentId: selectedShipmentId,
          grn: selectedAccount.grn,
          mrn: mrnUpper,
          potentialDebtEur: computedPotentialDebt,
        }),
      });
      if (res.ok) {
        const data = await res.json();
        capturePersistenceMeta(data);
      }
    } catch {
      // Offline optimistic update fallback
    } finally {
      setIsSubmitting(false);
    }

    const mov: TransitMovementState = {
      mrn: mrnUpper,
      grn: selectedAccount.grn,
      cifEur: newCif,
      potentialDebtEur: computedPotentialDebt,
      status: "ACTIVE_IN_TRANSIT",
      departureDate: new Date().toISOString().split("T")[0],
    };

    setMovements([mov, ...movements]);
    setNewMrn("");
  };

  const handleRelease = async (mrn: string) => {
    setIsSubmitting(true);
    try {
      const res = await authFetch("/api/customs/transit-guarantee/release", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          shipmentId: selectedShipmentId,
          mrn,
        }),
      });
      if (res.ok) {
        const data = await res.json();
        capturePersistenceMeta(data);
      }
    } catch {
      // Offline fallback
    } finally {
      setIsSubmitting(false);
    }

    setMovements(
      movements.map((m) =>
        m.mrn === mrn ? { ...m, status: "DISCHARGED_RELEASED" } : m,
      ),
    );
  };

  const handleLoadSavedEvaluation = (record: EngineEvaluationRecord) => {
    const inp = record.inputPayload as Record<string, unknown>;
    if (typeof inp.grn === "string") setSelectedGrn(inp.grn);
    if (typeof inp.mrn === "string") setNewMrn(inp.mrn);
    if (typeof inp.potentialDebtEur === "number") {
      setNewCif(Math.round(inp.potentialDebtEur / 0.25));
    }
  };

  return (
    <div className="space-y-6">
      <EngineContextBar
        engineLabel="ADR 0068 Transit Guarantee Monitor"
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

      {/* Hero Banner */}
      <div className="bg-slate-900 border border-slate-800 rounded-xl p-5 shadow-sm">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="p-3 bg-amber-500/10 border border-amber-500/20 rounded-lg text-amber-400">
              <Coins className="w-6 h-6" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-lg font-bold text-slate-100">
                  Monitor de Garantías de Tránsito Aduanero (GRN / NCTS P5)
                </h2>
                <span className="px-2 py-0.5 text-xs font-semibold bg-amber-500/10 text-amber-400 border border-amber-500/20 rounded">
                  ADR 0068
                </span>
                <span className="px-2 py-0.5 text-xs font-semibold bg-sky-500/10 text-sky-400 border border-sky-500/20 rounded">
                  UCC Art. 89-98 / CGM
                </span>
              </div>
              <p className="text-xs text-slate-400 mt-1">
                Control de saldo en tiempo real de importes de referencia (GRN),
                cálculo de deuda aduanera potencial y salvaguardas de bloqueo.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-4">
            <div className="text-right">
              <div className="text-xs text-slate-400">
                Saldo Disponible (GRN)
              </div>
              <div className="text-lg font-mono font-bold text-emerald-400">
                €{availableBalance.toLocaleString()}
              </div>
            </div>
            <div className="h-10 w-px bg-slate-800" />
            <div className="text-right">
              <div className="text-xs text-slate-400">Utilización</div>
              <div
                className={`text-lg font-mono font-bold ${
                  isLockedOut
                    ? "text-rose-400"
                    : isWarning
                      ? "text-amber-400"
                      : "text-sky-400"
                }`}
              >
                {utilizationPercent}%
              </div>
            </div>
          </div>
        </div>

        {/* Account Selector Strip */}
        <div className="mt-5 grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-3 pt-4 border-t border-slate-800">
          <div>
            <label className="text-[11px] font-medium text-slate-400">
              Cuenta de Garantía (GRN)
            </label>
            <select
              value={selectedGrn}
              onChange={(e) => setSelectedGrn(e.target.value)}
              className="w-full bg-slate-950 border border-slate-800 rounded p-2 text-xs text-slate-100 font-mono mt-1"
            >
              {accounts.map((acc) => (
                <option key={acc.grn} value={acc.grn}>
                  {acc.grn} ({acc.suretyProviderName})
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="text-[11px] font-medium text-slate-400">
              Importe de Referencia
            </label>
            <div className="text-sm font-mono font-bold text-slate-200 mt-2">
              €{selectedAccount.referenceAmountEur.toLocaleString()}
            </div>
          </div>
          <div>
            <label className="text-[11px] font-medium text-slate-400">
              Aduana de Garantía
            </label>
            <div className="text-xs font-mono text-slate-300 mt-2">
              {selectedAccount.officeLocode} - EORI:{" "}
              {selectedAccount.holderEori}
            </div>
          </div>
          <div>
            <label className="text-[11px] font-medium text-slate-400">
              Estado de Capacidad
            </label>
            <div className="mt-1 flex items-center gap-1.5">
              {isLockedOut ? (
                <span className="flex items-center gap-1 text-xs font-bold text-rose-400 bg-rose-500/10 px-2 py-0.5 rounded border border-rose-500/20">
                  <Lock className="w-3.5 h-3.5" /> BLOQUEO (CUOTA AGOTADA)
                </span>
              ) : isWarning ? (
                <span className="flex items-center gap-1 text-xs font-bold text-amber-400 bg-amber-500/10 px-2 py-0.5 rounded border border-amber-500/20">
                  <ShieldAlert className="w-3.5 h-3.5" /> ALERTA &gt;80%
                </span>
              ) : (
                <span className="flex items-center gap-1 text-xs font-bold text-emerald-400 bg-emerald-500/10 px-2 py-0.5 rounded border border-emerald-500/20">
                  <CheckCircle2 className="w-3.5 h-3.5" /> SALDO OPERATIVO
                  NORMAL
                </span>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Calculator & Live Reservation Card */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="bg-slate-900 border border-slate-800 rounded-xl p-5 shadow-sm space-y-4">
          <div className="flex items-center gap-2">
            <Coins className="w-4 h-4 text-amber-400" />
            <h3 className="text-sm font-semibold text-slate-200">
              Cálculo de Deuda Aduanera Potencial (UCC Art. 90)
            </h3>
          </div>

          <div className="space-y-3">
            <div>
              <label className="text-[11px] text-slate-400 font-medium">
                N° Declaración Tránsito (MRN)
              </label>
              <input
                type="text"
                placeholder="26ES000008899112T1"
                value={newMrn}
                onChange={(e) => setNewMrn(e.target.value)}
                className="w-full bg-slate-950 border border-slate-800 rounded p-2 text-xs text-slate-100 font-mono mt-1"
              />
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="text-[11px] text-slate-400 font-medium">
                  Valor CIF (€)
                </label>
                <input
                  type="number"
                  value={newCif}
                  onChange={(e) => setNewCif(Number(e.target.value))}
                  className="w-full bg-slate-950 border border-slate-800 rounded p-2 text-xs text-slate-100 font-mono mt-1"
                />
              </div>
              <div>
                <label className="text-[11px] text-slate-400 font-medium">
                  Arancel (%)
                </label>
                <input
                  type="number"
                  step="0.1"
                  value={newDutyRate}
                  onChange={(e) => setNewDutyRate(Number(e.target.value))}
                  className="w-full bg-slate-950 border border-slate-800 rounded p-2 text-xs text-slate-100 font-mono mt-1"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="text-[11px] text-slate-400 font-medium">
                  IVA Importación (%)
                </label>
                <input
                  type="number"
                  step="0.5"
                  value={newVatRate}
                  onChange={(e) => setNewVatRate(Number(e.target.value))}
                  className="w-full bg-slate-950 border border-slate-800 rounded p-2 text-xs text-slate-100 font-mono mt-1"
                />
              </div>
              <div>
                <label className="text-[11px] text-slate-400 font-medium">
                  Imp. Especiales (€)
                </label>
                <input
                  type="number"
                  value={newExcise}
                  onChange={(e) => setNewExcise(Number(e.target.value))}
                  className="w-full bg-slate-950 border border-slate-800 rounded p-2 text-xs text-slate-100 font-mono mt-1"
                />
              </div>
            </div>

            {/* Calculated Breakdown Box */}
            <div className="p-3 bg-slate-950 rounded-lg border border-slate-800 text-xs font-mono space-y-1 text-slate-300">
              <div className="flex justify-between">
                <span className="text-slate-400">Arancel estimado:</span>
                <span>€{duty.toLocaleString()}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">IVA (base CIF+Arancel):</span>
                <span>€{vat.toLocaleString()}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">Impuestos Especiales:</span>
                <span>€{newExcise.toLocaleString()}</span>
              </div>
              <div className="border-t border-slate-800 pt-1 flex justify-between font-bold text-amber-400">
                <span>Deuda Total a Garantizar:</span>
                <span>€{computedPotentialDebt.toLocaleString()}</span>
              </div>
            </div>

            <button
              onClick={() => void handleReserve()}
              disabled={isLockedOut || !newMrn.trim() || isSubmitting}
              className="w-full py-2 bg-amber-600 hover:bg-amber-500 disabled:opacity-50 text-white rounded text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors"
            >
              <PlusCircle className="w-4 h-4" />
              Reservar Cuota en NCTS Phase 5
            </button>
          </div>
        </div>

        {/* Active In-Transit Reservations Table */}
        <div className="lg:col-span-2 bg-slate-900 border border-slate-800 rounded-xl p-5 shadow-sm space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <FileCheck2 className="w-4 h-4 text-sky-400" />
              <h3 className="text-sm font-semibold text-slate-200">
                Operaciones de Tránsito en Curso vinculadas a {selectedGrn}
              </h3>
            </div>
            <span className="text-xs text-slate-400">
              {movements.filter((m) => m.grn === selectedGrn).length}{" "}
              expediciones
            </span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse font-mono">
              <thead>
                <tr className="border-b border-slate-800 text-slate-400 font-sans">
                  <th className="p-2">MRN Tránsito</th>
                  <th className="p-2">Fecha Salida</th>
                  <th className="p-2">Valor CIF (€)</th>
                  <th className="p-2">Deuda Garantizada (€)</th>
                  <th className="p-2">Estado NCTS</th>
                  <th className="p-2 text-right">Descargo (IE045)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60">
                {movements
                  .filter((m) => m.grn === selectedGrn)
                  .map((item, idx) => {
                    const isActive = item.status === "ACTIVE_IN_TRANSIT";
                    return (
                      <tr
                        key={idx}
                        className="hover:bg-slate-800/40 transition-colors"
                      >
                        <td className="p-2 font-bold text-sky-400">
                          {item.mrn}
                        </td>
                        <td className="p-2 text-slate-400">
                          {item.departureDate}
                        </td>
                        <td className="p-2 text-slate-300">
                          €{item.cifEur.toLocaleString()}
                        </td>
                        <td className="p-2 font-bold text-amber-400">
                          €{item.potentialDebtEur.toLocaleString()}
                        </td>
                        <td className="p-2">
                          {isActive ? (
                            <span className="px-1.5 py-0.5 rounded text-[10px] bg-sky-500/10 text-sky-400 border border-sky-500/20">
                              EN TRÁNSITO
                            </span>
                          ) : (
                            <span className="px-1.5 py-0.5 rounded text-[10px] bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
                              DESCARGADO OK
                            </span>
                          )}
                        </td>
                        <td className="p-2 text-right">
                          {isActive ? (
                            <button
                              onClick={() => void handleRelease(item.mrn)}
                              disabled={isSubmitting}
                              className="px-2 py-1 bg-emerald-600/20 hover:bg-emerald-600/30 text-emerald-300 border border-emerald-500/30 rounded text-[10px] flex items-center gap-1 ml-auto transition-colors"
                            >
                              <RefreshCw className="w-3 h-3" />
                              Liberar
                            </button>
                          ) : (
                            <span className="text-slate-500 text-[10px]">
                              Liberado
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
};
