/**
 * @file useCosting.ts
 * @description React Query hooks for the capacity units, member cargo and master cost endpoints of a consolidation, and the state of the force dialog a refused change opens.
 * @module @atlas/frontend/components/Consolidation/hooks/useCosting
 * @see docs/adr/0092-file-legs-documents-consolidations.md
 */

import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { apiFetch, useApiQuery } from "../../../hooks/useApiQuery";
import { capacityFigures } from "../lib/capacity";
import type {
  CapacityFigures,
  CapacityForce,
  CapacityUnitInput,
  ContainerType,
  MasterCostInput,
  MemberCargoInput,
} from "../types/index";
import { base, post, useInvalidateAll } from "./useConsolidations";

// ==== 1. FORCING ====

export interface ForcePrompt {
  figures: CapacityFigures;
  /** Repeats the refused request with the force fields. */
  retry: (force: CapacityForce) => void;
}

/**
 * `intercept` opens the force dialog for a capacity refusal and says whether
 * it did, so the caller shows any other error itself.
 */
export function useForceCapacity() {
  const [prompt, setPrompt] = useState<ForcePrompt | null>(null);
  const intercept = (error: Error, retry: ForcePrompt["retry"]): boolean => {
    const figures = capacityFigures(error);
    if (figures) setPrompt({ figures, retry });
    return figures !== null;
  };
  return { prompt, intercept, close: () => setPrompt(null) };
}

// ==== 2. QUERIES ====

/** The catalogue of container types, fetched only while `enabled`. */
export function useContainerTypes(enabled: boolean) {
  return useApiQuery<ContainerType[]>(
    ["/api/consolidations", "container-types"],
    enabled ? "/consolidations/container-types" : "",
  );
}

// ==== 3. MUTATIONS ====

/** Adds a unit, or edits the one named. */
export function useSaveUnit(id: string) {
  const invalidate = useInvalidateAll();
  return useMutation<unknown, Error, CapacityUnitInput & { unitId?: string }>({
    mutationFn: ({ unitId, ...body }) =>
      unitId
        ? post(
            `${base(id)}/capacity-units/${encodeURIComponent(unitId)}`,
            body,
            "PATCH",
          )
        : post(`${base(id)}/capacity-units`, body),
    onSuccess: invalidate,
  });
}

export function useRemoveUnit(id: string) {
  const invalidate = useInvalidateAll();
  return useMutation<unknown, Error, CapacityForce & { unitId: string }>({
    mutationFn: ({ unitId, ...force }) =>
      post(
        `${base(id)}/capacity-units/${encodeURIComponent(unitId)}`,
        force,
        "DELETE",
      ),
    onSuccess: invalidate,
  });
}

export function usePatchMemberCargo(id: string) {
  const invalidate = useInvalidateAll();
  return useMutation<unknown, Error, MemberCargoInput & { memberId: string }>({
    mutationFn: ({ memberId, ...body }) =>
      post(
        `${base(id)}/members/${encodeURIComponent(memberId)}`,
        body,
        "PATCH",
      ),
    onSuccess: invalidate,
  });
}

/** Adds a master cost line, or edits the one named. */
export function useSaveMasterCost(id: string) {
  const invalidate = useInvalidateAll();
  return useMutation<unknown, Error, MasterCostInput & { costId?: string }>({
    mutationFn: ({ costId, ...body }) =>
      costId
        ? post(
            `${base(id)}/master-costs/${encodeURIComponent(costId)}`,
            body,
            "PATCH",
          )
        : post(`${base(id)}/master-costs`, body),
    onSuccess: invalidate,
  });
}

export function useRemoveMasterCost(id: string) {
  const invalidate = useInvalidateAll();
  return useMutation<unknown, Error, string>({
    mutationFn: (costId) =>
      apiFetch(`${base(id)}/master-costs/${encodeURIComponent(costId)}`, {
        method: "DELETE",
      }),
    onSuccess: invalidate,
  });
}
