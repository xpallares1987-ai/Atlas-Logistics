/**
 * @file index.ts
 * @description Barrel exports for the Rail Freight & Intermodal CIM module.
 * @module @atlas/frontend/components/RailFreight
 * @see {@link docs/adr/0020-modular-frontend-architecture.md}
 */

export { Header } from "./Header";
export type { HeaderProps } from "./Header";

export { Consignments } from "./Tab/Consignments";
export type { ConsignmentsProps } from "./Tab/Consignments";

export { TrainConsist } from "./Tab/TrainConsist";
export type { TrainConsistProps } from "./Tab/TrainConsist";

export { AxleAudit } from "./Tab/AxleAudit";
export type { AxleAuditProps } from "./Tab/AxleAudit";

export { TerminalSlots } from "./Tab/TerminalSlots";
export type { TerminalSlotsProps } from "./Tab/TerminalSlots";

export { IntermodalDispatch } from "./Tab/IntermodalDispatch";
export { InlandBargeWaterway } from "./Tab/InlandBargeWaterway";
export { default as RailGaugeAxleDispatch } from "./Tab/RailGaugeAxleDispatch";
export { CimSmgsConsignment } from "./Tab/CimSmgsConsignment";
export { DryPortSlotAllocator } from "./Tab/DryPortSlotAllocator";

export { UpdateConsignmentStatus } from "./Modal/UpdateConsignmentStatus";
export type { UpdateConsignmentStatusProps } from "./Modal/UpdateConsignmentStatus";

export { ConvertToEcmrDialog } from "./Modal/ConvertToEcmrDialog";
export type { ConvertToEcmrDialogProps } from "./Modal/ConvertToEcmrDialog";

export { useRailFreight } from "./hooks/useRailFreight";
