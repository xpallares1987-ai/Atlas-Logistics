/**
 * @file party.ts
 * @description Pure helpers for the TRADER party per phase and the role-change contract pre-fill (spec §6.3).
 * @module @atlas/frontend/components/ShipmentFile/lib/party
 * @see docs/adr/0091-role-aware-door-to-door-shipment-file.md
 */

import type {
  FileUserRole,
  IncotermRule,
  ShipmentFileRow,
  TraderParty,
} from "../types/index";

// ==== 1. PARTY ====

/** Tone of a trader party: the trader's own phases vs the counterparties'. */
export type PartyTone = "own" | "counterparty" | "unknown";

export function partyTone(party: TraderParty | null): PartyTone {
  if (party === null) return "unknown";
  return party === "TRADER" ? "own" : "counterparty";
}

/** i18n key of a party label (`shipmentFile.party.<lowercase party>`). */
export function partyLabelKey(party: TraderParty | null): string {
  return `shipmentFile.party.${party ? party.toLowerCase() : "unknown"}`;
}

// ==== 2. CONTRACT PRE-FILL ====

/** The fields of one Incoterm contract (sale or purchase). */
export interface ContractFields {
  rule: IncotermRule | null;
  namedPlace: string | null;
  namedPlaceIsSellerPremises: boolean | null;
}

const EMPTY_CONTRACT: ContractFields = {
  rule: null,
  namedPlace: null,
  namedPlaceIsSellerPremises: null,
};

/**
 * Pre-fills the sale/purchase contracts when a file becomes a TRADER file.
 * The current contract goes to `purchase` when the previous role was BUYER,
 * otherwise (SELLER or a provider) to `sale`; the other side is all-null.
 */
export function prefillContracts(
  previousRole: FileUserRole,
  file: Pick<
    ShipmentFileRow,
    "incotermRule" | "incotermNamedPlace" | "namedPlaceIsSellerPremises"
  >,
): { sale: ContractFields; purchase: ContractFields } {
  const current: ContractFields = {
    rule: file.incotermRule,
    namedPlace: file.incotermNamedPlace,
    namedPlaceIsSellerPremises: file.namedPlaceIsSellerPremises,
  };
  return previousRole === "BUYER"
    ? { sale: { ...EMPTY_CONTRACT }, purchase: current }
    : { sale: current, purchase: { ...EMPTY_CONTRACT } };
}
