/**
 * @file useEngineEvaluations.ts
 * @description Shared React hook binding sovereign engine UI tabs to live SQLite WAL shipments
 * and the centralized `/api/engine-evaluations` persistence & audit history API (ADR 0077).
 * @module @atlas/frontend/hooks/useEngineEvaluations
 * @see {@link docs/adr/0077-unified-engine-evaluation-persistence-and-live-entity-binding.md}
 */

import { useCallback, useEffect, useState } from "react";
import { authFetch } from "../lib/api";
import { getInitialUrlParam } from "../utils/engine-domain-links";
import { useShipments, type Shipment } from "./useShipments";

export type EngineEvaluationStatus =
  | "EVALUATED"
  | "DRAFT_DOSSIER"
  | "FILED"
  | "DISPUTED"
  | "APPROVED"
  | "ARCHIVED";

export interface EngineEvaluationRecord {
  id: string;
  tenantId: string;
  stationId: string;
  shipmentId: string | null;
  engineDomain: string;
  engineAction: string;
  referenceCode: string | null;
  status: EngineEvaluationStatus;
  inputPayload: Record<string, unknown>;
  resultPayload: Record<string, unknown>;
  xmlEnvelope: string | null;
  auditSealSha256: string | null;
  linkedEntityTable: string | null;
  linkedEntityId: string | null;
  createdBy: string;
  createdAt: string;
  updatedAt: string | null;
}

export interface UseEngineEvaluationsOptions {
  engineDomain: string;
  initialShipmentId?: string;
}

export function useEngineEvaluations({
  engineDomain,
  initialShipmentId,
}: UseEngineEvaluationsOptions) {
  const { data: shipments = [], isLoading: loadingShipments } = useShipments();
  const urlShipmentId = initialShipmentId || getInitialUrlParam("shipmentId");
  const [selectedShipmentId, setSelectedShipmentId] = useState<string>(
    urlShipmentId || "sh_demo_01",
  );
  const [evaluations, setEvaluations] = useState<EngineEvaluationRecord[]>([]);
  const [loadingHistory, setLoadingHistory] = useState<boolean>(false);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [lastPersistedMeta, setLastPersistedMeta] = useState<{
    evaluationId?: string | null;
    persistedAt?: string | null;
    auditSealSha256?: string | null;
  } | null>(null);

  // Sync default shipment selection once shipments load (fallback to sh_demo_01 or first available)
  useEffect(() => {
    if (urlShipmentId) {
      setSelectedShipmentId(urlShipmentId);
      return;
    }
    if (shipments.length > 0) {
      const hasCurrent = shipments.some((s) => s.id === selectedShipmentId);
      if (!hasCurrent) {
        const canonical = shipments.find((s) => s.id === "sh_demo_01");
        setSelectedShipmentId(canonical ? canonical.id : shipments[0].id);
      }
    }
  }, [shipments, urlShipmentId, selectedShipmentId]);

  const activeShipment: Shipment | null =
    shipments.find((s) => s.id === selectedShipmentId) ?? null;

  const refreshHistory = useCallback(
    async (overrideShipmentId?: string) => {
      const targetShipment = overrideShipmentId ?? selectedShipmentId;
      setLoadingHistory(true);
      setHistoryError(null);
      try {
        const params = new URLSearchParams({
          engineDomain,
          limit: "25",
        });
        if (targetShipment) {
          params.set("shipmentId", targetShipment);
        }
        const res = await authFetch(
          `/api/engine-evaluations?${params.toString()}`,
        );
        if (!res.ok) {
          throw new Error(`HTTP ${res.status}`);
        }
        const data = (await res.json()) as {
          items?: EngineEvaluationRecord[];
        };
        setEvaluations(Array.isArray(data.items) ? data.items : []);
      } catch (err) {
        setHistoryError(
          err instanceof Error
            ? err.message
            : "Failed to load evaluation history",
        );
      } finally {
        setLoadingHistory(false);
      }
    },
    [engineDomain, selectedShipmentId],
  );

  useEffect(() => {
    void refreshHistory();
  }, [refreshHistory]);

  const updateStatus = useCallback(
    async (evaluationId: string, status: EngineEvaluationStatus) => {
      const res = await authFetch(
        `/api/engine-evaluations/${encodeURIComponent(evaluationId)}/status`,
        {
          method: "PATCH",
          body: JSON.stringify({ status }),
        },
      );
      if (!res.ok) {
        throw new Error(`Failed to update status (HTTP ${res.status})`);
      }
      await refreshHistory();
    },
    [refreshHistory],
  );

  const capturePersistenceMeta = useCallback(
    (payload: unknown) => {
      if (payload && typeof payload === "object") {
        const meta = (payload as Record<string, unknown>)._persistence as
          | {
              evaluationId?: string | null;
              persistedAt?: string | null;
              auditSealSha256?: string | null;
            }
          | undefined;
        if (meta && meta.evaluationId) {
          setLastPersistedMeta(meta);
        }
      }
      void refreshHistory();
    },
    [refreshHistory],
  );

  return {
    shipments,
    loadingShipments,
    selectedShipmentId,
    setSelectedShipmentId,
    activeShipment,
    evaluations,
    loadingHistory,
    historyError,
    refreshHistory,
    updateStatus,
    lastPersistedMeta,
    capturePersistenceMeta,
  };
}
