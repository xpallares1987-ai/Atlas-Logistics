/**
 * @file Fixtures.tsx
 * @description Charter party fixtures master-detail tab panel.
 * @module @atlas/frontend/components/Chartering/Tab
 * @see {@link docs/adr/0020-modular-frontend-decomposition-and-naming-standards.md}
 */

import { Ship, Download, Building2, ShieldCheck } from "lucide-react";
import { Card, CardHeader, CardTitle, CardContent } from "../../ui/Card";
import { Button } from "../../ui/Button";
import type { FixtureRecord } from "../types";

export interface FixturesProps {
  fixtures: FixtureRecord[];
  selectedFixture: FixtureRecord | null;
  isLoading: boolean;
  onSelectFixture: (fixture: FixtureRecord) => void;
}

export function Fixtures({
  fixtures,
  selectedFixture,
  isLoading,
  onSelectFixture,
}: FixturesProps) {
  if (isLoading) {
    return (
      <div className="p-6 text-xs text-slate-400">
        Cargando pólizas Charter Party desde SQLite...
      </div>
    );
  }

  if (fixtures.length === 0 || !selectedFixture) {
    return (
      <div className="p-6 rounded-xl border border-slate-800 bg-slate-900/40 text-xs text-slate-400 text-center">
        No hay contratos de fletamento registrados.
      </div>
    );
  }

  return (
    <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
      <div className="lg:col-span-1 space-y-4">
        <h3 className="text-sm font-semibold text-slate-300">
          Contratos & Fixtures Registrados
        </h3>
        <div className="space-y-3">
          {fixtures.map((f) => (
            <div
              key={f.id}
              role="button"
              tabIndex={0}
              onClick={() => onSelectFixture(f)}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  onSelectFixture(f);
                }
              }}
              className={`p-4 rounded-xl border cursor-pointer transition-all ${
                selectedFixture.id === f.id
                  ? "bg-sky-500/10 border-sky-500/40 shadow-lg shadow-sky-500/5"
                  : "bg-slate-900/40 border-slate-800 hover:border-slate-700"
              }`}
            >
              <div className="flex justify-between items-start">
                <span className="font-bold text-sm text-slate-100">
                  {f.fixtureReference}
                </span>
                <span className="text-[10px] px-2 py-0.5 rounded-full bg-slate-800 text-sky-300 border border-slate-700 font-mono">
                  {f.contractForm}
                </span>
              </div>
              <p className="text-xs text-slate-400 mt-1 flex items-center gap-1.5">
                <Ship className="w-3.5 h-3.5 text-sky-400" />
                {f.vesselName} ({f.flagState})
              </p>
              <div className="mt-3 pt-3 border-t border-slate-800/80 flex justify-between text-xs text-slate-400">
                <span>
                  {f.charterType === "VOYAGE_CHARTER"
                    ? "Voyage FIOST"
                    : "Time Charter"}
                </span>
                <span className="font-semibold text-slate-300">
                  {f.charterType === "VOYAGE_CHARTER"
                    ? `$${f.freightRateUsdPerMt}/MT`
                    : `$${f.dailyHireRateUsd}/día`}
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
                <Building2 className="w-4 h-4 text-sky-400" />
                Detalle del Contrato: {selectedFixture.fixtureReference}
              </CardTitle>
              <span className="text-xs px-2.5 py-1 rounded-md bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
                {selectedFixture.status}
              </span>
            </div>
          </CardHeader>
          <CardContent className="p-5 space-y-5">
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-4 text-xs">
              <div>
                <span className="text-slate-500 block">
                  Armador / Disponent Owner
                </span>
                <span className="font-semibold text-slate-200">
                  {selectedFixture.ownerName}
                </span>
              </div>
              <div>
                <span className="text-slate-500 block">
                  Fletador / Charterer
                </span>
                <span className="font-semibold text-slate-200">
                  {selectedFixture.chartererName}
                </span>
              </div>
              <div>
                <span className="text-slate-500 block">Buque (IMO)</span>
                <span className="font-semibold text-slate-200">
                  {selectedFixture.vesselName} ({selectedFixture.imoNumber})
                </span>
              </div>
              <div>
                <span className="text-slate-500 block">Carga & Cantidad</span>
                <span className="font-semibold text-slate-200">
                  {selectedFixture.cargoQuantityMt.toLocaleString()} MT (
                  {selectedFixture.cargoDescription})
                </span>
              </div>
              <div>
                <span className="text-slate-500 block">
                  Puertos (Carga / Descarga)
                </span>
                <span className="font-semibold text-slate-200">
                  {selectedFixture.loadingPort} ➔{" "}
                  {selectedFixture.dischargingPort}
                </span>
              </div>
              <div>
                <span className="text-slate-500 block">Ventana Laycan</span>
                <span className="font-semibold text-slate-200">
                  {selectedFixture.laycanStart} a {selectedFixture.laycanEnd}
                </span>
              </div>
            </div>

            <div className="p-4 bg-slate-950/60 rounded-xl border border-slate-800 space-y-3">
              <h4 className="text-xs font-bold text-sky-400 flex items-center gap-1.5">
                <ShieldCheck className="w-3.5 h-3.5" />
                Términos de Plancha, Demoras y Cláusulas Marítimas
              </h4>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                <div>
                  <span className="text-slate-500 block">Régimen Plancha</span>
                  <span className="font-semibold text-slate-200">
                    {selectedFixture.laytimeTerms}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500 block">Tasa de Carga</span>
                  <span className="font-semibold text-slate-200">
                    {selectedFixture.loadRateMtPerDay} MT/WWD
                  </span>
                </div>
                <div>
                  <span className="text-slate-500 block">Demurrage Rate</span>
                  <span className="font-semibold text-rose-400">
                    ${selectedFixture.demurrageRateUsdPerDay.toLocaleString()}{" "}
                    USD/d
                  </span>
                </div>
                <div>
                  <span className="text-slate-500 block">
                    Despatch Rate (ATS)
                  </span>
                  <span className="font-semibold text-emerald-400">
                    ${selectedFixture.despatchRateUsdPerDay.toLocaleString()}{" "}
                    USD/d
                  </span>
                </div>
              </div>
            </div>

            <div className="flex gap-3 pt-2">
              <Button
                onClick={() =>
                  window.open(
                    `/api/chartering/fixtures/${selectedFixture.id}/fixture-pdf`,
                    "_blank",
                  )
                }
                className="bg-sky-600 hover:bg-sky-500 text-white text-xs flex items-center gap-1.5"
              >
                <Download className="w-3.5 h-3.5" />
                Descargar Póliza / Fixture Recap PDF
              </Button>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
