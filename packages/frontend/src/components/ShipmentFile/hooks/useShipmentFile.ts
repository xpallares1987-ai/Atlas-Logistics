/**
 * @file useShipmentFile.ts
 * @description TanStack Query hooks for one shipment file aggregate and its mutations. Paths omit `/api`, which `resolveApiUrl` prepends.
 * @module @atlas/frontend/components/ShipmentFile/hooks/useShipmentFile
 * @see docs/adr/0091-role-aware-door-to-door-shipment-file.md
 */

import { useMutation } from "@tanstack/react-query";
import {
  apiFetch,
  useApiMutation,
  useApiQuery,
  useQueryClient,
} from "../../../hooks/useApiQuery";
import type {
  AddMilestoneInput,
  FileAggregate,
  MilestoneMutationResult,
  PatchFileInput,
  PatchMilestoneInput,
  PatchSegmentInput,
} from "../types/index";

// ==== 1. QUERIES ====

/** Detail query. Key: `["/api/files", id]`. Disabled while `id` is empty. */
export function useShipmentFile(id: string | undefined) {
  return useApiQuery<FileAggregate>(
    ["/api/files", id],
    id ? `/files/${encodeURIComponent(id)}` : "",
  );
}

/** File id resolved from a legacy shipment id (`GET /api/files/by-shipment/:shipmentId` returns `{ id }`). */
export function useShipmentFileByShipment(shipmentId: string | undefined) {
  return useApiQuery<{ id: string }>(
    ["/api/files", "by-shipment", shipmentId],
    shipmentId ? `/files/by-shipment/${encodeURIComponent(shipmentId)}` : "",
  );
}

// ==== 2. MUTATIONS ====

/** Shared success handler: refresh the detail key and the list prefix. */
function useInvalidateFile(id: string) {
  const queryClient = useQueryClient();
  return () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: ["/api/files", id] }),
      queryClient.invalidateQueries({ queryKey: ["/api/files"] }),
    ]);
}

export function usePatchFile(id: string) {
  const invalidate = useInvalidateFile(id);
  return useApiMutation<FileAggregate, PatchFileInput>(
    `/files/${encodeURIComponent(id)}`,
    "PATCH",
    { onSuccess: invalidate },
  );
}

/** `PATCH /files/:id/segments/:segmentCode`; the code travels in the variables, not the body. */
export function usePatchSegment(id: string) {
  const invalidate = useInvalidateFile(id);
  return useMutation<FileAggregate, Error, PatchSegmentInput>({
    mutationFn: ({ segmentCode, ...body }) =>
      apiFetch<FileAggregate>(
        `/files/${encodeURIComponent(id)}/segments/${segmentCode}`,
        { method: "PATCH", body: JSON.stringify(body) },
      ),
    onSuccess: invalidate,
  });
}

export function useAddMilestone(id: string) {
  const invalidate = useInvalidateFile(id);
  return useApiMutation<MilestoneMutationResult, AddMilestoneInput>(
    `/files/${encodeURIComponent(id)}/milestones`,
    "POST",
    { onSuccess: invalidate },
  );
}

/** `PATCH /files/:id/milestones/:milestoneId`; the milestone id travels in the variables, not the body. */
export function usePatchMilestone(id: string) {
  const invalidate = useInvalidateFile(id);
  return useMutation<MilestoneMutationResult, Error, PatchMilestoneInput>({
    mutationFn: ({ milestoneId, ...body }) =>
      apiFetch<MilestoneMutationResult>(
        `/files/${encodeURIComponent(id)}/milestones/${encodeURIComponent(milestoneId)}`,
        { method: "PATCH", body: JSON.stringify(body) },
      ),
    onSuccess: invalidate,
  });
}

/** `POST /files/:id/cancel`; sends `{}` because Fastify rejects an empty JSON body. */
export function useCancelFile(id: string) {
  const invalidate = useInvalidateFile(id);
  return useMutation<FileAggregate, Error, void>({
    mutationFn: () =>
      apiFetch<FileAggregate>(`/files/${encodeURIComponent(id)}/cancel`, {
        method: "POST",
        body: "{}",
      }),
    onSuccess: invalidate,
  });
}
