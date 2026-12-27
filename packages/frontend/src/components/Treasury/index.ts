/**
 * @file index.ts
 * @description Canonical barrel exports for Treasury & Settlements components, hooks and types.
 * @module @atlas/frontend/components/Treasury
 * @see {@link docs/adr/0020-frontend-modular-decomposition.md}
 */

export {
  ReconciliationSimulatorModal,
  type ReconciliationSimulatorModalProps,
  type TreasurySimResult,
} from "./Modal/Simulator";
export * from "./types";
export * from "./hooks/useTreasurySettlements";
export { ThreeWayMatch } from "./Tab/ThreeWayMatch";
export { FxExposure } from "./Tab/FxExposure";
export { FxExposure as FxTreasury } from "./Tab/FxExposure";
export { Disputes } from "./Tab/Disputes";
