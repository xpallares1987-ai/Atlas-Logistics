/**
 * @file operations-cockpit-bff.context.ts
 * @description Operations cockpit BFF (CQRS read models for Shipment 360, the smart work queue, timeline and projection health). The implementation lives in ./cockpit-bff/; this module keeps the public API in one import path.
 * @module @atlas/scm/contexts/operational-intelligence/operations-cockpit-bff
 */

export type {
  TaskActionMetadata,
  OperationalSignal,
  ExplainabilityModel,
  OperationalShipment360View,
  OperationalCockpitWorkItem,
  CockpitSummaryMetrics,
  OperationalTimelineEvent,
  ProjectionsHealthReport,
} from "./cockpit-bff/types.js";
export {
  remapTaskTypeForMode,
  remapWorkflowDefinitionKeyForMode,
  resolveTaskMetadata,
} from "./cockpit-bff/task-metadata.js";
export { computeAttentionScoreAndUrgency } from "./cockpit-bff/attention-score.js";
export { computeShipment360View } from "./cockpit-bff/shipment360-builder.js";
export {
  UNLOCODE_STATION_MAP,
  STATION_CODE_MAP,
  resolveStationForShipment,
  resolveDepartmentForTask,
  persistShipmentProjections,
  refreshShipmentProjections,
  registerOperationalBffSubscribers,
} from "./cockpit-bff/projection-persistence.js";
export {
  getShipment360View,
  listShipment360Views,
  listOperationsCockpitItems,
  getCockpitSummary,
} from "./cockpit-bff/queries.js";
export { executeCockpitWorkItem } from "./cockpit-bff/work-item-execution.js";
export {
  getShipmentOperationalTimeline,
  getProjectionsHealth,
  rebuildAllOperationalProjections,
} from "./cockpit-bff/timeline-health.js";
