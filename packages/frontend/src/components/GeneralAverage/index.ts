/**
 * @file index.ts
 * @description Canonical barrel exports for General Average module components, hooks and types.
 * @module @atlas/frontend/components/GeneralAverage
 * @see {@link docs/adr/0020-frontend-modular-decomposition.md}
 */

export * from "./types";
export * from "./hooks/useAdjusterSimulator";
export { Cases } from "./Tab/Cases";
export { AdjusterSimulator } from "./Tab/AdjusterSimulator";
