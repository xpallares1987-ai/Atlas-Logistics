/**
 * @file useCockpit.ts
 * @description State and actions of the customs valuation & transfer pricing cockpit: WTO valuation form, Article 8 adjustments, OECD true-up reconciliation, dossier generation and engine evaluation history.
 * @module @atlas/frontend/components/CustomsClearance/Tab/ValuationTransferPricing/useCockpit
 * @see ../ValuationTransferPricing.tsx
 */

import { useState } from "react";
import { authFetch } from "../../../../lib/api";
import {
  useEngineEvaluations,
  type EngineEvaluationRecord,
} from "../../../../hooks/useEngineEvaluations";
import type {
  ValuationResult,
  TpReconciliationResult,
  ValuationDossier,
} from "./types";

/** Cockpit state shared by ValuationTransferPricing and its sub-tab panels. */
export type ValuationCockpit = ReturnType<typeof useValuationCockpit>;

export function useValuationCockpit() {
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

  return {
    activeSubTab,
    setActiveSubTab,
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
    declRef,
    setDeclRef,
    importingCountry,
    setImportingCountry,
    valuationBasis,
    setValuationBasis,
    invoicePrice,
    setInvoicePrice,
    currency,
    dutyRate,
    setDutyRate,
    hsCode,
    setHsCode,
    goodsDescription,
    areRelated,
    setAreRelated,
    priceInfluenced,
    setPriceInfluenced,
    testValuePasses,
    setTestValuePasses,
    sellingComms,
    setSellingComms,
    packingCosts,
    setPackingCosts,
    assistType,
    assistValue,
    setAssistValue,
    royalties,
    setRoyalties,
    intlFreight,
    setIntlFreight,
    intlInsurance,
    setIntlInsurance,
    domesticTransport,
    setDomesticTransport,
    buyingComms,
    setBuyingComms,
    isEvaluating,
    setIsEvaluating,
    valuationResult,
    setValuationResult,
    fiscalYear,
    setFiscalYear,
    entityTaxId,
    setEntityTaxId,
    entityName,
    setEntityName,
    counterpartyName,
    setCounterpartyName,
    tpMethod,
    setTpMethod,
    targetMargin,
    setTargetMargin,
    actualMargin,
    setActualMargin,
    intercompanyAdj,
    setIntercompanyAdj,
    adjType,
    setAdjType,
    allocationStrategy,
    setAllocationStrategy,
    historicalEntries,
    isReconciling,
    setIsReconciling,
    tpResult,
    setTpResult,
    isGeneratingDossier,
    setIsGeneratingDossier,
    dossier,
    setDossier,
    copiedDossier,
    setCopiedDossier,
    handleEvaluateValuation,
    handleReconcileTp,
    handleGenerateDossier,
    copyToClipboard,
    handleLoadSavedEvaluation,
  };
}
