/**
 * @file LiabilityCalculator.tsx
 * @description Accessible modal dialog calculating statutory carrier liability limits (SDR/DEG) and time-bar prescription dates under Hague-Visby, Montreal, CMR, and COTIF.
 * @module @atlas/frontend/components/CargoClaims/Modal
 */

import { motion, AnimatePresence } from "framer-motion";
import { Calculator, Scale } from "lucide-react";
import { Input } from "@atlas/ui";

export interface LiabilitySimResult {
  statutorySdrRatePerKg: number;
  totalStatutoryLimitSdr: number;
  totalStatutoryLimitEur: number;
  prescriptionDate?: string;
  isPrescribed?: boolean;
  timeBarDays?: number;
  legalRecommendation?: string;
  [key: string]: unknown;
}

interface LiabilityCalculatorModalProps {
  open: boolean;
  convention: string;
  onConventionChange: (value: string) => void;
  mode: string;
  onModeChange: (value: string) => void;
  weightKg: number;
  onWeightKgChange: (value: number) => void;
  packages: number;
  onPackagesChange: (value: number) => void;
  claimedAmount: number;
  onClaimedAmountChange: (value: number) => void;
  incidentDate: string;
  onIncidentDateChange: (value: string) => void;
  deliveryDate: string;
  onDeliveryDateChange: (value: string) => void;
  calculating: boolean;
  result: LiabilitySimResult | null;
  onCalculate: () => void;
  onClose: () => void;
}

export function LiabilityCalculatorModal({
  open,
  convention,
  onConventionChange,
  mode,
  onModeChange,
  weightKg,
  onWeightKgChange,
  packages,
  onPackagesChange,
  claimedAmount,
  onClaimedAmountChange,
  incidentDate,
  onIncidentDateChange,
  deliveryDate,
  onDeliveryDateChange,
  calculating,
  result,
  onCalculate,
  onClose,
}: LiabilityCalculatorModalProps) {
  return (
    <AnimatePresence>
      {open && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-md"
          role="presentation"
          onClick={(e) => {
            if (e.target === e.currentTarget) onClose();
          }}
        >
          <motion.div
            role="dialog"
            aria-modal="true"
            aria-labelledby="cargo-liability-calc-title"
            initial={{ opacity: 0, scale: 0.95 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.95 }}
            className="bg-slate-900 border border-white/10 rounded-3xl p-6 shadow-2xl max-w-2xl w-full space-y-5 max-h-[90vh] overflow-y-auto"
          >
            <div className="flex justify-between items-center border-b border-white/10 pb-4">
              <div className="flex items-center gap-3">
                <div className="p-2.5 rounded-2xl bg-rose-500/20 text-rose-400 border border-rose-500/30">
                  <Calculator className="w-5 h-5" aria-hidden="true" />
                </div>
                <div>
                  <h3
                    id="cargo-liability-calc-title"
                    className="text-lg font-black text-white"
                  >
                    Calculadora de Responsabilidad Estatutaria (DEG)
                  </h3>
                  <p className="text-xs text-slate-400">
                    Límites según convenios internacionales y cómputo de plazos
                    de prescripción
                  </p>
                </div>
              </div>
              <button
                type="button"
                aria-label="Cerrar calculadora"
                onClick={onClose}
                className="text-slate-400 hover:text-white text-sm font-bold px-2.5 py-1 rounded-lg bg-white/5 hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-400"
              >
                ✕
              </button>
            </div>

            {/* Form */}
            <div className="grid grid-cols-2 gap-4">
              <div>
                <label
                  htmlFor="calc-convention"
                  className="text-xs font-semibold text-slate-400 block mb-1"
                >
                  Convenio Internacional
                </label>
                <select
                  id="calc-convention"
                  value={convention}
                  onChange={(e) => {
                    onConventionChange(e.target.value);
                    if (e.target.value === "MONTREAL_1999") {
                      onModeChange("AIR");
                    }
                    if (e.target.value === "CMR") onModeChange("ROAD");
                    if (
                      e.target.value === "HAGUE_VISBY" ||
                      e.target.value === "HAMBURG"
                    ) {
                      onModeChange("OCEAN");
                    }
                  }}
                  className="w-full bg-slate-950 border border-white/10 rounded-xl px-3 py-2 text-sm text-white focus:outline-none focus:border-rose-500"
                >
                  <option value="HAGUE_VISBY">
                    Hague-Visby Rules (Marítimo 2 DEG/kg)
                  </option>
                  <option value="HAMBURG">
                    Hamburg Rules (Marítimo 2.5 DEG/kg)
                  </option>
                  <option value="MONTREAL_1999">
                    Montreal 1999 (Aéreo 22 DEG/kg)
                  </option>
                  <option value="CMR">
                    CMR Convention (Carretera 8.33 DEG/kg)
                  </option>
                  <option value="CIM_COTIF">
                    CIM / COTIF (Ferrocarril 17 DEG/kg)
                  </option>
                </select>
              </div>

              <div>
                <label
                  htmlFor="calc-mode"
                  className="text-xs font-semibold text-slate-400 block mb-1"
                >
                  Modo de Transporte
                </label>
                <select
                  id="calc-mode"
                  value={mode}
                  onChange={(e) => onModeChange(e.target.value)}
                  className="w-full bg-slate-950 border border-white/10 rounded-xl px-3 py-2 text-sm text-white focus:outline-none focus:border-rose-500"
                >
                  <option value="OCEAN">Marítimo (OCEAN)</option>
                  <option value="AIR">Aéreo (AIR)</option>
                  <option value="ROAD">Carretera (ROAD)</option>
                  <option value="RAIL">Ferrocarril (RAIL)</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-3 gap-3">
              <div>
                <label
                  htmlFor="calc-weight-kg"
                  className="text-xs font-semibold text-slate-400 block mb-1"
                >
                  Peso Dañado (kg)
                </label>
                <Input
                  id="calc-weight-kg"
                  type="number"
                  value={weightKg}
                  onChange={(e) => onWeightKgChange(Number(e.target.value))}
                />
              </div>
              <div>
                <label
                  htmlFor="calc-packages"
                  className="text-xs font-semibold text-slate-400 block mb-1"
                >
                  Bultos / Pallets
                </label>
                <Input
                  id="calc-packages"
                  type="number"
                  value={packages}
                  onChange={(e) => onPackagesChange(Number(e.target.value))}
                />
              </div>
              <div>
                <label
                  htmlFor="calc-claimed-eur"
                  className="text-xs font-semibold text-slate-400 block mb-1"
                >
                  Daño Reclamado (€)
                </label>
                <Input
                  id="calc-claimed-eur"
                  type="number"
                  value={claimedAmount}
                  onChange={(e) =>
                    onClaimedAmountChange(Number(e.target.value))
                  }
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div>
                <label
                  htmlFor="calc-incident-date"
                  className="text-xs font-semibold text-slate-400 block mb-1"
                >
                  Fecha del Siniestro
                </label>
                <Input
                  id="calc-incident-date"
                  type="date"
                  value={incidentDate}
                  onChange={(e) => onIncidentDateChange(e.target.value)}
                />
              </div>
              <div>
                <label
                  htmlFor="calc-delivery-date"
                  className="text-xs font-semibold text-slate-400 block mb-1"
                >
                  Fecha de Entrega
                </label>
                <Input
                  id="calc-delivery-date"
                  type="date"
                  value={deliveryDate}
                  onChange={(e) => onDeliveryDateChange(e.target.value)}
                />
              </div>
            </div>

            <button
              type="button"
              onClick={onCalculate}
              disabled={calculating}
              className="w-full py-3 bg-gradient-to-r from-rose-600 to-amber-600 hover:from-rose-500 hover:to-amber-500 text-white font-bold rounded-2xl shadow-lg transition-all flex items-center justify-center gap-2"
            >
              {calculating ? (
                <div className="animate-spin rounded-full h-4 w-4 border-b-2 border-white"></div>
              ) : (
                <>
                  <Scale size={16} aria-hidden="true" />
                  Calcular Límite DEG y Plazo de Prescripción
                </>
              )}
            </button>

            {/* Result Details */}
            {result && (
              <div className="bg-slate-950 p-4 rounded-2xl border border-white/10 space-y-3 text-xs">
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pb-2 border-b border-white/10">
                  <div>
                    <span className="text-slate-400">Tasa Aplicable:</span>
                    <p className="text-sm font-bold text-white">
                      {result.statutorySdrRatePerKg} DEG/kg
                    </p>
                  </div>
                  <div>
                    <span className="text-slate-400">Límite Legal DEG:</span>
                    <p className="text-sm font-bold text-sky-400">
                      {result.totalStatutoryLimitSdr.toFixed(2)} DEG
                    </p>
                  </div>
                  <div>
                    <span className="text-slate-400">Tope Máximo EUR:</span>
                    <p className="text-sm font-bold text-emerald-400">
                      {result.totalStatutoryLimitEur.toFixed(2)} €
                    </p>
                  </div>
                  <div>
                    <span className="text-slate-400">Plazo Caducidad:</span>
                    <p className="text-sm font-bold text-amber-400">
                      {result.timeBarDays} días
                    </p>
                  </div>
                </div>

                <p className="text-[11px] text-slate-300 leading-relaxed">
                  {result.legalRecommendation}
                </p>
              </div>
            )}
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
