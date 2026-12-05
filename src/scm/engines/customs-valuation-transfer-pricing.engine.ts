/**
 * @file customs-valuation-transfer-pricing.engine.ts
 * @description Barrel re-exporting WTO Customs Valuation (Articles 1-8), OECD Transfer Pricing
 * reconciliation, and evidentiary XML dossier generator from `customs-valuation/`.
 * @module @atlas/scm/engines/customs-valuation-transfer-pricing
 * @see {@link docs/adr/0052-autonomous-customs-valuation-and-transfer-pricing-reconciler.md}
 */

export type {
  WtoValuationMethod,
  RelationshipType,
  RelationshipInfluenceTest,
  AssistType,
  AssistAllocationMethod,
  AssistItem,
  Article8Additions,
  Article8Deductions,
  SecondaryValuationInput,
  CustomsValuationInput,
  ValuationAdjustmentLineItem,
  CustomsValuationResult,
  TransferPricingAdjustmentType,
  TpAllocationStrategy,
  HistoricalCustomsDeclaration,
  TransferPricingTrueUpInput,
  ReconciledDeclarationEntry,
  TransferPricingReconciliationResult,
  ValuationDossierParams,
  ValuationDossier,
} from "./customs-valuation/types.js";

export {
  calculateAssistAllocation,
  evaluateCustomsValuation,
} from "./customs-valuation/valuation.js";

export {
  reconcileTransferPricingTrueUp,
  generateValuationDossier,
} from "./customs-valuation/transfer-pricing-dossier.js";
