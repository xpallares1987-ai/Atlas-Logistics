/**
 * @file types.ts
 * @description Shared TypeScript interfaces and Drizzle aliases for UCP 600 Trade Finance handlers.
 * @module @atlas/api/modules/trade-finance/types
 * @see {@link docs/adr/0020-modular-frontend-decomposition-and-naming-standards.md}
 */

import * as schema from "../../db/schema/index.js";
import { UcpDiscrepancyValidatorService } from "./ucp-discrepancy-validator.service.js";
import { TradeFinanceFeeService } from "./trade-finance-fee.service.js";
import { SwiftMessageService } from "./swift-message.service.js";

export type TradeInstrumentInsert =
  typeof schema.tradeCreditInstruments.$inferInsert;
export type TradeInstrumentType = TradeInstrumentInsert["instrumentType"];
export type TradeInstrumentStatus = NonNullable<
  TradeInstrumentInsert["status"]
>;
export type UcpAuditDocumentList = Parameters<
  typeof UcpDiscrepancyValidatorService.auditPresentation
>[1];
export type Mt700Input = Parameters<
  typeof SwiftMessageService.generateMt700
>[0];
export type TradeFinanceFeeInput = Parameters<
  typeof TradeFinanceFeeService.calculateFees
>[0];

export interface CreateTradeInstrumentBody extends Partial<
  Omit<
    TradeInstrumentInsert,
    | "creditAmount"
    | "tolerancePercentage"
    | "presentationPeriodDays"
    | "tenorDays"
    | "partialShipmentsAllowed"
    | "transhipmentAllowed"
  >
> {
  applicantName: string;
  beneficiaryName: string;
  issuingBankBic: string;
  issuingBankName: string;
  creditAmount: number | string;
  tolerancePercentage?: number | string;
  issueDate: string;
  latestShipmentDate: string;
  expiryDate: string;
  portOfLoading: string;
  portOfDischarge: string;
  goodsDescriptionSummary: string;
  partialShipmentsAllowed?: boolean;
  transhipmentAllowed?: boolean;
  presentationPeriodDays?: number | string;
  tenorDays?: number | string;
}

export interface CalculateFeesBody {
  creditAmount: number | string;
  currency?: string;
  tenorDays?: number | string;
  validityMonths?: number | string;
  openingFeeRatePct?: number | string;
  confirmationFeeRatePct?: number | string;
  discrepanciesCount?: number | string;
  discrepancyFeeAmount?: number | string;
  amendmentsCount?: number | string;
  amendmentFeeAmount?: number | string;
  paymentSettlementFeeAmount?: number | string;
}
