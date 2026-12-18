/**
 * @file roles.ts
 * @description Pure role helpers: which file roles act on behalf of a principal (seller or buyer).
 * @module @atlas/frontend/components/ShipmentFile/lib/roles
 * @see docs/adr/0091-role-aware-door-to-door-shipment-file.md
 */

import type { FileUserRole } from "../types/index";

/** Roles that act for a principal and therefore need `actingFor`. */
export const PROVIDER_ROLES: readonly FileUserRole[] = [
  "FORWARDER",
  "CUSTOMS_BROKER",
  "CARRIER",
  "WAREHOUSE",
];

/** True when the role is a service provider acting for a seller or buyer. */
export function isProviderRole(role: FileUserRole): boolean {
  return PROVIDER_ROLES.includes(role);
}
