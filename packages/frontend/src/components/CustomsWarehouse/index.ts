/**
 * @file index.ts
 * @description Canonical barrel exports for the CustomsWarehouse component hierarchy.
 * @module @atlas/frontend/components/CustomsWarehouse
 * @see {@link docs/adr/0020-modular-frontend-architecture.md}
 */

export { Header } from "./Header";
export type { HeaderProps } from "./Header";

export { LotsLedger } from "./Tab/LotsLedger";
export type { LotsLedgerProps } from "./Tab/LotsLedger";

export { GuaranteesTax } from "./Tab/GuaranteesTax";
export type { GuaranteesTaxProps } from "./Tab/GuaranteesTax";

export { FacilitiesHandling } from "./Tab/FacilitiesHandling";
export type { FacilitiesHandlingProps } from "./Tab/FacilitiesHandling";

export { FtzOptimizer } from "./Tab/FtzOptimizer";
export type { FtzOptimizerTabProps } from "./Tab/FtzOptimizer";

export { InBondTransit } from "./Tab/InBondTransit";

export { BondedRelease } from "./Panel/BondedRelease";
export type { BondedReleaseProps } from "./Panel/BondedRelease";

export { UpdateLotStatus } from "./Modal/UpdateLotStatus";
export type { UpdateLotStatusProps } from "./Modal/UpdateLotStatus";

export {
  useCustomsWarehouse,
  formatCurrencyEs,
} from "./hooks/useCustomsWarehouse";
