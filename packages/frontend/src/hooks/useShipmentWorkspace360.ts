/**
 * @file useShipmentWorkspace360.ts
 * @description State orchestration, CQRS data loading, document downloaders, and deep-link resolution for ShipmentWorkspace360Module.
 * @module @atlas/frontend/hooks
 * @see {@link docs/adr/0020-modular-frontend-decomposition-and-naming-standards.md}
 */

import { useState, useEffect, useCallback } from "react";
import { useSearchParams, useNavigate } from "react-router-dom";
import { authFetch } from "../lib/api";
import type {
  ShipmentGreenComplianceReadModel,
  OperationalShipment360View,
  OperationalTimelineEvent,
  OutboxAuditEvent,
  TabKey,
  ShipmentDocumentItem,
  MletrRecordSummary,
  TaskActionMetadata,
} from "../types/shipment-workspace360.types";
import { generateClientFallbackHBL } from "../utils/hbl-generator";

export interface ActiveActionModalState {
  type: "COMPLETE_TASK" | "RESOLVE_EXCEPTION";
  targetId: string;
  title: string;
  description: string;
  inputs: Record<string, string>;
  primaryAction?: TaskActionMetadata;
}

const VALID_TABS: readonly TabKey[] = [
  "overview",
  "attention",
  "journey",
  "tasks",
  "exceptions",
  "cargo_route",
  "audit",
  "compliance_green",
];

function triggerBlobDownload(blob: Blob, filename: string) {
  const url = window.URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.URL.revokeObjectURL(url);
}

export function useShipmentWorkspace360() {
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();

  const urlShipmentId = searchParams.get("id") || "";
  const urlTab = searchParams.get("tab") as TabKey | null;
  const urlHighlight = searchParams.get("highlight") || "";
  const urlAction = searchParams.get("action") || "";

  const [selectedShipmentId, setSelectedShipmentId] = useState<string>(
    urlShipmentId || "sh_demo_01",
  );
  const [activeTab, setActiveTab] = useState<TabKey>(
    urlTab && VALID_TABS.includes(urlTab) ? urlTab : "overview",
  );
  const [highlightId, setHighlightId] = useState<string>(urlHighlight);

  const [shipmentsList, setShipmentsList] = useState<
    OperationalShipment360View[]
  >([]);
  const [shipmentDetail, setShipmentDetail] =
    useState<OperationalShipment360View | null>(null);
  const [timelineEvents, setTimelineEvents] = useState<
    OperationalTimelineEvent[]
  >([]);
  const [auditEvents, setAuditEvents] = useState<OutboxAuditEvent[]>([]);

  const [loading, setLoading] = useState(true);
  const [detailLoading, setDetailLoading] = useState(false);
  const [timelineLoading, setTimelineLoading] = useState(false);
  const [auditLoading, setAuditLoading] = useState(false);
  const [greenCompliance, setGreenCompliance] =
    useState<ShipmentGreenComplianceReadModel | null>(null);
  const [greenLoading, setGreenLoading] = useState(false);
  const [downloadingDoc, setDownloadingDoc] = useState<string | null>(null);
  const [shipmentDocuments, setShipmentDocuments] = useState<
    ShipmentDocumentItem[]
  >([]);
  const [mletrRecord, setMletrRecord] = useState<MletrRecordSummary | null>(
    null,
  );
  const [offsetPercentage, setOffsetPercentage] = useState<number>(100);
  const [searchFilter, setSearchFilter] = useState("");
  const [error, setError] = useState<string | null>(null);

  const [activeActionModal, setActiveActionModal] =
    useState<ActiveActionModalState | null>(null);
  const [actionSubmitting, setActionSubmitting] = useState(false);
  const [actionSuccessMessage, setActionSuccessMessage] = useState<
    string | null
  >(null);
  const [showDrayageDrawer, setShowDrayageDrawer] = useState(false);

  const [showRaiseExceptionModal, setShowRaiseExceptionModal] = useState(false);
  const [newExceptionCategory, setNewExceptionCategory] =
    useState<string>("CARRIER");
  const [newExceptionSeverity, setNewExceptionSeverity] =
    useState<string>("HIGH");
  const [newExceptionTitle, setNewExceptionTitle] = useState("");
  const [newExceptionDesc, setNewExceptionDesc] = useState("");
  const [newExceptionBlocking, setNewExceptionBlocking] = useState(true);
  const [raiseSubmitting, setRaiseSubmitting] = useState(false);
  const [downloadingHBL, setDownloadingHBL] = useState(false);

  const fetchShipmentsList = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      const res = await authFetch("/api/scm/v1/operational/shipments-360");
      if (!res.ok)
        throw new Error(`HTTP error ${res.status}: Failed to fetch shipments`);
      const data = await res.json();
      const items: OperationalShipment360View[] = Array.isArray(data)
        ? data
        : Array.isArray(data?.items)
          ? data.items
          : [];
      setShipmentsList(items);

      if (items.length > 0) {
        if (
          !urlShipmentId &&
          (!selectedShipmentId ||
            !items.some((i) => i.shipmentId === selectedShipmentId))
        ) {
          const canonical = items.find(
            (i) =>
              i.shipmentId === "sh_demo_01" ||
              i.shipmentReference === "BK-2026-67116",
          );
          const targetId = canonical
            ? canonical.shipmentId
            : items[0].shipmentId;
          setSelectedShipmentId(targetId);
          setSearchParams((prev) => {
            const next = new URLSearchParams(prev);
            next.set("id", targetId);
            return next;
          });
        }
      } else if (!selectedShipmentId && !urlShipmentId) {
        setSelectedShipmentId("sh_demo_01");
        setSearchParams((prev) => {
          const next = new URLSearchParams(prev);
          next.set("id", "sh_demo_01");
          return next;
        });
      }
    } catch (err: unknown) {
      setError(
        err instanceof Error ? err.message : "Error fetching shipments list",
      );
    } finally {
      setLoading(false);
    }
  }, [selectedShipmentId, setSearchParams, urlShipmentId]);

  const fetchShipmentDetail = useCallback(async (id: string) => {
    if (!id) return;
    try {
      setDetailLoading(true);
      setError(null);
      const res = await authFetch(
        `/api/scm/v1/operational/shipments/${id}/360`,
      );
      if (!res.ok)
        throw new Error(`Failed to load shipment 360 data for ${id}`);
      const data = await res.json();
      setShipmentDetail(data);
    } catch (err: unknown) {
      setError(
        err instanceof Error ? err.message : "Error loading shipment details",
      );
    } finally {
      setDetailLoading(false);
    }
  }, []);

  const fetchShipmentDocuments = useCallback(async (id: string) => {
    if (!id) return;
    try {
      const res = await authFetch(`/api/documents?shipmentId=${id}`);
      if (res.ok) {
        const data = await res.json();
        setShipmentDocuments(Array.isArray(data) ? data : []);
      }
    } catch (err) {
      console.error("Failed to load shipment documents", err);
    }
  }, []);

  const fetchMletrRecord = useCallback(async (id: string) => {
    if (!id) return;
    try {
      const res = await authFetch(
        `/api/smart-contracts/mletr?shipmentId=${id}`,
      );
      if (res.ok) {
        const json = await res.json();
        setMletrRecord(
          json.success && json.data?.record ? json.data.record : null,
        );
      }
    } catch {
      setMletrRecord(null);
    }
  }, []);

  const fetchTimeline = useCallback(async (id: string) => {
    if (!id) return;
    try {
      setTimelineLoading(true);
      const res = await authFetch(
        `/api/scm/v1/operational/shipments/${id}/timeline`,
      );
      if (res.ok) {
        const data = await res.json();
        setTimelineEvents(Array.isArray(data) ? data : (data?.items ?? []));
      }
    } catch (err) {
      console.error("Failed to load timeline", err);
    } finally {
      setTimelineLoading(false);
    }
  }, []);

  const fetchAuditTrail = useCallback(async (id: string) => {
    if (!id) return;
    try {
      setAuditLoading(true);
      const res = await authFetch(
        `/api/scm/v1/operational/shipments/${id}/audit-trail`,
      );
      if (res.ok) {
        const data = await res.json();
        setAuditEvents(Array.isArray(data) ? data : (data?.items ?? []));
      }
    } catch (err) {
      console.error("Failed to load audit trail", err);
    } finally {
      setAuditLoading(false);
    }
  }, []);

  const fetchGreenCompliance = useCallback(async (id: string) => {
    if (!id) return;
    try {
      setGreenLoading(true);
      const res = await authFetch(
        `/api/scm/v1/operational/shipments/${id}/green-compliance`,
      );
      if (res.ok) {
        const data = await res.json();
        setGreenCompliance(data);
      }
    } catch (err) {
      console.error("Failed to load green compliance", err);
    } finally {
      setGreenLoading(false);
    }
  }, []);

  const handleDownloadDoc = async (
    endpoint:
      "carbon-certificate" | "cbam-report" | "cbam-xml" | "dua-pdf" | "dua-xml",
    filename: string,
    successMsg: string,
  ) => {
    if (!shipmentDetail) return;
    try {
      setDownloadingDoc(endpoint);
      const res = await authFetch(
        `/api/scm/v1/operational/shipments/${shipmentDetail.shipmentId}/${endpoint}`,
      );
      if (!res.ok)
        throw new Error(`HTTP ${res.status}: Failed to download document`);
      const blob = await res.blob();
      triggerBlobDownload(blob, filename);
      setActionSuccessMessage(successMsg);
    } catch (err) {
      console.error(`Download failed for ${endpoint}:`, err);
      setError(
        err instanceof Error ? err.message : `Failed to download ${filename}`,
      );
    } finally {
      setDownloadingDoc(null);
    }
  };

  useEffect(() => {
    fetchShipmentsList();
  }, [fetchShipmentsList]);

  useEffect(() => {
    if (urlShipmentId && urlShipmentId !== selectedShipmentId) {
      setSelectedShipmentId(urlShipmentId);
    }
  }, [urlShipmentId, selectedShipmentId]);

  useEffect(() => {
    if (urlTab && VALID_TABS.includes(urlTab) && urlTab !== activeTab) {
      setActiveTab(urlTab);
    }
  }, [urlTab, activeTab]);

  useEffect(() => {
    setHighlightId(urlHighlight);
  }, [urlHighlight]);

  useEffect(() => {
    if (!selectedShipmentId) return;
    fetchShipmentDetail(selectedShipmentId);
    fetchShipmentDocuments(selectedShipmentId);
    fetchMletrRecord(selectedShipmentId);
    fetchGreenCompliance(selectedShipmentId);
    if (activeTab === "journey") fetchTimeline(selectedShipmentId);
    if (activeTab === "audit") fetchAuditTrail(selectedShipmentId);
    if (activeTab === "compliance_green")
      fetchGreenCompliance(selectedShipmentId);
  }, [
    selectedShipmentId,
    activeTab,
    fetchShipmentDetail,
    fetchShipmentDocuments,
    fetchMletrRecord,
    fetchTimeline,
    fetchAuditTrail,
    fetchGreenCompliance,
  ]);

  useEffect(() => {
    if (!shipmentDetail || !urlHighlight || urlAction !== "resolve") return;

    const matchedEx = shipmentDetail.exceptions?.find(
      (e) =>
        e.exceptionId === urlHighlight ||
        e.exceptionId === urlHighlight.replace("exc_", ""),
    );
    if (matchedEx && matchedEx.status !== "RESOLVED") {
      setActiveActionModal({
        type: "RESOLVE_EXCEPTION",
        targetId: matchedEx.exceptionId,
        title: `Resolve Exception: ${matchedEx.title}`,
        description:
          matchedEx.description ||
          "Provide resolution justification to restore shipment health and unblock execution.",
        inputs: { resolutionNote: "" },
      });
      return;
    }

    const cleanTaskId = urlHighlight.replace("task_", "");
    const matchedTask = shipmentDetail.tasks?.find(
      (t) => t.taskId === urlHighlight || t.taskId === cleanTaskId,
    );
    if (matchedTask && matchedTask.status !== "COMPLETED") {
      setActiveActionModal({
        type: "COMPLETE_TASK",
        targetId: matchedTask.taskId,
        title: matchedTask.title,
        description: `Complete domain task ${matchedTask.taskType} and unlock successors in the DAG.`,
        inputs: {},
        primaryAction: matchedTask.primaryAction,
      });
      return;
    }

    const rec = shipmentDetail.explainability?.recommendedAction;
    if (
      rec &&
      (rec.targetId === urlHighlight || rec.targetId === cleanTaskId)
    ) {
      if (rec.actionType === "RESOLVE_EXCEPTION") {
        setActiveActionModal({
          type: "RESOLVE_EXCEPTION",
          targetId: rec.targetId,
          title: rec.title,
          description: rec.description,
          inputs: { resolutionNote: "" },
        });
      } else {
        const task = shipmentDetail.tasks?.find(
          (t) => t.taskId === rec.targetId,
        );
        setActiveActionModal({
          type: "COMPLETE_TASK",
          targetId: rec.targetId,
          title: rec.title,
          description: rec.description,
          inputs: {},
          primaryAction: task?.primaryAction,
        });
      }
    }
  }, [shipmentDetail, urlHighlight, urlAction]);

  useEffect(() => {
    if (!highlightId) return;
    const timer = setTimeout(() => {
      const stripped = highlightId.replace(/^(task_|exc_)/, "");
      const el =
        document.getElementById(`highlight-${highlightId}`) ||
        document.getElementById(`highlight-${stripped}`) ||
        document.querySelector(`[data-highlight-id="${highlightId}"]`) ||
        document.querySelector(`[data-highlight-id="${stripped}"]`);
      if (el) {
        el.scrollIntoView({ behavior: "smooth", block: "center" });
      }
    }, 350);
    return () => clearTimeout(timer);
  }, [highlightId, activeTab, shipmentDetail]);

  const handleSelectShipment = (id: string) => {
    setSelectedShipmentId(id);
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      next.set("id", id);
      next.delete("highlight");
      next.delete("action");
      return next;
    });
    setHighlightId("");
    setActionSuccessMessage(null);
  };

  const handleTabChange = (newTab: TabKey) => {
    setActiveTab(newTab);
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      next.set("tab", newTab);
      return next;
    });
  };

  const handleExecuteAction = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeActionModal || !shipmentDetail) return;

    try {
      setActionSubmitting(true);
      setError(null);

      if (activeActionModal.type === "RESOLVE_EXCEPTION") {
        const note =
          activeActionModal.inputs["resolutionNote"] ||
          "Resolved in-situ via Command Center";
        const res = await authFetch(
          `/api/scm/v1/operational/exceptions/${activeActionModal.targetId}/resolve`,
          {
            method: "POST",
            body: JSON.stringify({ resolutionNote: note }),
          },
        );
        if (!res.ok) throw new Error("Failed to resolve exception");
        setActionSuccessMessage(
          "Exception resolved successfully. Downstream blockers unblocked.",
        );
      } else {
        const execRes = await authFetch(
          `/api/scm/v1/operational/cockpit/${activeActionModal.targetId}/execute`,
          {
            method: "POST",
            body: JSON.stringify({
              inputValues: activeActionModal.inputs,
              ...activeActionModal.inputs,
            }),
          },
        );
        if (!execRes.ok) {
          const errData = await execRes.json().catch(() => null);
          throw new Error(
            errData?.message || "Failed to execute domain command",
          );
        }
        setActionSuccessMessage(
          `Task '${activeActionModal.title}' completed successfully. Downstream gates unblocked.`,
        );
      }

      setActiveActionModal(null);
      await Promise.all([
        fetchShipmentDetail(shipmentDetail.shipmentId),
        fetchShipmentDocuments(shipmentDetail.shipmentId),
        fetchMletrRecord(shipmentDetail.shipmentId),
      ]);
      if (activeTab === "journey")
        await fetchTimeline(shipmentDetail.shipmentId);
      if (activeTab === "audit")
        await fetchAuditTrail(shipmentDetail.shipmentId);
      if (activeTab === "compliance_green" || activeTab === "overview")
        await fetchGreenCompliance(shipmentDetail.shipmentId);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Error executing action");
    } finally {
      setActionSubmitting(false);
    }
  };

  const handleRaiseException = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!shipmentDetail || !newExceptionTitle) return;

    try {
      setRaiseSubmitting(true);
      setError(null);
      const res = await authFetch(`/api/scm/v1/operational/exceptions`, {
        method: "POST",
        body: JSON.stringify({
          shipmentId: shipmentDetail.shipmentId,
          category: newExceptionCategory,
          severity: newExceptionSeverity,
          title: newExceptionTitle,
          description: newExceptionDesc,
          isBlocking: newExceptionBlocking,
        }),
      });

      if (!res.ok) throw new Error("Failed to raise exception");
      setShowRaiseExceptionModal(false);
      setNewExceptionTitle("");
      setNewExceptionDesc("");
      setActionSuccessMessage(
        "Operational exception logged and propagated to outbox & Cockpit.",
      );
      await fetchShipmentDetail(shipmentDetail.shipmentId);
    } catch (err: unknown) {
      setError(
        err instanceof Error ? err.message : "Failed to raise exception",
      );
    } finally {
      setRaiseSubmitting(false);
    }
  };

  const handleDownloadHBL = async () => {
    if (!shipmentDetail) return;
    try {
      setDownloadingHBL(true);
      const res = await authFetch(
        `/api/scm/v1/operational/shipments/${shipmentDetail.shipmentId}/bol`,
      );
      if (res.ok) {
        const blob = await res.blob();
        triggerBlobDownload(
          blob,
          `HBL-${shipmentDetail.shipmentReference || shipmentDetail.shipmentId}.pdf`,
        );
        setActionSuccessMessage(
          "House Bill of Lading (PDF) descargado exitosamente.",
        );
      } else {
        await generateClientFallbackHBL(shipmentDetail);
        setActionSuccessMessage(
          "House Bill of Lading generado en cliente (Modo Contingencia).",
        );
      }
    } catch (err) {
      console.warn(
        "Backend PDF fetch failed, falling back to client jsPDF:",
        err,
      );
      await generateClientFallbackHBL(shipmentDetail);
      setActionSuccessMessage(
        "House Bill of Lading generado en cliente (Modo Contingencia).",
      );
    } finally {
      setDownloadingHBL(false);
    }
  };

  return {
    navigate,
    urlHighlight,
    selectedShipmentId,
    activeTab,
    shipmentsList,
    shipmentDetail,
    timelineEvents,
    auditEvents,
    loading,
    detailLoading,
    timelineLoading,
    auditLoading,
    greenCompliance,
    greenLoading,
    downloadingDoc,
    shipmentDocuments,
    mletrRecord,
    offsetPercentage,
    setOffsetPercentage,
    searchFilter,
    setSearchFilter,
    error,
    setError,
    activeActionModal,
    setActiveActionModal,
    actionSubmitting,
    actionSuccessMessage,
    setActionSuccessMessage,
    showDrayageDrawer,
    setShowDrayageDrawer,
    showRaiseExceptionModal,
    setShowRaiseExceptionModal,
    newExceptionCategory,
    setNewExceptionCategory,
    newExceptionSeverity,
    setNewExceptionSeverity,
    newExceptionTitle,
    setNewExceptionTitle,
    newExceptionDesc,
    setNewExceptionDesc,
    newExceptionBlocking,
    setNewExceptionBlocking,
    raiseSubmitting,
    downloadingHBL,
    fetchShipmentsList,
    fetchShipmentDetail,
    fetchTimeline,
    fetchAuditTrail,
    fetchGreenCompliance,
    handleDownloadDoc,
    handleSelectShipment,
    handleTabChange,
    handleExecuteAction,
    handleRaiseException,
    handleDownloadHBL,
  };
}
