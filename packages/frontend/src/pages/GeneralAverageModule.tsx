/**
 * @file GeneralAverageModule.tsx
 * @description Orchestrator page for General Average (York-Antwerp Rules 2016): case register, adjuster simulator and GA securities collection.
 * @module @atlas/frontend/pages/GeneralAverageModule
 * @see {@link docs/adr/0020-frontend-modular-decomposition.md}
 */

import { useState } from "react";
import {
  ShieldAlert,
  Flame,
  Ship,
  FileText,
  DollarSign,
  Percent,
  Download,
  CheckCircle2,
  Lock,
  Unlock,
  Scale,
} from "lucide-react";
import {
  Card,
  CardHeader,
  CardTitle,
  CardContent,
} from "../components/ui/Card";
import { Button } from "../components/ui/Button";
import {
  Cases,
  AdjusterSimulator,
  useAdjusterSimulator,
  type GaCaseRecord,
  type GeneralAverageTabId,
} from "../components/GeneralAverage";

export default function GeneralAverageModule() {
  const [activeTab, setActiveTab] = useState<GeneralAverageTabId>("cases");

  const [cases] = useState<GaCaseRecord[]>([
    {
      id: "ga_case_valencia_01",
      caseReference: "GA-2026-VAL-0012",
      vesselName: "MV Valencia Bridge",
      imoNumber: "9751024",
      flagState: "Liberia",
      shipownerName: "Mediterranean Shipping Carriers SA",
      masterName: "Capt. Rodrigo Alarcón",
      casualtyType: "FIRE_EXPLOSION",
      casualtyDate: "2026-08-10",
      casualtyLocation: "Golfo de León (42° 15' N, 004° 20' E)",
      voyageOrigin: "Puerto de Valencia (ESVLC)",
      voyageDestination: "Puerto de Génova (ITGOA)",
      portOfRefuge: "Puerto de Marsella (FRMRS)",
      governingRules: "YAR_2016",
      salvageContractType: "LOF_2024_SCOPIC",
      salvorName: "Smit Salvage BV / Boluda Towage",
      averageAdjusterFirm: "Richards Hogg Lindley (RHL London & Madrid)",
      leadAdjusterName: "Senior Adjuster David Sterling",
      estimatedLossUsd: 1845000.0,
      estimatedContributionPercentage: 7.5,
      declarationNarrative:
        "Durante la travesía se declaró un incendio grave en la Bodega N° 2. Para salvar la aventura marítima común, el Capitán ordenó inundar con agua y espuma las bodegas adyacentes y solicitar asistencia de remolcadores de salvamento bajo contrato Lloyd's Open Form (LOF 2024 con cláusula SCOPIC), desviando el buque al puerto de refugio de Marsella.",
      status: "SECURITY_COLLECTION",
    },
    {
      id: "ga_case_cadiz_02",
      caseReference: "GA-2026-CDZ-0034",
      vesselName: "MV Atlantic Pioneer",
      imoNumber: "9642019",
      flagState: "Panama",
      shipownerName: "Iberian Bulk Carriers SL",
      masterName: "Capt. Manuel Barrientos",
      casualtyType: "GROUNDING_REFLOATING",
      casualtyDate: "2026-07-25",
      casualtyLocation: "Bajo de Las Puercas - Bahía de Cádiz",
      voyageOrigin: "Puerto de Santos (BRSSZ)",
      voyageDestination: "Puerto de Santander (ESSDR)",
      portOfRefuge: "Puerto de Cádiz (ESCAD)",
      governingRules: "YAR_2016",
      salvageContractType: "LOF_2024_SCOPIC",
      salvorName: "Boluda Towage Cadiz",
      averageAdjusterFirm: "Clyde & Co Average Adjusters",
      leadAdjusterName: "Adjuster Beatriz Fuentes",
      estimatedLossUsd: 920000.0,
      estimatedContributionPercentage: 4.8,
      declarationNarrative:
        "Varada involuntaria en bajo arenoso a la entrada del canal. Para evitar la pérdida del buque, se forzaron máquinas y calderas (Regla VII) y se efectuó alijo parcial de 3.500 MT de mineral en barcazas (Regla VIII).",
      status: "ADJUSTMENT_IN_PROGRESS",
    },
  ]);

  const [selectedCase, setSelectedCase] = useState<GaCaseRecord>(cases[0]);

  const sim = useAdjusterSimulator();
  const { totalContributoryValue, totalAllowances, rateOfContribution } = sim;

  return (
    <div className="p-6 space-y-6 max-w-7xl mx-auto">
      {/* Top Header */}
      <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4 bg-slate-900/40 p-6 rounded-2xl border border-slate-800 backdrop-blur-xl">
        <div className="flex items-center gap-4">
          <div className="p-3 bg-rose-500/10 border border-rose-500/20 rounded-xl text-rose-400">
            <ShieldAlert className="w-7 h-7" />
          </div>
          <div>
            <h1 className="text-xl font-bold text-slate-100 flex items-center gap-2">
              Avería Gruesa Marítima & Salvamento (General Average & LOF)
              <span className="text-xs px-2.5 py-0.5 rounded-full bg-rose-500/10 text-rose-400 border border-rose-500/20 font-medium">
                York-Antwerp Rules 2016 / LOF 2024
              </span>
            </h1>
            <p className="text-sm text-slate-400">
              Declaración formal de avería gruesa, liquidación de masa activa y
              pasiva contributoria, prorrateo pericial y control de garantías
              Lloyd's Average Bond LAB 77.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-3">
          <Button
            onClick={() =>
              window.open(
                `/api/general-average/cases/${selectedCase.id}/declaration-pdf`,
                "_blank",
              )
            }
            className="bg-rose-600 hover:bg-rose-500 text-white flex items-center gap-2 text-xs"
          >
            <Download className="w-4 h-4" />
            Descargar Declaración Notarial PDF
          </Button>
        </div>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <Card className="bg-slate-900/60 border-slate-800">
          <CardContent className="p-4 flex items-center justify-between">
            <div>
              <p className="text-xs text-slate-400 font-medium">
                Expedientes de Siniestro Activos
              </p>
              <h3 className="text-2xl font-bold text-slate-100 mt-1">2</h3>
              <p className="text-[11px] text-rose-400 mt-0.5">
                1 Incendio / 1 Varada con Alijo
              </p>
            </div>
            <div className="p-3 bg-rose-500/10 text-rose-400 rounded-xl">
              <Flame className="w-5 h-5" />
            </div>
          </CardContent>
        </Card>

        <Card className="bg-slate-900/60 border-slate-800">
          <CardContent className="p-4 flex items-center justify-between">
            <div>
              <p className="text-xs text-slate-400 font-medium">
                Masa Activa Total Admisible
              </p>
              <h3 className="text-2xl font-bold text-slate-100 mt-1">
                $
                {totalAllowances.toLocaleString("en-US", {
                  maximumFractionDigits: 0,
                })}{" "}
                USD
              </h3>
              <p className="text-[11px] text-slate-400 mt-0.5">
                Sacrificios, Refugio & Salvamento LOF
              </p>
            </div>
            <div className="p-3 bg-amber-500/10 text-amber-400 rounded-xl">
              <DollarSign className="w-5 h-5" />
            </div>
          </CardContent>
        </Card>

        <Card className="bg-slate-900/60 border-slate-800">
          <CardContent className="p-4 flex items-center justify-between">
            <div>
              <p className="text-xs text-slate-400 font-medium">
                Masa Pasiva Contributoria
              </p>
              <h3 className="text-2xl font-bold text-slate-100 mt-1">
                $
                {totalContributoryValue.toLocaleString("en-US", {
                  maximumFractionDigits: 0,
                })}{" "}
                USD
              </h3>
              <p className="text-[11px] text-slate-400 mt-0.5">
                Buque + Flete al Riesgo + Carga CIF
              </p>
            </div>
            <div className="p-3 bg-indigo-500/10 text-indigo-400 rounded-xl">
              <Ship className="w-5 h-5" />
            </div>
          </CardContent>
        </Card>

        <Card className="bg-slate-900/60 border-slate-800">
          <CardContent className="p-4 flex items-center justify-between">
            <div>
              <p className="text-xs text-slate-400 font-medium">
                Tasa de Contribución Global
              </p>
              <h3 className="text-2xl font-bold text-rose-400 mt-1">
                {rateOfContribution.toFixed(4)}%
              </h3>
              <p className="text-[11px] text-slate-400 mt-0.5">
                Cuota de Prorrateo YAR 2016
              </p>
            </div>
            <div className="p-3 bg-rose-500/10 text-rose-400 rounded-xl">
              <Percent className="w-5 h-5" />
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Tabs Bar */}
      <div className="flex border-b border-slate-800 space-x-4">
        {[
          {
            id: "cases",
            label: "Expedientes de Siniestro & Protesta de Mar",
            icon: FileText,
          },
          {
            id: "adjuster_simulator",
            label: "Masa Activa & Pasiva (Liquidación de Prorrateo)",
            icon: Scale,
          },
          {
            id: "securities",
            label: "Garantías de Carga, Bonos LAB 77 & Liquidación",
            icon: Lock,
          },
        ].map((t) => {
          const Icon = t.icon;
          const isActive = activeTab === t.id;
          return (
            <button
              key={t.id}
              onClick={() => setActiveTab(t.id as GeneralAverageTabId)}
              className={`flex items-center gap-2 pb-3 pt-1 text-sm font-medium border-b-2 transition-colors ${
                isActive
                  ? "border-rose-500 text-rose-400"
                  : "border-transparent text-slate-400 hover:text-slate-200"
              }`}
            >
              <Icon className="w-4 h-4" />
              {t.label}
            </button>
          );
        })}
      </div>

      {/* TAB 1: CASES */}
      {activeTab === "cases" && (
        <Cases
          cases={cases}
          selectedCase={selectedCase}
          onSelectCase={setSelectedCase}
        />
      )}

      {activeTab === "adjuster_simulator" && (
        <AdjusterSimulator sim={sim} selectedCase={selectedCase} />
      )}

      {/* TAB 3: SECURITIES */}
      {activeTab === "securities" && (
        <div className="space-y-6">
          <Card className="bg-slate-900/50 border-slate-800">
            <CardHeader className="pb-3 border-b border-slate-800">
              <CardTitle className="text-base text-slate-100 flex items-center gap-2">
                <Lock className="w-4 h-4 text-amber-400" />
                Garantías de Avería Gruesa & Fianza de Liberación de Carga
                (Lloyd's LAB 77)
              </CardTitle>
            </CardHeader>
            <CardContent className="p-5 space-y-5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="p-4 bg-slate-950/80 rounded-xl border border-slate-800 space-y-3">
                  <div className="flex justify-between items-start">
                    <span className="font-bold text-sm text-slate-200">
                      SEC-2026-VAL-001 (Average Bond + Guarantee)
                    </span>
                    <span className="text-xs px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 flex items-center gap-1">
                      <Unlock className="w-3 h-3" /> CARGO RELEASED
                    </span>
                  </div>
                  <div className="text-xs text-slate-400 space-y-1">
                    <p>
                      <strong className="text-slate-300">Receptor:</strong>{" "}
                      TransMed Auto Parts Italia SRL
                    </p>
                    <p>
                      <strong className="text-slate-300">Aseguradora:</strong>{" "}
                      Mapfre Global Risks SA (POL-MAR-2026-99210)
                    </p>
                    <p>
                      <strong className="text-slate-300">
                        Importe Garantizado:
                      </strong>{" "}
                      $180,000.00 USD
                    </p>
                  </div>
                  <div className="flex gap-2 pt-2">
                    <Button
                      onClick={() =>
                        window.open(
                          "/api/general-average/securities/ga_sec_val_01/bond-pdf",
                          "_blank",
                        )
                      }
                      className="bg-slate-800 hover:bg-slate-700 text-white text-xs flex items-center gap-1 border border-slate-700"
                    >
                      <Download className="w-3 h-3" />
                      Lloyd's Average Bond (LAB 77 PDF)
                    </Button>
                    <Button
                      onClick={() =>
                        window.open(
                          "/api/general-average/securities/ga_sec_val_01/guarantee-pdf",
                          "_blank",
                        )
                      }
                      className="bg-emerald-600 hover:bg-emerald-500 text-white text-xs flex items-center gap-1"
                    >
                      <Download className="w-3 h-3" />
                      Average Guarantee PDF
                    </Button>
                  </div>
                </div>

                <div className="p-4 bg-slate-950/80 rounded-xl border border-slate-800 space-y-3">
                  <div className="flex justify-between items-start">
                    <span className="font-bold text-sm text-slate-200">
                      SEC-2026-VAL-002 (Cash Deposit Receipt)
                    </span>
                    <span className="text-xs px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 flex items-center gap-1">
                      <CheckCircle2 className="w-3 h-3" /> ESCROW DEPOSIT
                      VERIFIED
                    </span>
                  </div>
                  <div className="text-xs text-slate-400 space-y-1">
                    <p>
                      <strong className="text-slate-300">Receptor:</strong>{" "}
                      Iberica Chem Trading SL (Autoseguro)
                    </p>
                    <p>
                      <strong className="text-slate-300">
                        Cuenta Fiduciaria:
                      </strong>{" "}
                      Banco Santander (Joint Trust Account RHL)
                    </p>
                    <p>
                      <strong className="text-slate-300">
                        Depósito en Efectivo:
                      </strong>{" "}
                      $241,500.00 USD (Recibo CDR-2026-0089)
                    </p>
                  </div>
                  <div className="flex gap-2 pt-2">
                    <Button
                      onClick={() =>
                        window.open(
                          "/api/general-average/securities/ga_sec_val_02/bond-pdf",
                          "_blank",
                        )
                      }
                      className="bg-slate-800 hover:bg-slate-700 text-white text-xs flex items-center gap-1 border border-slate-700"
                    >
                      <Download className="w-3 h-3" />
                      Average Bond Signed PDF
                    </Button>
                  </div>
                </div>
              </div>
            </CardContent>
          </Card>
        </div>
      )}
    </div>
  );
}
