/**
 * @file index.ts
 * @description Barrel exports for Dangerous Goods components.
 * @module @atlas/frontend/components/DangerousGoods
 * @see {@link docs/adr/0020-modular-frontend-architecture.md}
 */

export { SegregationStowage } from "./Tab/SegregationStowage";
export { default as MarinePollutantSpill } from "./Tab/MarinePollutantSpill";
export { Declarations } from "./Tab/Declarations";
export * from "./types";
