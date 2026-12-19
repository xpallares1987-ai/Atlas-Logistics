/**
 * @file useShipmentFiles.ts
 * @description TanStack Query hook for the shipment file list (`GET /api/files`).
 * @module @atlas/frontend/components/ShipmentFile/hooks/useShipmentFiles
 * @see docs/adr/0091-role-aware-door-to-door-shipment-file.md
 */

import { useApiQuery } from "../../../hooks/useApiQuery";
import { buildFilesPath } from "../lib/index";
import type { FileListFilters, FileListItem } from "../types/index";

/** Lists the caller company's files. Key: `["/api/files", filters]` (invalidated on SSE `file.*`). */
export function useShipmentFiles(filters: FileListFilters = {}) {
  return useApiQuery<FileListItem[]>(
    ["/api/files", filters],
    buildFilesPath(filters),
  );
}
