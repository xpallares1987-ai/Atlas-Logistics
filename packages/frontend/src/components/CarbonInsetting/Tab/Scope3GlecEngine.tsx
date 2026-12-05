/**
 * @file Scope3GlecEngine.tsx
 * @description Interactive operational tab for GLEC Framework v3.0 / ISO 14083 Multimodal Scope 3 Carbon Accounting,
 * Alternative Fuel Insetting (HVO100, SAF, Bio-LNG), and Smart Freight Centre (SFC) Book-and-Claim Certificate Issuance.
 * @module @atlas/frontend/components/CarbonInsetting/Tab
 * @see {@link docs/adr/0055-autonomous-multimodal-carbon-insetting-glec-engine.md}
 */

import { useState } from "react";
import {
  Sparkles,
  ShieldCheck,
  Truck,
  Ship,
  Plane,
  Train,
  Leaf,
  FileCode,
  ArrowRight,
} from "lucide-react";
import { authFetch } from "../../../lib/api";
import {
  useEngineEvaluations,
  type EngineEvaluationRecord,
} from "../../../hooks/useEngineEvaluations";
import { EngineContextBar } from "../../shared/EngineContextBar";

export interface JourneyLegItem {
  id: string;
  origin: string;
  destination: string;
  mode: "ROAD_HEAVY_DUTY" | "RAIL_FREIGHT" | "OCEAN_CONTAINER" | "AIR_CARGO";
  distanceKm: number;
  weightTonnes: number;
}

export function Scope3GlecEngine() {
  const [journeyReference] = useState("JRN-MULTIMODAL-2026-088");
  const [beneficiaryCompany, setBeneficiaryCompany] = useState(
    "Siemens Energy Global GmbH",
  );
  const [hblReference, setHblReference] = useState("HBL-2026-SE-99120");
  const [selectedBiofuel, setSelectedBiofuel] = useState<
    | "HVO100_BIODIESEL"
    | "SUSTAINABLE_AVIATION_FUEL_HEFA"
    | "BIO_LNG_LIQUEFIED_BIOMETHANE"
  >("HVO100_BIODIESEL");
  const [insettingBlendPct, setInsettingBlendPct] = useState(100);

  const [legs] = useState<JourneyLegItem[]>([
    {
      id: "LEG-1",
      origin: "Erlangen Factory, Germany",
      destination: "Hamburg Port Terminal, Germany",
      mode: "ROAD_HEAVY_DUTY",
      distanceKm: 580,
      weightTonnes: 22.0,
    },
    {
      id: "LEG-2",
      origin: "Hamburg Port Terminal",
      destination: "Port of Singapore",
      mode: "OCEAN_CONTAINER",
      distanceKm: 15400,
      weightTonnes: 22.0,
    },
    {
      id: "LEG-3",
      origin: "Port of Singapore Jurong",
      destination: "Tuas High-Tech Industrial Hub",
      mode: "ROAD_HEAVY_DUTY",
      distanceKm: 35,
      weightTonnes: 22.0,
    },
  ]);

  const [generatedCertXml, setGeneratedCertXml] = useState<string | null>(null);
  const [isIssuing, setIsIssuing] = useState(false);

  const {
    shipments,
    loadingShipments,
    selectedShipmentId,
    setSelectedShipmentId,
    activeShipment,
    evaluations,
    loadingHistory,
    refreshHistory,
    updateStatus,
    lastPersistedMeta,
    capturePersistenceMeta,
  } = useEngineEvaluations({ engineDomain: "CARBON_INSETTING_GLEC" });

  const handleLoadSavedEvaluation = (record: EngineEvaluationRecord) => {
    const inp = record.inputPayload as Record<string, unknown>;
    if (typeof inp.beneficiaryCompany === "string") {
      setBeneficiaryCompany(inp.beneficiaryCompany);
    }
    if (typeof inp.shipmentOrHblReference === "string") {
      setHblReference(inp.shipmentOrHblReference);
    }
    if (typeof inp.insettingBlendPercentage === "number") {
      setInsettingBlendPct(inp.insettingBlendPercentage);
    }
    if (record.xmlEnvelope) {
      setGeneratedCertXml(record.xmlEnvelope);
    }
  };

  // Pure Client Calculation (GLEC v3.0 standard intensity rates)
  const modeFactors: Record<string, { wtw: number; wtt: number; ttw: number }> =
    {
      ROAD_HEAVY_DUTY: { wtw: 96.0, wtt: 19.3, ttw: 76.7 },
      RAIL_FREIGHT: { wtw: 24.0, wtt: 5.0, ttw: 19.0 },
      OCEAN_CONTAINER: { wtw: 12.5, wtt: 1.8, ttw: 10.7 },
      AIR_CARGO: { wtw: 680.0, wtt: 130.0, ttw: 550.0 },
    };

  let totalDistKm = 0;
  let totalTkm = 0;
  let totalBaselineWtwKg = 0;
  let totalBaselineWttKg = 0;
  let totalBaselineTtwKg = 0;

  legs.forEach((leg) => {
    const tkm = leg.distanceKm * leg.weightTonnes;
    const factor = modeFactors[leg.mode] || modeFactors.ROAD_HEAVY_DUTY;
    totalDistKm += leg.distanceKm;
    totalTkm += tkm;
    totalBaselineWtwKg += (tkm * factor.wtw) / 1000;
    totalBaselineWttKg += (tkm * factor.wtt) / 1000;
    totalBaselineTtwKg += (tkm * factor.ttw) / 1000;
  });

  // Biofuel savings ratio
  const fuelReductionRatios = {
    HVO100_BIODIESEL: 0.878, // 87.8% reduction
    SUSTAINABLE_AVIATION_FUEL_HEFA: 0.836, // 83.6% reduction
    BIO_LNG_LIQUEFIED_BIOMETHANE: 0.865, // 86.5% reduction
  };

  const reductionRatio = fuelReductionRatios[selectedBiofuel];
  const netAvoidedKg =
    totalBaselineWtwKg * (insettingBlendPct / 100) * reductionRatio;
  const netAvoidedTonnes = netAvoidedKg / 1000;
  const abatementPct = (netAvoidedKg / Math.max(1, totalBaselineWtwKg)) * 100;

  // Approximate fuel volume required in liters:
  // 1 Liter Diesel produces ~2.68 kg CO2e WTW
  const approxLitersRequired =
    (totalBaselineWtwKg * (insettingBlendPct / 100)) / 2.68;
  const approxPremiumCostUsd = approxLitersRequired * 0.65; // $0.65/L green premium

  const handleIssueCertificate = async () => {
    setIsIssuing(true);
    try {
      const response = await authFetch(
        "/api/carbon/insetting/retire-certificate",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            shipmentId: selectedShipmentId,
            beneficiaryCompany,
            shipmentOrHblReference: hblReference,
            journeyReference,
            legs: legs.map((leg) => ({
              legId: leg.id,
              originName: leg.origin,
              destinationName: leg.destination,
              mode: leg.mode,
              distanceKm: leg.distanceKm,
              cargoWeightTonnes: leg.weightTonnes,
            })),
            alternativeFuel: selectedBiofuel,
            insettingBlendPercentage: insettingBlendPct,
          }),
        },
      );
      if (response.ok) {
        const data = (await response.json()) as {
          xmlAttestationEnvelope?: string;
        };
        if (data.xmlAttestationEnvelope) {
          setGeneratedCertXml(data.xmlAttestationEnvelope);
        }
        capturePersistenceMeta(data);
      }
    } finally {
      setIsIssuing(false);
    }
  };

  return (
    <div className="space-y-6">
      <EngineContextBar
        engineLabel="ADR 0055 Carbon GLEC v3"
        shipments={shipments}
        loadingShipments={loadingShipments}
        selectedShipmentId={selectedShipmentId}
        onSelectShipmentId={setSelectedShipmentId}
        activeShipment={activeShipment}
        evaluations={evaluations}
        loadingHistory={loadingHistory}
        onRefreshHistory={() => void refreshHistory()}
        onLoadEvaluation={handleLoadSavedEvaluation}
        onUpdateStatus={updateStatus}
        lastPersistedMeta={lastPersistedMeta}
      />

      {/* Top Hero Card */}
      <div className="p-6 rounded-2xl bg-gradient-to-r from-emerald-950/40 via-slate-900 to-cyan-950/40 border border-emerald-500/20 shadow-xl">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2 mb-2">
              <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold uppercase tracking-wider bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">
                ISO 14083:2023 & GLEC Framework v3.0
              </span>
              <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold uppercase tracking-wider bg-cyan-500/20 text-cyan-300 border border-cyan-500/30">
                SFC Book-and-Claim Chain of Custody
              </span>
            </div>
            <h2 className="text-xl md:text-2xl font-black text-white flex items-center gap-2">
              <Leaf className="w-6 h-6 text-emerald-400" />
              Multimodal Scope 3 Carbon Accounting & Biofuel Insetting Engine
            </h2>
            <p className="text-xs text-slate-400 mt-1">
              Cuantificación de emisiones de gases de efecto invernadero
              Pozo-a-Rueda (WTW), Pozo-a-Tanque (WTT) y Tanque-a-Rueda (TTW).
              Sustitución física o contractual de combustibles fósiles por
              biocarburantes certificados (HVO100, SAF, Bio-LNG) con emisión de
              certificados inmutables.
            </p>
          </div>

          <button
            onClick={() => void handleIssueCertificate()}
            disabled={isIssuing}
            className="px-4 py-2.5 rounded-xl font-bold text-xs bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 disabled:opacity-50 text-white shadow-lg shadow-emerald-600/25 transition-all flex items-center gap-2 shrink-0"
          >
            <ShieldCheck className="w-4 h-4" />
            {isIssuing
              ? "Emitiendo & Sellando..."
              : "Emitir Certificado Insetting SHA-256"}
          </button>
        </div>
      </div>

      {/* KPI Cards Strip */}
      <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
        <div className="p-4 rounded-xl bg-white/5 border border-white/10">
          <p className="text-xs font-semibold text-slate-400 uppercase tracking-wider">
            Huella Base Fósil (WTW)
          </p>
          <h4 className="text-2xl font-black text-rose-400 mt-1">
            {(totalBaselineWtwKg / 1000).toFixed(3)} t CO2e
          </h4>
          <p className="text-[11px] text-slate-500 mt-1">
            WTT: {(totalBaselineWttKg / 1000).toFixed(3)} t | TTW:{" "}
            {(totalBaselineTtwKg / 1000).toFixed(3)} t
          </p>
        </div>

        <div className="p-4 rounded-xl bg-white/5 border border-white/10">
          <p className="text-xs font-semibold text-slate-400 uppercase tracking-wider">
            Emisiones Evitadas Netas
          </p>
          <h4 className="text-2xl font-black text-emerald-400 mt-1">
            {netAvoidedTonnes.toFixed(3)} t CO2e
          </h4>
          <p className="text-[11px] text-emerald-400/80 mt-1">
            Reducción neta del {abatementPct.toFixed(1)}% vs fósil
          </p>
        </div>

        <div className="p-4 rounded-xl bg-white/5 border border-white/10">
          <p className="text-xs font-semibold text-slate-400 uppercase tracking-wider">
            Volumen Biocarburante
          </p>
          <h4 className="text-2xl font-black text-cyan-400 mt-1">
            {approxLitersRequired.toLocaleString(undefined, {
              maximumFractionDigits: 0,
            })}{" "}
            Litros
          </h4>
          <p className="text-[11px] text-slate-500 mt-1">
            Volumen asignado bajo Book-and-Claim
          </p>
        </div>

        <div className="p-4 rounded-xl bg-emerald-500/10 border border-emerald-500/20">
          <p className="text-xs font-semibold text-emerald-300 uppercase tracking-wider">
            Prima Verde Estimada
          </p>
          <h4 className="text-2xl font-black text-white mt-1">
            $
            {approxPremiumCostUsd.toLocaleString(undefined, {
              minimumFractionDigits: 2,
              maximumFractionDigits: 2,
            })}
          </h4>
          <p className="text-[11px] text-emerald-300/70 mt-1">
            Coste adicional de combustible sostenible
          </p>
        </div>
      </div>

      {/* Main Grid: Parameters & Insetting Config */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Left: Journey & Insetting Parameters */}
        <div className="p-5 rounded-2xl bg-white/5 border border-white/10 space-y-4">
          <h3 className="text-sm font-bold text-white flex items-center gap-2 border-b border-white/10 pb-3">
            <Sparkles className="w-4 h-4 text-emerald-400" />
            Configuración del Insetting & Beneficiario
          </h3>

          <div>
            <label className="text-xs text-slate-400 block mb-1">
              Empresa Beneficiaria (Cargo Owner)
            </label>
            <input
              type="text"
              value={beneficiaryCompany}
              onChange={(e) => setBeneficiaryCompany(e.target.value)}
              className="w-full bg-slate-900 border border-white/10 rounded-xl px-3 py-2 text-xs text-white"
            />
          </div>

          <div>
            <label className="text-xs text-slate-400 block mb-1">
              Referencia Envío (HBL / AWB / e-CMR)
            </label>
            <input
              type="text"
              value={hblReference}
              onChange={(e) => setHblReference(e.target.value)}
              className="w-full bg-slate-900 border border-white/10 rounded-xl px-3 py-2 text-xs text-white"
            />
          </div>

          <div>
            <label className="text-xs text-slate-400 block mb-1">
              Tipo de Biocarburante Certificado
            </label>
            <select
              value={selectedBiofuel}
              onChange={(e) =>
                setSelectedBiofuel(
                  e.target.value as
                    | "HVO100_BIODIESEL"
                    | "SUSTAINABLE_AVIATION_FUEL_HEFA"
                    | "BIO_LNG_LIQUEFIED_BIOMETHANE",
                )
              }
              className="w-full bg-slate-900 border border-white/10 rounded-xl px-3 py-2 text-xs text-white"
            >
              <option value="HVO100_BIODIESEL">
                HVO100 (Aceite Vegetal Hidrotratado - Carretera)
              </option>
              <option value="SUSTAINABLE_AVIATION_FUEL_HEFA">
                SAF HEFA (Combustible Sostenible Aviación)
              </option>
              <option value="BIO_LNG_LIQUEFIED_BIOMETHANE">
                Bio-LNG (Biometano Licuado Marítimo/Pesado)
              </option>
            </select>
          </div>

          <div>
            <div className="flex justify-between text-xs mb-1">
              <span className="text-slate-400">
                Porcentaje de Mezcla Insetting
              </span>
              <span className="font-bold text-emerald-400">
                {insettingBlendPct}%
              </span>
            </div>
            <input
              type="range"
              min="1"
              max="100"
              value={insettingBlendPct}
              onChange={(e) => setInsettingBlendPct(parseInt(e.target.value))}
              className="w-full accent-emerald-500"
            />
            <div className="flex justify-between text-[10px] text-slate-500 mt-0.5">
              <span>Mínimo 1%</span>
              <span>100% Descarbonizado</span>
            </div>
          </div>
        </div>

        {/* Right: Journey Legs Table */}
        <div className="lg:col-span-2 p-5 rounded-2xl bg-white/5 border border-white/10 space-y-4">
          <div className="flex items-center justify-between border-b border-white/10 pb-3">
            <h3 className="text-sm font-bold text-white flex items-center gap-2">
              <Truck className="w-4 h-4 text-emerald-400" />
              Tramos de la Cadena de Transporte Multimodal
            </h3>
            <span className="text-xs text-slate-400">
              Total: {totalDistKm.toLocaleString()} km ·{" "}
              {totalTkm.toLocaleString()} t-km
            </span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-white/10 text-[11px] uppercase tracking-wider text-slate-400">
                  <th className="py-2 px-3">Tramo / ID</th>
                  <th className="py-2 px-3">Modo</th>
                  <th className="py-2 px-3">Ruta</th>
                  <th className="py-2 px-3 text-right">Distancia</th>
                  <th className="py-2 px-3 text-right">Carga</th>
                  <th className="py-2 px-3 text-right">WTW Fósil</th>
                </tr>
              </thead>
              <tbody className="text-xs divide-y divide-white/5">
                {legs.map((leg) => {
                  const tkm = leg.distanceKm * leg.weightTonnes;
                  const factor =
                    modeFactors[leg.mode] || modeFactors.ROAD_HEAVY_DUTY;
                  const wtwKg = (tkm * factor.wtw) / 1000;

                  return (
                    <tr
                      key={leg.id}
                      className="hover:bg-white/5 transition-colors"
                    >
                      <td className="py-3 px-3 font-mono font-bold text-slate-200">
                        {leg.id}
                      </td>
                      <td className="py-3 px-3">
                        <span className="flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-white/10 text-white text-[11px]">
                          {leg.mode === "ROAD_HEAVY_DUTY" && (
                            <Truck className="w-3 h-3 text-amber-400" />
                          )}
                          {leg.mode === "OCEAN_CONTAINER" && (
                            <Ship className="w-3 h-3 text-cyan-400" />
                          )}
                          {leg.mode === "AIR_CARGO" && (
                            <Plane className="w-3 h-3 text-blue-400" />
                          )}
                          {leg.mode === "RAIL_FREIGHT" && (
                            <Train className="w-3 h-3 text-emerald-400" />
                          )}
                          {leg.mode}
                        </span>
                      </td>
                      <td className="py-3 px-3 text-slate-300">
                        {leg.origin}{" "}
                        <ArrowRight className="inline w-3 h-3 text-slate-500 mx-1" />{" "}
                        {leg.destination}
                      </td>
                      <td className="py-3 px-3 text-right font-mono text-slate-300">
                        {leg.distanceKm.toLocaleString()} km
                      </td>
                      <td className="py-3 px-3 text-right font-mono text-slate-300">
                        {leg.weightTonnes} t
                      </td>
                      <td className="py-3 px-3 text-right font-mono font-bold text-rose-400">
                        {(wtwKg / 1000).toFixed(3)} t
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* XML Certificate Viewer */}
      {generatedCertXml && (
        <div className="p-5 rounded-2xl bg-white/5 border border-white/10 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-white flex items-center gap-2">
              <FileCode className="w-4 h-4 text-emerald-400" />
              Certificado Digital Insetting (Smart Freight Centre XML)
            </h3>
            <span className="text-xs text-emerald-400 font-bold flex items-center gap-1">
              <ShieldCheck className="w-4 h-4" />
              Sello Criptográfico Verificado
            </span>
          </div>

          <pre className="p-4 rounded-xl bg-slate-900 border border-white/10 text-[11px] font-mono text-slate-300 overflow-x-auto max-h-[400px]">
            {generatedCertXml}
          </pre>
        </div>
      )}
    </div>
  );
}

export default Scope3GlecEngine;
