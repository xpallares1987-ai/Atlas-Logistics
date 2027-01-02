/**
 * @file index.ts
 * @description Barrel of the e-invoicing components, pure helpers and wire types.
 * @module @atlas/frontend/components/Einvoicing
 * @see docs/superpowers/specs/2026-12-26-b2b-einvoicing-phase-1-scope-design.md
 */

export * from "./types/index";
export * from "./lib/einvoicingNotice";
export { Notice } from "./Notice";
export { Notice as EinvoicingNotice } from "./Notice";
export { StatusTimeline } from "./Panel/StatusTimeline";
export { RecordStatusAction } from "./Modal/RecordStatusAction";
export { RecordPayment } from "./Modal/RecordPayment";
