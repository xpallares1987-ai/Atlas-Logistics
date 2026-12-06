/**
 * @file index.ts
 * @description Treasury invoice, FX exposure and cash-flow forecast record types.
 * @module @atlas/frontend/components/Treasury/types
 * @see {@link docs/adr/0020-frontend-modular-decomposition.md}
 */

export interface TreasuryInvoiceLine {
  id: string;
  documentNumber?: string;
  bookingNumber?: string;
  chargeCode?: string;
  description?: string;
  billedAmount?: number;
  expectedAmount?: number;
  varianceAmount?: number;
  matchStatus?: string;
  disputeCode?: string;
  disputeReason?: string;
  [key: string]: unknown;
}

export interface TreasuryInvoice {
  id: string;
  invoiceNumber: string;
  carrierName: string;
  currency: string;
  totalAmount: number;
  disputedAmount: number;
  lines?: TreasuryInvoiceLine[];
  matchStatus?: string;
  status?: string;
  mode?: string;
  disputeCode?: string;
  reconciliationStatus?: string;
  dueDate?: string;
  carrierVat?: string;
  notes?: string;
  [key: string]: unknown;
}

export interface FxRateRecord {
  id: string;
  toCurrency: string;
  spotRate: number;
  forward90Rate?: number;
}

export interface FxEvaluationRecord {
  currency: string;
  receivablesAmount: number;
  payablesAmount: number;
  netExposureAmount: number;
  unrealizedGainLossEur: number;
  riskLevel: string;
  [key: string]: unknown;
}

export interface FxDataResponse {
  rates?: FxRateRecord[];
  evaluations?: FxEvaluationRecord[];
  [key: string]: unknown;
}

export interface CashFlowForecastRecord {
  periodDays: number;
  projectedReceivablesEur: number;
  projectedPayablesEur: number;
  netCashFlowEur: number;
}

export interface CashFlowResponse {
  forecasts?: CashFlowForecastRecord[];
  [key: string]: unknown;
}
