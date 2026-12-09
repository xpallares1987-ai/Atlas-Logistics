/**
 * @file CertificatesClaims.tsx
 * @description Issued insurance certificates list with particular-average claim adjustment simulator (sound vs. salvage value, deductible, net indemnity).
 * @module @atlas/frontend/components/CargoInsurance/Tab
 * @see {@link docs/adr/0020-frontend-modular-decomposition.md}
 */

import { useState } from "react";
import { ShieldCheck, Download, Ship, Plane, Scale } from "lucide-react";
import { Card, CardHeader, CardTitle, CardContent } from "../../ui/Card";
import { Button } from "../../ui/Button";
import type { InsuranceCertificateRecord } from "../types";

interface CertificatesClaimsProps {
  certificates: InsuranceCertificateRecord[];
  selectedCert: InsuranceCertificateRecord;
  onSelectCert: (cert: InsuranceCertificateRecord) => void;
}

export function CertificatesClaims({
  certificates,
  selectedCert,
  onSelectCert,
}: CertificatesClaimsProps) {
  // Claim Settlement Simulator State
  const [claimSoundVal, setClaimSoundVal] = useState<number>(120000);
  const [claimSalvageVal, setClaimSalvageVal] = useState<number>(30000);
  const [claimDeductible, setClaimDeductible] = useState<number>(500);

  // Claim Settlement Calculation
  const soundLoss = Math.max(0, claimSoundVal - claimSalvageVal);
  const deprecPct =
    claimSoundVal > 0
      ? Math.round((soundLoss / claimSoundVal) * 100 * 100) / 100
      : 0;
  const grossClaimAssessment =
    Math.round(((selectedCert.totalInsuredValue * deprecPct) / 100) * 100) /
    100;
  const netIndemnityPayable = Math.max(
    0,
    Math.round((grossClaimAssessment - claimDeductible) * 100) / 100,
  );

  return (
    <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
      <div className="lg:col-span-1 space-y-4">
        <h3 className="text-sm font-semibold text-slate-300">
          Certificados de Seguro Emitidos
        </h3>
        <div className="space-y-3">
          {certificates.map((c) => (
            <div
              key={c.id}
              role="button"
              tabIndex={0}
              onClick={() => onSelectCert(c)}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  onSelectCert(c);
                }
              }}
              className={`p-4 rounded-xl border cursor-pointer transition-all ${
                selectedCert.id === c.id
                  ? "bg-sky-500/10 border-sky-500/40 shadow-lg shadow-sky-500/5"
                  : "bg-slate-900/40 border-slate-800 hover:border-slate-700"
              }`}
            >
              <div className="flex justify-between items-start">
                <span className="font-bold text-sm text-slate-100">
                  {c.certificateNumber}
                </span>
                <span className="text-[10px] px-2 py-0.5 rounded-full bg-slate-800 text-sky-300 border border-slate-700 font-mono">
                  {c.transportMode}
                </span>
              </div>
              <p className="text-xs text-slate-400 mt-1 flex items-center gap-1.5">
                {c.transportMode === "AIR_CARGO" ? (
                  <Plane className="w-3.5 h-3.5 text-sky-400" />
                ) : (
                  <Ship className="w-3.5 h-3.5 text-sky-400" />
                )}
                {c.vesselOrFlightOrVehiclePlate}
              </p>
              <div className="mt-3 pt-3 border-t border-slate-800/80 flex justify-between text-xs text-slate-400">
                <span>Suma Asegurada:</span>
                <span className="font-bold text-emerald-400">
                  ${c.totalInsuredValue.toLocaleString("en-US")}{" "}
                  {c.commercialCurrency}
                </span>
              </div>
            </div>
          ))}
        </div>
      </div>

      <div className="lg:col-span-2 space-y-4">
        <Card className="bg-slate-900/50 border-slate-800">
          <CardHeader className="pb-3 border-b border-slate-800">
            <div className="flex justify-between items-center">
              <CardTitle className="text-base text-slate-100 flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-sky-400" />
                Certificado: {selectedCert.certificateNumber} (110% CIF: $
                {selectedCert.totalInsuredValue.toLocaleString("en-US")}{" "}
                {selectedCert.commercialCurrency})
              </CardTitle>
              <Button
                onClick={() =>
                  window.open(
                    `/api/cargo-insurance/certificates/${selectedCert.id}/certificate-pdf`,
                    "_blank",
                  )
                }
                className="bg-sky-600 hover:bg-sky-500 text-white text-xs flex items-center gap-1.5"
              >
                <Download className="w-3.5 h-3.5" />
                Descargar Certificado PDF
              </Button>
            </div>
          </CardHeader>
          <CardContent className="p-5 space-y-4 text-xs">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <span className="text-slate-500 block">
                  Asegurado / Tomador
                </span>
                <span className="font-semibold text-slate-200">
                  {selectedCert.insuredPartyName}
                </span>
              </div>
              <div>
                <span className="text-slate-500 block">
                  Consignatario (Beneficiario L/C)
                </span>
                <span className="font-semibold text-slate-200">
                  {selectedCert.consigneeOrToOrderName}
                </span>
              </div>
              <div>
                <span className="text-slate-500 block">
                  Comisario de Averías en Destino
                </span>
                <span className="font-semibold text-amber-400">
                  {selectedCert.claimSurveyAgentNameAddress}
                </span>
              </div>
              <div>
                <span className="text-slate-500 block">
                  Cláusula de Cobertura
                </span>
                <span className="font-semibold text-sky-400">
                  {selectedCert.coverageClause.replace(/_/g, " ")}
                </span>
              </div>
            </div>

            {/* Claim Adjustment Simulator */}
            <div className="pt-3 border-t border-slate-800 space-y-3">
              <h4 className="font-bold text-slate-300 flex items-center gap-2">
                <Scale className="w-4 h-4 text-rose-400" />
                Tasación & Liquidación Pericial de Siniestro (Avería
                Particular):
              </h4>
              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="text-slate-400 block text-[11px] mb-1">
                    Valor Sano Destino (€/$):
                  </label>
                  <input
                    type="number"
                    value={claimSoundVal}
                    onChange={(e) => setClaimSoundVal(Number(e.target.value))}
                    className="w-full px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-800 text-xs text-slate-100 font-mono"
                  />
                </div>
                <div>
                  <label className="text-slate-400 block text-[11px] mb-1">
                    Valor Averiado/Salvamento (€/$):
                  </label>
                  <input
                    type="number"
                    value={claimSalvageVal}
                    onChange={(e) => setClaimSalvageVal(Number(e.target.value))}
                    className="w-full px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-800 text-xs text-slate-100 font-mono"
                  />
                </div>
                <div>
                  <label className="text-slate-400 block text-[11px] mb-1">
                    Franquicia Deducible (€/$):
                  </label>
                  <input
                    type="number"
                    value={claimDeductible}
                    onChange={(e) => setClaimDeductible(Number(e.target.value))}
                    className="w-full px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-800 text-xs text-slate-100 font-mono"
                  />
                </div>
              </div>

              <div className="p-3 bg-slate-950/80 rounded-xl border border-slate-800 space-y-1.5">
                <div className="flex justify-between items-center text-xs">
                  <span className="text-slate-400">
                    Depreciación Acreditada:
                  </span>
                  <span className="font-mono font-bold text-rose-400">
                    {deprecPct}%
                  </span>
                </div>
                <div className="flex justify-between items-center text-xs">
                  <span className="text-slate-400">
                    Evaluación Bruta del Daño:
                  </span>
                  <span className="font-mono text-slate-200">
                    $
                    {grossClaimAssessment.toLocaleString("en-US", {
                      minimumFractionDigits: 2,
                    })}
                  </span>
                </div>
                <div className="flex justify-between items-center text-xs">
                  <span className="text-slate-400">Franquicia Deducible:</span>
                  <span className="font-mono text-rose-400">
                    -$
                    {claimDeductible.toLocaleString("en-US", {
                      minimumFractionDigits: 2,
                    })}
                  </span>
                </div>
                <div className="flex justify-between items-center pt-2 border-t border-slate-800 text-xs">
                  <span className="font-bold text-emerald-400">
                    INDEMNIZACIÓN NETA AUTORIZADA:
                  </span>
                  <span className="font-bold text-base font-mono text-emerald-400">
                    $
                    {netIndemnityPayable.toLocaleString("en-US", {
                      minimumFractionDigits: 2,
                    })}
                  </span>
                </div>
              </div>

              <div className="flex justify-end pt-1">
                <Button
                  onClick={() =>
                    window.open(
                      `/api/cargo-insurance/claims/ins_claim_01/adjustment-pdf`,
                      "_blank",
                    )
                  }
                  className="bg-rose-700 hover:bg-rose-600 text-white text-xs flex items-center gap-1.5"
                >
                  <Download className="w-3.5 h-3.5" />
                  Descargar Dictamen Pericial de Siniestro PDF
                </Button>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
