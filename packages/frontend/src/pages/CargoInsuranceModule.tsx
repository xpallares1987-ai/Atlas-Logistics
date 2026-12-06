/**
 * @file CargoInsuranceModule.tsx
 * @description Orchestrator page for Cargo Insurance: open covers, 110% CIF certificates, actuarial quoting and claim adjustment.
 * @module @atlas/frontend/pages/CargoInsuranceModule
 * @see {@link docs/adr/0020-frontend-modular-decomposition.md}
 */

import { useEffect, useState } from "react";
import {
  ShieldCheck,
  Download,
  CheckCircle2,
  DollarSign,
  Building2,
  Scale,
  AlertTriangle,
} from "lucide-react";
import { Card, CardContent } from "../components/ui/Card";
import { Button } from "../components/ui/Button";
import { resolveApiUrl } from "../hooks/useApiQuery";
import {
  QuoteCalculator,
  OpenPolicies,
  CertificatesClaims,
  type OpenPolicyRecord,
  type InsuranceCertificateRecord,
  type InsuranceTabId,
} from "../components/CargoInsurance";

export default function CargoInsuranceModule() {
  const [activeTab, setActiveTab] =
    useState<InsuranceTabId>("calculator_quote");

  const [openPolicies, setOpenPolicies] = useState<OpenPolicyRecord[]>([]);
  const [certificates, setCertificates] = useState<
    InsuranceCertificateRecord[]
  >([]);
  const [selectedCert, setSelectedCert] =
    useState<InsuranceCertificateRecord | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    const loadInsuranceData = async () => {
      setIsLoading(true);
      setLoadError(null);
      try {
        const [policiesRes, certsRes] = await Promise.all([
          fetch(resolveApiUrl("/api/cargo-insurance/open-policies"), {
            credentials: "include",
          }),
          fetch(resolveApiUrl("/api/cargo-insurance/certificates"), {
            credentials: "include",
          }),
        ]);

        const policiesJson = await policiesRes.json().catch(() => ({}));
        const certsJson = await certsRes.json().catch(() => ({}));

        if (!policiesRes.ok || !certsRes.ok) {
          throw new Error(
            policiesJson?.error ||
              certsJson?.error ||
              "Failed to load cargo insurance policies and certificates.",
          );
        }

        if (!active) return;

        const nextPolicies = Array.isArray(policiesJson?.data)
          ? (policiesJson.data as OpenPolicyRecord[])
          : Array.isArray(policiesJson)
            ? (policiesJson as OpenPolicyRecord[])
            : [];
        const nextCerts = Array.isArray(certsJson?.data)
          ? (certsJson.data as InsuranceCertificateRecord[])
          : Array.isArray(certsJson)
            ? (certsJson as InsuranceCertificateRecord[])
            : [];

        setOpenPolicies(nextPolicies);
        setCertificates(nextCerts);
        setSelectedCert(nextCerts[0] ?? null);
      } catch (err) {
        if (!active) return;
        setLoadError(
          err instanceof Error
            ? err.message
            : "Error loading cargo insurance books.",
        );
      } finally {
        if (active) setIsLoading(false);
      }
    };

    void loadInsuranceData();
    return () => {
      active = false;
    };
  }, []);

  const totalInsuredSum = certificates.reduce(
    (sum, c) => sum + Number(c.totalInsuredValue || 0),
    0,
  );
  const totalGrossPremiums = certificates.reduce(
    (sum, c) => sum + Number(c.grossPremiumPayable || 0),
    0,
  );
  const maxPolicyLimit = openPolicies.reduce(
    (max, p) => Math.max(max, Number(p.conveyanceLimitAmount || 0)),
    0,
  );
  const activePoliciesCount = openPolicies.filter(
    (p) => p.status === "ACTIVE",
  ).length;
  const activeClaimsCount = certificates.filter(
    (c) => c.status === "CLAIM_REPORTED",
  ).length;

  return (
    <div className="p-6 space-y-6 max-w-7xl mx-auto">
      {/* Top Header */}
      <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4 bg-slate-900/40 p-6 rounded-2xl border border-slate-800 backdrop-blur-xl">
        <div className="flex items-center gap-4">
          <div className="p-3 bg-sky-500/10 border border-sky-500/20 rounded-xl text-sky-400">
            <ShieldCheck className="w-7 h-7" />
          </div>
          <div>
            <h1 className="text-xl font-bold text-slate-100 flex items-center gap-2">
              Seguro de Transporte de Mercancías & Pólizas de Carga (Cargo
              Insurance)
              <span className="text-xs px-2.5 py-0.5 rounded-full bg-sky-500/10 text-sky-400 border border-sky-500/20 font-medium">
                Institute Cargo Clauses 2009 / UCP 600 / LMA
              </span>
            </h1>
            <p className="text-sm text-slate-400">
              Suscripción actuarial, emisión de certificados individuales al
              110% CIF bajo UCP 600 Art. 28, gestión de pólizas flotantes (Open
              Cover), bordereau mensual y liquidación pericial de siniestros.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-3">
          <Button
            disabled={!selectedCert}
            onClick={() =>
              selectedCert &&
              window.open(
                resolveApiUrl(
                  `/api/cargo-insurance/certificates/${selectedCert.id}/certificate-pdf`,
                ),
                "_blank",
              )
            }
            className="bg-sky-600 hover:bg-sky-500 text-white flex items-center gap-2 text-xs disabled:opacity-50"
          >
            <Download className="w-4 h-4" />
            Descargar Certificado UCP 600 PDF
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
                Pólizas Flotantes Activas
              </p>
              <h3 className="text-2xl font-bold text-slate-100 mt-1">
                {activePoliciesCount} Open Cover
              </h3>
              <p className="text-[11px] text-sky-400 mt-0.5">
                Límite €
                {maxPolicyLimit.toLocaleString("es-ES", {
                  maximumFractionDigits: 0,
                })}{" "}
                / embarque
              </p>
            </div>
            <div className="p-3 bg-sky-500/10 text-sky-400 rounded-xl">
              <Building2 className="w-5 h-5" />
            </div>
          </CardContent>
        </Card>

        <Card className="bg-slate-900/60 border-slate-800">
          <CardContent className="p-4 flex items-center justify-between">
            <div>
              <p className="text-xs text-slate-400 font-medium">
                Suma Asegurada en Riesgo
              </p>
              <h3 className="text-2xl font-bold text-emerald-400 mt-1">
                {totalInsuredSum.toLocaleString("es-ES", {
                  maximumFractionDigits: 0,
                })}{" "}
                €
              </h3>
              <p className="text-[11px] text-slate-400 mt-0.5">
                {certificates.length} certificado(s) · Base 110% CIF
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
                Primas & Recargos Fiscales
              </p>
              <h3 className="text-2xl font-bold text-indigo-400 mt-1">
                {totalGrossPremiums.toLocaleString("es-ES", {
                  minimumFractionDigits: 2,
                  maximumFractionDigits: 2,
                })}{" "}
                €
              </h3>
              <p className="text-[11px] text-slate-400 mt-0.5">
                Inc. IPS 6% + Consorcio CCS
              </p>
            </div>
            <div className="p-3 bg-indigo-500/10 text-indigo-400 rounded-xl">
              <Scale className="w-5 h-5" />
            </div>
          </CardContent>
        </Card>

        <Card className="bg-slate-900/60 border-slate-800">
          <CardContent className="p-4 flex items-center justify-between">
            <div>
              <p className="text-xs text-slate-400 font-medium">
                Ratio Siniestralidad
              </p>
              <h3 className="text-2xl font-bold text-amber-400 mt-1">
                {activeClaimsCount} / {certificates.length}
              </h3>
              <p className="text-[11px] text-slate-400 mt-0.5">
                Siniestros / certificados en SQLite
              </p>
            </div>
            <div className="p-3 bg-amber-500/10 text-amber-400 rounded-xl">
              <CheckCircle2 className="w-5 h-5" />
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Tabs Bar */}
      <div className="flex border-b border-slate-800 space-x-4">
        {[
          {
            id: "calculator_quote",
            label: "Cotizador Actuarial & Emisión 110% CIF (ICC A/B/C)",
            icon: DollarSign,
          },
          {
            id: "open_policies",
            label: "Pólizas Flotantes (Open Cover) & Bordereau Mensual",
            icon: Building2,
          },
          {
            id: "certificates_claims",
            label: "Certificados Emitidos & Liquidación de Siniestros",
            icon: Scale,
          },
        ].map((t) => {
          const Icon = t.icon;
          const isActive = activeTab === t.id;
          return (
            <button
              key={t.id}
              onClick={() => setActiveTab(t.id as InsuranceTabId)}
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

      {activeTab === "calculator_quote" && <QuoteCalculator />}

      {activeTab === "open_policies" && (
        <OpenPolicies openPolicies={openPolicies} />
      )}

      {activeTab === "certificates_claims" &&
        (isLoading ? (
          <div className="p-6 text-xs text-slate-400">
            Cargando certificados desde el libro de seguros...
          </div>
        ) : selectedCert ? (
          <CertificatesClaims
            certificates={certificates}
            selectedCert={selectedCert}
            onSelectCert={setSelectedCert}
          />
        ) : (
          <div className="p-6 rounded-xl border border-slate-800 bg-slate-900/40 text-xs text-slate-400 text-center">
            No hay certificados de seguro emitidos en la base de datos.
          </div>
        ))}
    </div>
  );
}
