/**
 * @file types.ts
 * @description WTO valuation, OECD transfer pricing reconciliation and dossier result contracts returned by the ADR 0052 engine.
 * @module @atlas/frontend/components/CustomsClearance/Tab/ValuationTransferPricing/types
 * @see ../ValuationTransferPricing.tsx
 */

export interface ValuationAdjustment {
  name: string;
  category: "ADDITION" | "DEDUCTION";
  amount: number;
  amountLocalCurrency: number;
  legalBasis: string;
  notes?: string;
}

export interface ValuationResult {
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

export interface ReconciledEntry {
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

export interface TpReconciliationResult {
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
