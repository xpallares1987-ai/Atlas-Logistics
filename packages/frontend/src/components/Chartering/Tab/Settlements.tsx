/**
 * @file Settlements.tsx
 * @description Time Charter hire & off-hire settlement calculator tab panel.
 * @module @atlas/frontend/components/Chartering/Tab
 * @see {@link docs/adr/0020-modular-frontend-decomposition-and-naming-standards.md}
 */

import { Clock, Download } from "lucide-react";
import { Card, CardHeader, CardTitle, CardContent } from "../../ui/Card";
import { Button } from "../../ui/Button";
import { resolveApiUrl } from "../../../hooks/useApiQuery";
import type { FixtureRecord } from "../types";

export interface SettlementsProps {
  fixtures: FixtureRecord[];
  selectedFixture: FixtureRecord | null;
  tcDays: number;
  setTcDays: (val: number) => void;
  tcHireRate: number;
  setTcHireRate: (val: number) => void;
  tcOffHireDays: number;
  setTcOffHireDays: (val: number) => void;
  tcVlsfoMt: number;
  setTcVlsfoMt: (val: number) => void;
  tcGrossHire: number;
  tcHireDeduction: number;
  tcBunkerCost: number;
  tcNetPayable: number;
}

export function Settlements({
  fixtures,
  selectedFixture,
  tcDays,
  setTcDays,
  tcHireRate,
  setTcHireRate,
  tcOffHireDays,
  setTcOffHireDays,
  tcVlsfoMt,
  setTcVlsfoMt,
  tcGrossHire,
  tcHireDeduction,
  tcBunkerCost,
  tcNetPayable,
}: SettlementsProps) {
  return (
    <div className="space-y-6">
      <Card className="bg-slate-900/50 border-slate-800">
        <CardHeader className="pb-3 border-b border-slate-800">
          <CardTitle className="text-base text-slate-100 flex items-center gap-2">
            <Clock className="w-4 h-4 text-indigo-400" />
            Auditoría de Fletamento por Tiempo (Time Charter Hire & Off-Hire
            Statement)
          </CardTitle>
        </CardHeader>
        <CardContent className="p-5 space-y-5">
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-4 text-xs">
            <div>
              <label className="text-slate-400 block mb-1">
                Días Totales del Periodo
              </label>
              <input
                type="number"
                value={tcDays}
                onChange={(e) => setTcDays(Number(e.target.value))}
                className="w-full px-3 py-1.5 rounded-lg bg-slate-950 border border-slate-800 text-xs text-slate-100"
              />
            </div>
            <div>
              <label className="text-slate-400 block mb-1">
                Daily Hire Rate ($/día)
              </label>
              <input
                type="number"
                value={tcHireRate}
                onChange={(e) => setTcHireRate(Number(e.target.value))}
                className="w-full px-3 py-1.5 rounded-lg bg-slate-950 border border-slate-800 text-xs text-slate-100"
              />
            </div>
            <div>
              <label className="text-slate-400 block mb-1">
                Días Off-Hire Auditados
              </label>
              <input
                type="number"
                value={tcOffHireDays}
                onChange={(e) => setTcOffHireDays(Number(e.target.value))}
                className="w-full px-3 py-1.5 rounded-lg bg-slate-950 border border-slate-800 text-xs text-slate-100"
              />
            </div>
            <div>
              <label className="text-slate-400 block mb-1">
                Búnker VLSFO Consumido en Off-Hire (MT)
              </label>
              <input
                type="number"
                value={tcVlsfoMt}
                onChange={(e) => setTcVlsfoMt(Number(e.target.value))}
                className="w-full px-3 py-1.5 rounded-lg bg-slate-950 border border-slate-800 text-xs text-slate-100"
              />
            </div>
          </div>

          <div className="p-4 bg-slate-950/80 rounded-xl border border-slate-800 grid grid-cols-1 sm:grid-cols-4 gap-4 text-center">
            <div>
              <span className="text-slate-500 text-xs block">
                Flete Bruto Devengado
              </span>
              <span className="text-base font-bold text-slate-100">
                ${tcGrossHire.toLocaleString()} USD
              </span>
            </div>
            <div>
              <span className="text-slate-500 text-xs block">
                Deducción Off-Hire Flete
              </span>
              <span className="text-base font-bold text-rose-400">
                -${tcHireDeduction.toLocaleString()} USD
              </span>
            </div>
            <div>
              <span className="text-slate-500 text-xs block">
                Compensación Búnker
              </span>
              <span className="text-base font-bold text-rose-400">
                -${tcBunkerCost.toLocaleString()} USD
              </span>
            </div>
            <div>
              <span className="text-slate-500 text-xs block">
                Saldo Neto Liquidado a Armador
              </span>
              <span className="text-base font-bold text-indigo-400">
                $
                {tcNetPayable.toLocaleString("en-US", {
                  minimumFractionDigits: 2,
                })}{" "}
                USD
              </span>
            </div>
          </div>

          <div className="flex gap-3">
            <Button
              disabled={!selectedFixture}
              onClick={() => {
                const tcFixture =
                  fixtures.find((f) => f.charterType === "TIME_CHARTER") ||
                  selectedFixture;
                if (!tcFixture) return;
                window.open(
                  resolveApiUrl(
                    `/api/chartering/fixtures/${tcFixture.id}/hire-statement-pdf`,
                  ),
                  "_blank",
                );
              }}
              className="bg-indigo-600 hover:bg-indigo-500 text-white text-xs flex items-center gap-1.5 disabled:opacity-50"
            >
              <Download className="w-3.5 h-3.5" />
              Descargar Estado de Liquidación Time Charter PDF
            </Button>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
