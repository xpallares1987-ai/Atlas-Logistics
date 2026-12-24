/**
 * @file index.ts
 * @description Barrel for the pure ShipmentFile helpers.
 * @module @atlas/frontend/components/ShipmentFile/lib
 * @see docs/adr/0091-role-aware-door-to-door-shipment-file.md
 */

export { segmentBadge } from "./segment-badge";
export { buildFilesPath } from "./query";
export {
  groupMilestonesBySegment,
  toDatetimeLocal,
  fromDatetimeLocal,
  planMilestoneEdit,
  type MilestoneDraft,
  type MilestoneEditPlan,
} from "./milestones";
export { PROVIDER_ROLES, isProviderRole } from "./roles";
export {
  partyTone,
  partyLabelKey,
  prefillContracts,
  type PartyTone,
  type ContractFields,
} from "./party";
export { mergeHistory, type HistoryEntry } from "./history";
export { historyActor, historyValue, type HistoryActor } from "./historyLabels";
export {
  NON_SCOPE_SEGMENTS,
  isScopable,
  effectiveArranges,
  hasOverride,
  showScopeToggle,
  scopeNotePrincipal,
} from "./scope";
export { formatTraderContracts, type TraderContractLabels } from "./trader";
export {
  buildRoleChangeBody,
  contractDiff,
  fileContract,
  filePurchaseContract,
  reseedDrafts,
  toDraft,
  type ContractDraft,
  type RoleChangeState,
} from "./roleChange";
export { trapTarget } from "./focusTrap";
export {
  LINK_ROLES,
  SEARCHABLE_LINK_ROLES,
  LINK_MODULE_PATH,
  groupLinksByRole,
  linkTargetId,
  buildAddLinkInput,
  linkErrorKey,
  type LinkGroup,
} from "./links";
export { useDebouncedValue } from "./useDebouncedValue";
export {
  LEG_ERROR_CODES,
  carrierTypeForLegMode,
  groupLegsBySegment,
  isGapAfter,
  legErrorKey,
  legVehicleLabel,
  moveLegOrder,
} from "./legs";
export {
  bulkInputFromDraft,
  draftFromLeg,
  draftFromProposal,
  draftIsIncomplete,
  emptyLegDraft,
  isVesselMode,
  legInputFromDraft,
  withLegMode,
  type LegDraft,
  type LegDraftLabels,
} from "./legForm";
export {
  DOCUMENT_ERROR_CODES,
  documentErrorKey,
  groupDocumentsByLevel,
  isSeaDocumentType,
  legRangeText,
  typesForLevel,
} from "./documents";
export {
  documentFormFromView,
  documentFormToAmendBody,
  documentFormToCreateBody,
  documentFormToPatchBody,
  emptyDocumentForm,
  validateDocumentForm,
  type DocumentFormLabels,
  type DocumentFormState,
} from "./documentForm";
