/**
 * @file legForm.ts
 * @description Form state of the leg drawer and the proposal draft rows: building a draft from a saved or proposed leg, switching its mode, and turning it into a request body.
 * @module @atlas/frontend/components/ShipmentFile/lib/legForm
 * @see docs/adr/0092-file-legs-documents-consolidations.md
 */

import { carrierTypeForLegMode } from "./legs";
import type {
  BulkLegInput,
  FileLeg,
  LegInput,
  LegLoadType,
  LegMode,
  ProposedLeg,
  TransportSegmentCode,
} from "../types/index";

// ==== 1. TYPES ====

/** Display names of the picked addresses, kept beside their ids. */
export interface LegDraftLabels {
  from: string | null;
  to: string | null;
  contracting: string | null;
  performing: string | null;
}

/** One leg while it is edited: text fields stay strings until submit. */
export interface LegDraft {
  segmentCode: TransportSegmentCode;
  mode: LegMode;
  fromAddressId: string | null;
  toAddressId: string | null;
  contractingCarrierAddressId: string | null;
  performingCarrierAddressId: string | null;
  transportMeansName: string;
  transportRef: string;
  imoNumber: string;
  loadType: LegLoadType | null;
  labels: LegDraftLabels;
  /** Proposal rows only: the link the leg came from. */
  proposedFromLinkId: string | null;
  /** Proposal rows only: the departure the link already knows. */
  plannedDepartureAt: string | null;
}

// ==== 2. BUILDERS ====

/** SEA and BARGE carry a vessel name, IMO number and load type. */
export function isVesselMode(mode: LegMode): boolean {
  return mode === "SEA" || mode === "BARGE";
}

/** A blank leg on the segment: at sea on main carriage, by road elsewhere. */
export function emptyLegDraft(segmentCode: TransportSegmentCode): LegDraft {
  return {
    segmentCode,
    mode: segmentCode === "MAIN_CARRIAGE" ? "SEA" : "ROAD",
    fromAddressId: null,
    toAddressId: null,
    contractingCarrierAddressId: null,
    performingCarrierAddressId: null,
    transportMeansName: "",
    transportRef: "",
    imoNumber: "",
    loadType: null,
    labels: { from: null, to: null, contracting: null, performing: null },
    proposedFromLinkId: null,
    plannedDepartureAt: null,
  };
}

/** The draft of a saved leg, with the server's address labels. */
export function draftFromLeg(leg: FileLeg): LegDraft {
  return {
    segmentCode: leg.segmentCode,
    mode: leg.mode,
    fromAddressId: leg.fromAddressId,
    toAddressId: leg.toAddressId,
    contractingCarrierAddressId: leg.contractingCarrierAddressId,
    performingCarrierAddressId: leg.performingCarrierAddressId,
    transportMeansName: leg.transportMeansName ?? "",
    transportRef: leg.transportRef ?? "",
    imoNumber: leg.imoNumber ?? "",
    loadType: leg.loadType,
    labels: {
      from: leg.fromLabel,
      to: leg.toLabel,
      contracting: leg.contractingCarrierLabel,
      performing: leg.performingCarrierLabel,
    },
    proposedFromLinkId: leg.proposedFromLinkId,
    plannedDepartureAt: null,
  };
}

/** The draft of a proposed leg; the proposal carries ids, not names. */
export function draftFromProposal(leg: ProposedLeg): LegDraft {
  return {
    ...emptyLegDraft(leg.segmentCode),
    mode: leg.mode,
    loadType: leg.loadType,
    fromAddressId: leg.fromAddressId,
    toAddressId: leg.toAddressId,
    contractingCarrierAddressId: leg.contractingCarrierAddressId,
    transportMeansName: leg.transportMeansName ?? "",
    transportRef: leg.transportRef ?? "",
    proposedFromLinkId: leg.proposedFromLinkId,
    plannedDepartureAt: leg.plannedDepartureAt,
  };
}

/** True while a start, an end or the contracting carrier is missing. */
export function draftIsIncomplete(draft: LegDraft): boolean {
  return (
    draft.fromAddressId === null ||
    draft.toAddressId === null ||
    draft.contractingCarrierAddressId === null
  );
}

// ==== 3. MODE SWITCH ====

/**
 * Switches the mode. Carriers stay only when the carrier type stays the same
 * (the server refuses a carrier of the wrong type); vessel fields stay only
 * between vessel modes.
 */
export function withLegMode(draft: LegDraft, mode: LegMode): LegDraft {
  const sameCarrierType =
    carrierTypeForLegMode(draft.mode) === carrierTypeForLegMode(mode);
  const keepVessel = isVesselMode(mode);
  return {
    ...draft,
    mode,
    contractingCarrierAddressId: sameCarrierType
      ? draft.contractingCarrierAddressId
      : null,
    performingCarrierAddressId: sameCarrierType
      ? draft.performingCarrierAddressId
      : null,
    labels: sameCarrierType
      ? draft.labels
      : { ...draft.labels, contracting: null, performing: null },
    transportMeansName: keepVessel ? draft.transportMeansName : "",
    imoNumber: keepVessel ? draft.imoNumber : "",
    loadType: keepVessel ? draft.loadType : null,
  };
}

// ==== 4. REQUEST BODIES ====

const textOrNull = (value: string): string | null => value.trim() || null;

/** The body of `POST /legs` and `PATCH /legs/:legId`. */
export function legInputFromDraft(draft: LegDraft): LegInput {
  const vessel = isVesselMode(draft.mode);
  return {
    segmentCode: draft.segmentCode,
    mode: draft.mode,
    fromAddressId: draft.fromAddressId,
    toAddressId: draft.toAddressId,
    contractingCarrierAddressId: draft.contractingCarrierAddressId,
    performingCarrierAddressId: draft.performingCarrierAddressId,
    transportMeansName: textOrNull(draft.transportMeansName),
    transportRef: textOrNull(draft.transportRef),
    imoNumber: vessel ? textOrNull(draft.imoNumber) : null,
    loadType: vessel ? draft.loadType : null,
  };
}

/** One row of `POST /legs/bulk`: the leg plus its provenance. */
export function bulkInputFromDraft(draft: LegDraft): BulkLegInput {
  return {
    ...legInputFromDraft(draft),
    proposedFromLinkId: draft.proposedFromLinkId,
    plannedDepartureAt: draft.plannedDepartureAt,
  };
}
