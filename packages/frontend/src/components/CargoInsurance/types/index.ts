/**
 * @file index.ts
 * @description Shared record and tab types for the Cargo Insurance module.
 * @module @atlas/frontend/components/CargoInsurance/types
 * @see {@link docs/adr/0020-frontend-modular-decomposition.md}
 */

export interface OpenPolicyRecord {
  id: string;
  policyNumber: string;
  insurerName: string;
  brokerName: string;
  policyHolderName: string;
  currency: string;
  startDate: string;
  endDate: string;
  conveyanceLimitAmount: number;
  annualEstimatedTurnover: number;
  baseRatePercentage: number;
  warStrikeRatePercentage: number;
  defaultDeductibleAmount: number;
  status: string;
}

export interface InsuranceCertificateRecord {
  id: string;
  certificateNumber: string;
  shipmentReference: string;
  transportMode: string;
  carrierName: string;
  vesselOrFlightOrVehiclePlate: string;
  originPortOrCountry: string;
  destinationPortOrCountry: string;
  insuredPartyName: string;
  consigneeOrToOrderName: string;
  claimSurveyAgentNameAddress: string;
  goodsDescription: string;
  commercialInvoiceValue: number;
  commercialCurrency: string;
  markupPercentage: number;
  totalInsuredValue: number;
  coverageClause: string;
  appliedRatePercentage: number;
  netPremiumAmount: number;
  grossPremiumPayable: number;
  deductibleAmount: number;
  issueDate: string;
  status: string;
}

export type InsuranceTabId =
  "calculator_quote" | "open_policies" | "certificates_claims";
