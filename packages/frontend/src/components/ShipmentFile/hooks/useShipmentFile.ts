/**
 * @file useShipmentFile.ts
 * @description TanStack Query hooks for one shipment file aggregate and its mutations. Paths omit `/api`, which `resolveApiUrl` prepends.
 * @module @atlas/frontend/components/ShipmentFile/hooks/useShipmentFile
 * @see docs/adr/0091-role-aware-door-to-door-shipment-file.md
 * @see docs/adr/0092-file-legs-documents-consolidations.md
 */

import { useMutation } from "@tanstack/react-query";
import {
  apiFetch,
  useApiMutation,
  useApiQuery,
  useQueryClient,
} from "../../../hooks/useApiQuery";
import type {
  AddLinkInput,
  AddressOption,
  AddMilestoneInput,
  BulkLegInput,
  FileAggregate,
  FileLeg,
  LegInput,
  LegProposal,
  LinkCandidate,
  LinkCandidateType,
  MilestoneHistory,
  MilestoneMutationResult,
  PatchFileInput,
  PatchLegInput,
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

/** Corrections and estimates of one milestone. Key: `["/api/files", fileId, "history", milestoneId]`; disabled while `milestoneId` is null. */
export function useMilestoneHistory(
  fileId: string,
  milestoneId: string | null,
) {
  return useApiQuery<MilestoneHistory>(
    ["/api/files", fileId, "history", milestoneId],
    milestoneId
      ? `/files/${encodeURIComponent(fileId)}/milestones/${encodeURIComponent(milestoneId)}/history`
      : "",
  );
}

/** Tenant-safe search of records linkable to the file. Key: `["/api/files", fileId, "link-candidates", type, q]`. */
export function useLinkCandidates(
  fileId: string,
  type: LinkCandidateType,
  q: string,
) {
  const params = new URLSearchParams({ type });
  if (q.trim()) params.set("q", q.trim());
  return useApiQuery<{ items: LinkCandidate[] }>(
    ["/api/files", fileId, "link-candidates", type, q.trim()],
    `/files/${encodeURIComponent(fileId)}/link-candidates?${params.toString()}`,
    // The API error carries no status: never retry, so a 4xx (e.g. the AWB
    // 403) shows immediately instead of after the default retries.
    { retry: false },
  );
}

/**
 * One-time leg proposal built from the file's links. Key:
 * `["/api/files", fileId, "legs-proposal"]`; fetched only while `enabled`.
 * Not retried: a 409 `LEGS_ALREADY_EXIST` must show at once.
 */
export function useLegProposal(fileId: string, enabled: boolean) {
  return useApiQuery<LegProposal>(
    ["/api/files", fileId, "legs-proposal"],
    enabled ? `/files/${encodeURIComponent(fileId)}/legs/proposal` : "",
    { retry: false },
  );
}

/**
 * Address-book rows for the leg pickers, filtered by type (a carrier type, or
 * empty for any place) and by a search text. Key:
 * `["/api/addresses", "leg-picker", type, search]`. The address book is
 * operator data: other callers get a 403 the picker shows as an error.
 */
export function useAddressOptions(type: string, search: string) {
  const params = new URLSearchParams({ limit: "50" });
  if (type) params.set("type", type);
  if (search.trim()) params.set("search", search.trim());
  return useApiQuery<AddressOption[]>(
    ["/api/addresses", "leg-picker", type, search.trim()],
    `/addresses?${params.toString()}`,
    { retry: false },
  );
}

// ==== 2. MUTATIONS ====

/**
 * Shared success handler: refresh the detail key, the list prefix and the Job
 * P&L, whose consolidation shares follow the file's cargo and links.
 */
export function useInvalidateFile(id: string) {
  const queryClient = useQueryClient();
  return () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: ["/api/files", id] }),
      queryClient.invalidateQueries({ queryKey: ["/api/files"] }),
      queryClient.invalidateQueries({ queryKey: ["shipment-job-pnl"] }),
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

/** `POST /files/:id/links`. */
export function useAddLink(id: string) {
  const invalidate = useInvalidateFile(id);
  return useApiMutation<FileAggregate, AddLinkInput>(
    `/files/${encodeURIComponent(id)}/links`,
    "POST",
    { onSuccess: invalidate },
  );
}

/** `DELETE /files/:id/links/:linkId`; the link id is the variable. */
export function useRemoveLink(id: string) {
  const invalidate = useInvalidateFile(id);
  return useMutation<unknown, Error, string>({
    mutationFn: (linkId) =>
      apiFetch<unknown>(
        `/files/${encodeURIComponent(id)}/links/${encodeURIComponent(linkId)}`,
        { method: "DELETE" },
      ),
    onSuccess: invalidate,
  });
}

// ==== 3. LEG MUTATIONS ====

/** `POST /files/:id/legs`; the server assigns the sequence. */
export function useAddLeg(id: string) {
  const invalidate = useInvalidateFile(id);
  return useApiMutation<FileLeg, LegInput>(
    `/files/${encodeURIComponent(id)}/legs`,
    "POST",
    { onSuccess: invalidate },
  );
}

/** `PATCH /files/:id/legs/:legId`; the leg id travels in the variables, not the body. */
export function usePatchLeg(id: string) {
  const invalidate = useInvalidateFile(id);
  return useMutation<FileLeg, Error, PatchLegInput>({
    mutationFn: ({ legId, ...body }) =>
      apiFetch<FileLeg>(
        `/files/${encodeURIComponent(id)}/legs/${encodeURIComponent(legId)}`,
        { method: "PATCH", body: JSON.stringify(body) },
      ),
    onSuccess: invalidate,
  });
}

/** `DELETE /files/:id/legs/:legId`; the leg id is the variable. */
export function useDeleteLeg(id: string) {
  const invalidate = useInvalidateFile(id);
  return useMutation<{ deleted: true }, Error, string>({
    mutationFn: (legId) =>
      apiFetch<{ deleted: true }>(
        `/files/${encodeURIComponent(id)}/legs/${encodeURIComponent(legId)}`,
        { method: "DELETE" },
      ),
    onSuccess: invalidate,
  });
}

/** `PUT /files/:id/legs/order`; the variable is the full new order of leg ids. */
export function useReorderLegs(id: string) {
  const invalidate = useInvalidateFile(id);
  return useMutation<{ legs: FileLeg[] }, Error, string[]>({
    mutationFn: (legIds) =>
      apiFetch<{ legs: FileLeg[] }>(
        `/files/${encodeURIComponent(id)}/legs/order`,
        { method: "PUT", body: JSON.stringify({ legIds }) },
      ),
    onSuccess: invalidate,
  });
}

/** `POST /files/:id/legs/bulk`: saves an edited proposal all-or-nothing. */
export function useBulkAddLegs(id: string) {
  const invalidate = useInvalidateFile(id);
  return useMutation<{ legs: FileLeg[] }, Error, BulkLegInput[]>({
    mutationFn: (legs) =>
      apiFetch<{ legs: FileLeg[] }>(
        `/files/${encodeURIComponent(id)}/legs/bulk`,
        { method: "POST", body: JSON.stringify({ legs }) },
      ),
    onSuccess: invalidate,
  });
}
