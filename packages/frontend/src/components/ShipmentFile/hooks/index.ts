/**
 * @file index.ts
 * @description Barrel for the ShipmentFile query hooks.
 * @module @atlas/frontend/components/ShipmentFile/hooks
 * @see docs/adr/0091-role-aware-door-to-door-shipment-file.md
 */

export { useShipmentFiles } from "./useShipmentFiles";
export {
  useShipmentFile,
  useShipmentFileByShipment,
  usePatchFile,
  usePatchSegment,
  useAddMilestone,
  usePatchMilestone,
  useCancelFile,
  useMilestoneHistory,
  useLinkCandidates,
  useAddLink,
  useRemoveLink,
  useLegProposal,
  useAddressOptions,
  useAddLeg,
  usePatchLeg,
  useDeleteLeg,
  useReorderLegs,
  useBulkAddLegs,
} from "./useShipmentFile";
export { useDialogFocus } from "./useDialogFocus";
export type { DialogFocusOptions } from "./useDialogFocus";
export {
  downloadDocumentPdf,
  useAmendDocument,
  useCreateDocument,
  useEbl,
  useEndorseEbl,
  useIssueDocument,
  useIssuePreview,
  usePatchDocument,
  useReleaseDocument,
  useSurrenderEbl,
  useVerifyEbl,
  useVoidDocument,
} from "./useTransportDocuments";
