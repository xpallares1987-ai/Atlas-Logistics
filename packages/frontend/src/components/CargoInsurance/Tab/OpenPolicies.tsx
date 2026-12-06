/**
 * @file OpenPolicies.tsx
 * @description Open cover (floating policy) list, policy schedule conditions and monthly bordereau tab.
 * @module @atlas/frontend/components/CargoInsurance/Tab
 * @see {@link docs/adr/0020-frontend-modular-decomposition.md}
 */

import { Building2, Download } from "lucide-react";
import { Card, CardHeader, CardTitle, CardContent } from "../../ui/Card";
import { Button } from "../../ui/Button";
import type { OpenPolicyRecord } from "../types";

interface OpenPoliciesProps {
  openPolicies: OpenPolicyRecord[];
}

export function OpenPolicies({ openPolicies }: OpenPoliciesProps) {
  return (
    <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
      <div className="lg:col-span-1 space-y-4">
        <h3 className="text-sm font-semibold text-slate-300">
          Pólizas Flotantes Registradas
        </h3>
        {openPolicies.map((p) => (
          <div
            key={p.id}
            className="p-4 rounded-xl border border-sky-500/40 bg-sky-500/10 shadow-lg shadow-sky-500/5 space-y-2"
          >
            <div className="flex justify-between items-start">
              <span className="font-bold text-sm text-slate-100">
                {p.policyNumber}
              </span>
              <span className="text-[10px] px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-400 font-mono">
                {p.status}
              </span>
            </div>
            <p className="text-xs text-slate-300">{p.insurerName}</p>
            <p className="text-[11px] text-slate-400">
              Corredor: {p.brokerName}
            </p>
            <div className="pt-2 border-t border-slate-800/80 flex justify-between text-xs text-slate-400">
              <span>Límite Embarque:</span>
              <span className="font-bold text-slate-200">
                ${p.conveyanceLimitAmount.toLocaleString("en-US")} {p.currency}
              </span>
            </div>
          </div>
        ))}
      </div>

      <div className="lg:col-span-2">
        <Card className="bg-slate-900/50 border-slate-800">
          <CardHeader className="pb-3 border-b border-slate-800">
            <div className="flex justify-between items-center">
              <CardTitle className="text-base text-slate-100 flex items-center gap-2">
                <Building2 className="w-4 h-4 text-sky-400" />
                Condiciones de Póliza & Bordereau Mensual de Declaraciones
              </CardTitle>
              <Button
                onClick={() =>
                  window.open(
                    `/api/cargo-insurance/open-policies/open_pol_zurich_01/policy-pdf`,
                    "_blank",
                  )
                }
                className="bg-slate-800 hover:bg-slate-700 text-white text-xs flex items-center gap-1.5 border border-slate-700"
              >
                <Download className="w-3.5 h-3.5" />
                Póliza Schedule PDF
              </Button>
            </div>
          </CardHeader>
          <CardContent className="p-5 space-y-4 text-xs">
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-4">
              <div>
                <span className="text-slate-500 block">Tomador de Seguro</span>
                <span className="font-semibold text-slate-200">
                  Atlas Logistics Global Forwarding SL
                </span>
              </div>
              <div>
                <span className="text-slate-500 block">Vigencia Anual</span>
                <span className="font-semibold text-slate-200">
                  2026-01-01 ➔ 2026-12-31
                </span>
              </div>
              <div>
                <span className="text-slate-500 block">
                  Facturación Estimada
                </span>
                <span className="font-semibold text-slate-200">
                  $15.000.000 EUR
                </span>
              </div>
              <div>
                <span className="text-slate-500 block">Tasa Base Acordada</span>
                <span className="font-semibold text-sky-400">
                  0.20% + 0.04% Guerra
                </span>
              </div>
              <div>
                <span className="text-slate-500 block">Franquicia General</span>
                <span className="font-semibold text-slate-200">
                  $500 EUR fija / siniestro
                </span>
              </div>
              <div>
                <span className="text-slate-500 block">Prima Mínima</span>
                <span className="font-semibold text-slate-200">
                  $50.00 EUR / expedición
                </span>
              </div>
            </div>

            <div className="pt-3 border-t border-slate-800 space-y-2">
              <div className="flex justify-between items-center">
                <h4 className="font-bold text-slate-300">
                  Bordereau Mensual Activo (Periodo 2026-08):
                </h4>
                <Button
                  onClick={() =>
                    window.open(
                      `/api/cargo-insurance/bordereaux/ins_bdx_01/bordereau-pdf`,
                      "_blank",
                    )
                  }
                  className="bg-sky-600 hover:bg-sky-500 text-white text-xs flex items-center gap-1.5"
                >
                  <Download className="w-3.5 h-3.5" />
                  Descargar Bordereau Mensual PDF
                </Button>
              </div>
              <div className="p-3 bg-slate-950/80 rounded-xl border border-slate-800 flex justify-between items-center text-xs">
                <div>
                  <span className="font-mono text-slate-200 font-bold block">
                    BDX-2026-08
                  </span>
                  <span className="text-slate-400 text-[11px]">
                    2 expediciones declaradas ($572.000 asegurados)
                  </span>
                </div>
                <div className="text-right">
                  <span className="font-mono text-emerald-400 font-bold block">
                    1.742,08 EUR
                  </span>
                  <span className="text-slate-400 text-[10px]">
                    Liquidado a Zurich
                  </span>
                </div>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
