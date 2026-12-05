/**
 * @file Dossier.tsx
 * @description Formal valuation dossier sub-tab: dossier generation and XML output with copy-to-clipboard.
 * @module @atlas/frontend/components/CustomsClearance/Tab/ValuationTransferPricing/Panel/Dossier
 * @see ../../ValuationTransferPricing.tsx
 */

import { FileText, Copy, Check, RefreshCw } from "lucide-react";
import type { ValuationCockpit } from "../useCockpit";

export const DossierPanel = ({ vtp }: { vtp: ValuationCockpit }) => {
  const {
    isGeneratingDossier,
    dossier,
    copiedDossier,
    handleGenerateDossier,
    copyToClipboard,
  } = vtp;

  return (
    <div className="space-y-6">
      <div className="bg-slate-900/60 border border-slate-800 rounded-2xl p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-800 pb-3">
          <div>
            <h3 className="text-sm font-bold text-white flex items-center gap-2">
              <FileText className="w-4 h-4 text-emerald-400" /> Generador de
              Expediente Administrativo & Sobre XML OMA
            </h3>
            <p className="text-xs text-slate-400 mt-0.5">
              Genera la memoria técnica legal, liquidación de partidas y el
              mensaje XML estandarizado para presentación telemática.
            </p>
          </div>
          <button
            onClick={handleGenerateDossier}
            disabled={isGeneratingDossier}
            className="px-4 py-2 bg-emerald-600 hover:bg-emerald-500 font-bold text-white text-xs rounded-xl shadow-lg shadow-emerald-600/30 flex items-center gap-2 transition-all active:scale-95"
          >
            {isGeneratingDossier ? (
              <RefreshCw className="w-4 h-4 animate-spin" />
            ) : (
              <FileText className="w-4 h-4" />
            )}
            Compilar Expediente Oficial
          </button>
        </div>

        {dossier ? (
          <div className="space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <div className="p-3 bg-slate-950 rounded-xl border border-slate-800">
                <span className="text-[10px] text-slate-400 uppercase font-semibold block">
                  Expediente & Hash
                </span>
                <span className="text-xs font-bold text-white font-mono block mt-0.5">
                  {dossier.dossierReference}
                </span>
                <span className="text-[10px] text-emerald-400 font-mono block">
                  {dossier.auditTrailHash}
                </span>
              </div>
              <div className="p-3 bg-slate-950 rounded-xl border border-slate-800">
                <span className="text-[10px] text-slate-400 uppercase font-semibold block">
                  Autoridad Aduanera
                </span>
                <span className="text-xs font-bold text-white block mt-0.5">
                  {dossier.customsAuthorityCode}
                </span>
                <span className="text-[10px] text-slate-400 block">
                  {dossier.applicantCompany}
                </span>
              </div>
              <div className="p-3 bg-slate-950 rounded-xl border border-slate-800">
                <span className="text-[10px] text-slate-400 uppercase font-semibold block">
                  Impacto Neto en Caja
                </span>
                <span className="text-base font-black text-emerald-400 font-mono block">
                  {dossier.netFinancialExposure.netCashImpact.toLocaleString()}{" "}
                  {dossier.netFinancialExposure.currency}
                </span>
              </div>
            </div>

            <div className="p-3 bg-slate-950 border border-slate-800 rounded-xl text-xs space-y-1">
              <span className="font-bold text-slate-300 block">
                Resumen Ejecutivo Oficial:
              </span>
              <p className="text-slate-400 leading-relaxed">
                {dossier.executiveSummary}
              </p>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-slate-300">
                  Sobre Electrónico XML (Norma OMA / WCO):
                </span>
                <button
                  onClick={() =>
                    copyToClipboard(dossier.xmlDeclarationEnvelope)
                  }
                  className="flex items-center gap-1.5 px-3 py-1 bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs rounded-lg transition-all"
                >
                  {copiedDossier ? (
                    <Check className="w-3.5 h-3.5 text-emerald-400" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                  {copiedDossier ? "Copiado!" : "Copiar XML"}
                </button>
              </div>
              <pre className="p-4 bg-slate-950 rounded-xl border border-slate-800 text-emerald-400 font-mono text-[11px] overflow-x-auto max-h-72">
                {dossier.xmlDeclarationEnvelope}
              </pre>
            </div>
          </div>
        ) : (
          <div className="p-8 text-center text-slate-500 text-xs">
            Haga clic en &quot;Compilar Expediente Oficial&quot; para generar el
            informe administrativo y el mensaje telemático.
          </div>
        )}
      </div>
    </div>
  );
};
