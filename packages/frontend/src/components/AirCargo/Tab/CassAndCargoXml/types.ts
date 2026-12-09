/**
 * @file types.ts
 * @description Shared TypeScript interfaces for CASS statement reconciliation
 * batches and reconciliation variance reports.
 * @module @atlas/frontend/components/AirCargo/Tab/CassAndCargoXml/types
 */

export interface CassStatementBatch {
  id: string;
  airlineCode: string;
  airlineName: string;
  billingPeriod: string;
  currency: string;
  totalAwbsCount: number;
  exactMatchCount: number;
  discrepancyCount: number;
  totalForwarderAmount: number;
  totalAirlineAmount: number;
  totalNetVariance: number;
  status: string;
  createdAt: string;
}

export interface CassReconciliationResult {
  awbNumber: string;
  weightVarianceKg: number;
  rateVariance: number;
  amountVarianceEur: number;
  status: string;
  isMatched: boolean;
  discrepancies: string[];
}

export interface CassReconciliationReport {
  totalLines: number;
  matchedLines: number;
  discrepancyLines: number;
  totalBilledEur: number;
  totalExpectedEur: number;
  totalVarianceEur: number;
  results: CassReconciliationResult[];
}
