/**
 * @file index.ts
 * @description Barrel of the consolidation components, hooks, helpers and wire types.
 * @module @atlas/frontend/components/Consolidation
 * @see docs/adr/0092-file-legs-documents-consolidations.md
 */

export * from "./types/index";
export * from "./lib/consolidations";
export * from "./hooks/useConsolidations";
export { SharedLeg } from "./Panel/SharedLeg";
export { MasterDocument } from "./Panel/MasterDocument";
export { Members } from "./Panel/Members";
export { Milestones } from "./Panel/Milestones";
export { Create } from "./Modal/Create";
export { AddMember } from "./Modal/AddMember";
