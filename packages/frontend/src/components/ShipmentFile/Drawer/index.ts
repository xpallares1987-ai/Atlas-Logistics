/**
 * @file index.ts
 * @description Barrel for ShipmentFile drawers.
 * @module @atlas/frontend/components/ShipmentFile/Drawer
 * @see docs/adr/0091-role-aware-door-to-door-shipment-file.md
 */

export { MilestoneHistoryDrawer } from "./MilestoneHistory";
export type { MilestoneHistoryDrawerProps } from "./MilestoneHistory";
export { LegDrawer } from "./Leg";
export type { LegDrawerProps } from "./Leg";
export { TransportDocumentDrawer } from "./TransportDocument";
export type {
  DocumentDrawerMode,
  TransportDocumentDrawerProps,
} from "./TransportDocument";
export { AddressPicker, addressOptionLabel } from "./AddressPicker";
export type { AddressPickerProps } from "./AddressPicker";
