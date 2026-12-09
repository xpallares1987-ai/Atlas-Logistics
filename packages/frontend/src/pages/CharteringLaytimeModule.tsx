import { useEffect, useState } from "react";
import {
  Anchor,
  Ship,
  FileText,
  Clock,
  DollarSign,
  AlertTriangle,
  Download,
} from "lucide-react";
import { Card, CardContent } from "../components/ui/Card";
import { Button } from "../components/ui/Button";
import { resolveApiUrl } from "../hooks/useApiQuery";
import {
  Fixtures,
  SofLaytime,
  Settlements,
  type FixtureRecord,
  type CharteringTabId,
} from "../components/Chartering";

export default function CharteringLaytimeModule() {
  const [activeTab, setActiveTab] = useState<CharteringTabId>("fixtures");

  const [fixtures, setFixtures] = useState<FixtureRecord[]>([]);
  const [selectedFixture, setSelectedFixture] = useState<FixtureRecord | null>(
    null,
  );
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    const loadFixtures = async () => {
      setIsLoading(true);
      setLoadError(null);
      try {
        const res = await fetch(resolveApiUrl("/api/chartering/fixtures"), {
          credentials: "include",
        });
        const json = await res.json().catch(() => ({}));
        if (!res.ok) {
          throw new Error(
            json?.error || "No se pudieron cargar los contratos Charter Party.",
          );
        }
        if (!active) return;
        const rows = Array.isArray(json?.data)
          ? (json.data as FixtureRecord[])
          : Array.isArray(json)
            ? (json as FixtureRecord[])
            : [];
        setFixtures(rows);
        setSelectedFixture(rows[0] ?? null);
      } catch (err) {
        if (!active) return;
        setLoadError(
          err instanceof Error
            ? err.message
            : "Error cargando contratos de fletamento.",
        );
      } finally {
        if (active) setIsLoading(false);
      }
    };

    void loadFixtures();
    return () => {
      active = false;
    };
  }, []);

  // Laytime Simulator State
  const [simCargoMt, setSimCargoMt] = useState<number>(35000);
  const [simRateMtPerDay, setSimRateMtPerDay] = useState<number>(5000);
  const [simLaytimeTerms, setSimLaytimeTerms] = useState<string>("SHEX_EIU");
  const [simDemurrageRate, setSimDemurrageRate] = useState<number>(14000);
  const [simDespatchRate, setSimDespatchRate] = useState<number>(7000);
  const [simRainHours, setSimRainHours] = useState<number>(12);
  const [simSundayHours, setSimSundayHours] = useState<number>(24);
  const [simCraneBreakdownHours, setSimCraneBreakdownHours] =
    useState<number>(0);
  const [simGrossOperationHours, setSimGrossOperationHours] =
    useState<number>(186);

  // Time Charter Simulator State
  const [tcDays, setTcDays] = useState<number>(30);
  const [tcHireRate, setTcHireRate] = useState<number>(19800);
  const [tcOffHireDays, setTcOffHireDays] = useState<number>(1.5);
  const [tcVlsfoMt, setTcVlsfoMt] = useState<number>(4.2);

  // Deterministic Laytime Calculation logic
  const allowedHours =
    simRateMtPerDay > 0 ? (simCargoMt / simRateMtPerDay) * 24 : 120;
  const allowedDays = allowedHours / 24;

  const rainDeduction = simLaytimeTerms !== "SHINC" ? simRainHours : 0;
  const sundayDeduction = simLaytimeTerms.startsWith("SHEX")
    ? simSundayHours
    : 0;
  const breakdownDeduction = simCraneBreakdownHours;
  const totalDeductionsHours =
    rainDeduction + sundayDeduction + breakdownDeduction;

  const netUsedHours = Math.max(
    0,
    simGrossOperationHours - totalDeductionsHours,
  );
  const netUsedDays = netUsedHours / 24;

  const diffHours = netUsedHours - allowedHours;
  const isDemurrage = diffHours > 0;
  const diffDays = Math.abs(diffHours) / 24;

  const demurragePayableUsd = isDemurrage ? diffDays * simDemurrageRate : 0;
  const despatchDueUsd = !isDemurrage ? diffDays * simDespatchRate : 0;

  // Time charter calc
  const tcGrossHire = tcDays * tcHireRate;
  const tcHireDeduction = tcOffHireDays * tcHireRate;
  const tcBunkerCost = tcVlsfoMt * 580;
  const tcTotalOffHireClaim = tcHireDeduction + tcBunkerCost;
  const tcNetPayable = tcGrossHire - tcTotalOffHireClaim - tcGrossHire * 0.0375; // 3.75% comms

  return (
    <div className="p-6 space-y-6 max-w-7xl mx-auto">
      {/* Top Header */}
      <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4 bg-slate-900/40 p-6 rounded-2xl border border-slate-800 backdrop-blur-xl">
        <div className="flex items-center gap-4">
          <div className="p-3 bg-sky-500/10 border border-sky-500/20 rounded-xl text-sky-400">
            <Anchor className="w-7 h-7" />
          </div>
          <div>
            <h1 className="text-xl font-bold text-slate-100 flex items-center gap-2">
              Fletamentos Marítimos & Liquidación de Planchas (Laytime &
              Demurrage)
              <span className="text-xs px-2.5 py-0.5 rounded-full bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 font-medium">
                BIMCO Gencon 2022 / NYPE 2015
              </span>
            </h1>
            <p className="text-sm text-slate-400">
              Cómputo de planchas, validación de NOR/Turn-Time, cálculo de
              demoras y pronto despacho (ATS/WTS) y auditoría Time Charter
              Off-Hire.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-3">
          <Button
            disabled={!selectedFixture}
            onClick={() =>
              selectedFixture &&
              window.open(
                resolveApiUrl(
                  `/api/chartering/fixtures/${selectedFixture.id}/fixture-pdf`,
                ),
                "_blank",
              )
            }
            className="bg-sky-600 hover:bg-sky-500 text-white flex items-center gap-2 text-xs disabled:opacity-50"
          >
            <Download className="w-4 h-4" />
            Descargar Póliza / Fixture PDF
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
                Pólizas & Fixtures Activas
              </p>
              <h3 className="text-2xl font-bold text-slate-100 mt-1">
                {fixtures.length}
              </h3>
              <p className="text-[11px] text-emerald-400 mt-0.5">
                {
                  fixtures.filter((f) => f.charterType === "VOYAGE_CHARTER")
                    .length
                }{" "}
                Voyage /{" "}
                {
                  fixtures.filter((f) => f.charterType === "TIME_CHARTER")
                    .length
                }{" "}
                Time Charter
              </p>
            </div>
            <div className="p-3 bg-sky-500/10 text-sky-400 rounded-xl">
              <Ship className="w-5 h-5" />
            </div>
          </CardContent>
        </Card>

        <Card className="bg-slate-900/60 border-slate-800">
          <CardContent className="p-4 flex items-center justify-between">
            <div>
              <p className="text-xs text-slate-400 font-medium">
                Liquidación Neta Demurrage / Despatch
              </p>
              <h3 className="text-2xl font-bold text-emerald-400 mt-1">
                +$5,250 USD
              </h3>
              <p className="text-[11px] text-slate-400 mt-0.5">
                Pronto Despacho (ATS) Acreditado
              </p>
            </div>
            <div className="p-3 bg-emerald-500/10 text-emerald-400 rounded-xl">
              <DollarSign className="w-5 h-5" />
            </div>
          </CardContent>
        </Card>

        <Card className="bg-slate-900/60 border-slate-800">
          <CardContent className="p-4 flex items-center justify-between">
            <div>
              <p className="text-xs text-slate-400 font-medium">
                Tiempo de Plancha Ahorrado
              </p>
              <h3 className="text-2xl font-bold text-slate-100 mt-1">
                18.0 hrs
              </h3>
              <p className="text-[11px] text-emerald-400 mt-0.5">
                0.75 días de ahorro FIOST
              </p>
            </div>
            <div className="p-3 bg-indigo-500/10 text-indigo-400 rounded-xl">
              <Clock className="w-5 h-5" />
            </div>
          </CardContent>
        </Card>

        <Card className="bg-slate-900/60 border-slate-800">
          <CardContent className="p-4 flex items-center justify-between">
            <div>
              <p className="text-xs text-slate-400 font-medium">
                Días Off-Hire Auditados
              </p>
              <h3 className="text-2xl font-bold text-amber-400 mt-1">
                1.5 días
              </h3>
              <p className="text-[11px] text-slate-400 mt-0.5">
                $32,736 USD Claim Flete + Búnker
              </p>
            </div>
            <div className="p-3 bg-amber-500/10 text-amber-400 rounded-xl">
              <AlertTriangle className="w-5 h-5" />
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Tabs Bar */}
      <div className="flex border-b border-slate-800 space-x-4">
        {[
          {
            id: "fixtures",
            label: "Pólizas de Fletamento & Fixtures",
            icon: FileText,
          },
          {
            id: "sof_laytime",
            label: "Estado de Hechos (SOF) & Cómputo de Plancha",
            icon: Clock,
          },
          {
            id: "settlements",
            label: "Liquidación Demurrage / Despatch & Time Charter",
            icon: DollarSign,
          },
        ].map((t) => {
          const Icon = t.icon;
          const isActive = activeTab === t.id;
          return (
            <button
              key={t.id}
              onClick={() => setActiveTab(t.id as CharteringTabId)}
              className={`flex items-center gap-2 pb-3 pt-1 text-sm font-medium border-b-2 transition-colors ${
                isActive
                  ? "border-sky-500 text-sky-400"
                  : "border-transparent text-slate-400 hover:text-slate-200"
              }`}
            >
              <Icon className="w-4 h-4" />
              {t.label}
            </button>
          );
        })}
      </div>

      {/* TAB 1: FIXTURES */}
      {activeTab === "fixtures" && (
        <Fixtures
          fixtures={fixtures}
          selectedFixture={selectedFixture}
          isLoading={isLoading}
          onSelectFixture={setSelectedFixture}
        />
      )}

      {/* TAB 2: SOF & LAYTIME SIMULATOR */}
      {activeTab === "sof_laytime" && (
        <SofLaytime
          simCargoMt={simCargoMt}
          setSimCargoMt={setSimCargoMt}
          simRateMtPerDay={simRateMtPerDay}
          setSimRateMtPerDay={setSimRateMtPerDay}
          simLaytimeTerms={simLaytimeTerms}
          setSimLaytimeTerms={setSimLaytimeTerms}
          simDemurrageRate={simDemurrageRate}
          setSimDemurrageRate={setSimDemurrageRate}
          simDespatchRate={simDespatchRate}
          setSimDespatchRate={setSimDespatchRate}
          simRainHours={simRainHours}
          setSimRainHours={setSimRainHours}
          simSundayHours={simSundayHours}
          setSimSundayHours={setSimSundayHours}
          simCraneBreakdownHours={simCraneBreakdownHours}
          setSimCraneBreakdownHours={setSimCraneBreakdownHours}
          simGrossOperationHours={simGrossOperationHours}
          setSimGrossOperationHours={setSimGrossOperationHours}
          allowedHours={allowedHours}
          allowedDays={allowedDays}
          totalDeductionsHours={totalDeductionsHours}
          netUsedHours={netUsedHours}
          netUsedDays={netUsedDays}
          diffHours={diffHours}
          isDemurrage={isDemurrage}
          diffDays={diffDays}
          demurragePayableUsd={demurragePayableUsd}
          despatchDueUsd={despatchDueUsd}
        />
      )}

      {/* TAB 3: SETTLEMENTS & TIME CHARTER */}
      {activeTab === "settlements" && (
        <Settlements
          fixtures={fixtures}
          selectedFixture={selectedFixture}
          tcDays={tcDays}
          setTcDays={setTcDays}
          tcHireRate={tcHireRate}
          setTcHireRate={setTcHireRate}
          tcOffHireDays={tcOffHireDays}
          setTcOffHireDays={setTcOffHireDays}
          tcVlsfoMt={tcVlsfoMt}
          setTcVlsfoMt={setTcVlsfoMt}
          tcGrossHire={tcGrossHire}
          tcHireDeduction={tcHireDeduction}
          tcBunkerCost={tcBunkerCost}
          tcNetPayable={tcNetPayable}
        />
      )}
    </div>
  );
}
