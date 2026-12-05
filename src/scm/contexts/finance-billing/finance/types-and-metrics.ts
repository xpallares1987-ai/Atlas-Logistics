/**
 * @file types-and-metrics.ts
 * @description Types, read-model interfaces, and functional currency margin rollup calculator
 * for SCM Operational Finance and Billing (`finance-billing/finance/`).
 * @module @atlas/scm/contexts/finance-billing/finance/types-and-metrics
 */

export type FinancialLineType = "COST" | "REVENUE";
export type FinancialConfirmationState =
  | "ESTIMATED"
  | "QUOTED"
  | "CONFIRMED"
  | "ACCRUED"
  | "FINALIZED";
export type InvoiceLinkState =
  | "UNINVOICED"
  | "PARTIALLY_INVOICED"
  | "FULLY_INVOICED";

export interface FinancialLineItem {
  lineId: string;
  lineType: FinancialLineType;
  chargeCode: string;
  description: string;
  partnerPartyId: string;
  partnerName: string;
  calculationBasis:
    | "PER_CONTAINER"
    | "PER_KG"
    | "PER_CBM"
    | "PER_SHIPMENT"
    | "PERCENTAGE";
  quantity: number;
  unitPrice: number;
  transactionCurrency: string;
  exchangeRate: number;
  transactionAmount: number;
  functionalAmountEur: number;
  confirmationState: FinancialConfirmationState;
  invoiceLinkState: InvoiceLinkState;
  linkedInvoiceIds: string[];
  updatedAt: string;
}

export interface SalesInvoiceReadModel {
  invoiceId: string;
  invoiceNumber: string;
  shipmentId: string;
  billToCustomerPartyId: string;
  customerName: string;
  customerTaxId: string;
  currency: string;
  netAmountEur: number;
  taxRatePercent: number;
  taxAmountEur: number;
  grossAmountEur: number;
  status: string;
  lines: Array<Record<string, unknown>>;
  creditNoteNumber?: string | null;
  creditReason?: string | null;
  issuedAt?: string | null;
  updatedAt: string;
}

export interface PurchaseInvoiceReadModel {
  purchaseInvoiceId: string;
  supplierPartyId: string;
  supplierName: string;
  supplierInvoiceNumber: string;
  fiscalYear: number;
  shipmentId: string;
  matchedFinancialLineId: string;
  claimedAmountEur: number;
  expectedCostAmountEur: number;
  varianceAmountEur: number;
  variancePercent: number;
  tolerancePercent: number;
  matchOutcome:
    | "EXACT_MATCH"
    | "WITHIN_TOLERANCE"
    | "OVERCHARGE_DISCREPANCY"
    | "UNPLANNED_CHARGE";
  threeWayMatchStatus:
    | "AUTO_MATCHED"
    | "BLOCKED_FOR_VARIANCE"
    | "VARIANCE_APPROVED"
    | "REJECTED_TO_VENDOR";
  status: "REGISTERED" | "APPROVED_FOR_PAYMENT" | "DISPUTED" | "PAID";
  approvalNotes?: string | null;
  updatedAt: string;
}

export interface ShipmentFinanceReadModel {
  shipmentFinanceId: string;
  shipmentId: string;
  functionalCurrency: string;
  financialState:
    | "OPEN"
    | "ACCRUALS_POSTED"
    | "FINANCIALLY_READY"
    | "SOFT_CLOSED"
    | "HARD_LOCKED";
  expectedCostTotalEur: number;
  confirmedCostTotalEur: number;
  expectedRevenueTotalEur: number;
  confirmedRevenueTotalEur: number;
  expectedGrossMarginEur: number;
  actualGrossMarginEur: number;
  marginPercent: number;
  openAccrualAmountEur: number;
  financiallyReady: boolean;
  lines: FinancialLineItem[];
  salesInvoices: SalesInvoiceReadModel[];
  purchaseInvoices: PurchaseInvoiceReadModel[];
  updatedAt: string;
}

export function recalculateFinanceMetrics(lines: FinancialLineItem[]) {
  const costLines = lines.filter((l) => l.lineType === "COST");
  const revLines = lines.filter((l) => l.lineType === "REVENUE");

  const expectedCostTotalEur =
    Math.round(
      costLines.reduce((acc, l) => acc + l.functionalAmountEur, 0) * 100,
    ) / 100;
  const confirmedCostTotalEur =
    Math.round(
      costLines
        .filter((l) =>
          ["CONFIRMED", "ACCRUED", "FINALIZED"].includes(l.confirmationState),
        )
        .reduce((acc, l) => acc + l.functionalAmountEur, 0) * 100,
    ) / 100;

  const expectedRevenueTotalEur =
    Math.round(
      revLines.reduce((acc, l) => acc + l.functionalAmountEur, 0) * 100,
    ) / 100;
  const confirmedRevenueTotalEur =
    Math.round(
      revLines
        .filter((l) =>
          ["CONFIRMED", "ACCRUED", "FINALIZED"].includes(l.confirmationState),
        )
        .reduce((acc, l) => acc + l.functionalAmountEur, 0) * 100,
    ) / 100;

  const expectedGrossMarginEur =
    Math.round((expectedRevenueTotalEur - expectedCostTotalEur) * 100) / 100;
  const actualGrossMarginEur =
    Math.round((confirmedRevenueTotalEur - confirmedCostTotalEur) * 100) / 100;

  const marginBase =
    confirmedRevenueTotalEur > 0
      ? confirmedRevenueTotalEur
      : expectedRevenueTotalEur;
  const marginValue =
    confirmedRevenueTotalEur > 0
      ? actualGrossMarginEur
      : expectedGrossMarginEur;

  const marginPercent =
    marginBase > 0 ? Math.round((marginValue / marginBase) * 10000) / 100 : 0;

  const openAccrualAmountEur =
    Math.round(
      lines
        .filter(
          (l) =>
            l.confirmationState === "ACCRUED" &&
            l.invoiceLinkState === "UNINVOICED",
        )
        .reduce((acc, l) => acc + l.functionalAmountEur, 0) * 100,
    ) / 100;

  const hasConfirmedCost = costLines.some((l) =>
    ["CONFIRMED", "ACCRUED", "FINALIZED"].includes(l.confirmationState),
  );
  const hasConfirmedRev = revLines.some((l) =>
    ["CONFIRMED", "ACCRUED", "FINALIZED"].includes(l.confirmationState),
  );
  const hasUnaccruedEstimate = lines.some(
    (l) => l.confirmationState === "ESTIMATED",
  );

  const financiallyReady =
    hasConfirmedCost && hasConfirmedRev && !hasUnaccruedEstimate;

  return {
    expectedCostTotalEur,
    confirmedCostTotalEur,
    expectedRevenueTotalEur,
    confirmedRevenueTotalEur,
    expectedGrossMarginEur,
    actualGrossMarginEur,
    marginPercent,
    openAccrualAmountEur,
    financiallyReady,
  };
}
