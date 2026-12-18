/**
 * @file ShipmentWorkspace360Module.tsx
 * @description Central mission control and CQRS authoritative workspace for operational shipments.
 * Coordinates multi-perspective tab telemetry, URL deep-linking, real-time status signals,
 * in-situ action dispatches, and outbox event audit verification against live Fastify endpoints.
 * @module @atlas/frontend/pages
 * @see {@link docs/adr/0020-frontend-modular-decomposition-and-file-size-guardrails.md}
 */

import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Plane,
  RefreshCw,
  Ship,
  Truck,
} from "lucide-react";
import {
  ShipmentDrayageDrawer,
  type DrayageShipment,
} from "../components/drayage";
import type {
  TabKey,
  OperationalShipment360View,
  OperationalExceptionRecord,
} from "../types/shipment-workspace360.types";
import { useShipmentWorkspace360 } from "../hooks/useShipmentWorkspace360";
import {
  ShipmentOverviewTab,
  ShipmentAttentionTab,
  ShipmentJourneyTab,
  ShipmentTasksTab,
  ShipmentExceptionsTab,
  ShipmentCargoRouteTab,
  ShipmentAuditTab,
  ShipmentGreenComplianceTab,
  WorkspaceSidebar,
  ShipmentHeroBanner,
  WorkspaceHeader,
  ShipmentNavigationTabs,
  ExecuteActionModal,
  RaiseExceptionModal,
} from "../components/Shipment/index";
import {
  CarrierTelemetryPanel,
  JobPnlClosurePanel,
  LifecycleStepper,
} from "../components/Lifecycle";
import { OpenFileLink } from "../components/ShipmentFile/index";

export default function ShipmentWorkspace360Module() {
  const {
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
  } = useShipmentWorkspace360();

  const getHealthBadge = (health?: { status: string; score: number }) => {
    if (!health) return null;
    switch (health.status) {
      case "ON_TRACK":
        return (
          <span className="inline-flex items-center gap-1.5 px-3 py-1 text-xs font-semibold rounded-full bg-emerald-500/10 text-emerald-400 border border-emerald-500/30">
            <CheckCircle2 className="w-3.5 h-3.5" />
            Healthy ({health.score}/100)
          </span>
        );
      case "AT_RISK":
        return (
          <span className="inline-flex items-center gap-1.5 px-3 py-1 text-xs font-semibold rounded-full bg-amber-500/10 text-amber-400 border border-amber-500/30">
            <AlertTriangle className="w-3.5 h-3.5" />
            At Risk ({health.score}/100)
          </span>
        );
      case "CRITICAL":
      default:
        return (
          <span className="inline-flex items-center gap-1.5 px-3 py-1 text-xs font-semibold rounded-full bg-rose-500/10 text-rose-400 border border-rose-500/30 animate-pulse">
            <AlertCircle className="w-3.5 h-3.5" />
            Critical ({health.score}/100)
          </span>
        );
    }
  };

  const getServiceIcon = (serviceType: string) => {
    if (serviceType.includes("AIR"))
      return <Plane className="w-3.5 h-3.5 text-sky-400 shrink-0" />;
    if (serviceType.includes("ROAD"))
      return <Truck className="w-3.5 h-3.5 text-emerald-400 shrink-0" />;
    return <Ship className="w-3.5 h-3.5 text-indigo-400 shrink-0" />;
  };

  return (
    <div className="flex flex-col h-full min-h-screen bg-slate-950 text-slate-100">
      {/* Top Header / Bar */}
      <WorkspaceHeader
        selectedShipmentId={selectedShipmentId}
        shipmentsList={shipmentsList}
        onSelectShipment={handleSelectShipment}
        shipmentDetail={shipmentDetail}
        healthBadge={
          shipmentDetail ? getHealthBadge(shipmentDetail.health) : null
        }
        onDownloadHBL={handleDownloadHBL}
        downloadingHBL={downloadingHBL}
        onOpenDrayage={() => setShowDrayageDrawer(true)}
        onOpenRaiseException={() => setShowRaiseExceptionModal(true)}
        onRefresh={() => {
          if (selectedShipmentId) fetchShipmentDetail(selectedShipmentId);
          fetchShipmentsList();
        }}
        refreshDisabled={loading || detailLoading}
        refreshSpinning={detailLoading}
      />

      {/* Main Body with Sidebar + Content */}
      <div className="flex flex-1 overflow-hidden">
        {/* Left Drawer / Shipment List */}
        <WorkspaceSidebar
          shipmentsList={shipmentsList}
          selectedShipmentId={selectedShipmentId}
          onSelectShipment={handleSelectShipment}
          loading={loading}
          searchFilter={searchFilter}
          onSearchFilterChange={setSearchFilter}
          getServiceIcon={getServiceIcon}
        />

        {/* Right Active Shipment Workspace */}
        <main className="flex-1 overflow-y-auto flex flex-col bg-slate-950">
          {actionSuccessMessage && (
            <div className="m-6 mb-0 p-4 rounded-xl bg-emerald-500/10 border border-emerald-500/30 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-emerald-300 shadow-md">
              <div className="flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                <span>{actionSuccessMessage}</span>
              </div>
              <div className="flex items-center gap-2 self-end sm:self-auto">
                <button
                  onClick={() => navigate("/cockpit")}
                  className="px-3 py-1.5 text-xs font-bold rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white flex items-center gap-1.5 shadow-sm transition"
                >
                  <ArrowLeft className="w-3.5 h-3.5" /> Volver al Cockpit
                </button>
                <button
                  onClick={() => setActionSuccessMessage(null)}
                  className="text-emerald-400 hover:text-emerald-200 font-bold px-2 py-1"
                  title="Dismiss notification"
                >
                  ✕
                </button>
              </div>
            </div>
          )}

          {error && (
            <div className="m-6 mb-0 p-4 rounded-xl bg-rose-500/10 border border-rose-500/30 flex items-center justify-between text-xs text-rose-300">
              <div className="flex items-center gap-2">
                <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
                <span>{error}</span>
              </div>
              <button
                onClick={() => setError(null)}
                className="text-rose-400 hover:text-rose-200 font-bold ml-4"
              >
                ✕
              </button>
            </div>
          )}

          {detailLoading && !shipmentDetail ? (
            <div className="p-16 flex flex-col items-center justify-center gap-3 text-slate-500">
              <RefreshCw className="w-6 h-6 animate-spin text-indigo-500" />
              <p className="text-sm">Synthesizing 360 projection...</p>
            </div>
          ) : !shipmentDetail ? (
            <div className="p-16 text-center text-slate-500 text-sm">
              Select a shipment from the left drawer to inspect the full 360
              Command Center.
            </div>
          ) : (
            <div className="p-6 space-y-6">
              {/* Header Hero Banner */}
              <ShipmentHeroBanner
                shipmentDetail={shipmentDetail}
                healthBadge={getHealthBadge(shipmentDetail.health)}
              />

              {/* Link to the role-aware shipment file (ADR 0091); hidden when none exists */}
              <OpenFileLink shipmentId={selectedShipmentId} />

              {/* Unified End-to-End Lifecycle Chain (ADR 0082) */}
              <LifecycleStepper
                shipmentId={selectedShipmentId}
                onPodRecorded={() => {
                  if (selectedShipmentId) {
                    void fetchShipmentDetail(selectedShipmentId);
                    void fetchShipmentsList();
                  }
                }}
              />

              {/* Unified Accrual-vs-Actual Job P&L & Financial Closure (ADR 0083) */}
              <JobPnlClosurePanel shipmentId={selectedShipmentId} />

              {/* Unified Carrier Telemetry, ETA-Slip & D&D Clock Feed (ADR 0084) */}
              <CarrierTelemetryPanel shipmentId={selectedShipmentId} />

              {/* Navigation Tabs (7 Perspectives) */}
              <ShipmentNavigationTabs
                activeTab={activeTab}
                onTabChange={(tab: TabKey) => handleTabChange(tab)}
                shipmentDetail={shipmentDetail}
                timelineCount={timelineEvents.length}
                auditCount={auditEvents.length}
                greenCompliance={greenCompliance}
              />

              {/* Perspective 1: Overview */}
              {activeTab === "overview" && (
                <ShipmentOverviewTab
                  shipmentDetail={shipmentDetail}
                  greenCompliance={greenCompliance}
                  handleTabChange={handleTabChange}
                  setActiveActionModal={setActiveActionModal}
                />
              )}

              {/* Perspective 2: Attention & Signals */}
              {activeTab === "attention" && (
                <ShipmentAttentionTab
                  shipmentDetail={shipmentDetail}
                  highlightId={urlHighlight}
                />
              )}

              {/* Perspective 3: Journey & Chronological Operational Timeline */}
              {activeTab === "journey" && (
                <ShipmentJourneyTab
                  shipmentDetail={shipmentDetail}
                  timelineEvents={timelineEvents}
                  timelineLoading={timelineLoading}
                  onRefreshTimeline={fetchTimeline}
                />
              )}

              {/* Perspective 8: Compliance & Green */}
              {activeTab === "compliance_green" && (
                <ShipmentGreenComplianceTab
                  shipmentDetail={shipmentDetail}
                  greenCompliance={greenCompliance}
                  greenLoading={greenLoading}
                  fetchGreenCompliance={fetchGreenCompliance}
                  shipmentDocuments={shipmentDocuments}
                  mletrRecord={mletrRecord}
                  handleDownloadDoc={handleDownloadDoc}
                  downloadingDoc={downloadingDoc}
                  offsetPercentage={offsetPercentage}
                  setOffsetPercentage={setOffsetPercentage}
                  setActionSuccessMessage={setActionSuccessMessage}
                />
              )}

              {/* Perspective 4: Tasks (DAG Operational Pipeline) */}
              {activeTab === "tasks" && (
                <ShipmentTasksTab
                  shipmentDetail={shipmentDetail}
                  highlightId={urlHighlight}
                  onOpenTaskAction={(
                    task: OperationalShipment360View["tasks"][number],
                  ) => {
                    setActiveActionModal({
                      type: "COMPLETE_TASK",
                      targetId: task.taskId,
                      title: task.title,
                      description: `Complete domain task ${task.taskType} and unlock successors in the DAG.`,
                      inputs: {},
                      primaryAction: task.primaryAction,
                    });
                  }}
                />
              )}

              {/* Perspective 5: Exceptions Portfolio */}
              {activeTab === "exceptions" && (
                <ShipmentExceptionsTab
                  shipmentDetail={shipmentDetail}
                  highlightId={urlHighlight}
                  onOpenRaiseExceptionModal={() =>
                    setShowRaiseExceptionModal(true)
                  }
                  onOpenResolveExceptionModal={(
                    ex: OperationalExceptionRecord,
                  ) => {
                    setActiveActionModal({
                      type: "RESOLVE_EXCEPTION",
                      targetId: ex.exceptionId,
                      title: `Resolve: ${ex.title}`,
                      description:
                        "Provide resolution justification to restore shipment health and unblock execution.",
                      inputs: { resolutionNote: "" },
                    });
                  }}
                />
              )}

              {/* Perspective 6: Cargo & Route */}
              {activeTab === "cargo_route" && (
                <ShipmentCargoRouteTab shipmentDetail={shipmentDetail} />
              )}

              {/* Perspective 7: Outbox Audit */}
              {activeTab === "audit" && (
                <ShipmentAuditTab
                  shipmentDetail={shipmentDetail}
                  auditEvents={auditEvents}
                  auditLoading={auditLoading}
                  onRefreshAudit={fetchAuditTrail}
                />
              )}
            </div>
          )}
        </main>
      </div>

      {/* Contextual Slide-Over Action Drawer (Explain -> Decide -> Act -> Confirm) */}
      {activeActionModal && (
        <ExecuteActionModal
          modalState={activeActionModal}
          onClose={() => setActiveActionModal(null)}
          onSubmit={handleExecuteAction}
          submitting={actionSubmitting}
          onChangeInputs={(inputs: Record<string, string>) =>
            setActiveActionModal((prev) => (prev ? { ...prev, inputs } : null))
          }
        />
      )}

      {/* Raise Exception Modal */}
      <RaiseExceptionModal
        isOpen={showRaiseExceptionModal}
        onClose={() => setShowRaiseExceptionModal(false)}
        onSubmit={handleRaiseException}
        submitting={raiseSubmitting}
        category={newExceptionCategory}
        setCategory={setNewExceptionCategory}
        severity={newExceptionSeverity}
        setSeverity={setNewExceptionSeverity}
        title={newExceptionTitle}
        setTitle={setNewExceptionTitle}
        description={newExceptionDesc}
        setDescription={setNewExceptionDesc}
        isBlocking={newExceptionBlocking}
        setIsBlocking={setNewExceptionBlocking}
      />

      {showDrayageDrawer && (
        <ShipmentDrayageDrawer
          isOpen={showDrayageDrawer}
          onClose={() => setShowDrayageDrawer(false)}
          shipment={shipmentDetail as unknown as DrayageShipment}
          onOrderCreated={() => {
            if (selectedShipmentId) {
              fetchShipmentDetail(selectedShipmentId);
            }
          }}
        />
      )}
    </div>
  );
}
