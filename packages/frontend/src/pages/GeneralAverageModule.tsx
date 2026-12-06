/**
 * @file GeneralAverageModule.tsx
 * @description Orchestrator page for General Average (York-Antwerp Rules 2016): case register, adjuster simulator and GA securities collection.
 * @module @atlas/frontend/pages/GeneralAverageModule
 * @see {@link docs/adr/0020-frontend-modular-decomposition.md}
 */

import { useEffect, useState } from "react";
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
  AlertTriangle,
} from "lucide-react";
import {
  Card,
  CardHeader,
  CardTitle,
  CardContent,
} from "../components/ui/Card";
import { Button } from "../components/ui/Button";
import { resolveApiUrl } from "../hooks/useApiQuery";
import {
  Cases,
  AdjusterSimulator,
  useAdjusterSimulator,
  type GaCaseRecord,
  type GeneralAverageTabId,
} from "../components/GeneralAverage";

interface GaSecurityRecord {
  id: string;
  securityType: string;
  securityReference: string;
  cargoConsigneeName: string;
  insurerName?: string | null;
  insurerPolicyNumber?: string | null;
  depositBankName?: string | null;
  depositBankAccountNumber?: string | null;
  cashDepositReceiptNumber?: string | null;
  securityAmountUsd: number;
  cargoReleaseAuthorized: boolean;
  averageBondSigned: boolean;
  status: string;
}

const SECURITY_TYPE_LABELS: Record<string, string> = {
  AVERAGE_BOND_AND_GUARANTEE: "Average Bond + Guarantee",
  CASH_DEPOSIT: "Cash Deposit",
  UNDERWRITER_GUARANTEE_ONLY: "Underwriter Guarantee Only",
  INSURER_DIRECT_UNDERTAKING: "Insurer Direct Undertaking",
};

export default function GeneralAverageModule() {
  const [activeTab, setActiveTab] = useState<GeneralAverageTabId>("cases");

  const [cases, setCases] = useState<GaCaseRecord[]>([]);
  const [selectedCase, setSelectedCase] = useState<GaCaseRecord | null>(null);
  const [securities, setSecurities] = useState<GaSecurityRecord[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    const loadCases = async () => {
      setIsLoading(true);
      setLoadError(null);
      try {
        const res = await fetch(resolveApiUrl("/api/general-average/cases"), {
          credentials: "include",
        });
        const json = await res.json().catch(() => ({}));
        if (!res.ok) {
          throw new Error(
            json?.error || "Failed to load General Average cases.",
          );
        }
        if (!active) return;
        const rows = Array.isArray(json?.data)
          ? (json.data as GaCaseRecord[])
          : Array.isArray(json)
            ? (json as GaCaseRecord[])
            : [];
        setCases(rows);
        setSelectedCase(rows[0] ?? null);
      } catch (err) {
        if (!active) return;
        setLoadError(
          err instanceof Error
            ? err.message
            : "Error loading General Average cases.",
        );
      } finally {
        if (active) setIsLoading(false);
      }
    };

    void loadCases();
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!selectedCase?.id) {
      setSecurities([]);
      return;
    }
    let active = true;
    const loadCaseDetail = async () => {
      try {
        const res = await fetch(
          resolveApiUrl(`/api/general-average/cases/${selectedCase.id}`),
          { credentials: "include" },
        );
        if (!res.ok) return;
        const json = await res.json().catch(() => ({}));
        if (!active) return;
        const detailSecurities = json?.data?.securities;
        setSecurities(Array.isArray(detailSecurities) ? detailSecurities : []);
      } catch {
        if (active) setSecurities([]);
      }
    };
    void loadCaseDetail();
    return () => {
      active = false;
    };
  }, [selectedCase?.id]);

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
            disabled={!selectedCase}
            onClick={() =>
              selectedCase &&
              window.open(
                resolveApiUrl(
                  `/api/general-average/cases/${selectedCase.id}/declaration-pdf`,
                ),
                "_blank",
              )
            }
            className="bg-rose-600 hover:bg-rose-500 text-white flex items-center gap-2 text-xs disabled:opacity-50"
          >
            <Download className="w-4 h-4" />
            Descargar Declaración Notarial PDF
          </Button>
        </div>
      </div>

      {loadError && (
        <div className="p-3.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>{loadError}</span>
        </div>
      )}

      {/* KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <Card className="bg-slate-900/60 border-slate-800">
          <CardContent className="p-4 flex items-center justify-between">
            <div>
              <p className="text-xs text-slate-400 font-medium">
                Expedientes de Siniestro Activos
              </p>
              <h3 className="text-2xl font-bold text-slate-100 mt-1">
                {cases.length}
              </h3>
              <p className="text-[11px] text-rose-400 mt-0.5">
                {
                  cases.filter((c) => c.casualtyType === "FIRE_EXPLOSION")
                    .length
                }{" "}
                Incendio /{" "}
                {
                  cases.filter((c) => c.casualtyType === "GROUNDING_REFLOATING")
                    .length
                }{" "}
                Varada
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
      {activeTab === "cases" &&
        (isLoading ? (
          <div className="p-6 text-xs text-slate-400">
            Cargando expedientes de avería gruesa desde SQLite...
          </div>
        ) : cases.length === 0 || !selectedCase ? (
          <div className="p-6 rounded-xl border border-slate-800 bg-slate-900/40 text-xs text-slate-400 text-center">
            No hay expedientes de avería gruesa registrados.
          </div>
        ) : (
          <Cases
            cases={cases}
            selectedCase={selectedCase}
            onSelectCase={setSelectedCase}
          />
        ))}

      {activeTab === "adjuster_simulator" &&
        (selectedCase ? (
          <AdjusterSimulator sim={sim} selectedCase={selectedCase} />
        ) : (
          <div className="p-6 rounded-xl border border-slate-800 bg-slate-900/40 text-xs text-slate-400 text-center">
            Selecciona o registra un expediente de avería gruesa para ejecutar
            la liquidación de prorrateo.
          </div>
        ))}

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
              {securities.length === 0 ? (
                <p className="text-xs text-slate-400">
                  No hay garantías ni depósitos registrados para el expediente{" "}
                  {selectedCase?.caseReference || "seleccionado"}.
                </p>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  {securities.map((sec) => (
                    <div
                      key={sec.id}
                      className="p-4 bg-slate-950/80 rounded-xl border border-slate-800 space-y-3"
                    >
                      <div className="flex justify-between items-start gap-2">
                        <span className="font-bold text-sm text-slate-200">
                          {sec.securityReference} (
                          {SECURITY_TYPE_LABELS[sec.securityType] ??
                            sec.securityType}
                          )
                        </span>
                        <span className="text-xs px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 flex items-center gap-1">
                          {sec.cargoReleaseAuthorized ? (
                            <Unlock className="w-3 h-3" />
                          ) : (
                            <CheckCircle2 className="w-3 h-3" />
                          )}
                          {sec.status}
                        </span>
                      </div>
                      <div className="text-xs text-slate-400 space-y-1">
                        <p>
                          <strong className="text-slate-300">
                            Consignatario:
                          </strong>{" "}
                          {sec.cargoConsigneeName}
                        </p>
                        {sec.insurerName && (
                          <p>
                            <strong className="text-slate-300">
                              Garante / Aseguradora:
                            </strong>{" "}
                            {sec.insurerName}
                            {sec.insurerPolicyNumber
                              ? ` (${sec.insurerPolicyNumber})`
                              : sec.cashDepositReceiptNumber
                                ? ` (CDR ${sec.cashDepositReceiptNumber})`
                                : ""}
                          </p>
                        )}
                        <p>
                          <strong className="text-slate-300">
                            Importe Garantizado:
                          </strong>{" "}
                          $
                          {Number(sec.securityAmountUsd || 0).toLocaleString(
                            "en-US",
                            { minimumFractionDigits: 2 },
                          )}{" "}
                          USD
                        </p>
                      </div>
                      <div className="flex flex-wrap gap-2 pt-2">
                        {sec.securityType === "CASH_DEPOSIT" ? (
                          <Button
                            onClick={() =>
                              window.open(
                                resolveApiUrl(
                                  `/api/general-average/securities/${sec.id}/guarantee-pdf`,
                                ),
                                "_blank",
                              )
                            }
                            className="bg-amber-600 hover:bg-amber-500 text-white text-xs flex items-center gap-1"
                          >
                            <Download className="w-3 h-3" />
                            Recibo de Depósito Fiduciario (CDR PDF)
                          </Button>
                        ) : (
                          <>
                            <Button
                              onClick={() =>
                                window.open(
                                  resolveApiUrl(
                                    `/api/general-average/securities/${sec.id}/bond-pdf`,
                                  ),
                                  "_blank",
                                )
                              }
                              className="bg-slate-800 hover:bg-slate-700 text-white text-xs flex items-center gap-1 border border-slate-700"
                            >
                              <Download className="w-3 h-3" />
                              Lloyd&apos;s Average Bond (LAB 77 PDF)
                            </Button>
                            <Button
                              onClick={() =>
                                window.open(
                                  resolveApiUrl(
                                    `/api/general-average/securities/${sec.id}/guarantee-pdf`,
                                  ),
                                  "_blank",
                                )
                              }
                              className="bg-emerald-600 hover:bg-emerald-500 text-white text-xs flex items-center gap-1"
                            >
                              <Download className="w-3 h-3" />
                              Average Guarantee PDF
                            </Button>
                          </>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      )}
    </div>
  );
}
