/**
 * @file index.ts
 * @description Barrel for ShipmentFile panels.
 * @module @atlas/frontend/components/ShipmentFile/Panel
 * @see docs/adr/0091-role-aware-door-to-door-shipment-file.md
 */

export { Header } from "./Header";
export type { HeaderProps } from "./Header";
export { PhaseStrip } from "./PhaseStrip";
export type { PhaseStripProps } from "./PhaseStrip";
export { SegmentMilestones } from "./SegmentMilestones";
export type { SegmentMilestonesProps } from "./SegmentMilestones";
export { OpenFileLink } from "./OpenFileLink";
export type { OpenFileLinkProps } from "./OpenFileLink";
export { ScopeControls } from "./ScopeControls";
export type { ScopeControlsProps } from "./ScopeControls";
export { Links } from "./Links";
export type { LinksProps } from "./Links";
export { Legs } from "./Legs";
export type { LegsProps } from "./Legs";
export { Documents } from "./Documents";
export type { DocumentsProps } from "./Documents";
export { DocumentRow } from "./DocumentRow";
export type { DocumentAction, DocumentRowProps } from "./DocumentRow";
export { LegRow } from "./LegRow";
export type { LegRowProps } from "./LegRow";
export { LegDrafts } from "./LegDrafts";
export type { LegDraftsProps } from "./LegDrafts";
export { EditableRow, HistoryControls, ReadOnlyRow } from "./MilestoneRows";
export type {
  EditableRowProps,
  HistoryControlsProps,
  ReadOnlyRowProps,
} from "./MilestoneRows";
