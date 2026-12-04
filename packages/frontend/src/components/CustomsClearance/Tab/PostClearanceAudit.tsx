/**
 * @file PostClearanceAudit.tsx
 * @description Autonomous Customs Post-Clearance Audit (PCA), Prior Disclosure & Statutory Penalty Mitigation UI.
 * Conforms to US CBP 19 U.S.C. § 1592 / § 1484 (Reasonable Care) and EU UCC Art. 42.
 * Connects to live Fastify backend endpoints (/api/customs/pca/audit and /api/customs/pca/prior-disclosure).
 * @module @atlas/frontend/components/CustomsClearance/Tab/PostClearanceAudit
 * @see {@link docs/adr/0059-autonomous-customs-post-clearance-audit-and-penalty-mitigation-engine.md}
 */

import { useState, useEffect } from "react";
import {
  ShieldAlert,
  ShieldCheck,
  FileCheck2,
  AlertTriangle,
  Scale,
  DollarSign,
  TrendingUp,
  FileText,
  Play,
  RotateCcw,
  Loader2,
} from "lucide-react";
import { authFetch } from "../../../lib/api";
import {
  useEngineEvaluations,
  type EngineEvaluationRecord,
} from "../../../hooks/useEngineEvaluations";
import { EngineContextBar } from "../../shared/EngineContextBar";

export interface CustomsDeclarationEntry {
  entryId: string;
  entryDate: string;
  importerOfRecord: string;
  declarant: string;
  declaredHtsCode: string;
  auditHtsCode?: string;
  enteredCustomsValue: number;
  assistsOrRoyaltiesOmitted?: number;
  declaredDutyRate: number;
  auditDutyRate?: number;
  declaredOriginCountry: string;
  auditOriginCountry?: string;
  preferentialOriginClaimed: boolean;
  preferentialOriginValid?: boolean;
  adCvdApplicable?: boolean;
  adCvdRate?: number;
}

export interface DiscrepancyFinding {
  entryId: string;
  type: string;
  description: string;
  declaredValue: number;
  adjustedValue: number;
  dutyShortfall: number;
  adCvdShortfall: number;
  taxShortfall: number;
  totalShortfall: number;
  recommendedCulpability: string;
  statutoryRuleRef: string;
}

export interface StatutoryPenaltyCalculation {
  baselineNonDisclosed: {
    negligencePenalty: number;
    grossNegligencePenalty: number;
    fraudPenalty: number;
    totalExposureNegligence: number;
    totalExposureGrossNegligence: number;
    totalExposureFraud: number;
  };
  priorDisclosureMitigated: {
    statutoryInterestOnly: number;
    mitigatedNegligencePenalty: number;
    mitigatedGrossNegligencePenalty: number;
    mitigatedTotalNegligence: number;
    mitigatedTotalGrossNegligence: number;
    netMitigationSavingsNegligence: number;
    netMitigationSavingsGrossNegligence: number;
  };
  interestRateAnnual: number;
  averageAuditAgeYears: number;
}

export interface ReasonableCareAssessment {
  score: number;
  rating: string;
  demonstratedProngs: string[];
  vulnerabilities: string[];
  correctiveActions: string[];
}

export interface PcaAuditReport {
  auditId: string;
  auditTimestamp: string;
  jurisdiction: string;
  totalEntriesAudited: number;
  entriesWithDiscrepancies: number;
  totalEnteredValue: number;
  totalAdjustedValue: number;
  totalDutyShortfall: number;
  totalAdCvdShortfall: number;
  totalStatutoryShortfall: number;
  discrepancies: DiscrepancyFinding[];
  penaltyCalculations: StatutoryPenaltyCalculation;
  reasonableCare: ReasonableCareAssessment;
  priorDisclosureEligible: boolean;
}

export interface PriorDisclosurePackage {
  packageId: string;
  filingDate: string;
  statutoryBasis: string;
  importerOfRecord: string;
  affectedEntries: string[];
  totalTenderedDuties: number;
  tenderedInterest: number;
  totalPaymentEnclosed: number;
  priorDisclosureSummary: string;
  formalDisclosureLetter: string;
  correctiveJournals: Array<{
    entryId: string;
    originalDutyPaid: number;
    supplementaryDutyOwed: number;
    statutoryInterest: number;
    netPayable: number;
  }>;
}

const DEFAULT_SAMPLE_ENTRIES: CustomsDeclarationEntry[] = [
  {
    entryId: "CBP-7501-884102",
    entryDate: "2025-04-12",
    importerOfRecord: "Atlas Global Logistics LLC",
    declarant: "Atlas Trade Brokerage",
    declaredHtsCode: "8504.40.95",
    auditHtsCode: "8504.40.85",
    enteredCustomsValue: 185000,
    declaredDutyRate: 0.0,
    auditDutyRate: 0.035,
    declaredOriginCountry: "VN",
    preferentialOriginClaimed: false,
  },
  {
    entryId: "CBP-7501-884103",
    entryDate: "2025-06-20",
    importerOfRecord: "Atlas Global Logistics LLC",
    declarant: "Atlas Trade Brokerage",
    declaredHtsCode: "8708.29.50",
    enteredCustomsValue: 92000,
    declaredDutyRate: 0.025,
    assistsOrRoyaltiesOmitted: 28000,
    declaredOriginCountry: "MX",
    preferentialOriginClaimed: true,
    preferentialOriginValid: true,
  },
  {
    entryId: "CBP-7501-884104",
    entryDate: "2025-08-05",
    importerOfRecord: "Atlas Global Logistics LLC",
    declarant: "Atlas Trade Brokerage",
    declaredHtsCode: "7306.30.50",
    enteredCustomsValue: 140000,
    declaredDutyRate: 0.0,
    auditDutyRate: 0.0,
    declaredOriginCountry: "CN",
    preferentialOriginClaimed: false,
    adCvdApplicable: true,
    adCvdRate: 0.224,
  },
  {
    entryId: "CBP-7501-884105",
    entryDate: "2025-09-18",
    importerOfRecord: "Atlas Global Logistics LLC",
    declarant: "Atlas Trade Brokerage",
    declaredHtsCode: "8471.30.01",
    enteredCustomsValue: 210000,
    declaredDutyRate: 0.0,
    auditDutyRate: 0.0,
    declaredOriginCountry: "TW",
    preferentialOriginClaimed: false,
  },
];

export function PostClearanceAudit() {
  const [entries, setEntries] = useState<CustomsDeclarationEntry[]>(
    DEFAULT_SAMPLE_ENTRIES,
  );
  const [jurisdiction, setJurisdiction] = useState<"US_CBP" | "EU_UCC">(
    "US_CBP",
  );
  const [interestRate, setInterestRate] = useState<number>(0.08);
  const [auditReport, setAuditReport] = useState<PcaAuditReport | null>(null);
  const [pdPackage, setPdPackage] = useState<PriorDisclosurePackage | null>(
    null,
  );
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [activeSubTab, setActiveSubTab] = useState<
    "findings" | "penalties" | "disclosure"
  >("findings");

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
  } = useEngineEvaluations({ engineDomain: "CUSTOMS_PCA" });

  const executeAudit = async (
    customEntries: CustomsDeclarationEntry[],
    jur: string,
    rate: number,
  ) => {
    setIsLoading(true);
    try {
      const res = await authFetch("/api/customs/pca/audit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          shipmentId: selectedShipmentId,
          entries: customEntries,
          jurisdiction: jur,
          annualInterestRate: rate,
        }),
      });
      if (res.ok) {
        const data = await res.json();
        setAuditReport(data.report);
        capturePersistenceMeta(data);
      }
    } catch {
      // Offline fallback
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    executeAudit(entries, jurisdiction, interestRate);
  }, []);

  const handleRunAudit = () => {
    executeAudit(entries, jurisdiction, interestRate);
    setPdPackage(null);
  };

  const handleGeneratePriorDisclosure = async () => {
    setIsLoading(true);
    try {
      const res = await authFetch("/api/customs/pca/prior-disclosure", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          shipmentId: selectedShipmentId,
          entries,
          jurisdiction,
          annualInterestRate: interestRate,
          importerName: "Atlas Global Logistics LLC",
        }),
      });
      if (res.ok) {
        const data = await res.json();
        setPdPackage(data.priorDisclosurePackage);
        setActiveSubTab("disclosure");
        capturePersistenceMeta(data);
      }
    } catch {
      // Offline fallback
    } finally {
      setIsLoading(false);
    }
  };

  const handleLoadSavedEvaluation = (record: EngineEvaluationRecord) => {
    const resObj = record.resultPayload as Record<string, unknown>;
    if (record.engineAction === "prior-disclosure") {
      if (resObj.auditReport) {
        setAuditReport(resObj.auditReport as unknown as PcaAuditReport);
      }
      if (resObj.priorDisclosurePackage) {
        setPdPackage(
          resObj.priorDisclosurePackage as unknown as PriorDisclosurePackage,
        );
        setActiveSubTab("disclosure");
      }
    } else {
      setAuditReport(resObj as unknown as PcaAuditReport);
      setActiveSubTab("findings");
    }
  };

  const handleReset = () => {
    setEntries(DEFAULT_SAMPLE_ENTRIES);
    setJurisdiction("US_CBP");
    setInterestRate(0.08);
    executeAudit(DEFAULT_SAMPLE_ENTRIES, "US_CBP", 0.08);
    setPdPackage(null);
    setActiveSubTab("findings");
  };

  return (
    <div className="flex-1 flex flex-col p-6 space-y-6 overflow-y-auto custom-scrollbar">
      <EngineContextBar
        engineLabel="ADR 0059 Post-Clearance Audit"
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

      {/* Title & Controls Bar */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-white/10 pb-4">
        <div>
          <div className="flex items-center gap-2">
            <span className="px-2.5 py-0.5 rounded text-[11px] font-bold tracking-wider uppercase bg-amber-500/20 text-amber-300 border border-amber-500/30">
              19 U.S.C. § 1592 / EU UCC Art. 42
            </span>
            <span className="px-2.5 py-0.5 rounded text-[11px] font-bold tracking-wider uppercase bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">
              19 U.S.C. § 1484 Reasonable Care
            </span>
          </div>
          <h2 className="text-2xl font-black text-white mt-1 flex items-center gap-2">
            <Scale className="w-6 h-6 text-amber-400" />
            Auditoría Aduanera Post-Despacho (PCA) & Mitigación de Sanciones
          </h2>
          <p className="text-slate-400 text-xs mt-1">
            Detección autónoma de subclasificación arancelaria, omisión de
            asistencias OMC Art. 8, evasión AD/CVD y cálculo de Prior
            Disclosure.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <select
            value={jurisdiction}
            onChange={(e) =>
              setJurisdiction(e.target.value as "US_CBP" | "EU_UCC")
            }
            className="bg-slate-800 border border-slate-700 text-slate-200 text-xs rounded-xl px-3 py-2 font-medium focus:ring-1 focus:ring-amber-500"
          >
            <option value="US_CBP">US CBP (19 U.S.C. § 1592)</option>
            <option value="EU_UCC">EU UCC (Art. 42 & Art. 71)</option>
          </select>

          <button
            onClick={handleRunAudit}
            disabled={isLoading}
            className="flex items-center gap-1.5 px-3.5 py-2 bg-amber-600 hover:bg-amber-500 disabled:opacity-50 text-white font-bold text-xs rounded-xl transition-all shadow-lg shadow-amber-600/20 active:scale-95"
          >
            {isLoading ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Play className="w-3.5 h-3.5" />
            )}
            Ejecutar Auditoría
          </button>

          <button
            onClick={handleReset}
            className="flex items-center gap-1.5 px-3 py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-bold rounded-xl transition-all"
          >
            <RotateCcw className="w-3.5 h-3.5" /> Reset
          </button>
        </div>
      </div>

      {/* Top Metric Cards */}
      {auditReport && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="bg-slate-900/80 border border-white/5 rounded-2xl p-4 shadow-xl">
            <div className="flex items-center justify-between text-slate-400 text-xs font-semibold">
              <span>Declaraciones Auditadas</span>
              <FileCheck2 className="w-4 h-4 text-blue-400" />
            </div>
            <div className="text-2xl font-black text-white mt-2">
              {auditReport.totalEntriesAudited}{" "}
              <span className="text-xs font-normal text-rose-400">
                ({auditReport.entriesWithDiscrepancies} con hallazgos)
              </span>
            </div>
            <div className="text-[11px] text-slate-400 mt-1">
              Valor en Aduana: ${auditReport.totalEnteredValue.toLocaleString()}{" "}
              USD
            </div>
          </div>

          <div className="bg-slate-900/80 border border-white/5 rounded-2xl p-4 shadow-xl">
            <div className="flex items-center justify-between text-slate-400 text-xs font-semibold">
              <span>Deuda Arancelaria Descubierta</span>
              <DollarSign className="w-4 h-4 text-rose-400" />
            </div>
            <div className="text-2xl font-black text-rose-400 mt-2">
              ${auditReport.totalStatutoryShortfall.toLocaleString()} USD
            </div>
            <div className="text-[11px] text-slate-400 mt-1">
              Arancel: ${auditReport.totalDutyShortfall.toLocaleString()} |
              AD/CVD: ${auditReport.totalAdCvdShortfall.toLocaleString()}
            </div>
          </div>

          <div className="bg-slate-900/80 border border-white/5 rounded-2xl p-4 shadow-xl">
            <div className="flex items-center justify-between text-slate-400 text-xs font-semibold">
              <span>Ahorro Mitigado Prior Disclosure</span>
              <TrendingUp className="w-4 h-4 text-emerald-400" />
            </div>
            <div className="text-2xl font-black text-emerald-400 mt-2">
              $
              {auditReport.penaltyCalculations.priorDisclosureMitigated.netMitigationSavingsGrossNegligence.toLocaleString()}{" "}
              USD
            </div>
            <div className="text-[11px] text-slate-400 mt-1">
              Interés IRS § 6621: $
              {auditReport.penaltyCalculations.priorDisclosureMitigated.statutoryInterestOnly.toLocaleString()}
            </div>
          </div>

          <div className="bg-slate-900/80 border border-white/5 rounded-2xl p-4 shadow-xl">
            <div className="flex items-center justify-between text-slate-400 text-xs font-semibold">
              <span>Score Reasonable Care</span>
              <ShieldCheck className="w-4 h-4 text-indigo-400" />
            </div>
            <div className="flex items-baseline gap-2 mt-2">
              <span className="text-2xl font-black text-white">
                {auditReport.reasonableCare.score}
              </span>
              <span className="text-xs text-slate-400">/ 100</span>
              <span
                className={`text-[10px] font-bold px-2 py-0.5 rounded uppercase ${
                  auditReport.reasonableCare.rating === "EXEMPLARY"
                    ? "bg-emerald-500/20 text-emerald-300"
                    : auditReport.reasonableCare.rating === "SATISFACTORY"
                      ? "bg-blue-500/20 text-blue-300"
                      : "bg-rose-500/20 text-rose-300"
                }`}
              >
                {auditReport.reasonableCare.rating}
              </span>
            </div>
            <div className="text-[11px] text-slate-400 mt-1">
              19 U.S.C. § 1484 Cumplimiento Debida Diligencia
            </div>
          </div>
        </div>
      )}

      {/* Sub Tabs */}
      <div className="flex items-center justify-between border-b border-white/10 pb-2">
        <div className="flex items-center gap-2">
          <button
            onClick={() => setActiveSubTab("findings")}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition-all ${
              activeSubTab === "findings"
                ? "bg-amber-600 text-white shadow-md shadow-amber-600/30"
                : "bg-slate-900 border border-slate-800 text-slate-400 hover:text-slate-200"
            }`}
          >
            Hallazgos de Auditoría ({auditReport?.discrepancies.length ?? 0})
          </button>
          <button
            onClick={() => setActiveSubTab("penalties")}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition-all ${
              activeSubTab === "penalties"
                ? "bg-rose-600 text-white shadow-md shadow-rose-600/30"
                : "bg-slate-900 border border-slate-800 text-slate-400 hover:text-slate-200"
            }`}
          >
            Matriz de Sanciones 19 U.S.C. § 1592
          </button>
          <button
            onClick={() => setActiveSubTab("disclosure")}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition-all ${
              activeSubTab === "disclosure"
                ? "bg-emerald-600 text-white shadow-md shadow-emerald-600/30"
                : "bg-slate-900 border border-slate-800 text-slate-400 hover:text-slate-200"
            }`}
          >
            Dossier Prior Disclosure (1592(c)(4))
          </button>
        </div>

        {auditReport && auditReport.priorDisclosureEligible && (
          <button
            onClick={handleGeneratePriorDisclosure}
            disabled={isLoading}
            className="flex items-center gap-1.5 px-3 py-1.5 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-bold rounded-lg transition-all shadow-md shadow-emerald-600/20"
          >
            <FileText className="w-3.5 h-3.5" /> Generar Escrito Prior
            Disclosure
          </button>
        )}
      </div>

      {/* Tab 1: Findings Table */}
      {activeSubTab === "findings" && auditReport && (
        <div className="bg-slate-900/60 border border-white/5 rounded-2xl p-5 shadow-xl">
          <h3 className="text-sm font-bold text-white mb-3 flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-amber-400" />
            Discrepancias Detectadas en Declaraciones Aduaneras
          </h3>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs text-slate-300">
              <thead className="text-[11px] uppercase tracking-wider text-slate-400 border-b border-white/10 bg-slate-950/40">
                <tr>
                  <th className="py-2.5 px-3">Entrada / DUA</th>
                  <th className="py-2.5 px-3">Tipo Infracción</th>
                  <th className="py-2.5 px-3">Descripción Hallazgo</th>
                  <th className="py-2.5 px-3 text-right">Deuda Arancelaria</th>
                  <th className="py-2.5 px-3 text-center">
                    Culpabilidad Sugerida
                  </th>
                  <th className="py-2.5 px-3">Base Estatutaria</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/5 font-mono">
                {auditReport.discrepancies.map(
                  (d: DiscrepancyFinding, idx: number) => (
                    <tr
                      key={idx}
                      className="hover:bg-white/5 transition-colors"
                    >
                      <td className="py-3 px-3 font-bold text-white">
                        {d.entryId}
                      </td>
                      <td className="py-3 px-3">
                        <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-amber-500/20 text-amber-300 border border-amber-500/30">
                          {d.type}
                        </span>
                      </td>
                      <td className="py-3 px-3 font-sans text-slate-300 text-xs">
                        {d.description}
                      </td>
                      <td className="py-3 px-3 text-right font-bold text-rose-400">
                        ${d.totalShortfall.toLocaleString()} USD
                      </td>
                      <td className="py-3 px-3 text-center">
                        <span
                          className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                            d.recommendedCulpability === "GROSS_NEGLIGENCE"
                              ? "bg-rose-500/20 text-rose-300 border border-rose-500/30"
                              : "bg-blue-500/20 text-blue-300 border border-blue-500/30"
                          }`}
                        >
                          {d.recommendedCulpability}
                        </span>
                      </td>
                      <td className="py-3 px-3 text-slate-400 text-[11px]">
                        {d.statutoryRuleRef}
                      </td>
                    </tr>
                  ),
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Tab 2: Penalty Exposure Matrix */}
      {activeSubTab === "penalties" && auditReport && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <div className="bg-slate-900/60 border border-rose-500/20 rounded-2xl p-5 shadow-xl">
            <h3 className="text-sm font-bold text-rose-400 mb-3 flex items-center gap-2">
              <ShieldAlert className="w-4 h-4 text-rose-400" />
              Exposición Sin Declarar (Auditoría CBP Ordinaria)
            </h3>
            <p className="text-slate-400 text-xs mb-4">
              Sanciones estatutarias máximas aplicadas por la Aduana si la
              infracción es descubierta de oficio.
            </p>

            <div className="space-y-3 font-mono text-xs">
              <div className="flex justify-between items-center p-3 rounded-xl bg-slate-950/60 border border-white/5">
                <span className="text-slate-300">
                  Negligencia Simple (2x Deuda):
                </span>
                <span className="font-bold text-rose-300">
                  $
                  {auditReport.penaltyCalculations.baselineNonDisclosed.negligencePenalty.toLocaleString()}{" "}
                  USD
                </span>
              </div>
              <div className="flex justify-between items-center p-3 rounded-xl bg-slate-950/60 border border-white/5">
                <span className="text-slate-300">
                  Negligencia Grave (4x Deuda):
                </span>
                <span className="font-bold text-rose-400">
                  $
                  {auditReport.penaltyCalculations.baselineNonDisclosed.grossNegligencePenalty.toLocaleString()}{" "}
                  USD
                </span>
              </div>
              <div className="flex justify-between items-center p-3 rounded-xl bg-slate-950/60 border border-white/5">
                <span className="text-slate-300">
                  Fraude Estatutario (100% Valor):
                </span>
                <span className="font-bold text-rose-500">
                  $
                  {auditReport.penaltyCalculations.baselineNonDisclosed.fraudPenalty.toLocaleString()}{" "}
                  USD
                </span>
              </div>
              <div className="pt-2 border-t border-white/10 flex justify-between items-center font-bold">
                <span className="text-white">
                  Riesgo Total Negligencia Grave:
                </span>
                <span className="text-rose-400 text-sm">
                  $
                  {auditReport.penaltyCalculations.baselineNonDisclosed.totalExposureGrossNegligence.toLocaleString()}{" "}
                  USD
                </span>
              </div>
            </div>
          </div>

          <div className="bg-slate-900/60 border border-emerald-500/20 rounded-2xl p-5 shadow-xl">
            <h3 className="text-sm font-bold text-emerald-400 mb-3 flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-emerald-400" />
              Protección Prior Disclosure (19 U.S.C. § 1592(c)(4))
            </h3>
            <p className="text-slate-400 text-xs mb-4">
              Al presentar declaración voluntaria espontánea, la sanción
              económica se mitiga estatutariamente a sólo intereses.
            </p>

            <div className="space-y-3 font-mono text-xs">
              <div className="flex justify-between items-center p-3 rounded-xl bg-slate-950/60 border border-white/5">
                <span className="text-slate-300">
                  Deuda Principal a Subsanar:
                </span>
                <span className="font-bold text-white">
                  ${auditReport.totalStatutoryShortfall.toLocaleString()} USD
                </span>
              </div>
              <div className="flex justify-between items-center p-3 rounded-xl bg-slate-950/60 border border-white/5">
                <span className="text-slate-300">
                  Interés Legal Compuesto (IRS § 6621):
                </span>
                <span className="font-bold text-amber-300">
                  $
                  {auditReport.penaltyCalculations.priorDisclosureMitigated.statutoryInterestOnly.toLocaleString()}{" "}
                  USD
                </span>
              </div>
              <div className="flex justify-between items-center p-3 rounded-xl bg-slate-950/60 border border-white/5">
                <span className="text-slate-300">
                  Sanción Residual Prior Disclosure:
                </span>
                <span className="font-bold text-emerald-300">
                  $0.00 USD (Inmunidad)
                </span>
              </div>
              <div className="pt-2 border-t border-white/10 flex justify-between items-center font-bold">
                <span className="text-white">Ahorro Neto en Sanciones:</span>
                <span className="text-emerald-400 text-sm">
                  +$
                  {auditReport.penaltyCalculations.priorDisclosureMitigated.netMitigationSavingsGrossNegligence.toLocaleString()}{" "}
                  USD
                </span>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Tab 3: Prior Disclosure Document */}
      {activeSubTab === "disclosure" && (
        <div className="bg-slate-900/60 border border-white/5 rounded-2xl p-5 shadow-xl">
          {pdPackage ? (
            <div>
              <div className="flex items-center justify-between mb-4">
                <h3 className="text-sm font-bold text-emerald-400 flex items-center gap-2">
                  <FileText className="w-4 h-4 text-emerald-400" />
                  Escrito Oficial de Declaración Voluntaria (CBP Form Prior
                  Disclosure)
                </h3>
                <span className="text-xs font-mono text-slate-400">
                  ID: {pdPackage.packageId}
                </span>
              </div>

              <div className="bg-slate-950 p-4 rounded-xl border border-white/10 font-mono text-xs text-slate-300 whitespace-pre-wrap leading-relaxed max-h-96 overflow-y-auto custom-scrollbar">
                {pdPackage.formalDisclosureLetter}
              </div>

              <h4 className="text-xs font-bold text-white mt-6 mb-3">
                Liquidación Contable Correctiva por Entrada
              </h4>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs text-slate-300 font-mono">
                  <thead className="text-[11px] uppercase tracking-wider text-slate-400 border-b border-white/10 bg-slate-950/40">
                    <tr>
                      <th className="py-2 px-3">Entrada Aduanera</th>
                      <th className="py-2 px-3 text-right">
                        Arancel Suplementario
                      </th>
                      <th className="py-2 px-3 text-right">
                        Interés Compuesto
                      </th>
                      <th className="py-2 px-3 text-right">Total a Liquidar</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/5">
                    {pdPackage.correctiveJournals.map(
                      (
                        j: {
                          entryId: string;
                          originalDutyPaid: number;
                          supplementaryDutyOwed: number;
                          statutoryInterest: number;
                          netPayable: number;
                        },
                        i: number,
                      ) => (
                        <tr key={i} className="hover:bg-white/5">
                          <td className="py-2.5 px-3 font-bold text-white">
                            {j.entryId}
                          </td>
                          <td className="py-2.5 px-3 text-right">
                            ${j.supplementaryDutyOwed.toLocaleString()} USD
                          </td>
                          <td className="py-2.5 px-3 text-right text-amber-300">
                            ${j.statutoryInterest.toLocaleString()} USD
                          </td>
                          <td className="py-2.5 px-3 text-right font-bold text-emerald-400">
                            ${j.netPayable.toLocaleString()} USD
                          </td>
                        </tr>
                      ),
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          ) : (
            <div className="text-center py-12 text-slate-400 text-xs">
              <FileCheck2 className="w-8 h-8 text-slate-500 mx-auto mb-3" />
              Pulse en <strong>Generar Escrito Prior Disclosure</strong> para
              consolidar las declaraciones con discrepancias y redactar el
              paquete legal.
            </div>
          )}
        </div>
      )}
    </div>
  );
}
