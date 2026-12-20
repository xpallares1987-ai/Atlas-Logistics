/**
 * @file links.ts
 * @description Pure helpers for the Links panel: role order, grouping, target ids, add-link bodies and error-code mapping.
 * @module @atlas/frontend/components/ShipmentFile/lib/links
 * @see docs/adr/0091-role-aware-door-to-door-shipment-file.md
 */

import type {
  AddLinkInput,
  FileLink,
  FileLinkRole,
  LinkCandidateType,
} from "../types/index";

// ==== 1. ROLES ====

/** Mirrors the server's `FILE_LINK_ROLES` order (`src/scm/engines/shipment-file.vocabulary.ts`). */
export const LINK_ROLES: readonly FileLinkRole[] = [
  "PRIMARY_SHIPMENT",
  "HOUSE_SHIPMENT",
  "PURCHASE_ORDER",
  "BOOKING",
  "AIRWAY_BILL",
  "ROAD_CONSIGNMENT",
  "CUSTOMS_CLEARANCE",
  "COMMERCIAL_CONTRACT",
];

/** Roles a search can add: every role but the primary shipment. */
export const SEARCHABLE_LINK_ROLES: readonly LinkCandidateType[] =
  LINK_ROLES.filter((r): r is LinkCandidateType => r !== "PRIMARY_SHIPMENT");

type TargetField = Exclude<keyof AddLinkInput, "linkRole">;

const TARGET_FIELD: Record<FileLinkRole, TargetField> = {
  PRIMARY_SHIPMENT: "shipmentId",
  HOUSE_SHIPMENT: "shipmentId",
  PURCHASE_ORDER: "purchaseOrderId",
  BOOKING: "bookingId",
  AIRWAY_BILL: "airwayBillId",
  ROAD_CONSIGNMENT: "roadConsignmentId",
  CUSTOMS_CLEARANCE: "customsClearanceId",
  COMMERCIAL_CONTRACT: "commercialContractId",
};

/** App route of the module that manages each linked record type. */
export const LINK_MODULE_PATH: Record<FileLinkRole, string> = {
  PRIMARY_SHIPMENT: "/shipment-360",
  HOUSE_SHIPMENT: "/shipment-360",
  PURCHASE_ORDER: "/purchase-orders",
  BOOKING: "/bookings",
  AIRWAY_BILL: "/air-freight",
  ROAD_CONSIGNMENT: "/road-freight",
  CUSTOMS_CLEARANCE: "/customs",
  COMMERCIAL_CONTRACT: "/contracts",
};

// ==== 2. GROUPING ====

export interface LinkGroup {
  role: FileLinkRole;
  links: FileLink[];
}

/** Groups links by role in `LINK_ROLES` order; empty roles are omitted. */
export function groupLinksByRole(links: readonly FileLink[]): LinkGroup[] {
  return LINK_ROLES.map((role) => ({
    role,
    links: links.filter((l) => l.linkRole === role),
  })).filter((g) => g.links.length > 0);
}

/** The linked record's id (the link id when its target column is empty). */
export function linkTargetId(link: FileLink): string {
  return link[TARGET_FIELD[link.linkRole]] ?? link.id;
}

// ==== 3. ADD BODY & ERRORS ====

/** Body for `POST /files/:id/links`: the role plus the one matching target id. */
export function buildAddLinkInput(
  role: LinkCandidateType,
  targetId: string,
): AddLinkInput {
  return { linkRole: role, [TARGET_FIELD[role]]: targetId };
}

const KNOWN_LINK_ERRORS: ReadonlySet<string> = new Set([
  "LINK_TYPE_OPERATOR_ONLY",
  "SHIPMENT_ALREADY_PRIMARY",
  "PRIMARY_LINK_REQUIRED",
  "NOT_FOUND",
]);

/** i18n key for a server error code; unknown codes get the generic message. */
export function linkErrorKey(code: string | undefined): string {
  return code && KNOWN_LINK_ERRORS.has(code)
    ? `shipmentFile.links.errors.${code}`
    : "shipmentFile.links.errors.generic";
}
