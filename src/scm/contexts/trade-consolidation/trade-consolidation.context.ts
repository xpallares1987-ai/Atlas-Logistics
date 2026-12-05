/**
 * @file trade-consolidation.context.ts
 * @description Barrel re-exporting Consolidation, Document Management, and Customs bounded contexts.
 * @module scm/contexts/trade-consolidation
 * @see docs/architecture/README.md
 */

export type {
  ConsolidationMember,
  ConsolidationReadModel,
} from "./consolidation.js";
export {
  createConsolidation,
  addShipmentToConsolidation,
  lockOrCloseConsolidation,
  getConsolidationsForShipment,
  listConsolidations,
} from "./consolidation.js";

export type {
  DocumentVersionEntry,
  DocumentApprovalEntry,
  DocumentReadModel,
} from "./documents.js";
export {
  generateOrUploadDocumentVersion,
  reviewAndApproveDocument,
  issueDocument,
  getDocumentsForShipment,
} from "./documents.js";

export type {
  CustomsTariffItem,
  CustomsHoldRecord,
  CustomsCaseReadModel,
} from "./customs.js";
export {
  createAndSubmitCustomsCase,
  placeCustomsInspectionHold,
  clearCustomsHoldAndRelease,
  getCustomsCasesForShipment,
} from "./customs.js";
