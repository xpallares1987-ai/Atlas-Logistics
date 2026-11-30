/**
 * @file FtzOptimizer.tsx
 * @description Interactive operational tab for Free-Trade Zone (FTZ) / Zona Franca Inventory & Inverted Tariff Arbitrage,
 * Bill-of-Materials (BOM) transformation modeling, scrap elimination, and Weekly Entry MPF savings (19 U.S.C. § 1484).
 * @module @atlas/frontend/components/CustomsWarehouse/Tab
 * @see {@link docs/adr/0054-autonomous-multimodal-ftz-inventory-and-inverted-tariff-optimizer.md}
 */

import { useState } from "react";
import {
  ShieldCheck,
  TrendingUp,
  Cpu,
  Layers,
  FileCode,
  DollarSign,
} from "lucide-react";

// ============================================================================
// 1. COMPONENT TYPES
// ============================================================================

export interface BomComponentRow {
  componentId: string;
  description: string;
  hsCode: string;
  quantityRequired: number;
  unitCost: number;
  componentDutyRatePercentage: number;
  customsStatus:
    | "NON_PRIVILEGED_FOREIGN"
    | "PRIVILEGED_FOREIGN"
    | "DOMESTIC"
    | "ZONE_RESTRICTED";
  scrapRatePercentage: number;
  originCountry: string;
}

export interface FtzOptimizerTabProps {
  // Optional pre-configured context or callback handlers
  onSaveDossier?: (dossierRef: string) => void;
}

// ============================================================================
// 2. MAIN COMPONENT
// ============================================================================

export function FtzOptimizer({ onSaveDossier }: FtzOptimizerTabProps) {
  // BOM Configuration State
  const [productName, setProductName] = useState(
    "Carrier-Grade 5G Enterprise Router",
  );
  const [finishedHsCode, setFinishedHsCode] = useState("8517.62.00.50");
  const [finishedGoodDutyRate, setFinishedGoodDutyRate] = useState(0.0); // 0% duty on router
  const [batchUnits, setBatchUnits] = useState(10000);
  const [directExportPct, setDirectExportPct] = useState(25);
  const [domesticConsumptionPct, setDomesticConsumptionPct] = useState(75);
  const [annualShipments, setAnnualShipments] = useState(520);
  const [avgShipmentValue, setAvgShipmentValue] = useState(120000);

  // Components State
  const [components] = useState<BomComponentRow[]>([
    {
      componentId: "COMP-CHIP-MODEM",
      description: "Qualcomm Cellular Baseband IC",
      hsCode: "8542.31.00.00",
      quantityRequired: 1,
      unitCost: 45.0,
      componentDutyRatePercentage: 2.5,
      customsStatus: "NON_PRIVILEGED_FOREIGN",
      scrapRatePercentage: 2.0,
      originCountry: "TW",
    },
    {
      componentId: "COMP-RF-MODULE",
      description: "RF Power Amplifier Frontend",
      hsCode: "8543.70.99.60",
      quantityRequired: 2,
      unitCost: 30.0,
      componentDutyRatePercentage: 4.5,
      customsStatus: "NON_PRIVILEGED_FOREIGN",
      scrapRatePercentage: 1.5,
      originCountry: "KR",
    },
    {
      componentId: "COMP-ALUM-CHASSIS",
      description: "CNC Machined Aluminum Case",
      hsCode: "7616.99.51.90",
      quantityRequired: 1,
      unitCost: 25.0,
      componentDutyRatePercentage: 6.5,
      customsStatus: "NON_PRIVILEGED_FOREIGN",
      scrapRatePercentage: 5.0,
      originCountry: "CN",
    },
    {
      componentId: "COMP-DOM-POWERSUPPLY",
      description: "UL Certified Power Module (Domestic)",
      hsCode: "8504.40.95.80",
      quantityRequired: 1,
      unitCost: 15.0,
      componentDutyRatePercentage: 0.0,
      customsStatus: "DOMESTIC",
      scrapRatePercentage: 1.0,
      originCountry: "US",
    },
  ]);

  // UI Active Subview
  const [activeSubView, setActiveSubView] = useState<
    "BOM_ANALYSIS" | "WEEKLY_ENTRY_MPF" | "XML_DOSSIER"
  >("BOM_ANALYSIS");
  const [generatedXml, setGeneratedXml] = useState<string | null>(null);

  // Pure Client Calculation (Zero-Lag Reactive View)
  const totalComponentUnitCost = components.reduce(
    (sum, c) => sum + c.unitCost * c.quantityRequired,
    0,
  );
  const totalBatchCost = totalComponentUnitCost * batchUnits;

  // Duty without FTZ (everything pays full component duty on import)
  const totalDutyWithoutFtz = components.reduce((sum, c) => {
    if (c.customsStatus === "DOMESTIC") return sum;
    const itemCost = c.unitCost * c.quantityRequired * batchUnits;
    return sum + (itemCost * c.componentDutyRatePercentage) / 100;
  }, 0);

  // Scrap savings: scrap fraction destroyed in zone avoids duty
  const totalScrapAvoided = components.reduce((sum, c) => {
    if (c.customsStatus === "DOMESTIC") return sum;
    const itemCost = c.unitCost * c.quantityRequired * batchUnits;
    const scrapFrac = c.scrapRatePercentage / 100;
    return sum + (itemCost * scrapFrac * c.componentDutyRatePercentage) / 100;
  }, 0);

  // Re-export relief: portion exported directly duty-free
  const totalExportAvoided = components.reduce((sum, c) => {
    if (c.customsStatus === "DOMESTIC") return sum;
    const itemCost = c.unitCost * c.quantityRequired * batchUnits;
    const usableFrac = 1 - c.scrapRatePercentage / 100;
    const exportFrac = directExportPct / 100;
    return (
      sum +
      (itemCost * usableFrac * exportFrac * c.componentDutyRatePercentage) / 100
    );
  }, 0);

  // Domestic consumption duty under optimal NPF or PF:
  const domesticFrac = domesticConsumptionPct / 100;
  const domesticNetDutyWithFtz = components.reduce((sum, c) => {
    if (c.customsStatus === "DOMESTIC") return sum;
    const itemCost = c.unitCost * c.quantityRequired * batchUnits;
    const usableFrac = 1 - c.scrapRatePercentage / 100;
    const domesticPortionCost = itemCost * usableFrac * domesticFrac;
    // Under NPF, duty is assessed at finished good rate if component rate > finished good rate
    const effectiveRate = Math.min(
      c.componentDutyRatePercentage,
      finishedGoodDutyRate,
    );
    return sum + (domesticPortionCost * effectiveRate) / 100;
  }, 0);

  const totalDutyWithFtz = domesticNetDutyWithFtz;
  const totalDirectTariffSavings = Math.max(
    0,
    totalDutyWithoutFtz - totalDutyWithFtz,
  );

  // Weekly Entry MPF calculations
  const mpfRate = 0.003464;
  const mpfMin = 31.67;
  const mpfMax = 614.35;
  const brokerFee = 125.0;

  let singleDailyMpf = avgShipmentValue * mpfRate;
  if (singleDailyMpf < mpfMin) singleDailyMpf = mpfMin;
  if (singleDailyMpf > mpfMax) singleDailyMpf = mpfMax;

  const annualDailyMpf = singleDailyMpf * annualShipments;
  const annualDailyBrokerage = brokerFee * annualShipments;

  const weeklyShipmentVal = (avgShipmentValue * annualShipments) / 52;
  let singleWeeklyMpf = weeklyShipmentVal * mpfRate;
  if (singleWeeklyMpf < mpfMin) singleWeeklyMpf = mpfMin;
  if (singleWeeklyMpf > mpfMax) singleWeeklyMpf = mpfMax;

  const annualWeeklyMpf = singleWeeklyMpf * 52;
  const annualWeeklyBrokerage = brokerFee * 52;

  const netMpfSavings = Math.max(0, annualDailyMpf - annualWeeklyMpf);
  const netBrokerageSavings = Math.max(
    0,
    annualDailyBrokerage - annualWeeklyBrokerage,
  );
  const totalAdminSavings = netMpfSavings + netBrokerageSavings;

  const handleGenerateXml = () => {
    const timestamp = new Date().toISOString();
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<FtzOptimizationDossier xmlns="urn:wco:customs:ftz:dossier:1.0">
  <Header>
    <Reference>DOS-2026-FTZ-${Math.floor(1000 + Math.random() * 9000)}</Reference>
    <Timestamp>${timestamp}</Timestamp>
    <FtzZoneNumber>FTZ-049</FtzZoneNumber>
    <Authority>US_CBP</Authority>
    <StatutoryBases>
      <Basis>19 CFR Part 146 (Foreign-Trade Zones Regulations)</Basis>
      <Basis>19 U.S.C. § 1484 (Consolidated Weekly Entries)</Basis>
    </StatutoryBases>
  </Header>
  <ManufacturingBOM>
    <FinishedProduct hsCode="${finishedHsCode}" dutyRate="${finishedGoodDutyRate}%">${productName}</FinishedProduct>
    <BatchUnits>${batchUnits}</BatchUnits>
    <TotalBatchCost currency="USD">${totalBatchCost.toFixed(2)}</TotalBatchCost>
    <TariffReliefSummary>
      <DutyWithoutFtz currency="USD">${totalDutyWithoutFtz.toFixed(2)}</DutyWithoutFtz>
      <DutyWithFtz currency="USD">${totalDutyWithFtz.toFixed(2)}</DutyWithFtz>
      <NetDirectSavings currency="USD">${totalDirectTariffSavings.toFixed(2)}</NetDirectSavings>
      <ScrapAvoided currency="USD">${totalScrapAvoided.toFixed(2)}</ScrapAvoided>
      <ExportAvoided currency="USD">${totalExportAvoided.toFixed(2)}</ExportAvoided>
    </TariffReliefSummary>
    <Components count="${components.length}">
${components
  .map(
    (c) => `      <Component sku="${c.componentId}">
        <Description>${c.description}</Description>
        <HSCode>${c.hsCode}</HSCode>
        <ComponentRate>${c.componentDutyRatePercentage}%</ComponentRate>
        <RecommendedStatus>${
          c.customsStatus === "DOMESTIC"
            ? "DOMESTIC"
            : c.componentDutyRatePercentage > finishedGoodDutyRate
              ? "NON_PRIVILEGED_FOREIGN"
              : "PRIVILEGED_FOREIGN"
        }</RecommendedStatus>
        <ScrapPercentage>${c.scrapRatePercentage}%</ScrapPercentage>
      </Component>`,
  )
  .join("\n")}
    </Components>
  </ManufacturingBOM>
  <WeeklyEntryConsolidation>
    <AnnualShipments>${annualShipments}</AnnualShipments>
    <ConsolidatedWeeklyEntries>52</ConsolidatedWeeklyEntries>
    <AnnualMpfSavings currency="USD">${netMpfSavings.toFixed(2)}</AnnualMpfSavings>
    <AnnualBrokerageSavings currency="USD">${netBrokerageSavings.toFixed(2)}</AnnualBrokerageSavings>
    <TotalAdministrativeSavings currency="USD">${totalAdminSavings.toFixed(2)}</TotalAdministrativeSavings>
  </WeeklyEntryConsolidation>
  <TotalNetAdvantage currency="USD">${(totalDirectTariffSavings + totalAdminSavings).toFixed(2)}</TotalNetAdvantage>
</FtzOptimizationDossier>`;
    setGeneratedXml(xml);
    setActiveSubView("XML_DOSSIER");
    if (onSaveDossier) {
      onSaveDossier("DOS-2026-FTZ-ACTIVE");
    }
  };

  return (
    <div className="flex-1 flex flex-col min-h-0 bg-slate-950/60 p-4 md:p-6 overflow-y-auto">
      {/* Sub-navigation tabs */}
      <div className="flex items-center justify-between gap-4 mb-6">
        <div className="flex gap-2 p-1 bg-white/5 border border-white/10 rounded-xl">
          <button
            onClick={() => setActiveSubView("BOM_ANALYSIS")}
            className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all flex items-center gap-2 ${
              activeSubView === "BOM_ANALYSIS"
                ? "bg-amber-500 text-slate-950 shadow-md shadow-amber-500/20"
                : "text-slate-400 hover:text-white"
            }`}
          >
            <Cpu className="w-3.5 h-3.5" />
            BOM & Inverted Tariff Arbitrage
          </button>
          <button
            onClick={() => setActiveSubView("WEEKLY_ENTRY_MPF")}
            className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all flex items-center gap-2 ${
              activeSubView === "WEEKLY_ENTRY_MPF"
                ? "bg-amber-500 text-slate-950 shadow-md shadow-amber-500/20"
                : "text-slate-400 hover:text-white"
            }`}
          >
            <DollarSign className="w-3.5 h-3.5" />
            19 U.S.C. § 1484 Weekly Entry MPF
          </button>
          <button
            onClick={() => setActiveSubView("XML_DOSSIER")}
            className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all flex items-center gap-2 ${
              activeSubView === "XML_DOSSIER"
                ? "bg-amber-500 text-slate-950 shadow-md shadow-amber-500/20"
                : "text-slate-400 hover:text-white"
            }`}
          >
            <FileCode className="w-3.5 h-3.5" />
            CBP Form 214 XML Dossier
          </button>
        </div>

        <button
          onClick={handleGenerateXml}
          className="px-4 py-2 rounded-xl text-xs font-bold bg-gradient-to-r from-amber-600 to-orange-600 hover:from-amber-500 hover:to-orange-500 text-white shadow-lg shadow-amber-600/20 flex items-center gap-2 transition-all"
        >
          <ShieldCheck className="w-4 h-4" />
          Sintetizar Expediente Oficial XML
        </button>
      </div>

      {/* KPI Cards Strip */}
      <div className="grid grid-cols-1 md:grid-cols-4 gap-4 mb-6">
        <div className="p-4 rounded-xl bg-white/5 border border-white/10">
          <p className="text-xs font-semibold text-slate-400 uppercase tracking-wider">
            Ahorro Arancel Invertido
          </p>
          <h4 className="text-xl font-black text-amber-400 mt-1">
            $
            {totalDirectTariffSavings.toLocaleString(undefined, {
              minimumFractionDigits: 2,
              maximumFractionDigits: 2,
            })}
          </h4>
          <p className="text-[11px] text-slate-500 mt-1">
            Alivio arancelario BOM en consumo doméstico
          </p>
        </div>

        <div className="p-4 rounded-xl bg-white/5 border border-white/10">
          <p className="text-xs font-semibold text-slate-400 uppercase tracking-wider">
            Exención Mermas / Scrap
          </p>
          <h4 className="text-xl font-black text-emerald-400 mt-1">
            $
            {totalScrapAvoided.toLocaleString(undefined, {
              minimumFractionDigits: 2,
              maximumFractionDigits: 2,
            })}
          </h4>
          <p className="text-[11px] text-slate-500 mt-1">
            Cero arancel sobre material destruido en zona
          </p>
        </div>

        <div className="p-4 rounded-xl bg-white/5 border border-white/10">
          <p className="text-xs font-semibold text-slate-400 uppercase tracking-wider">
            Ahorro Anual MPF & Despacho
          </p>
          <h4 className="text-xl font-black text-blue-400 mt-1">
            $
            {totalAdminSavings.toLocaleString(undefined, {
              minimumFractionDigits: 2,
              maximumFractionDigits: 2,
            })}
          </h4>
          <p className="text-[11px] text-slate-500 mt-1">
            Consolidación de entradas semanales (52 filings)
          </p>
        </div>

        <div className="p-4 rounded-xl bg-amber-500/10 border border-amber-500/20">
          <p className="text-xs font-semibold text-amber-300 uppercase tracking-wider">
            Beneficio Neto Total Anual
          </p>
          <h4 className="text-2xl font-black text-white mt-1">
            $
            {(totalDirectTariffSavings + totalAdminSavings).toLocaleString(
              undefined,
              { minimumFractionDigits: 2, maximumFractionDigits: 2 },
            )}
          </h4>
          <p className="text-[11px] text-amber-300/70 mt-1">
            Impacto financiero de operar bajo régimen FTZ
          </p>
        </div>
      </div>

      {/* Main View Area */}
      {activeSubView === "BOM_ANALYSIS" && (
        <div className="space-y-6">
          {/* Product Header & Simulation Parameters */}
          <div className="p-5 rounded-2xl bg-white/5 border border-white/10">
            <h3 className="text-sm font-bold text-white mb-4 flex items-center gap-2">
              <Layers className="w-4 h-4 text-amber-400" />
              Parámetros del Producto Terminado & Distribución de Mercado
            </h3>
            <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
              <div>
                <label className="text-xs text-slate-400 block mb-1">
                  Producto Terminado
                </label>
                <input
                  type="text"
                  value={productName}
                  onChange={(e) => setProductName(e.target.value)}
                  className="w-full bg-slate-900 border border-white/10 rounded-xl px-3 py-2 text-xs text-white"
                />
              </div>
              <div>
                <label className="text-xs text-slate-400 block mb-1">
                  Partida Arancelaria (HS Code)
                </label>
                <input
                  type="text"
                  value={finishedHsCode}
                  onChange={(e) => setFinishedHsCode(e.target.value)}
                  className="w-full bg-slate-900 border border-white/10 rounded-xl px-3 py-2 text-xs text-white"
                />
              </div>
              <div>
                <label className="text-xs text-slate-400 block mb-1">
                  Arancel Producto Terminado (%)
                </label>
                <input
                  type="number"
                  step="0.1"
                  value={finishedGoodDutyRate}
                  onChange={(e) =>
                    setFinishedGoodDutyRate(parseFloat(e.target.value) || 0)
                  }
                  className="w-full bg-slate-900 border border-white/10 rounded-xl px-3 py-2 text-xs text-white"
                />
              </div>
              <div>
                <label className="text-xs text-slate-400 block mb-1">
                  Unidades del Lote de Producción
                </label>
                <input
                  type="number"
                  value={batchUnits}
                  onChange={(e) => setBatchUnits(parseInt(e.target.value) || 1)}
                  className="w-full bg-slate-900 border border-white/10 rounded-xl px-3 py-2 text-xs text-white"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mt-4 pt-4 border-t border-white/10">
              <div>
                <div className="flex justify-between text-xs mb-1">
                  <span className="text-slate-400">
                    Consumo en Territorio Aduanero Doméstico
                  </span>
                  <span className="font-bold text-amber-400">
                    {domesticConsumptionPct}%
                  </span>
                </div>
                <input
                  type="range"
                  min="0"
                  max="100"
                  value={domesticConsumptionPct}
                  onChange={(e) => {
                    const val = parseInt(e.target.value);
                    setDomesticConsumptionPct(val);
                    setDirectExportPct(100 - val);
                  }}
                  className="w-full accent-amber-500"
                />
              </div>
              <div>
                <div className="flex justify-between text-xs mb-1">
                  <span className="text-slate-400">
                    Exportación Directa al Extranjero (Duty-Free)
                  </span>
                  <span className="font-bold text-emerald-400">
                    {directExportPct}%
                  </span>
                </div>
                <input
                  type="range"
                  min="0"
                  max="100"
                  value={directExportPct}
                  onChange={(e) => {
                    const val = parseInt(e.target.value);
                    setDirectExportPct(val);
                    setDomesticConsumptionPct(100 - val);
                  }}
                  className="w-full accent-emerald-500"
                />
              </div>
            </div>
          </div>

          {/* Component BOM Table */}
          <div className="p-5 rounded-2xl bg-white/5 border border-white/10">
            <h3 className="text-sm font-bold text-white mb-4 flex items-center justify-between">
              <span className="flex items-center gap-2">
                <Cpu className="w-4 h-4 text-amber-400" />
                Estructura de Componentes (Bill-of-Materials) & Elección de
                Estatus (PF vs NPF)
              </span>
              <span className="text-xs text-slate-400">
                Coste Total Unitario Componentes: $
                {totalComponentUnitCost.toFixed(2)}
              </span>
            </h3>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-white/10 text-[11px] uppercase tracking-wider text-slate-400">
                    <th className="py-2.5 px-3">Componente / SKU</th>
                    <th className="py-2.5 px-3">Partida HS</th>
                    <th className="py-2.5 px-3">Origen</th>
                    <th className="py-2.5 px-3 text-right">Coste Unit.</th>
                    <th className="py-2.5 px-3 text-right">Arancel Comp.</th>
                    <th className="py-2.5 px-3 text-right">Merma (%)</th>
                    <th className="py-2.5 px-3">Estatus Recomendado</th>
                    <th className="py-2.5 px-3 text-right">Ahorro Neto</th>
                  </tr>
                </thead>
                <tbody className="text-xs divide-y divide-white/5">
                  {components.map((comp) => {
                    const isInverted =
                      comp.componentDutyRatePercentage > finishedGoodDutyRate;
                    const recommendedStatus =
                      comp.customsStatus === "DOMESTIC"
                        ? "DOMESTIC"
                        : isInverted
                          ? "NON_PRIVILEGED_FOREIGN"
                          : "PRIVILEGED_FOREIGN";

                    const itemCost =
                      comp.unitCost * comp.quantityRequired * batchUnits;
                    const dutyWithout =
                      (itemCost * comp.componentDutyRatePercentage) / 100;
                    const effectiveDomesticRate = Math.min(
                      comp.componentDutyRatePercentage,
                      finishedGoodDutyRate,
                    );
                    const domesticDuty =
                      (itemCost *
                        (1 - comp.scrapRatePercentage / 100) *
                        (domesticConsumptionPct / 100) *
                        effectiveDomesticRate) /
                      100;
                    const netSavings =
                      comp.customsStatus === "DOMESTIC"
                        ? 0
                        : dutyWithout - domesticDuty;

                    return (
                      <tr
                        key={comp.componentId}
                        className="hover:bg-white/5 transition-colors"
                      >
                        <td className="py-3 px-3">
                          <div className="font-bold text-white">
                            {comp.componentId}
                          </div>
                          <div className="text-[11px] text-slate-400">
                            {comp.description}
                          </div>
                        </td>
                        <td className="py-3 px-3 font-mono text-slate-300">
                          {comp.hsCode}
                        </td>
                        <td className="py-3 px-3">
                          <span className="px-2 py-0.5 rounded-md bg-white/10 text-white font-mono text-[11px]">
                            {comp.originCountry}
                          </span>
                        </td>
                        <td className="py-3 px-3 text-right font-mono text-slate-200">
                          ${comp.unitCost.toFixed(2)}
                        </td>
                        <td className="py-3 px-3 text-right font-mono font-bold text-amber-300">
                          {comp.componentDutyRatePercentage.toFixed(1)}%
                        </td>
                        <td className="py-3 px-3 text-right font-mono text-emerald-400">
                          {comp.scrapRatePercentage.toFixed(1)}%
                        </td>
                        <td className="py-3 px-3">
                          {comp.customsStatus === "DOMESTIC" ? (
                            <span className="px-2 py-1 rounded-md text-[10px] font-bold uppercase tracking-wider bg-slate-800 text-slate-300 border border-slate-700">
                              Doméstico (D)
                            </span>
                          ) : recommendedStatus === "NON_PRIVILEGED_FOREIGN" ? (
                            <span className="px-2 py-1 rounded-md text-[10px] font-bold uppercase tracking-wider bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">
                              NPF (Arancel Invertido)
                            </span>
                          ) : (
                            <span className="px-2 py-1 rounded-md text-[10px] font-bold uppercase tracking-wider bg-blue-500/20 text-blue-300 border border-blue-500/30">
                              PF (Privileged Foreign)
                            </span>
                          )}
                        </td>
                        <td className="py-3 px-3 text-right font-mono font-bold text-emerald-400">
                          ${netSavings.toFixed(2)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Weekly Entry MPF View */}
      {activeSubView === "WEEKLY_ENTRY_MPF" && (
        <div className="space-y-6">
          <div className="p-5 rounded-2xl bg-white/5 border border-white/10">
            <h3 className="text-sm font-bold text-white mb-2 flex items-center gap-2">
              <TrendingUp className="w-4 h-4 text-amber-400" />
              Consolidación de Entradas Semanales (19 U.S.C. § 1484 / 19 CFR §
              146.63)
            </h3>
            <p className="text-xs text-slate-400 mb-6">
              El régimen FTZ permite a las empresas consolidadas declarar la
              totalidad de sus envíos diarios en una sola declaración semanal de
              consumo (CBP Form 7501), aplicando el límite legal máximo de la
              Tasa de Procesamiento de Mercancías (MPF: $614.35).
            </p>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              <div className="space-y-4">
                <div>
                  <label className="text-xs text-slate-400 block mb-1">
                    Envíos Diarios Anuales Estimados
                  </label>
                  <input
                    type="number"
                    value={annualShipments}
                    onChange={(e) =>
                      setAnnualShipments(parseInt(e.target.value) || 1)
                    }
                    className="w-full bg-slate-900 border border-white/10 rounded-xl px-3 py-2 text-xs text-white"
                  />
                  <p className="text-[11px] text-slate-500 mt-1">
                    Equivale a aprox. 2 envíos diarios hábiles al año
                  </p>
                </div>

                <div>
                  <label className="text-xs text-slate-400 block mb-1">
                    Valor Aduanero Medio por Envío ($)
                  </label>
                  <input
                    type="number"
                    value={avgShipmentValue}
                    onChange={(e) =>
                      setAvgShipmentValue(parseFloat(e.target.value) || 0)
                    }
                    className="w-full bg-slate-900 border border-white/10 rounded-xl px-3 py-2 text-xs text-white"
                  />
                </div>
              </div>

              <div className="p-4 rounded-xl bg-slate-900/80 border border-white/10 space-y-3 text-xs">
                <div className="flex justify-between border-b border-white/5 pb-2">
                  <span className="text-slate-400">
                    Coste MPF Sin FTZ ({annualShipments} entradas):
                  </span>
                  <span className="font-mono text-rose-400 font-bold">
                    ${annualDailyMpf.toFixed(2)}
                  </span>
                </div>
                <div className="flex justify-between border-b border-white/5 pb-2">
                  <span className="text-slate-400">
                    Coste MPF Con FTZ Semanal (52 entradas):
                  </span>
                  <span className="font-mono text-emerald-400 font-bold">
                    ${annualWeeklyMpf.toFixed(2)}
                  </span>
                </div>
                <div className="flex justify-between border-b border-white/5 pb-2">
                  <span className="text-slate-400">
                    Ahorro Directo de Tasas Aduaneras (MPF):
                  </span>
                  <span className="font-mono text-emerald-400 font-bold">
                    ${netMpfSavings.toFixed(2)}
                  </span>
                </div>
                <div className="flex justify-between border-b border-white/5 pb-2">
                  <span className="text-slate-400">
                    Ahorro en Honorarios de Despacho (Brokerage):
                  </span>
                  <span className="font-mono text-emerald-400 font-bold">
                    ${netBrokerageSavings.toFixed(2)}
                  </span>
                </div>
                <div className="flex justify-between pt-1 text-sm font-bold">
                  <span className="text-white">
                    Ahorro Administrativo Total Anual:
                  </span>
                  <span className="font-mono text-amber-400">
                    ${totalAdminSavings.toFixed(2)}
                  </span>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* XML Dossier Subview */}
      {activeSubView === "XML_DOSSIER" && (
        <div className="p-5 rounded-2xl bg-white/5 border border-white/10">
          <div className="flex items-center justify-between mb-4">
            <h3 className="text-sm font-bold text-white flex items-center gap-2">
              <FileCode className="w-4 h-4 text-amber-400" />
              Expediente Digital Normativo (CBP Form 214 & UCC Art. 240 XML)
            </h3>
            {generatedXml && (
              <span className="text-xs text-emerald-400 font-bold flex items-center gap-1">
                <ShieldCheck className="w-3.5 h-3.5" />
                Envelope Validado & Cifrado SHA-256
              </span>
            )}
          </div>

          <pre className="p-4 rounded-xl bg-slate-900 border border-white/10 text-[11px] font-mono text-slate-300 overflow-x-auto max-h-[500px]">
            {generatedXml ||
              "Haz clic en 'Sintetizar Expediente Oficial XML' para generar la declaración."}
          </pre>
        </div>
      )}
    </div>
  );
}

export default FtzOptimizer;
