/**
 * @file CargoInsuranceModule.tsx
 * @description Orchestrator page for Cargo Insurance: open covers, 110% CIF certificates, actuarial quoting and claim adjustment.
 * @module @atlas/frontend/pages/CargoInsuranceModule
 * @see {@link docs/adr/0020-frontend-modular-decomposition.md}
 */

import { useState } from "react";
import {
  ShieldCheck,
  Download,
  CheckCircle2,
  DollarSign,
  Building2,
  Scale,
} from "lucide-react";
import { Card, CardContent } from "../components/ui/Card";
import { Button } from "../components/ui/Button";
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

  const [openPolicies] = useState<OpenPolicyRecord[]>([
    {
      id: "open_pol_zurich_01",
      policyNumber: "POL-MAR-2026-VAL-0089",
      insurerName: "Zurich Insurance plc / Lloyd's Syndicate 1861",
      brokerName: "Aon Marine & Global Logistics Risk SL",
      policyHolderName: "Atlas Logistics Global Forwarding SL",
      currency: "EUR",
      startDate: "2026-01-01",
      endDate: "2026-12-31",
      conveyanceLimitAmount: 2500000.0,
      annualEstimatedTurnover: 15000000.0,
      baseRatePercentage: 0.2,
      warStrikeRatePercentage: 0.04,
      defaultDeductibleAmount: 500.0,
      status: "ACTIVE",
    },
  ]);

  const [certificates] = useState<InsuranceCertificateRecord[]>([
    {
      id: "ins_cert_01",
      certificateNumber: "INS-CERT-2026-VAL-0042",
      shipmentReference: "SH-2026-VAL-0089",
      transportMode: "MARITIME_OCEAN",
      carrierName: "Maersk Line",
      vesselOrFlightOrVehiclePlate: "MV Valencia Bridge",
      originPortOrCountry: "Puerto de Valencia (ESVLC)",
      destinationPortOrCountry: "Puerto de Singapur (SGSIN)",
      insuredPartyName: "Iberica Export Solutions SL",
      consigneeOrToOrderName: "TO THE ORDER OF DBS BANK SINGAPORE (L/C 45209)",
      claimSurveyAgentNameAddress:
        "Lloyd's Agency / SGS Marine Surveyors Singapore Ltd, 10 Anson Road, Singapore",
      goodsDescription:
        "Componentes electrónicos y microcontroladores de precisión",
      commercialInvoiceValue: 115000.0,
      commercialCurrency: "EUR",
      markupPercentage: 10.0,
      totalInsuredValue: 132000.0,
      coverageClause: "ICC_A_ALL_RISKS_2009",
      appliedRatePercentage: 0.29,
      netPremiumAmount: 382.8,
      grossPremiumPayable: 405.77,
      deductibleAmount: 500.0,
      issueDate: "2026-09-01",
      status: "ISSUED_CERTIFIED",
    },
    {
      id: "ins_cert_02",
      certificateNumber: "INS-CERT-2026-FRA-0088",
      shipmentReference: "SH-2026-FRA-0142",
      transportMode: "AIR_CARGO",
      carrierName: "Lufthansa Cargo AG",
      vesselOrFlightOrVehiclePlate: "Boeing 777F (Flight LH8220)",
      originPortOrCountry: "Frankfurt Airport (FRA)",
      destinationPortOrCountry: "Chicago O'Hare Intl (ORD)",
      insuredPartyName: "Bavarian Energy Systems GmbH",
      consigneeOrToOrderName: "Midwest EV Battery Assembly Corp",
      claimSurveyAgentNameAddress:
        "Crawford & Company Marine Surveyors, Chicago O'Hare Cargo Center, IL, USA",
      goodsDescription:
        "Baterías de tracción y ensambles de celda de Litio para automoción",
      commercialInvoiceValue: 380000.0,
      commercialCurrency: "EUR",
      markupPercentage: 10.0,
      totalInsuredValue: 440000.0,
      coverageClause: "ICC_AIR_ALL_RISKS",
      appliedRatePercentage: 0.2865,
      netPremiumAmount: 1260.6,
      grossPremiumPayable: 1336.24,
      deductibleAmount: 1000.0,
      issueDate: "2026-09-01",
      status: "ISSUED_CERTIFIED",
    },
  ]);

  const [selectedCert, setSelectedCert] = useState<InsuranceCertificateRecord>(
    certificates[0],
  );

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
            onClick={() =>
              window.open(
                `/api/cargo-insurance/certificates/${selectedCert.id}/certificate-pdf`,
                "_blank",
              )
            }
            className="bg-sky-600 hover:bg-sky-500 text-white flex items-center gap-2 text-xs"
          >
            <Download className="w-4 h-4" />
            Descargar Certificado UCP 600 PDF
          </Button>
        </div>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <Card className="bg-slate-900/60 border-slate-800">
          <CardContent className="p-4 flex items-center justify-between">
            <div>
              <p className="text-xs text-slate-400 font-medium">
                Pólizas Flotantes Activas
              </p>
              <h3 className="text-2xl font-bold text-slate-100 mt-1">
                1 Open Cover
              </h3>
              <p className="text-[11px] text-sky-400 mt-0.5">
                Límite $2.5M / embarque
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
                $572.000 €
              </h3>
              <p className="text-[11px] text-slate-400 mt-0.5">
                Base 110% CIF / CIP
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
                1.742,08 €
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
              <h3 className="text-2xl font-bold text-amber-400 mt-1">17.2%</h3>
              <p className="text-[11px] text-slate-400 mt-0.5">
                Cartera Rentable (&lt; 65%)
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

      {activeTab === "certificates_claims" && (
        <CertificatesClaims
          certificates={certificates}
          selectedCert={selectedCert}
          onSelectCert={setSelectedCert}
        />
      )}
    </div>
  );
}
