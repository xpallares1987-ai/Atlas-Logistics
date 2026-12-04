/**
 * @file ValuationTransferPricing.tsx
 * @description Interactive industrial cockpit for WTO Customs Valuation (Articles 1–7),
 * Article 8 statutory additions/deductions (assists, royalties, commissions, freight/insurance),
 * and OECD Transfer Pricing year-end true-up reconciliation across historical customs entry declarations.
 * @module @atlas/frontend/components/CustomsClearance/Tab
 * @see {@link docs/adr/0052-autonomous-customs-valuation-and-transfer-pricing-reconciler.md}
 */

import { useState } from "react";
import {
  Scale,
  FileText,
  DollarSign,
  AlertTriangle,
  Copy,
  Check,
  RefreshCw,
  Layers,
} from "lucide-react";
import { authFetch } from "../../../lib/api";
import {
  useEngineEvaluations,
  type EngineEvaluationRecord,
} from "../../../hooks/useEngineEvaluations";
import { EngineContextBar } from "../../shared/EngineContextBar";

interface ValuationAdjustment {
  name: string;
  category: "ADDITION" | "DEDUCTION";
  amount: number;
  amountLocalCurrency: number;
  legalBasis: string;
  notes?: string;
}

interface ValuationResult {
  declarationReference: string;
  importingCountry: string;
  valuationBasis: "CIF" | "FOB";
  selectedMethod: string;
  hierarchyStep: number;
  methodJustification: string;
  basePriceDeclared: number;
  totalAdditions: number;
  totalDeductions: number;
  dutiableCustomsValue: number;
  dutyRatePercentage: number;
  dutyPayable: number;
  currency: string;
  itemizedAdjustments: ValuationAdjustment[];
  complianceWarnings: string[];
}

interface ReconciledEntry {
  entryNumber: string;
  entryDate: string;
  originalDeclaredCustomsValue: number;
  allocatedAdjustmentAmount: number;
  adjustedCustomsValue: number;
  originalDutyPaid: number;
  recalculatedDutyPayable: number;
  dutyVariance: number;
  varianceType:
    "SUPPLEMENTARY_DUTY_PAYABLE" | "DUTY_REFUND_ELIGIBLE" | "ZERO_DELTA";
}

interface TpReconciliationResult {
  fiscalYear: number;
  entityTaxId: string;
  entityName: string;
  counterpartyName: string;
  transferPricingMethod: string;
  targetOperatingMarginPercentage: number;
  actualOperatingMarginPercentage: number;
  totalAdjustmentAmount: number;
  adjustmentType: "DOWNWARD_COMPENSATING_CREDIT" | "UPWARD_COMPENSATING_DEBIT";
  allocationStrategy: string;
  reconciledEntries: ReconciledEntry[];
  totalOriginalDeclaredValue: number;
  totalAdjustedCustomsValue: number;
  totalOriginalDutyPaid: number;
  totalRecalculatedDutyPayable: number;
  netDutyVariance: number;
  totalRefundEligible: number;
  totalSupplementaryDutyPayable: number;
  statutoryFilingType: string;
  legalBasis: string;
  recommendations: string[];
}

interface ValuationDossier {
  dossierReference: string;
  generatedAt: string;
  applicantCompany: string;
  authorizedOfficer: string;
  customsAuthorityCode: string;
  filingTitle: string;
  executiveSummary: string;
  statutoryCitations: string[];
  declarationsAuditedCount: number;
  netFinancialExposure: {
    currency: string;
    totalCustomsValueDelta: number;
    dutyRefundClaimable: number;
    supplementaryDutyPayable: number;
    netCashImpact: number;
  };
  xmlDeclarationEnvelope: string;
  auditTrailHash: string;
}

export function ValuationTransferPricing() {
  const [activeSubTab, setActiveSubTab] = useState<
    "wto_valuation" | "tp_reconciler" | "dossier"
  >("wto_valuation");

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
  } = useEngineEvaluations({ engineDomain: "CUSTOMS_VALUATION" });

  // --- WTO Valuation Form State ---
  const [declRef, setDeclRef] = useState("DUA-2026-VAL-0982");
  const [importingCountry, setImportingCountry] = useState("ES");
  const [valuationBasis, setValuationBasis] = useState<"CIF" | "FOB">("CIF");
  const [invoicePrice, setInvoicePrice] = useState(65000);
  const currency = "EUR";
  const [dutyRate, setDutyRate] = useState(3.5);
  const [hsCode, setHsCode] = useState("8471.50.00");
  const goodsDescription = "Industrial High-Speed Computing Processors";

  const [areRelated, setAreRelated] = useState(true);
  const [priceInfluenced, setPriceInfluenced] = useState(false);
  const [testValuePasses, setTestValuePasses] = useState(true);

  // Article 8 Additions
  const [sellingComms, setSellingComms] = useState(1200);
  const [packingCosts, setPackingCosts] = useState(800);
  const assistType = "TOOLS_DIES_MOLDS";
  const [assistValue, setAssistValue] = useState(4500);
  const [royalties, setRoyalties] = useState(2500);
  const [intlFreight, setIntlFreight] = useState(3800);
  const [intlInsurance, setIntlInsurance] = useState(420);

  // Article 8 Deductions
  const [domesticTransport, setDomesticTransport] = useState(750);
  const [buyingComms, setBuyingComms] = useState(0);

  const [isEvaluating, setIsEvaluating] = useState(false);
  const [valuationResult, setValuationResult] =
    useState<ValuationResult | null>(null);

  // --- Transfer Pricing State ---
  const [fiscalYear, setFiscalYear] = useState(2026);
  const [entityTaxId, setEntityTaxId] = useState("ES-B99281726");
  const [entityName, setEntityName] = useState("Atlas Electronics Iberia S.L.");
  const [counterpartyName, setCounterpartyName] = useState(
    "Atlas Global Supply Ltd (Singapore)",
  );
  const [tpMethod, setTpMethod] = useState("TNMM");
  const [targetMargin, setTargetMargin] = useState(5.0);
  const [actualMargin, setActualMargin] = useState(2.2);
  const [intercompanyAdj, setIntercompanyAdj] = useState(85000);
  const [adjType, setAdjType] = useState<
    "DOWNWARD_COMPENSATING_CREDIT" | "UPWARD_COMPENSATING_DEBIT"
  >("DOWNWARD_COMPENSATING_CREDIT");
  const [allocationStrategy, setAllocationStrategy] = useState<
    "PRO_RATA_VALUE" | "PRO_RATA_VOLUME" | "EQUAL_WEIGHT"
  >("PRO_RATA_VALUE");

  const historicalEntries = [
    {
      entryNumber: "DUA-2026-Q1-102",
      entryDate: "2026-03-12",
      originalDeclaredCustomsValue: 220000,
      originalDutyPaid: 7700,
      effectiveDutyRatePercentage: 3.5,
      hsCode: "8471.50.00",
      currency: "EUR",
    },
    {
      entryNumber: "DUA-2026-Q2-205",
      entryDate: "2026-06-18",
      originalDeclaredCustomsValue: 310000,
      originalDutyPaid: 10850,
      effectiveDutyRatePercentage: 3.5,
      hsCode: "8471.50.00",
      currency: "EUR",
    },
    {
      entryNumber: "DUA-2026-Q3-319",
      entryDate: "2026-09-24",
      originalDeclaredCustomsValue: 470000,
      originalDutyPaid: 16450,
      effectiveDutyRatePercentage: 3.5,
      hsCode: "8471.50.00",
      currency: "EUR",
    },
  ];

  const [isReconciling, setIsReconciling] = useState(false);
  const [tpResult, setTpResult] = useState<TpReconciliationResult | null>(null);

  // --- Dossier State ---
  const [isGeneratingDossier, setIsGeneratingDossier] = useState(false);
  const [dossier, setDossier] = useState<ValuationDossier | null>(null);
  const [copiedDossier, setCopiedDossier] = useState(false);

  // Handler: Evaluate WTO Valuation
  const handleEvaluateValuation = async () => {
    setIsEvaluating(true);
    try {
      const payload = {
        shipmentId: selectedShipmentId,
        declarationReference: declRef,
        importingCountry,
        valuationBasis,
        invoicePrice,
        currency,
        exchangeRateToLocal: 1.0,
        goodsDescription,
        hsCode,
        statutoryDutyRatePercentage: dutyRate,
        relationshipTest: {
          arePartiesRelated: areRelated,
          relationshipType: areRelated ? "AFFILIATED_CORPORATION" : "NONE",
          priceInfluencedByRelationship: priceInfluenced,
          circumstancesOfSaleExamined: areRelated && !priceInfluenced,
          testValueComparison:
            areRelated && priceInfluenced
              ? {
                  passesTestValue: testValuePasses,
                  testValueReference:
                    "Benchmark transaction to unrelated party (DUA-TEST-2026)",
                  benchmarkCustomsValue: invoicePrice * 1.02,
                  variancePercentage: 2.0,
                }
              : undefined,
        },
        article8Additions: {
          sellingCommissionsAndBrokerage: sellingComms,
          containersAndPackingCosts: packingCosts,
          assists:
            assistValue > 0
              ? [
                  {
                    assistType,
                    description: "Production Assist",
                    totalCostOrValue: assistValue,
                    allocationMethod: "DIRECT_SHIPMENT",
                    allocatedAmount: assistValue,
                  },
                ]
              : [],
          royaltiesAndLicenseFees: royalties,
          internationalFreightToPortOfImport: intlFreight,
          internationalInsurance: intlInsurance,
        },
        article8Deductions: {
          domesticTransportAfterImportation: domesticTransport,
          buyingCommissions: buyingComms,
        },
      };

      const res = await authFetch("/api/customs/valuation/evaluate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      if (!res.ok)
        throw new Error(
          "Valuation evaluation failed with status " + res.status,
        );
      const data: ValuationResult = await res.json();
      setValuationResult(data);
      capturePersistenceMeta(data);
    } catch (err: unknown) {
      console.error("Valuation evaluation error:", err);
    } finally {
      setIsEvaluating(false);
    }
  };

  // Handler: Reconcile TP True-Up
  const handleReconcileTp = async () => {
    setIsReconciling(true);
    try {
      const payload = {
        shipmentId: selectedShipmentId,
        fiscalYear,
        entityTaxId,
        entityName,
        counterpartyName,
        transferPricingMethod: tpMethod,
        targetOperatingMarginPercentage: targetMargin,
        actualOperatingMarginPercentage: actualMargin,
        intercompanyAdjustmentAmount: intercompanyAdj,
        adjustmentType: adjType,
        allocationStrategy,
        historicalDeclarations: historicalEntries,
      };

      const res = await authFetch(
        "/api/customs/valuation/transfer-pricing-reconcile",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        },
      );

      if (!res.ok)
        throw new Error(
          "Transfer pricing reconciliation failed with status " + res.status,
        );
      const data: TpReconciliationResult = await res.json();
      setTpResult(data);
      capturePersistenceMeta(data);
    } catch (err: unknown) {
      console.error("TP Reconciliation error:", err);
    } finally {
      setIsReconciling(false);
    }
  };

  // Handler: Generate Dossier
  const handleGenerateDossier = async () => {
    setIsGeneratingDossier(true);
    try {
      const payload = {
        shipmentId: selectedShipmentId,
        applicantCompany: entityName,
        authorizedOfficer: "Customs Compliance Director",
        dossierReference:
          "DOSSIER-VAL-2026-" + Math.floor(1000 + Math.random() * 9000),
        customsAuthorityCode: importingCountry === "ES" ? "ES_AEAT" : "US_CBP",
        valuationInput: valuationResult
          ? {
              declarationReference: declRef,
              importingCountry,
              valuationBasis,
              invoicePrice,
              currency,
              exchangeRateToLocal: 1.0,
              goodsDescription,
              hsCode,
              statutoryDutyRatePercentage: dutyRate,
              relationshipTest: {
                arePartiesRelated: areRelated,
                priceInfluencedByRelationship: priceInfluenced,
              },
            }
          : undefined,
        tpTrueUpInput: tpResult
          ? {
              fiscalYear,
              entityTaxId,
              entityName,
              counterpartyName,
              transferPricingMethod: tpMethod,
              targetOperatingMarginPercentage: targetMargin,
              actualOperatingMarginPercentage: actualMargin,
              intercompanyAdjustmentAmount: intercompanyAdj,
              adjustmentType: adjType,
              allocationStrategy,
              historicalDeclarations: historicalEntries,
            }
          : undefined,
      };

      const res = await authFetch("/api/customs/valuation/generate-dossier", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      if (!res.ok)
        throw new Error("Dossier generation failed with status " + res.status);
      const data: ValuationDossier = await res.json();
      setDossier(data);
      capturePersistenceMeta(data);
    } catch (err: unknown) {
      console.error("Dossier generation error:", err);
    } finally {
      setIsGeneratingDossier(false);
    }
  };

  const copyToClipboard = (text: string) => {
    navigator.clipboard.writeText(text);
    setCopiedDossier(true);
    setTimeout(() => setCopiedDossier(false), 2000);
  };

  const handleLoadSavedEvaluation = (record: EngineEvaluationRecord) => {
    if (record.engineAction === "evaluate") {
      setValuationResult(record.resultPayload as unknown as ValuationResult);
      setActiveSubTab("wto_valuation");
    } else if (record.engineAction === "transfer-pricing-reconcile") {
      setTpResult(record.resultPayload as unknown as TpReconciliationResult);
      setActiveSubTab("tp_reconciler");
    } else if (record.engineAction === "generate-dossier") {
      setDossier(record.resultPayload as unknown as ValuationDossier);
      setActiveSubTab("dossier");
    }
  };

  return (
    <div className="flex-1 flex flex-col p-4 md:p-6 overflow-y-auto space-y-6 text-slate-100">
      <EngineContextBar
        engineLabel="ADR 0052 WTO Valuation & TP"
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

      {/* Top Banner and Sub-navigation */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 pb-4 border-b border-slate-800">
        <div>
          <div className="flex items-center gap-2">
            <span className="px-2 py-0.5 rounded text-[10px] font-bold tracking-wider uppercase bg-emerald-500/20 text-emerald-400 border border-emerald-500/30">
              ADR 0052 Sovereign Engine
            </span>
            <span className="px-2 py-0.5 rounded text-[10px] font-bold tracking-wider uppercase bg-indigo-500/20 text-indigo-400 border border-indigo-500/30">
              WTO Articles 1–7 & OECD True-Up
            </span>
          </div>
          <h2 className="text-xl font-black text-white mt-1 flex items-center gap-2">
            <Scale className="w-5 h-5 text-emerald-400" />
            Valoración Aduanera OMC y Reconciliación de Precios de Transferencia
          </h2>
          <p className="text-xs text-slate-400 mt-0.5">
            Determinación jerárquica de valor en aduana, imputación de
            cánones/assists (Art. 8) y cuadre de ajustes fin de año bajo
            Comentario 23.1 OMA.
          </p>
        </div>

        <div className="flex items-center gap-1.5 p-1 bg-slate-900 border border-slate-800 rounded-xl">
          <button
            onClick={() => setActiveSubTab("wto_valuation")}
            className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${
              activeSubTab === "wto_valuation"
                ? "bg-emerald-600 text-white shadow-md shadow-emerald-600/30"
                : "text-slate-400 hover:text-white"
            }`}
          >
            Valoración OMC (Arts 1–7)
          </button>
          <button
            onClick={() => setActiveSubTab("tp_reconciler")}
            className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${
              activeSubTab === "tp_reconciler"
                ? "bg-indigo-600 text-white shadow-md shadow-indigo-600/30"
                : "text-slate-400 hover:text-white"
            }`}
          >
            True-Up Transfer Pricing
          </button>
          <button
            onClick={() => setActiveSubTab("dossier")}
            className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${
              activeSubTab === "dossier"
                ? "bg-blue-600 text-white shadow-md shadow-blue-600/30"
                : "text-slate-400 hover:text-white"
            }`}
          >
            Expediente Oficial & XML
          </button>
        </div>
      </div>

      {/* SUB-TAB 1: WTO Valuation Determination */}
      {activeSubTab === "wto_valuation" && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Left Form: Valuation Parameters */}
          <div className="lg:col-span-7 space-y-4 bg-slate-900/60 border border-slate-800 rounded-2xl p-5">
            <h3 className="text-sm font-bold text-white flex items-center gap-2 border-b border-slate-800 pb-2">
              <Layers className="w-4 h-4 text-emerald-400" /> Parámetros de la
              Declaración y Examen de Vinculación
            </h3>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div>
                <label className="block text-slate-400 mb-1">
                  Referencia Declaración / DUA
                </label>
                <input
                  type="text"
                  value={declRef}
                  onChange={(e) => setDeclRef(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-white font-mono"
                />
              </div>
              <div>
                <label className="block text-slate-400 mb-1">
                  País de Importación & Base
                </label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={importingCountry}
                    onChange={(e) =>
                      setImportingCountry(e.target.value.toUpperCase())
                    }
                    className="w-20 bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-white font-mono uppercase"
                  />
                  <select
                    value={valuationBasis}
                    onChange={(e) =>
                      setValuationBasis(e.target.value as "CIF" | "FOB")
                    }
                    className="flex-1 bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-white"
                  >
                    <option value="CIF">CIF (UE / España / Mundo)</option>
                    <option value="FOB">
                      FOB (Estados Unidos / 19 USC § 1401a)
                    </option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-slate-400 mb-1">
                  Precio Comercial Factura ({currency})
                </label>
                <input
                  type="number"
                  value={invoicePrice}
                  onChange={(e) => setInvoicePrice(Number(e.target.value))}
                  className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-white font-mono"
                />
              </div>

              <div>
                <label className="block text-slate-400 mb-1">
                  Partida Arancelaria (TARIC / HS) & Tipo %
                </label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={hsCode}
                    onChange={(e) => setHsCode(e.target.value)}
                    className="w-32 bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-white font-mono"
                  />
                  <div className="flex-1 flex items-center bg-slate-950 border border-slate-700 rounded-lg px-3">
                    <input
                      type="number"
                      step="0.1"
                      value={dutyRate}
                      onChange={(e) => setDutyRate(Number(e.target.value))}
                      className="w-full bg-transparent text-white font-mono text-xs focus:outline-none"
                    />
                    <span className="text-slate-500 text-xs">%</span>
                  </div>
                </div>
              </div>
            </div>

            {/* Related Parties Box */}
            <div className="p-3 bg-slate-950/70 border border-slate-800 rounded-xl space-y-2 text-xs">
              <span className="font-bold text-slate-300 block">
                Examen de Partes Vinculadas (Art. 1.2 OMC):
              </span>
              <div className="flex flex-wrap items-center gap-4">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={areRelated}
                    onChange={(e) => setAreRelated(e.target.checked)}
                    className="rounded bg-slate-800 border-slate-700 text-emerald-500"
                  />
                  <span>Comprador y vendedor vinculados</span>
                </label>
                {areRelated && (
                  <>
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={priceInfluenced}
                        onChange={(e) => setPriceInfluenced(e.target.checked)}
                        className="rounded bg-slate-800 border-slate-700 text-rose-500"
                      />
                      <span
                        className={
                          priceInfluenced ? "text-rose-400 font-semibold" : ""
                        }
                      >
                        Vinculación influyó en el precio
                      </span>
                    </label>
                    {priceInfluenced && (
                      <label className="flex items-center gap-2 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={testValuePasses}
                          onChange={(e) => setTestValuePasses(e.target.checked)}
                          className="rounded bg-slate-800 border-slate-700 text-emerald-500"
                        />
                        <span className="text-emerald-400">
                          Cumple Valores Criterio (Test Values)
                        </span>
                      </label>
                    )}
                  </>
                )}
              </div>
            </div>

            {/* Article 8 Adjustments */}
            <h4 className="text-xs font-bold text-slate-300 uppercase tracking-wider pt-2">
              Ajustes Obligatorios del Artículo 8 del Acuerdo OMC:
            </h4>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
              <div>
                <label className="block text-slate-400 mb-0.5">
                  Comisiones de Venta
                </label>
                <input
                  type="number"
                  value={sellingComms}
                  onChange={(e) => setSellingComms(Number(e.target.value))}
                  className="w-full bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-white font-mono"
                />
              </div>
              <div>
                <label className="block text-slate-400 mb-0.5">
                  Envases y Embalajes
                </label>
                <input
                  type="number"
                  value={packingCosts}
                  onChange={(e) => setPackingCosts(Number(e.target.value))}
                  className="w-full bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-white font-mono"
                />
              </div>
              <div>
                <label className="block text-slate-400 mb-0.5">
                  Cánones & Royalties
                </label>
                <input
                  type="number"
                  value={royalties}
                  onChange={(e) => setRoyalties(Number(e.target.value))}
                  className="w-full bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-white font-mono"
                />
              </div>

              <div>
                <label className="block text-slate-400 mb-0.5">
                  Prestaciones / Assists (€)
                </label>
                <input
                  type="number"
                  value={assistValue}
                  onChange={(e) => setAssistValue(Number(e.target.value))}
                  className="w-full bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-white font-mono"
                />
              </div>
              <div>
                <label className="block text-slate-400 mb-0.5">
                  Flete Int. hasta Aduana
                </label>
                <input
                  type="number"
                  value={intlFreight}
                  onChange={(e) => setIntlFreight(Number(e.target.value))}
                  className="w-full bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-white font-mono"
                />
              </div>
              <div>
                <label className="block text-slate-400 mb-0.5">
                  Seguro Int. Transporte
                </label>
                <input
                  type="number"
                  value={intlInsurance}
                  onChange={(e) => setIntlInsurance(Number(e.target.value))}
                  className="w-full bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-white font-mono"
                />
              </div>

              <div className="sm:col-span-2">
                <label className="block text-slate-400 mb-0.5">
                  Deducción: Transporte Interior Post-Importación
                </label>
                <input
                  type="number"
                  value={domesticTransport}
                  onChange={(e) => setDomesticTransport(Number(e.target.value))}
                  className="w-full bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-emerald-400 font-mono"
                />
              </div>
              <div>
                <label className="block text-slate-400 mb-0.5">
                  Comisión Compra (Exenta)
                </label>
                <input
                  type="number"
                  value={buyingComms}
                  onChange={(e) => setBuyingComms(Number(e.target.value))}
                  className="w-full bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-slate-300 font-mono"
                />
              </div>
            </div>

            <button
              onClick={handleEvaluateValuation}
              disabled={isEvaluating}
              className="w-full mt-2 py-2.5 bg-emerald-600 hover:bg-emerald-500 font-bold text-white rounded-xl shadow-lg shadow-emerald-600/30 flex items-center justify-center gap-2 transition-all active:scale-98"
            >
              {isEvaluating ? (
                <RefreshCw className="w-4 h-4 animate-spin" />
              ) : (
                <Scale className="w-4 h-4" />
              )}
              Evaluar Jerarquía OMC y Calcular Valor en Aduana
            </button>
          </div>

          {/* Right Panel: Result and Breakdown */}
          <div className="lg:col-span-5 space-y-4">
            {valuationResult ? (
              <div className="bg-slate-900/60 border border-slate-800 rounded-2xl p-5 space-y-4">
                <div className="flex items-center justify-between border-b border-slate-800 pb-3">
                  <div>
                    <span className="text-[10px] font-bold text-emerald-400 uppercase tracking-wider block">
                      Método Determinado
                    </span>
                    <span className="text-base font-black text-white">
                      {valuationResult.selectedMethod.replace(/_/g, " ")}
                    </span>
                  </div>
                  <span className="px-2.5 py-1 rounded-full text-xs font-bold bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">
                    Paso {valuationResult.hierarchyStep}
                  </span>
                </div>

                <p className="text-xs text-slate-300 italic bg-slate-950/60 p-2.5 rounded-lg border border-slate-800/80">
                  {valuationResult.methodJustification}
                </p>

                {/* Key Numbers */}
                <div className="grid grid-cols-2 gap-3">
                  <div className="p-3 bg-slate-950/80 rounded-xl border border-slate-800">
                    <span className="text-[10px] text-slate-400 uppercase font-semibold block">
                      Valor en Aduana Dutiable
                    </span>
                    <span className="text-lg font-black text-white font-mono">
                      {valuationResult.dutiableCustomsValue.toLocaleString()}{" "}
                      {valuationResult.currency}
                    </span>
                  </div>
                  <div className="p-3 bg-emerald-950/30 rounded-xl border border-emerald-800/40">
                    <span className="text-[10px] text-emerald-400 uppercase font-semibold block">
                      Arancel Liquidable ({valuationResult.dutyRatePercentage}%)
                    </span>
                    <span className="text-lg font-black text-emerald-300 font-mono">
                      {valuationResult.dutyPayable.toLocaleString()}{" "}
                      {valuationResult.currency}
                    </span>
                  </div>
                </div>

                {/* Breakdown List */}
                <div className="space-y-1.5 text-xs">
                  <span className="font-bold text-slate-400 uppercase tracking-wider text-[10px] block">
                    Desglose de Ajustes Art. 8:
                  </span>
                  <div className="max-h-48 overflow-y-auto space-y-1 pr-1">
                    {valuationResult.itemizedAdjustments.map((adj, i) => (
                      <div
                        key={i}
                        className="flex items-center justify-between p-2 rounded-lg bg-slate-950 border border-slate-800 text-[11px]"
                      >
                        <div>
                          <span className="font-semibold text-white block">
                            {adj.name}
                          </span>
                          <span className="text-[10px] text-slate-400 font-mono">
                            {adj.legalBasis}
                          </span>
                        </div>
                        <span
                          className={`font-mono font-bold ${
                            adj.category === "ADDITION"
                              ? "text-amber-300"
                              : "text-emerald-400"
                          }`}
                        >
                          {adj.category === "ADDITION" ? "+" : "-"}
                          {adj.amount.toLocaleString()}{" "}
                          {valuationResult.currency}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>

                {valuationResult.complianceWarnings.length > 0 && (
                  <div className="p-3 bg-amber-500/10 border border-amber-500/30 rounded-xl space-y-1 text-xs text-amber-300">
                    <div className="flex items-center gap-1.5 font-bold">
                      <AlertTriangle className="w-4 h-4 text-amber-400" />{" "}
                      Advertencias Normativas:
                    </div>
                    {valuationResult.complianceWarnings.map((w, i) => (
                      <p
                        key={i}
                        className="text-[11px] text-amber-200/90 leading-relaxed"
                      >
                        • {w}
                      </p>
                    ))}
                  </div>
                )}
              </div>
            ) : (
              <div className="h-full min-h-[300px] flex flex-col items-center justify-center p-8 bg-slate-900/40 border border-dashed border-slate-800 rounded-2xl text-center">
                <Scale className="w-12 h-12 text-slate-700 mb-3" />
                <h4 className="text-sm font-bold text-slate-400">
                  Sin Evaluación Activa
                </h4>
                <p className="text-xs text-slate-500 max-w-xs mt-1">
                  Configure los parámetros de la expedición y haga clic en
                  &quot;Evaluar Jerarquía OMC&quot; para auditar el valor
                  imponible.
                </p>
              </div>
            )}
          </div>
        </div>
      )}

      {/* SUB-TAB 2: OECD Transfer Pricing True-Up Reconciler */}
      {activeSubTab === "tp_reconciler" && (
        <div className="space-y-6">
          {/* Header Configuration Card */}
          <div className="bg-slate-900/60 border border-slate-800 rounded-2xl p-5 space-y-4">
            <h3 className="text-sm font-bold text-white flex items-center gap-2 border-b border-slate-800 pb-2">
              <DollarSign className="w-4 h-4 text-indigo-400" /> Parámetros del
              Ajuste Compensatorio de Precios de Transferencia (OECD True-Up)
            </h3>

            <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 text-xs">
              <div>
                <label className="block text-slate-400 mb-1">
                  Entidad Importadora
                </label>
                <input
                  type="text"
                  value={entityName}
                  onChange={(e) => setEntityName(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-white"
                />
              </div>
              <div>
                <label className="block text-slate-400 mb-1">
                  NIF / Tax ID
                </label>
                <input
                  type="text"
                  value={entityTaxId}
                  onChange={(e) => setEntityTaxId(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-white font-mono"
                />
              </div>
              <div>
                <label className="block text-slate-400 mb-1">
                  Entidad Vinculada (Contraparte)
                </label>
                <input
                  type="text"
                  value={counterpartyName}
                  onChange={(e) => setCounterpartyName(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-white"
                />
              </div>
              <div>
                <label className="block text-slate-400 mb-1">
                  Ejercicio Fiscal
                </label>
                <input
                  type="number"
                  value={fiscalYear}
                  onChange={(e) => setFiscalYear(Number(e.target.value))}
                  className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-white font-mono"
                />
              </div>

              <div>
                <label className="block text-slate-400 mb-1">
                  Método PT OCDE
                </label>
                <select
                  value={tpMethod}
                  onChange={(e) => setTpMethod(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-white"
                >
                  <option value="TNMM">TNMM (Margen Neto Operacional)</option>
                  <option value="COST_PLUS">
                    Cost Plus (Coste Incrementado)
                  </option>
                  <option value="RESALE_PRICE">
                    Resale Price (Precio de Reventa)
                  </option>
                  <option value="CUP">CUP (Precio Comparable Libre)</option>
                  <option value="PROFIT_SPLIT">
                    Profit Split (División de Beneficios)
                  </option>
                </select>
              </div>

              <div>
                <label className="block text-slate-400 mb-1">
                  Margen Objetivo vs Real (%)
                </label>
                <div className="flex gap-2">
                  <input
                    type="number"
                    step="0.1"
                    value={targetMargin}
                    onChange={(e) => setTargetMargin(Number(e.target.value))}
                    className="w-1/2 bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-2 text-emerald-400 font-mono"
                    title="Margen Objetivo APA"
                  />
                  <input
                    type="number"
                    step="0.1"
                    value={actualMargin}
                    onChange={(e) => setActualMargin(Number(e.target.value))}
                    className="w-1/2 bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-2 text-amber-400 font-mono"
                    title="Margen Real Registrado"
                  />
                </div>
              </div>

              <div>
                <label className="block text-slate-400 mb-1">
                  Monto Ajuste Compensatorio (€)
                </label>
                <input
                  type="number"
                  value={intercompanyAdj}
                  onChange={(e) => setIntercompanyAdj(Number(e.target.value))}
                  className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-white font-mono font-bold"
                />
              </div>

              <div>
                <label className="block text-slate-400 mb-1">
                  Naturaleza del Ajuste
                </label>
                <select
                  value={adjType}
                  onChange={(e) =>
                    setAdjType(
                      e.target.value as
                        | "DOWNWARD_COMPENSATING_CREDIT"
                        | "UPWARD_COMPENSATING_DEBIT",
                    )
                  }
                  className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-white"
                >
                  <option value="DOWNWARD_COMPENSATING_CREDIT">
                    Crédito a la Baja (Devolución Arancel)
                  </option>
                  <option value="UPWARD_COMPENSATING_DEBIT">
                    Débito al Alza (Arancel Complementario)
                  </option>
                </select>
              </div>

              <div>
                <label className="block text-slate-400 mb-1">
                  Criterio de Distribución
                </label>
                <select
                  value={allocationStrategy}
                  onChange={(e) =>
                    setAllocationStrategy(
                      e.target.value as
                        "PRO_RATA_VALUE" | "PRO_RATA_VOLUME" | "EQUAL_WEIGHT",
                    )
                  }
                  className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-white"
                >
                  <option value="PRO_RATA_VALUE">
                    Pro-Rata por Valor Declarado
                  </option>
                  <option value="PRO_RATA_VOLUME">
                    Pro-Rata por Unidades / Volumen
                  </option>
                  <option value="EQUAL_WEIGHT">Ponderación Equitativa</option>
                </select>
              </div>
            </div>
          </div>

          {/* Historical Declarations Matrix */}
          <div className="bg-slate-900/60 border border-slate-800 rounded-2xl p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-white flex items-center gap-2">
                <FileText className="w-4 h-4 text-blue-400" /> Matriz de
                Declaraciones Históricas Importadas ({historicalEntries.length})
              </h3>
              <button
                onClick={handleReconcileTp}
                disabled={isReconciling}
                className="px-4 py-2 bg-indigo-600 hover:bg-indigo-500 font-bold text-white text-xs rounded-xl shadow-lg shadow-indigo-600/30 flex items-center gap-2 transition-all active:scale-95"
              >
                {isReconciling ? (
                  <RefreshCw className="w-4 h-4 animate-spin" />
                ) : (
                  <RefreshCw className="w-4 h-4" />
                )}
                Ejecutar Reconciliación Comentario 23.1 OMA
              </button>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead>
                  <tr className="border-b border-slate-800 text-slate-400 uppercase text-[10px]">
                    <th className="py-2.5 px-3">Nº DUA Entrada</th>
                    <th className="py-2.5 px-3">Fecha</th>
                    <th className="py-2.5 px-3">Partida</th>
                    <th className="py-2.5 px-3 text-right">Valor Declarado</th>
                    <th className="py-2.5 px-3 text-right">Tipo Arancel</th>
                    <th className="py-2.5 px-3 text-right">Arancel Pagado</th>
                    {tpResult && (
                      <>
                        <th className="py-2.5 px-3 text-right text-indigo-400">
                          Ajuste Asignado
                        </th>
                        <th className="py-2.5 px-3 text-right text-white">
                          Nuevo Valor Aduana
                        </th>
                        <th className="py-2.5 px-3 text-right text-emerald-400">
                          Arancel Recalculado
                        </th>
                        <th className="py-2.5 px-3 text-right">
                          Delta Arancel
                        </th>
                      </>
                    )}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60 font-mono">
                  {historicalEntries.map((entry, idx) => {
                    const reconciled = tpResult?.reconciledEntries[idx];
                    return (
                      <tr
                        key={entry.entryNumber}
                        className="hover:bg-slate-800/30"
                      >
                        <td className="py-2.5 px-3 font-semibold text-white">
                          {entry.entryNumber}
                        </td>
                        <td className="py-2.5 px-3 text-slate-400">
                          {entry.entryDate}
                        </td>
                        <td className="py-2.5 px-3 text-slate-400">
                          {entry.hsCode}
                        </td>
                        <td className="py-2.5 px-3 text-right">
                          {entry.originalDeclaredCustomsValue.toLocaleString()}{" "}
                          €
                        </td>
                        <td className="py-2.5 px-3 text-right text-slate-400">
                          {entry.effectiveDutyRatePercentage}%
                        </td>
                        <td className="py-2.5 px-3 text-right text-slate-300">
                          {entry.originalDutyPaid.toLocaleString()} €
                        </td>
                        {reconciled && (
                          <>
                            <td className="py-2.5 px-3 text-right text-indigo-300 font-semibold">
                              {reconciled.allocatedAdjustmentAmount.toLocaleString()}{" "}
                              €
                            </td>
                            <td className="py-2.5 px-3 text-right text-white font-bold">
                              {reconciled.adjustedCustomsValue.toLocaleString()}{" "}
                              €
                            </td>
                            <td className="py-2.5 px-3 text-right text-emerald-300">
                              {reconciled.recalculatedDutyPayable.toLocaleString()}{" "}
                              €
                            </td>
                            <td className="py-2.5 px-3 text-right font-bold">
                              <span
                                className={`px-2 py-0.5 rounded text-[11px] ${
                                  reconciled.dutyVariance < 0
                                    ? "bg-emerald-500/20 text-emerald-400 border border-emerald-500/30"
                                    : "bg-rose-500/20 text-rose-400 border border-rose-500/30"
                                }`}
                              >
                                {reconciled.dutyVariance > 0 ? "+" : ""}
                                {reconciled.dutyVariance.toLocaleString()} €
                              </span>
                            </td>
                          </>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Reconciliation Totals Banner */}
            {tpResult && (
              <div className="pt-4 border-t border-slate-800 grid grid-cols-1 md:grid-cols-4 gap-4">
                <div className="p-3 bg-slate-950 rounded-xl border border-slate-800">
                  <span className="text-[10px] text-slate-400 uppercase font-semibold block">
                    Total Ajuste Lump-Sum
                  </span>
                  <span className="text-base font-black text-white font-mono">
                    {tpResult.totalAdjustmentAmount.toLocaleString()} €
                  </span>
                </div>
                <div className="p-3 bg-slate-950 rounded-xl border border-slate-800">
                  <span className="text-[10px] text-slate-400 uppercase font-semibold block">
                    Tipo de Presentación
                  </span>
                  <span className="text-xs font-bold text-indigo-300 block mt-0.5">
                    {tpResult.statutoryFilingType.replace(/_/g, " ")}
                  </span>
                </div>
                <div className="p-3 bg-emerald-950/30 rounded-xl border border-emerald-800/40">
                  <span className="text-[10px] text-emerald-400 uppercase font-semibold block">
                    Devolución Solicitada
                  </span>
                  <span className="text-base font-black text-emerald-300 font-mono">
                    {tpResult.totalRefundEligible.toLocaleString()} €
                  </span>
                </div>
                <div className="p-3 bg-rose-950/30 rounded-xl border border-rose-800/40">
                  <span className="text-[10px] text-rose-400 uppercase font-semibold block">
                    Arancel Complementario
                  </span>
                  <span className="text-base font-black text-rose-300 font-mono">
                    {tpResult.totalSupplementaryDutyPayable.toLocaleString()} €
                  </span>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* SUB-TAB 3: Formal Dossier & XML Output */}
      {activeSubTab === "dossier" && (
        <div className="space-y-6">
          <div className="bg-slate-900/60 border border-slate-800 rounded-2xl p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-800 pb-3">
              <div>
                <h3 className="text-sm font-bold text-white flex items-center gap-2">
                  <FileText className="w-4 h-4 text-emerald-400" /> Generador de
                  Expediente Administrativo & Sobre XML OMA
                </h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  Genera la memoria técnica legal, liquidación de partidas y el
                  mensaje XML estandarizado para presentación telemática.
                </p>
              </div>
              <button
                onClick={handleGenerateDossier}
                disabled={isGeneratingDossier}
                className="px-4 py-2 bg-emerald-600 hover:bg-emerald-500 font-bold text-white text-xs rounded-xl shadow-lg shadow-emerald-600/30 flex items-center gap-2 transition-all active:scale-95"
              >
                {isGeneratingDossier ? (
                  <RefreshCw className="w-4 h-4 animate-spin" />
                ) : (
                  <FileText className="w-4 h-4" />
                )}
                Compilar Expediente Oficial
              </button>
            </div>

            {dossier ? (
              <div className="space-y-4">
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  <div className="p-3 bg-slate-950 rounded-xl border border-slate-800">
                    <span className="text-[10px] text-slate-400 uppercase font-semibold block">
                      Expediente & Hash
                    </span>
                    <span className="text-xs font-bold text-white font-mono block mt-0.5">
                      {dossier.dossierReference}
                    </span>
                    <span className="text-[10px] text-emerald-400 font-mono block">
                      {dossier.auditTrailHash}
                    </span>
                  </div>
                  <div className="p-3 bg-slate-950 rounded-xl border border-slate-800">
                    <span className="text-[10px] text-slate-400 uppercase font-semibold block">
                      Autoridad Aduanera
                    </span>
                    <span className="text-xs font-bold text-white block mt-0.5">
                      {dossier.customsAuthorityCode}
                    </span>
                    <span className="text-[10px] text-slate-400 block">
                      {dossier.applicantCompany}
                    </span>
                  </div>
                  <div className="p-3 bg-slate-950 rounded-xl border border-slate-800">
                    <span className="text-[10px] text-slate-400 uppercase font-semibold block">
                      Impacto Neto en Caja
                    </span>
                    <span className="text-base font-black text-emerald-400 font-mono block">
                      {dossier.netFinancialExposure.netCashImpact.toLocaleString()}{" "}
                      {dossier.netFinancialExposure.currency}
                    </span>
                  </div>
                </div>

                <div className="p-3 bg-slate-950 border border-slate-800 rounded-xl text-xs space-y-1">
                  <span className="font-bold text-slate-300 block">
                    Resumen Ejecutivo Oficial:
                  </span>
                  <p className="text-slate-400 leading-relaxed">
                    {dossier.executiveSummary}
                  </p>
                </div>

                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-slate-300">
                      Sobre Electrónico XML (Norma OMA / WCO):
                    </span>
                    <button
                      onClick={() =>
                        copyToClipboard(dossier.xmlDeclarationEnvelope)
                      }
                      className="flex items-center gap-1.5 px-3 py-1 bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs rounded-lg transition-all"
                    >
                      {copiedDossier ? (
                        <Check className="w-3.5 h-3.5 text-emerald-400" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                      {copiedDossier ? "Copiado!" : "Copiar XML"}
                    </button>
                  </div>
                  <pre className="p-4 bg-slate-950 rounded-xl border border-slate-800 text-emerald-400 font-mono text-[11px] overflow-x-auto max-h-72">
                    {dossier.xmlDeclarationEnvelope}
                  </pre>
                </div>
              </div>
            ) : (
              <div className="p-8 text-center text-slate-500 text-xs">
                Haga clic en &quot;Compilar Expediente Oficial&quot; para
                generar el informe administrativo y el mensaje telemático.
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

export default ValuationTransferPricing;
