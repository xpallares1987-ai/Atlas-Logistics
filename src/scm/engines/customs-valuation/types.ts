/**
 * @file types.ts
 * @description Domain contracts and interfaces for WTO Customs Valuation (Articles 1-8)
 * and OECD Transfer Pricing year-end true-up reconciliation.
 * @module @atlas/scm/engines/customs-valuation/types
 * @see {@link docs/adr/0052-autonomous-customs-valuation-and-transfer-pricing-reconciler.md}
 */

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
  | "DIRECT_SHIPMENT"
  | "TOTAL_UNITS_PRODUCED"
  | "VALUE_PRORATION";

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
  | "PRO_RATA_VALUE"
  | "PRO_RATA_VOLUME"
  | "EQUAL_WEIGHT";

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
    | "TNMM"
    | "COST_PLUS"
    | "RESALE_PRICE"
    | "CUP"
    | "PROFIT_SPLIT";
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
    | "SUPPLEMENTARY_DUTY_PAYABLE"
    | "DUTY_REFUND_ELIGIBLE"
    | "ZERO_DELTA";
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

/**
 * Rounds monetary amounts to 2 decimal places.
 */
export function roundCents(amount: number): number {
  return Math.round((amount + Number.EPSILON) * 100) / 100;
}
