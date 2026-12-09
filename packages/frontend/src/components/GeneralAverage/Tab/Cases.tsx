/**
 * @file Cases.tsx
 * @description General average case register and declaration detail tab.
 * @module @atlas/frontend/components/GeneralAverage/Tab
 * @see {@link docs/adr/0020-frontend-modular-decomposition.md}
 */

import { Flame, Ship, Download, Building2, Scale } from "lucide-react";
import { Card, CardHeader, CardTitle, CardContent } from "../../ui/Card";
import { Button } from "../../ui/Button";
import type { GaCaseRecord } from "../types";

interface CasesProps {
  cases: GaCaseRecord[];
  selectedCase: GaCaseRecord;
  onSelectCase: (gaCase: GaCaseRecord) => void;
}

export function Cases({ cases, selectedCase, onSelectCase }: CasesProps) {
  return (
    <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
      <div className="lg:col-span-1 space-y-4">
        <h3 className="text-sm font-semibold text-slate-300">
          Expedientes de Avería Gruesa
        </h3>
        <div className="space-y-3">
          {cases.map((c) => (
            <div
              key={c.id}
              role="button"
              tabIndex={0}
              onClick={() => onSelectCase(c)}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  onSelectCase(c);
                }
              }}
              className={`p-4 rounded-xl border cursor-pointer transition-all ${
                selectedCase.id === c.id
                  ? "bg-rose-500/10 border-rose-500/40 shadow-lg shadow-rose-500/5"
                  : "bg-slate-900/40 border-slate-800 hover:border-slate-700"
              }`}
            >
              <div className="flex justify-between items-start">
                <span className="font-bold text-sm text-slate-100">
                  {c.caseReference}
                </span>
                <span className="text-[10px] px-2 py-0.5 rounded-full bg-slate-800 text-rose-300 border border-slate-700 font-mono">
                  {c.casualtyType?.replace(/_/g, " ")}
                </span>
              </div>
              <p className="text-xs text-slate-400 mt-1 flex items-center gap-1.5">
                <Ship className="w-3.5 h-3.5 text-rose-400" />
                {c.vesselName} ({c.flagState})
              </p>
              <div className="mt-3 pt-3 border-t border-slate-800/80 flex justify-between text-xs text-slate-400">
                <span>{c.portOfRefuge}</span>
                <span className="font-semibold text-slate-300">
                  Cuota Est.: {c.estimatedContributionPercentage}%
                </span>
              </div>
            </div>
          ))}
        </div>
      </div>

      <div className="lg:col-span-2">
        <Card className="bg-slate-900/50 border-slate-800">
          <CardHeader className="pb-3 border-b border-slate-800">
            <div className="flex justify-between items-center">
              <CardTitle className="text-base text-slate-100 flex items-center gap-2">
                <Building2 className="w-4 h-4 text-rose-400" />
                Expediente: {selectedCase.caseReference} —{" "}
                {selectedCase.vesselName}
              </CardTitle>
              <span className="text-xs px-2.5 py-1 rounded-md bg-rose-500/10 text-rose-400 border border-rose-500/20">
                {selectedCase.status}
              </span>
            </div>
          </CardHeader>
          <CardContent className="p-5 space-y-5">
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-4 text-xs">
              <div>
                <span className="text-slate-500 block">
                  Armador / Propietario
                </span>
                <span className="font-semibold text-slate-200">
                  {selectedCase.shipownerName}
                </span>
              </div>
              <div>
                <span className="text-slate-500 block">Capitán al Mando</span>
                <span className="font-semibold text-slate-200">
                  {selectedCase.masterName}
                </span>
              </div>
              <div>
                <span className="text-slate-500 block">
                  Fecha y Lugar Siniestro
                </span>
                <span className="font-semibold text-slate-200">
                  {selectedCase.casualtyDate} ({selectedCase.casualtyLocation})
                </span>
              </div>
              <div>
                <span className="text-slate-500 block">
                  Viaje (Origen ➔ Destino)
                </span>
                <span className="font-semibold text-slate-200">
                  {selectedCase.voyageOrigin} ➔ {selectedCase.voyageDestination}
                </span>
              </div>
              <div>
                <span className="text-slate-500 block">Puerto de Refugio</span>
                <span className="font-semibold text-slate-200">
                  {selectedCase.portOfRefuge}
                </span>
              </div>
              <div>
                <span className="text-slate-500 block">
                  Contrato de Salvamento
                </span>
                <span className="font-semibold text-slate-200">
                  {selectedCase.salvageContractType?.replace(/_/g, " ")} (
                  {selectedCase.salvorName})
                </span>
              </div>
            </div>

            <div className="p-4 bg-slate-950/60 rounded-xl border border-slate-800 space-y-2.5">
              <h4 className="text-xs font-bold text-rose-400 flex items-center gap-1.5">
                <Flame className="w-3.5 h-3.5" />
                Relato de la Emergencia & Protesta de Mar Notarial
              </h4>
              <p className="text-xs text-slate-300 leading-relaxed">
                {selectedCase.declarationNarrative}
              </p>
            </div>

            <div className="p-4 bg-slate-950/60 rounded-xl border border-slate-800 space-y-2">
              <h4 className="text-xs font-bold text-slate-300 flex items-center gap-1.5">
                <Scale className="w-3.5 h-3.5 text-indigo-400" />
                Liquidador de Averías Designado (Average Adjusters)
              </h4>
              <div className="grid grid-cols-2 gap-3 text-xs">
                <div>
                  <span className="text-slate-500 block">Firma Ajustadora</span>
                  <span className="font-semibold text-slate-200">
                    {selectedCase.averageAdjusterFirm}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500 block">
                    Ajustador Principal
                  </span>
                  <span className="font-semibold text-slate-200">
                    {selectedCase.leadAdjusterName}
                  </span>
                </div>
              </div>
            </div>

            <div className="flex gap-3 pt-2">
              <Button
                onClick={() =>
                  window.open(
                    `/api/general-average/cases/${selectedCase.id}/declaration-pdf`,
                    "_blank",
                  )
                }
                className="bg-rose-600 hover:bg-rose-500 text-white text-xs flex items-center gap-1.5"
              >
                <Download className="w-3.5 h-3.5" />
                Descargar Declaración Notarial de Avería Gruesa PDF
              </Button>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
