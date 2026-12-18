/**
 * @file query.ts
 * @description Builds the `/files` list path (without the `/api` prefix, which `resolveApiUrl` adds) from filters.
 * @module @atlas/frontend/components/ShipmentFile/lib/query
 * @see docs/adr/0091-role-aware-door-to-door-shipment-file.md
 */

import type { FileListFilters } from "../types/index";

/** Serializes defined, non-empty filters; keys are emitted in a stable order. */
export function buildFilesPath(filters: FileListFilters = {}): string {
  const params = new URLSearchParams();
  for (const key of ["status", "role", "incoterm", "q"] as const) {
    const value = filters[key]?.trim();
    if (value) params.set(key, value);
  }
  const qs = params.toString();
  return qs ? `/files?${qs}` : "/files";
}
