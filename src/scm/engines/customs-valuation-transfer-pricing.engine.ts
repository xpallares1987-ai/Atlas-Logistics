/**
 * @file customs-valuation-transfer-pricing.engine.ts
 * @description Sovereign pure calculation engine for WTO Customs Valuation Agreement (Articles 1–7),
 * Article 8 mandatory statutory additions and deductions (assists, royalties, freight/insurance),
 * and OECD Transfer Pricing year-end true-up reconciliation across historical customs entry declarations.
 * @module @atlas/scm/engines/customs-valuation-transfer-pricing
 * @see {@link docs/adr/0052-autonomous-customs-valuation-and-transfer-pricing-reconciler.md}
 */

// ============================================================================
// 1. TYPES & CONTRACTS
// ============================================================================

export type WtoValuationMethod =
  | "ARTICLE_1_TRANSACTION_VALUE"
  | "ARTICLE_2_IDENTICAL_GOODS"
  | "ARTICLE_3_SIMILAR_GOODS"
  | "ARTICLE_5_DEDUCTIVE_VALUE"
  | "ARTICLE_6_COMPUTED_VALUE"
  | "ARTICLE_7_FALLBACK_RESIDUAL";

export type RelationshipType =
  | "AFFILIATED_CORPORATION"
  | "COMMON_PARENT"
  | "OFFICER_DIRECTOR"
  | "LEGALLY_RECOGNIZED_PARTNERSHIP"
  | "DIRECT_OR_INDIRECT_CONTROL"
  | "NONE";

export interface RelationshipInfluenceTest {
  arePartiesRelated: boolean;
  relationshipType?: RelationshipType;
  priceInfluencedByRelationship: boolean;
  circumstancesOfSaleExamined?: boolean;
  testValueComparison?: {
    passesTestValue: boolean;
    testValueReference?: string;
    benchmarkCustomsValue?: number;
    variancePercentage?: number;
  };
}

export type AssistType =
  | "TOOLS_DIES_MOLDS"
  | "MATERIALS_COMPONENTS"
  | "ENGINEERING_RND_OUTSIDE_IMPORT_COUNTRY"
  | "PRODUCTION_CONSUMABLES";

export type AssistAllocationMethod =
  "DIRECT_SHIPMENT" | "TOTAL_UNITS_PRODUCED" | "VALUE_PRORATION";

export interface AssistItem {
  assistType: AssistType;
  description: string;
  totalCostOrValue: number;
  allocationMethod: AssistAllocationMethod;
  totalProducedUnits?: number;
  shipmentUnits?: number;
  allocatedAmount?: number;
}

export interface Article8Additions {
  sellingCommissionsAndBrokerage?: number; // Note: buying commissions are excluded
  containersAndPackingCosts?: number;
  assists?: AssistItem[];
  royaltiesAndLicenseFees?: number; // related to goods and condition of sale
  subsequentResaleProceeds?: number; // proceeds accruing to seller
  internationalFreightToPortOfImport?: number;
  internationalInsurance?: number;
  portLoadingHandlingCharges?: number;
}

export interface Article8Deductions {
  domesticTransportAfterImportation?: number;
  constructionAssemblyErectionAfterImport?: number;
  dutiesAndTaxesPaidInImportCountry?: number;
  buyingCommissions?: number;
}

export interface SecondaryValuationInput {
  identicalGoodsUnitValue?: number;
  identicalGoodsUnits?: number;
  similarGoodsUnitValue?: number;
  similarGoodsUnits?: number;
  deductiveUnitResalePrice?: number;
  deductiveQuantitySold?: number;
  deductiveCommissionsOrProfitGeneralExpenses?: number;
  deductiveDomesticFreightAndInsurance?: number;
  deductiveCustomsDutiesAndTaxes?: number;
  computedMaterialsAndFabricationCosts?: number;
  computedProfitAndGeneralExpenses?: number;
  computedFreightInsuranceAssists?: number;
  fallbackReasonableDescription?: string;
  fallbackEstimatedCustomsValue?: number;
  reverseArticles5And6Requested?: boolean; // WTO Article 4 option
}

export interface CustomsValuationInput {
  declarationReference: string;
  importingCountry: string; // e.g. "US", "EU", "ES", "GB", "MX"
  valuationBasis: "CIF" | "FOB";
  invoicePrice: number;
  currency: string;
  exchangeRateToLocal: number;
  goodsDescription: string;
  hsCode: string;
  statutoryDutyRatePercentage: number;
  relationshipTest: RelationshipInfluenceTest;
  article8Additions?: Article8Additions;
  article8Deductions?: Article8Deductions;
  secondaryValuationData?: SecondaryValuationInput;
}

export interface ValuationAdjustmentLineItem {
  name: string;
  category: "ADDITION" | "DEDUCTION";
  amount: number;
  amountLocalCurrency: number;
  legalBasis: string;
  notes?: string;
}

export interface CustomsValuationResult {
  declarationReference: string;
  importingCountry: string;
  valuationBasis: "CIF" | "FOB";
  selectedMethod: WtoValuationMethod;
  hierarchyStep: number; // 1 to 7
  methodJustification: string;
  basePriceDeclared: number;
  totalAdditions: number;
  totalDeductions: number;
  dutiableCustomsValue: number;
  dutiableCustomsValueLocal: number;
  dutyRatePercentage: number;
  dutyPayable: number;
  dutyPayableLocal: number;
  currency: string;
  exchangeRateToLocal: number;
  itemizedAdjustments: ValuationAdjustmentLineItem[];
  complianceWarnings: string[];
}

export type TransferPricingAdjustmentType =
  | "DOWNWARD_COMPENSATING_CREDIT" // Reduces cost of goods -> Duty refund eligible
  | "UPWARD_COMPENSATING_DEBIT"; // Increases cost of goods -> Supplementary duty payable

export type TpAllocationStrategy =
  "PRO_RATA_VALUE" | "PRO_RATA_VOLUME" | "EQUAL_WEIGHT";

export interface HistoricalCustomsDeclaration {
  entryNumber: string;
  entryDate: string; // ISO 8601 YYYY-MM-DD
  originalDeclaredCustomsValue: number;
  originalDutyPaid: number;
  effectiveDutyRatePercentage: number;
  hsCode: string;
  currency: string;
  quantityUnits?: number;
}

export interface TransferPricingTrueUpInput {
  fiscalYear: number;
  entityTaxId: string;
  entityName: string;
  counterpartyName: string;
  transferPricingMethod:
    "TNMM" | "COST_PLUS" | "RESALE_PRICE" | "CUP" | "PROFIT_SPLIT";
  targetOperatingMarginPercentage: number;
  actualOperatingMarginPercentage: number;
  intercompanyAdjustmentAmount: number; // absolute or signed
  adjustmentType: TransferPricingAdjustmentType;
  allocationStrategy: TpAllocationStrategy;
  historicalDeclarations: HistoricalCustomsDeclaration[];
}

export interface ReconciledDeclarationEntry {
  entryNumber: string;
  entryDate: string;
  originalDeclaredCustomsValue: number;
  allocatedAdjustmentAmount: number;
  adjustedCustomsValue: number;
  originalDutyPaid: number;
  recalculatedDutyPayable: number;
  dutyVariance: number; // positive = additional duty payable; negative = refund eligible
  varianceType:
    "SUPPLEMENTARY_DUTY_PAYABLE" | "DUTY_REFUND_ELIGIBLE" | "ZERO_DELTA";
}

export interface TransferPricingReconciliationResult {
  fiscalYear: number;
  entityTaxId: string;
  entityName: string;
  counterpartyName: string;
  transferPricingMethod: string;
  targetOperatingMarginPercentage: number;
  actualOperatingMarginPercentage: number;
  totalAdjustmentAmount: number;
  adjustmentType: TransferPricingAdjustmentType;
  allocationStrategy: TpAllocationStrategy;
  reconciledEntries: ReconciledDeclarationEntry[];
  totalOriginalDeclaredValue: number;
  totalAdjustedCustomsValue: number;
  totalOriginalDutyPaid: number;
  totalRecalculatedDutyPayable: number;
  netDutyVariance: number;
  totalRefundEligible: number;
  totalSupplementaryDutyPayable: number;
  statutoryFilingType:
    | "DUTY_REFUND_APPLICATION"
    | "SUPPLEMENTARY_DUTY_DISCLOSURE"
    | "BALANCED_NO_ACTION";
  legalBasis: string;
  recommendations: string[];
}

export interface ValuationDossierParams {
  valuationResult?: CustomsValuationResult;
  tpReconciliation?: TransferPricingReconciliationResult;
  applicantCompany: string;
  authorizedOfficer: string;
  dossierReference: string;
  customsAuthorityCode: string; // e.g. "US_CBP", "ES_AEAT", "DE_ZOLL", "UK_HMRC"
}

export interface ValuationDossier {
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

// ============================================================================
// 2. HELPER FUNCTIONS
// ============================================================================

/**
 * Rounds monetary amounts to 2 decimal places.
 */
function roundCents(amount: number): number {
  return Math.round((amount + Number.EPSILON) * 100) / 100;
}

/**
 * Calculates hash representation for dossier audit integrity.
 */
function computeAuditHash(payload: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < payload.length; i++) {
    hash ^= payload.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return "VAL-" + (hash >>> 0).toString(16).toUpperCase().padStart(8, "0");
}

// ============================================================================
// 3. PURE DOMAIN CALCULATION ENGINE
// ============================================================================

/**
 * Evaluates assists allocation under WTO Article 8.1(b).
 */
export function calculateAssistAllocation(assist: AssistItem): number {
  if (assist.allocatedAmount !== undefined && assist.allocatedAmount >= 0) {
    return roundCents(assist.allocatedAmount);
  }

  switch (assist.allocationMethod) {
    case "DIRECT_SHIPMENT":
      return roundCents(assist.totalCostOrValue);
    case "TOTAL_UNITS_PRODUCED":
      if (
        assist.totalProducedUnits &&
        assist.totalProducedUnits > 0 &&
        assist.shipmentUnits &&
        assist.shipmentUnits > 0
      ) {
        const perUnitCost = assist.totalCostOrValue / assist.totalProducedUnits;
        return roundCents(perUnitCost * assist.shipmentUnits);
      }
      return roundCents(assist.totalCostOrValue);
    case "VALUE_PRORATION":
    default:
      return roundCents(assist.totalCostOrValue);
  }
}

/**
 * Evaluates the WTO valuation hierarchy (Articles 1 through 7) and applies Article 8 adjustments.
 */
export function evaluateCustomsValuation(
  input: CustomsValuationInput,
): CustomsValuationResult {
  const complianceWarnings: string[] = [];
  const adjustments: ValuationAdjustmentLineItem[] = [];
  const rate = input.exchangeRateToLocal > 0 ? input.exchangeRateToLocal : 1.0;

  // --------------------------------------------------------------------------
  // Step 1: Evaluate Article 1 (Transaction Value)
  // --------------------------------------------------------------------------
  let selectedMethod: WtoValuationMethod = "ARTICLE_1_TRANSACTION_VALUE";
  let hierarchyStep = 1;
  let methodJustification =
    "Customs value determined on primary basis under WTO Article 1 (Transaction Value of imported goods).";
  let basePrice = input.invoicePrice;

  const rel = input.relationshipTest;
  let rejectArticle1 = false;

  if (rel.arePartiesRelated) {
    if (rel.priceInfluencedByRelationship) {
      if (rel.testValueComparison && rel.testValueComparison.passesTestValue) {
        complianceWarnings.push(
          "Related parties transaction accepted under WTO Article 1.2(b): price closely approximates statutory test values (" +
            (rel.testValueComparison.testValueReference ??
              "identical/similar goods benchmark") +
            ").",
        );
      } else {
        rejectArticle1 = true;
        complianceWarnings.push(
          "WTO Article 1 rejected: Buyer and seller are related (" +
            (rel.relationshipType ?? "affiliates") +
            ") and the relationship influenced the price without meeting test values.",
        );
      }
    } else if (rel.circumstancesOfSaleExamined) {
      complianceWarnings.push(
        "Related parties transaction accepted under WTO Article 1.2(a): examination of circumstances of sale shows arm's length behavior.",
      );
    }
  }

  // Check if invoice price is valid
  if (basePrice <= 0) {
    rejectArticle1 = true;
    complianceWarnings.push(
      "WTO Article 1 rejected: Missing or invalid commercial invoice price.",
    );
  }

  // --------------------------------------------------------------------------
  // Step 2: Handle Secondary Methods if Article 1 Rejected
  // --------------------------------------------------------------------------
  if (rejectArticle1) {
    const sec = input.secondaryValuationData ?? {};

    // Article 2: Identical Goods
    if (
      sec.identicalGoodsUnitValue !== undefined &&
      sec.identicalGoodsUnitValue > 0
    ) {
      selectedMethod = "ARTICLE_2_IDENTICAL_GOODS";
      hierarchyStep = 2;
      const units = sec.identicalGoodsUnits ?? 1;
      basePrice = roundCents(sec.identicalGoodsUnitValue * units);
      methodJustification =
        "WTO Article 2: Valued using transaction value of identical goods exported to " +
        input.importingCountry +
        " at or about the same time.";
    }
    // Article 3: Similar Goods
    else if (
      sec.similarGoodsUnitValue !== undefined &&
      sec.similarGoodsUnitValue > 0
    ) {
      selectedMethod = "ARTICLE_3_SIMILAR_GOODS";
      hierarchyStep = 3;
      const units = sec.similarGoodsUnits ?? 1;
      basePrice = roundCents(sec.similarGoodsUnitValue * units);
      methodJustification =
        "WTO Article 3: Valued using transaction value of similar goods exported to " +
        input.importingCountry +
        " at or about the same time.";
    }
    // Check Article 4 reversal (order of 5 and 6)
    else if (sec.reverseArticles5And6Requested) {
      // Try Article 6 Computed Value first
      if (
        sec.computedMaterialsAndFabricationCosts !== undefined &&
        sec.computedMaterialsAndFabricationCosts > 0
      ) {
        selectedMethod = "ARTICLE_6_COMPUTED_VALUE";
        hierarchyStep = 6;
        basePrice = roundCents(
          (sec.computedMaterialsAndFabricationCosts ?? 0) +
            (sec.computedProfitAndGeneralExpenses ?? 0) +
            (sec.computedFreightInsuranceAssists ?? 0),
        );
        methodJustification =
          "WTO Article 6 (Reversed via Article 4): Computed value based on production costs of materials, fabrication, and customary profit.";
      } else if (
        sec.deductiveUnitResalePrice !== undefined &&
        sec.deductiveUnitResalePrice > 0
      ) {
        selectedMethod = "ARTICLE_5_DEDUCTIVE_VALUE";
        hierarchyStep = 5;
        const totalDeductions =
          (sec.deductiveCommissionsOrProfitGeneralExpenses ?? 0) +
          (sec.deductiveDomesticFreightAndInsurance ?? 0) +
          (sec.deductiveCustomsDutiesAndTaxes ?? 0);
        basePrice = roundCents(
          Math.max(
            0,
            (sec.deductiveUnitResalePrice ?? 0) *
              (sec.deductiveQuantitySold ?? 1) -
              totalDeductions,
          ),
        );
        methodJustification =
          "WTO Article 5: Deductive value based on unit price of goods sold to unrelated buyers in importing country minus post-import deductions.";
      } else {
        selectedMethod = "ARTICLE_7_FALLBACK_RESIDUAL";
        hierarchyStep = 7;
        basePrice = roundCents(sec.fallbackEstimatedCustomsValue ?? 0);
        methodJustification =
          "WTO Article 7: Fallback residual method determined by reasonable means consistent with GATT Article VII principles.";
      }
    }
    // Normal order: Article 5 Deductive Value
    else if (
      sec.deductiveUnitResalePrice !== undefined &&
      sec.deductiveUnitResalePrice > 0
    ) {
      selectedMethod = "ARTICLE_5_DEDUCTIVE_VALUE";
      hierarchyStep = 5;
      const totalDeductions =
        (sec.deductiveCommissionsOrProfitGeneralExpenses ?? 0) +
        (sec.deductiveDomesticFreightAndInsurance ?? 0) +
        (sec.deductiveCustomsDutiesAndTaxes ?? 0);
      basePrice = roundCents(
        Math.max(
          0,
          (sec.deductiveUnitResalePrice ?? 0) *
            (sec.deductiveQuantitySold ?? 1) -
            totalDeductions,
        ),
      );
      methodJustification =
        "WTO Article 5: Deductive value based on unit price of goods sold to unrelated buyers in importing country minus post-import deductions.";
    }
    // Article 6 Computed Value
    else if (
      sec.computedMaterialsAndFabricationCosts !== undefined &&
      sec.computedMaterialsAndFabricationCosts > 0
    ) {
      selectedMethod = "ARTICLE_6_COMPUTED_VALUE";
      hierarchyStep = 6;
      basePrice = roundCents(
        (sec.computedMaterialsAndFabricationCosts ?? 0) +
          (sec.computedProfitAndGeneralExpenses ?? 0) +
          (sec.computedFreightInsuranceAssists ?? 0),
      );
      methodJustification =
        "WTO Article 6: Computed value based on production costs of materials, fabrication, and customary profit.";
    }
    // Article 7 Fallback / Residual
    else {
      selectedMethod = "ARTICLE_7_FALLBACK_RESIDUAL";
      hierarchyStep = 7;
      basePrice = roundCents(sec.fallbackEstimatedCustomsValue ?? 0);
      methodJustification =
        "WTO Article 7: Fallback residual method determined by reasonable means consistent with GATT Article VII principles.";
      if (basePrice <= 0) {
        complianceWarnings.push(
          "WTO Article 7 warning: Secondary data unavailable across Articles 2-6 and fallback estimated value is zero or missing.",
        );
      }
    }
  }

  // --------------------------------------------------------------------------
  // Step 3: Evaluate Article 8 Additions
  // --------------------------------------------------------------------------
  let totalAdditions = 0;
  const additions = input.article8Additions ?? {};

  // Commissions (selling commissions dutiable; buying non-dutiable)
  if (
    additions.sellingCommissionsAndBrokerage !== undefined &&
    additions.sellingCommissionsAndBrokerage > 0
  ) {
    const amt = roundCents(additions.sellingCommissionsAndBrokerage);
    totalAdditions += amt;
    adjustments.push({
      name: "Selling Commissions & Brokerage",
      category: "ADDITION",
      amount: amt,
      amountLocalCurrency: roundCents(amt * rate),
      legalBasis: "WTO Article 8.1(a)(i)",
      notes:
        "Selling commissions incurred by buyer; buying commissions excluded per Note to Art 8.",
    });
  }

  // Containers and Packing
  if (
    additions.containersAndPackingCosts !== undefined &&
    additions.containersAndPackingCosts > 0
  ) {
    const amt = roundCents(additions.containersAndPackingCosts);
    totalAdditions += amt;
    adjustments.push({
      name: "Containers & Packing Costs",
      category: "ADDITION",
      amount: amt,
      amountLocalCurrency: roundCents(amt * rate),
      legalBasis: "WTO Article 8.1(a)(ii)-(iii)",
      notes:
        "Costs of containers treated as one with the goods and labor/materials for packing.",
    });
  }

  // Assists
  if (additions.assists && additions.assists.length > 0) {
    for (const assist of additions.assists) {
      const allocated = calculateAssistAllocation(assist);
      if (allocated > 0) {
        totalAdditions += allocated;
        adjustments.push({
          name:
            "Assist: " + assist.assistType + " (" + assist.description + ")",
          category: "ADDITION",
          amount: allocated,
          amountLocalCurrency: roundCents(allocated * rate),
          legalBasis: "WTO Article 8.1(b)",
          notes:
            "Apportioned assist value supplied directly/indirectly by buyer free of charge or at reduced cost (" +
            assist.allocationMethod +
            ").",
        });
      }
    }
  }

  // Royalties and License Fees
  if (
    additions.royaltiesAndLicenseFees !== undefined &&
    additions.royaltiesAndLicenseFees > 0
  ) {
    const amt = roundCents(additions.royaltiesAndLicenseFees);
    totalAdditions += amt;
    adjustments.push({
      name: "Royalties & License Fees",
      category: "ADDITION",
      amount: amt,
      amountLocalCurrency: roundCents(amt * rate),
      legalBasis: "WTO Article 8.1(c)",
      notes: "Paid by buyer as condition of sale of the goods being valued.",
    });
  }

  // Subsequent Resale Proceeds
  if (
    additions.subsequentResaleProceeds !== undefined &&
    additions.subsequentResaleProceeds > 0
  ) {
    const amt = roundCents(additions.subsequentResaleProceeds);
    totalAdditions += amt;
    adjustments.push({
      name: "Subsequent Resale Proceeds",
      category: "ADDITION",
      amount: amt,
      amountLocalCurrency: roundCents(amt * rate),
      legalBasis: "WTO Article 8.1(d)",
      notes:
        "Part of proceeds of subsequent resale, disposal, or use accruing directly/indirectly to seller.",
    });
  }

  // Freight & Insurance (Jurisdictional rules: CIF vs FOB)
  // US uses FOB/FAS (excludes international freight/insurance); EU/UK/most of world use CIF (includes them)
  const isCifJurisdiction = input.valuationBasis === "CIF";

  if (isCifJurisdiction) {
    if (
      additions.internationalFreightToPortOfImport !== undefined &&
      additions.internationalFreightToPortOfImport > 0
    ) {
      const amt = roundCents(additions.internationalFreightToPortOfImport);
      totalAdditions += amt;
      adjustments.push({
        name: "International Transport / Ocean Freight",
        category: "ADDITION",
        amount: amt,
        amountLocalCurrency: roundCents(amt * rate),
        legalBasis: "WTO Article 8.2(a) [CIF Basis]",
        notes:
          "Cost of transport of imported goods to the port or place of importation.",
      });
    }

    if (
      additions.portLoadingHandlingCharges !== undefined &&
      additions.portLoadingHandlingCharges > 0
    ) {
      const amt = roundCents(additions.portLoadingHandlingCharges);
      totalAdditions += amt;
      adjustments.push({
        name: "Loading, Unloading & Handling Charges",
        category: "ADDITION",
        amount: amt,
        amountLocalCurrency: roundCents(amt * rate),
        legalBasis: "WTO Article 8.2(b) [CIF Basis]",
        notes:
          "Handling charges associated with transport of imported goods to port of importation.",
      });
    }

    if (
      additions.internationalInsurance !== undefined &&
      additions.internationalInsurance > 0
    ) {
      const amt = roundCents(additions.internationalInsurance);
      totalAdditions += amt;
      adjustments.push({
        name: "International Marine / Air Cargo Insurance",
        category: "ADDITION",
        amount: amt,
        amountLocalCurrency: roundCents(amt * rate),
        legalBasis: "WTO Article 8.2(c) [CIF Basis]",
        notes: "Cost of marine/cargo insurance up to the point of importation.",
      });
    }
  } else {
    // In FOB jurisdiction (e.g. US), ensure international freight is not dutiable
    if (
      additions.internationalFreightToPortOfImport &&
      additions.internationalFreightToPortOfImport > 0
    ) {
      complianceWarnings.push(
        "FOB Jurisdiction Rule (" +
          input.importingCountry +
          "): International freight of " +
          additions.internationalFreightToPortOfImport +
          " " +
          input.currency +
          " excluded from dutiable customs value.",
      );
    }
  }

  // --------------------------------------------------------------------------
  // Step 4: Evaluate Article 8 Deductions
  // --------------------------------------------------------------------------
  let totalDeductions = 0;
  const deductions = input.article8Deductions ?? {};

  if (
    deductions.domesticTransportAfterImportation !== undefined &&
    deductions.domesticTransportAfterImportation > 0
  ) {
    const amt = roundCents(deductions.domesticTransportAfterImportation);
    totalDeductions += amt;
    adjustments.push({
      name: "Domestic Transport After Importation",
      category: "DEDUCTION",
      amount: amt,
      amountLocalCurrency: roundCents(amt * rate),
      legalBasis: "WTO Article 8 Note",
      notes: "Cost of transportation after importation into customs territory.",
    });
  }

  if (
    deductions.constructionAssemblyErectionAfterImport !== undefined &&
    deductions.constructionAssemblyErectionAfterImport > 0
  ) {
    const amt = roundCents(deductions.constructionAssemblyErectionAfterImport);
    totalDeductions += amt;
    adjustments.push({
      name: "Post-Import Assembly / Construction",
      category: "DEDUCTION",
      amount: amt,
      amountLocalCurrency: roundCents(amt * rate),
      legalBasis: "WTO Article 8 Note",
      notes:
        "Charges for construction, erection, assembly, maintenance, or technical assistance after importation.",
    });
  }

  if (
    deductions.dutiesAndTaxesPaidInImportCountry !== undefined &&
    deductions.dutiesAndTaxesPaidInImportCountry > 0
  ) {
    const amt = roundCents(deductions.dutiesAndTaxesPaidInImportCountry);
    totalDeductions += amt;
    adjustments.push({
      name: "Duties & Taxes Paid in Country of Importation",
      category: "DEDUCTION",
      amount: amt,
      amountLocalCurrency: roundCents(amt * rate),
      legalBasis: "WTO Article 8 Note",
      notes:
        "Customs duties and other national taxes payable in the country of importation by reason of importation or sale.",
    });
  }

  // Buying Commissions
  if (
    deductions.buyingCommissions !== undefined &&
    deductions.buyingCommissions > 0
  ) {
    const amt = roundCents(deductions.buyingCommissions);
    totalDeductions += amt;
    adjustments.push({
      name: "Buying Commissions",
      category: "DEDUCTION",
      amount: amt,
      amountLocalCurrency: roundCents(amt * rate),
      legalBasis: "WTO Article 8 Note to Paragraph 1(a)(i)",
      notes:
        "Fees paid by an importer to his agent for the service of representing him abroad in purchasing goods.",
    });
  }

  // --------------------------------------------------------------------------
  // Step 5: Final Dutiable Value and Customs Duty Calculation
  // --------------------------------------------------------------------------
  totalAdditions = roundCents(totalAdditions);
  totalDeductions = roundCents(totalDeductions);
  const dutiableCustomsValue = roundCents(
    Math.max(0, basePrice + totalAdditions - totalDeductions),
  );
  const dutiableCustomsValueLocal = roundCents(dutiableCustomsValue * rate);

  const dutyRate = Math.max(0, input.statutoryDutyRatePercentage);
  const dutyPayable = roundCents((dutiableCustomsValue * dutyRate) / 100);
  const dutyPayableLocal = roundCents(
    (dutiableCustomsValueLocal * dutyRate) / 100,
  );

  return {
    declarationReference: input.declarationReference,
    importingCountry: input.importingCountry,
    valuationBasis: input.valuationBasis,
    selectedMethod,
    hierarchyStep,
    methodJustification,
    basePriceDeclared: roundCents(basePrice),
    totalAdditions,
    totalDeductions,
    dutiableCustomsValue,
    dutiableCustomsValueLocal,
    dutyRatePercentage: dutyRate,
    dutyPayable,
    dutyPayableLocal,
    currency: input.currency,
    exchangeRateToLocal: rate,
    itemizedAdjustments: adjustments,
    complianceWarnings,
  };
}

// ============================================================================
// 4. OECD TRANSFER PRICING TRUE-UP RECONCILIATION ENGINE
// ============================================================================

/**
 * Reconciles year-end OECD transfer pricing compensating adjustments (true-ups)
 * across historical customs declarations, determining duty refunds or supplementary liabilities.
 */
export function reconcileTransferPricingTrueUp(
  input: TransferPricingTrueUpInput,
): TransferPricingReconciliationResult {
  const recommendations: string[] = [];
  const declarations = input.historicalDeclarations;

  if (!declarations || declarations.length === 0) {
    throw new Error(
      "Transfer pricing reconciliation requires at least one historical customs declaration.",
    );
  }

  const lumpSum = roundCents(Math.abs(input.intercompanyAdjustmentAmount));
  const isDownward = input.adjustmentType === "DOWNWARD_COMPENSATING_CREDIT";

  // Calculate aggregation baselines
  const totalOriginalDeclaredValue = roundCents(
    declarations.reduce((sum, d) => sum + d.originalDeclaredCustomsValue, 0),
  );
  const totalQuantityUnits = declarations.reduce(
    (sum, d) => sum + (d.quantityUnits ?? 1),
    0,
  );
  const count = declarations.length;

  if (totalOriginalDeclaredValue <= 0) {
    throw new Error(
      "Total historical declared customs value must be greater than zero for transfer pricing reconciliation.",
    );
  }

  const reconciledEntries: ReconciledDeclarationEntry[] = [];
  let allocatedRunningSum = 0;

  for (let i = 0; i < declarations.length; i++) {
    const decl = declarations[i];
    let allocatedAmount = 0;

    if (i === declarations.length - 1) {
      // Last item absorbs penny rounding differences to match exact lump sum
      allocatedAmount = roundCents(lumpSum - allocatedRunningSum);
    } else {
      switch (input.allocationStrategy) {
        case "PRO_RATA_VALUE":
          allocatedAmount = roundCents(
            (decl.originalDeclaredCustomsValue / totalOriginalDeclaredValue) *
              lumpSum,
          );
          break;
        case "PRO_RATA_VOLUME":
          const units = decl.quantityUnits ?? 1;
          allocatedAmount = roundCents(
            (units / Math.max(1, totalQuantityUnits)) * lumpSum,
          );
          break;
        case "EQUAL_WEIGHT":
        default:
          allocatedAmount = roundCents(lumpSum / Math.max(1, count));
          break;
      }
      allocatedRunningSum += allocatedAmount;
    }

    // Downward adjustment decreases the customs value; upward increases it
    const adjustedCustomsValue = isDownward
      ? roundCents(
          Math.max(0, decl.originalDeclaredCustomsValue - allocatedAmount),
        )
      : roundCents(decl.originalDeclaredCustomsValue + allocatedAmount);

    const effectiveRate = decl.effectiveDutyRatePercentage;
    const recalculatedDutyPayable = roundCents(
      (adjustedCustomsValue * effectiveRate) / 100,
    );
    const originalDuty = roundCents(decl.originalDutyPaid);

    // Duty variance: positive = additional duty payable; negative = refund eligible
    const dutyVariance = roundCents(recalculatedDutyPayable - originalDuty);

    let varianceType:
      "SUPPLEMENTARY_DUTY_PAYABLE" | "DUTY_REFUND_ELIGIBLE" | "ZERO_DELTA" =
      "ZERO_DELTA";

    if (dutyVariance > 0.005) {
      varianceType = "SUPPLEMENTARY_DUTY_PAYABLE";
    } else if (dutyVariance < -0.005) {
      varianceType = "DUTY_REFUND_ELIGIBLE";
    }

    reconciledEntries.push({
      entryNumber: decl.entryNumber,
      entryDate: decl.entryDate,
      originalDeclaredCustomsValue: decl.originalDeclaredCustomsValue,
      allocatedAdjustmentAmount: allocatedAmount,
      adjustedCustomsValue,
      originalDutyPaid: originalDuty,
      recalculatedDutyPayable,
      dutyVariance,
      varianceType,
    });
  }

  // Aggregate totals
  const totalAdjustedCustomsValue = roundCents(
    reconciledEntries.reduce((sum, e) => sum + e.adjustedCustomsValue, 0),
  );
  const totalOriginalDutyPaid = roundCents(
    reconciledEntries.reduce((sum, e) => sum + e.originalDutyPaid, 0),
  );
  const totalRecalculatedDutyPayable = roundCents(
    reconciledEntries.reduce((sum, e) => sum + e.recalculatedDutyPayable, 0),
  );
  const netDutyVariance = roundCents(
    totalRecalculatedDutyPayable - totalOriginalDutyPaid,
  );

  let totalRefundEligible = 0;
  let totalSupplementaryDutyPayable = 0;

  for (const entry of reconciledEntries) {
    if (entry.dutyVariance < 0) {
      totalRefundEligible += Math.abs(entry.dutyVariance);
    } else if (entry.dutyVariance > 0) {
      totalSupplementaryDutyPayable += entry.dutyVariance;
    }
  }

  totalRefundEligible = roundCents(totalRefundEligible);
  totalSupplementaryDutyPayable = roundCents(totalSupplementaryDutyPayable);

  let statutoryFilingType:
    | "DUTY_REFUND_APPLICATION"
    | "SUPPLEMENTARY_DUTY_DISCLOSURE"
    | "BALANCED_NO_ACTION" = "BALANCED_NO_ACTION";

  const legalBasis =
    "WCO Technical Committee on Customs Valuation Commentary 23.1 / OECD Transfer Pricing Guidelines Chapter I";

  if (isDownward) {
    statutoryFilingType = "DUTY_REFUND_APPLICATION";
    recommendations.push(
      "File formal customs duty refund claim (" +
        totalRefundEligible +
        " total eligible refund) under WCO Commentary 23.1 and national customs code (e.g. UCC Art. 116 or 19 U.S.C. § 1520).",
    );
    recommendations.push(
      "Attach intercompany APA agreement, audited year-end segmented P&L, credit notes, and entry-by-entry reconciliation matrix.",
    );
  } else {
    statutoryFilingType = "SUPPLEMENTARY_DUTY_DISCLOSURE";
    recommendations.push(
      "URGENT: Submit prior disclosure or supplementary customs declaration for " +
        totalSupplementaryDutyPayable +
        " additional duty payable to prevent customs undervaluation audit penalties.",
    );
    recommendations.push(
      "Remit supplementary customs duties and applicable statutory interest immediately upon filing.",
    );
  }

  return {
    fiscalYear: input.fiscalYear,
    entityTaxId: input.entityTaxId,
    entityName: input.entityName,
    counterpartyName: input.counterpartyName,
    transferPricingMethod: input.transferPricingMethod,
    targetOperatingMarginPercentage: input.targetOperatingMarginPercentage,
    actualOperatingMarginPercentage: input.actualOperatingMarginPercentage,
    totalAdjustmentAmount: lumpSum,
    adjustmentType: input.adjustmentType,
    allocationStrategy: input.allocationStrategy,
    reconciledEntries,
    totalOriginalDeclaredValue,
    totalAdjustedCustomsValue,
    totalOriginalDutyPaid,
    totalRecalculatedDutyPayable,
    netDutyVariance,
    totalRefundEligible,
    totalSupplementaryDutyPayable,
    statutoryFilingType,
    legalBasis,
    recommendations,
  };
}

// ============================================================================
// 5. REGULATORY VALUATION & RECONCILIATION DOSSIER GENERATOR
// ============================================================================

/**
 * Generates an evidentiary audit dossier and XML declaration envelope for customs submission.
 */
export function generateValuationDossier(
  params: ValuationDossierParams,
): ValuationDossier {
  const now = new Date().toISOString();
  const val = params.valuationResult;
  const tp = params.tpReconciliation;

  const citations: string[] = [
    "WTO Agreement on Implementation of Article VII of GATT 1994 (Customs Valuation Agreement)",
    "WCO Technical Committee on Customs Valuation (TCCV) Commentary 23.1 on Transfer Pricing",
    "OECD Transfer Pricing Guidelines for Multinational Enterprises and Tax Administrations (2022)",
  ];

  if (params.customsAuthorityCode.startsWith("US")) {
    citations.push("19 U.S.C. § 1401a (Value of Imported Merchandise)");
    citations.push(
      "19 CFR Part 152 (Classification and Appraisement of Merchandise)",
    );
  } else if (
    params.customsAuthorityCode.startsWith("ES") ||
    params.customsAuthorityCode.startsWith("EU")
  ) {
    citations.push(
      "Regulation (EU) No 952/2013 (Union Customs Code - Articles 69-76)",
    );
    citations.push(
      "Commission Implementing Regulation (EU) 2015/2447 (UCC IA)",
    );
  }

  let totalDelta = 0;
  let refund = 0;
  let supplementary = 0;
  let currency = "USD";
  let auditedCount = 0;

  if (tp) {
    currency =
      tp.reconciledEntries[0]?.originalDeclaredCustomsValue !== undefined
        ? "USD"
        : "EUR";
    totalDelta = roundCents(
      tp.totalAdjustedCustomsValue - tp.totalOriginalDeclaredValue,
    );
    refund = tp.totalRefundEligible;
    supplementary = tp.totalSupplementaryDutyPayable;
    auditedCount = tp.reconciledEntries.length;
  } else if (val) {
    currency = val.currency;
    totalDelta = roundCents(val.dutiableCustomsValue - val.basePriceDeclared);
    if (totalDelta > 0) supplementary = val.dutyPayable;
    auditedCount = 1;
  }

  const netCashImpact = roundCents(refund - supplementary);

  const filingTitle = tp
    ? "OECD Transfer Pricing Year-End True-Up Customs Reconciliation Filing (FY " +
      tp.fiscalYear +
      ")"
    : "WTO Customs Valuation Determination & Article 8 Adjustment Dossier (" +
      (val?.declarationReference ?? "DIRECT") +
      ")";

  const executiveSummary = tp
    ? "Formal true-up reconciliation for " +
      tp.entityName +
      " (Tax ID: " +
      tp.entityTaxId +
      ") reflecting an intercompany " +
      tp.adjustmentType +
      " of " +
      tp.totalAdjustmentAmount +
      " " +
      currency +
      " using " +
      tp.transferPricingMethod +
      " method. Allocates price adjustments across " +
      auditedCount +
      " customs declarations, establishing a net duty impact of " +
      netCashImpact +
      " " +
      currency +
      "."
    : "Customs valuation assessment for declaration " +
      (val?.declarationReference ?? "REF") +
      " evaluated under " +
      (val?.selectedMethod ?? "ARTICLE_1_TRANSACTION_VALUE") +
      ", establishing a final dutiable customs value of " +
      (val?.dutiableCustomsValue ?? 0) +
      " " +
      currency +
      ".";

  // Build structured XML payload for customs submission
  const xmlBuilder: string[] = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<CustomsValuationDossier xmlns="urn:wco:customs:valuation:dossier:1.0">',
    "  <DossierHeader>",
    "    <Reference>" + params.dossierReference + "</Reference>",
    "    <Timestamp>" + now + "</Timestamp>",
    "    <CustomsAuthority>" +
      params.customsAuthorityCode +
      "</CustomsAuthority>",
    "    <ApplicantCompany>" + params.applicantCompany + "</ApplicantCompany>",
    "    <AuthorizedOfficer>" +
      params.authorizedOfficer +
      "</AuthorizedOfficer>",
    "  </DossierHeader>",
  ];

  if (tp) {
    xmlBuilder.push("  <TransferPricingReconciliation>");
    xmlBuilder.push("    <FiscalYear>" + tp.fiscalYear + "</FiscalYear>");
    xmlBuilder.push("    <EntityTaxId>" + tp.entityTaxId + "</EntityTaxId>");
    xmlBuilder.push(
      "    <AdjustmentType>" + tp.adjustmentType + "</AdjustmentType>",
    );
    xmlBuilder.push(
      '    <TotalAdjustmentAmount currency="' +
        currency +
        '">' +
        tp.totalAdjustmentAmount +
        "</TotalAdjustmentAmount>",
    );
    xmlBuilder.push(
      '    <ReconciledEntries count="' + tp.reconciledEntries.length + '">',
    );
    for (const entry of tp.reconciledEntries) {
      xmlBuilder.push("      <Entry>");
      xmlBuilder.push(
        "        <EntryNumber>" + entry.entryNumber + "</EntryNumber>",
      );
      xmlBuilder.push("        <EntryDate>" + entry.entryDate + "</EntryDate>");
      xmlBuilder.push(
        "        <OriginalDeclaredValue>" +
          entry.originalDeclaredCustomsValue +
          "</OriginalDeclaredValue>",
      );
      xmlBuilder.push(
        "        <AllocatedAdjustment>" +
          entry.allocatedAdjustmentAmount +
          "</AllocatedAdjustment>",
      );
      xmlBuilder.push(
        "        <AdjustedCustomsValue>" +
          entry.adjustedCustomsValue +
          "</AdjustedCustomsValue>",
      );
      xmlBuilder.push(
        '        <DutyVariance type="' +
          entry.varianceType +
          '">' +
          entry.dutyVariance +
          "</DutyVariance>",
      );
      xmlBuilder.push("      </Entry>");
    }
    xmlBuilder.push("    </ReconciledEntries>");
    xmlBuilder.push("  </TransferPricingReconciliation>");
  }

  if (val) {
    xmlBuilder.push("  <CustomsValuationEvaluation>");
    xmlBuilder.push(
      "    <DeclarationRef>" + val.declarationReference + "</DeclarationRef>",
    );
    xmlBuilder.push(
      "    <ValuationMethod>" + val.selectedMethod + "</ValuationMethod>",
    );
    xmlBuilder.push(
      "    <DutiableValue>" + val.dutiableCustomsValue + "</DutiableValue>",
    );
    xmlBuilder.push("    <DutyPayable>" + val.dutyPayable + "</DutyPayable>");
    xmlBuilder.push("  </CustomsValuationEvaluation>");
  }

  xmlBuilder.push("</CustomsValuationDossier>");
  const xmlDeclarationEnvelope = xmlBuilder.join("\n");
  const auditTrailHash = computeAuditHash(
    params.dossierReference + now + netCashImpact + auditedCount,
  );

  return {
    dossierReference: params.dossierReference,
    generatedAt: now,
    applicantCompany: params.applicantCompany,
    authorizedOfficer: params.authorizedOfficer,
    customsAuthorityCode: params.customsAuthorityCode,
    filingTitle,
    executiveSummary,
    statutoryCitations: citations,
    declarationsAuditedCount: auditedCount,
    netFinancialExposure: {
      currency,
      totalCustomsValueDelta: totalDelta,
      dutyRefundClaimable: refund,
      supplementaryDutyPayable: supplementary,
      netCashImpact,
    },
    xmlDeclarationEnvelope,
    auditTrailHash,
  };
}
