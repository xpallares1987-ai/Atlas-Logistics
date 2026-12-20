/**
 * @file roleChange.ts
 * @description Pure helpers behind the role-change modal: contract drafts, role-switch re-seeding and the PATCH body (diff-only fields, purchase nulls when leaving TRADER).
 * @module @atlas/frontend/components/ShipmentFile/lib/roleChange
 * @see docs/adr/0091-role-aware-door-to-door-shipment-file.md
 */

import type {
  FilePrincipal,
  FileUserRole,
  IncotermRule,
  PatchFileInput,
  ShipmentFileRow,
} from "../types/index";
import { isProviderRole } from "./roles";
import { prefillContracts } from "./party";
import type { ContractFields } from "./party";

// ==== 1. CONTRACT DRAFTS ====

/** Form state of one contract: empty strings stand for "not set". */
export interface ContractDraft {
  rule: IncotermRule | "";
  place: string;
  premises: boolean;
}

export function toDraft(c: ContractFields): ContractDraft {
  return {
    rule: c.rule ?? "",
    place: c.namedPlace ?? "",
    // null means the seller's premises (engine default), so show it checked.
    premises: c.namedPlaceIsSellerPremises ?? true,
  };
}

/** The file's own (sale-side) contract. */
export function fileContract(file: ShipmentFileRow): ContractFields {
  return {
    rule: file.incotermRule,
    namedPlace: file.incotermNamedPlace,
    namedPlaceIsSellerPremises: file.namedPlaceIsSellerPremises,
  };
}

/** The file's stored purchase contract (all-null off TRADER files). */
export function filePurchaseContract(file: ShipmentFileRow): ContractFields {
  return {
    rule: file.purchaseIncotermRule,
    namedPlace: file.purchaseIncotermNamedPlace,
    namedPlaceIsSellerPremises: file.purchaseNamedPlaceIsSellerPremises,
  };
}

/** Body fields that differ from the stored contract; empty text is sent as null. */
export function contractDiff(
  draft: ContractDraft,
  current: ContractFields,
): {
  rule?: IncotermRule | null;
  place?: string | null;
  premises?: boolean;
} {
  const rule = draft.rule === "" ? null : draft.rule;
  const place = draft.place.trim() === "" ? null : draft.place.trim();
  const changedRule = rule !== current.rule;
  const changedPlace = place !== current.namedPlace;
  // Same default as toDraft: a stored null reads as the seller's premises.
  // The flag is meaningless for a contract with neither rule nor place.
  const changedPremises =
    (rule !== null || place !== null) &&
    draft.premises !== (current.namedPlaceIsSellerPremises ?? true);
  // EXW/FCA depend on the flag: once the user edits the contract, persist an
  // explicit boolean instead of leaving the stored null.
  const explicitFlag =
    (rule === "EXW" || rule === "FCA") &&
    (changedRule || changedPlace) &&
    current.namedPlaceIsSellerPremises === null;
  return {
    ...(changedRule ? { rule } : {}),
    ...(changedPlace ? { place } : {}),
    ...(changedPremises || explicitFlag ? { premises: draft.premises } : {}),
  };
}

// ==== 2. ROLE SWITCH ====

/**
 * Drafts after the user picks a role. Entering TRADER from another role
 * pre-fills both contracts; switching between non-trader roles restores the
 * stored contract; any switch on a TRADER file keeps the current drafts
 * (returns null).
 */
export function reseedDrafts(
  next: FileUserRole,
  file: ShipmentFileRow,
): { sale: ContractDraft; purchase?: ContractDraft } | null {
  if (file.userRole === "TRADER") return null;
  if (next === "TRADER") {
    const pre = prefillContracts(file.userRole, file);
    return { sale: toDraft(pre.sale), purchase: toDraft(pre.purchase) };
  }
  return { sale: toDraft(fileContract(file)) };
}

// ==== 3. PATCH BODY ====

export interface RoleChangeState {
  role: FileUserRole;
  actingFor: FilePrincipal | "";
  sale: ContractDraft;
  purchase: ContractDraft;
}

/**
 * Builds the PATCH body of the role-change modal. Contract fields are sent only
 * when they differ from the stored values; purchase fields are sent only for
 * TRADER, and leaving TRADER sends all three as null (the server's CHECK
 * requires the purchase contract to be cleared in the same update).
 */
export function buildRoleChangeBody(
  file: ShipmentFileRow,
  state: RoleChangeState,
): PatchFileInput {
  const { role, actingFor, sale, purchase } = state;
  const saleDiff = contractDiff(sale, fileContract(file));
  const purchaseDiff = contractDiff(purchase, filePurchaseContract(file));
  const provider = isProviderRole(role);
  return {
    role,
    actingFor: provider && actingFor !== "" ? actingFor : null,
    ...("rule" in saleDiff ? { incotermRule: saleDiff.rule } : {}),
    ...("place" in saleDiff ? { incotermNamedPlace: saleDiff.place } : {}),
    ...("premises" in saleDiff
      ? { namedPlaceIsSellerPremises: saleDiff.premises }
      : {}),
    ...(role === "TRADER"
      ? {
          ...("rule" in purchaseDiff
            ? { purchaseIncotermRule: purchaseDiff.rule }
            : {}),
          ...("place" in purchaseDiff
            ? { purchaseIncotermNamedPlace: purchaseDiff.place }
            : {}),
          ...("premises" in purchaseDiff
            ? { purchaseNamedPlaceIsSellerPremises: purchaseDiff.premises }
            : {}),
        }
      : file.userRole === "TRADER"
        ? {
            purchaseIncotermRule: null,
            purchaseIncotermNamedPlace: null,
            purchaseNamedPlaceIsSellerPremises: null,
          }
        : {}),
  };
}
