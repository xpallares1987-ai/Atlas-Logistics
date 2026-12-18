/**
 * @file index.ts
 * @description Barrel for the pure ShipmentFile helpers.
 * @module @atlas/frontend/components/ShipmentFile/lib
 * @see docs/adr/0091-role-aware-door-to-door-shipment-file.md
 */

export { segmentBadge, isSegmentEditable } from "./segment-badge";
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
