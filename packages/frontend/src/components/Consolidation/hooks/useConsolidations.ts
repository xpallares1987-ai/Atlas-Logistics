/**
 * @file useConsolidations.ts
 * @description React Query hooks for the consolidation endpoints: list, detail, member candidates, and the create / status / join / leave / milestone / master-document mutations. Every mutation refreshes the consolidation keys and the shipment-file keys, because joining and leaving lock and unlock file legs.
 * @module @atlas/frontend/components/Consolidation/hooks/useConsolidations
 * @see docs/adr/0092-file-legs-documents-consolidations.md
 */

import { useMutation } from "@tanstack/react-query";
import {
  apiFetch,
  useApiQuery,
  useQueryClient,
} from "../../../hooks/useApiQuery";
import type {
  ConsolidationAggregate,
  ConsolidationListItem,
  ConsolidationStatus,
  ConsolidationType,
  CreateConsolidationInput,
  JoinInput,
  MasterDocumentInput,
  MemberCandidate,
  PropagationResult,
  RecordMilestoneInput,
} from "../types/index";

// ==== 1. QUERIES ====

export interface ConsolidationFilters {
  type?: ConsolidationType | "";
  status?: ConsolidationStatus | "";
  q?: string;
}

/** `GET /consolidations`; key `["/api/consolidations", "list", type, status, q]`. */
export function useConsolidations(filters: ConsolidationFilters = {}) {
  const params = new URLSearchParams();
  if (filters.type) params.set("type", filters.type);
  if (filters.status) params.set("status", filters.status);
  const q = filters.q?.trim() ?? "";
  if (q) params.set("q", q);
  const query = params.toString();
  return useApiQuery<ConsolidationListItem[]>(
    [
      "/api/consolidations",
      "list",
      filters.type ?? "",
      filters.status ?? "",
      q,
    ],
    `/consolidations${query ? `?${query}` : ""}`,
  );
}

/** `GET /consolidations/:id`; an empty id disables the query. */
export function useConsolidation(id: string) {
  return useApiQuery<ConsolidationAggregate>(
    ["/api/consolidations", id],
    id ? `/consolidations/${encodeURIComponent(id)}` : "",
    { retry: false },
  );
}

/** Files that could join, fetched only while `enabled`. */
export function useMemberCandidates(id: string, q: string, enabled: boolean) {
  const params = new URLSearchParams();
  if (q.trim()) params.set("q", q.trim());
  const query = params.toString();
  return useApiQuery<MemberCandidate[]>(
    ["/api/consolidations", id, "candidates", q.trim()],
    enabled
      ? `/consolidations/${encodeURIComponent(id)}/member-candidates${query ? `?${query}` : ""}`
      : "",
    { retry: false },
  );
}

// ==== 2. MUTATIONS ====

/** Refreshes every consolidation key and every shipment-file key. */
export function useInvalidateAll() {
  const queryClient = useQueryClient();
  return () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: ["/api/consolidations"] }),
      queryClient.invalidateQueries({ queryKey: ["/api/files"] }),
      queryClient.invalidateQueries({ queryKey: ["shipment-job-pnl"] }),
    ]);
}

export function post<T>(
  path: string,
  body: unknown,
  method = "POST",
): Promise<T> {
  return apiFetch<T>(path, { method, body: JSON.stringify(body) });
}

export const base = (id: string) => `/consolidations/${encodeURIComponent(id)}`;

export function useCreateConsolidation() {
  const invalidate = useInvalidateAll();
  return useMutation<{ id: string }, Error, CreateConsolidationInput>({
    mutationFn: (body) => post("/consolidations", body),
    onSuccess: invalidate,
  });
}

/** `PATCH /consolidations/:id` with a new status. */
export function useSetConsolidationStatus(id: string) {
  const invalidate = useInvalidateAll();
  return useMutation<unknown, Error, ConsolidationStatus>({
    mutationFn: (status) => post(base(id), { status }, "PATCH"),
    onSuccess: invalidate,
  });
}

/** `POST /consolidations/:id/members`; the consolidation id travels in the variables. */
export function useJoinConsolidation() {
  const invalidate = useInvalidateAll();
  return useMutation<unknown, Error, JoinInput & { consolidationId: string }>({
    mutationFn: ({ consolidationId, ...body }) =>
      post(`${base(consolidationId)}/members`, body),
    onSuccess: invalidate,
  });
}

/** `DELETE /consolidations/:id/members/:memberId`; the member id is the variable. */
export function useLeaveConsolidation(id: string) {
  const invalidate = useInvalidateAll();
  return useMutation<unknown, Error, string>({
    mutationFn: (memberId) =>
      apiFetch(`${base(id)}/members/${encodeURIComponent(memberId)}`, {
        method: "DELETE",
      }),
    onSuccess: invalidate,
  });
}

export function useRecordConsolidationMilestone(id: string) {
  const invalidate = useInvalidateAll();
  return useMutation<PropagationResult, Error, RecordMilestoneInput>({
    mutationFn: (body) => post(`${base(id)}/milestones`, body),
    onSuccess: invalidate,
  });
}

export function useAddMasterDocument(id: string) {
  const invalidate = useInvalidateAll();
  return useMutation<unknown, Error, MasterDocumentInput>({
    mutationFn: (body) => post(`${base(id)}/master-document`, body),
    onSuccess: invalidate,
  });
}
