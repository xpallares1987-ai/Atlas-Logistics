/**
 * @file control-engines.context.ts
 * @description Barrel re-exporting SLA Stop-Clock, Exception Deduplication, Data Quality Gate,
 * and outbox subscriber engines (`control-engines/engines/`).
 * @module @atlas/scm/contexts/control-engines
 */

export type {
  DataQualityStage,
  QualityFinding,
  StopClockEntry,
  SlaRouteStop,
  SlaRouteLeg,
} from "./engines/sla-management.js";

export {
  initializeSlaClocksForShipment,
  toggleSlaStopClock,
} from "./engines/sla-management.js";

export {
  raiseOrDeduplicateException,
  promoteExceptionsToMacroIncident,
} from "./engines/exceptions-incidents.js";

export {
  evaluateShipmentDataQuality,
  registerControlEnginesSubscribers,
} from "./engines/data-quality-subscribers.js";
