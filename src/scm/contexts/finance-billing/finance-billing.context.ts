/**
 * @file finance-billing.context.ts
 * @description Barrel re-exporting Operational Finance metrics, read models, and Billing
 * 3-Way Match invoices (`finance-billing/finance/`).
 * @module @atlas/scm/contexts/finance-billing
 */

export type {
  FinancialLineType,
  FinancialConfirmationState,
  InvoiceLinkState,
  FinancialLineItem,
  SalesInvoiceReadModel,
  PurchaseInvoiceReadModel,
  ShipmentFinanceReadModel,
} from "./finance/types-and-metrics.js";

export {
  getShipmentFinanceReadModel,
  addOrUpdateFinancialLine,
} from "./finance/shipment-finance.js";

export {
  issueSalesInvoice,
  attemptModifyIssuedSalesInvoice,
  issueSalesCreditNote,
  registerAndMatchPurchaseInvoice,
  approvePurchaseInvoicePayment,
} from "./finance/billing-invoices.js";
