/**
 * @file mobility-package-compliance.engine.ts
 * @description Barrel re-exporting constants, types, presets, and engine class for
 * the Autonomous EU Mobility Package I compliance engine (`mobility-package/`).
 * @module @atlas/scm/engines/mobility-package-compliance
 * @see {@link docs/adr/0078-autonomous-road-mobility-package-tachograph-cabotage-engine.md}
 */

export {
  ERRU_SEVERITY_POINTS,
  MOBILITY_PACKAGE_LIMITS,
} from "./mobility-package/types.js";

export type {
  ErruSeverity,
  TachographActivityType,
  TachographHardwareGeneration,
  TachographEventBlock,
  InternationalCarriageEntry,
  CabotageOperationInput,
  PriorCabotageHistory,
  VehicleEstablishmentStatus,
  WeeklyContext,
  MobilityAuditInput,
  FindingCategory,
  ComplianceFinding,
  OverallComplianceVerdict,
  CabotageAuditSummary,
  TachographSummary,
  MobilityAuditResult,
  CabotageCheckInput,
  CabotageCheckResult,
} from "./mobility-package/types.js";

export {
  MOBILITY_PRESET_SCENARIOS,
  type MobilityPresetScenario,
} from "./mobility-package/presets.js";

export { MobilityPackageComplianceEngine } from "./mobility-package/engine.js";
