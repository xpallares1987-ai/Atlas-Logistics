import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { authFetch } from "../lib/api";
import {
  AlertCircle,
  CheckCircle2,
  ChevronRight,
  ExternalLink,
  Lock,
  PlusCircle,
  RefreshCw,
  Search,
  ShieldAlert,
  UserCheck,
  Zap,
} from "lucide-react";
import {
  ResolveExceptionModal,
  RaiseExceptionModal,
  MitigationPlansPanel,
} from "../components/ExceptionCenter";

export interface OperationalExceptionRecord {
  exceptionId: string;
  shipmentId: string;
  category:
    "CARRIER" | "DOCUMENTATION" | "CUSTOMS" | "EQUIPMENT" | "OPERATIONAL";
  severity: "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";
  title: string;
  description: string;
  isBlocking: boolean;
  status: "OPEN" | "IN_PROGRESS" | "RESOLVED" | "IGNORED";
  assignedTo?: string | null;
  assignedToUserId?: string | null;
  assignedTeam?: string | null;
  raisedAt?: string;
  createdAt?: string;
  resolvedAt?: string | null;
  resolutionNote?: string | null;
  resolutionNotes?: string | null;
}

type ExceptionFilterTab = "OPEN" | "BLOCKING" | "ASSIGNED" | "RESOLVED";

export default function ExceptionCenterModule() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const [mutationError, setMutationError] = useState<string | null>(null);

  // Filter states
  const [activeTab, setActiveTab] = useState<ExceptionFilterTab>("OPEN");
  const [searchQuery, setSearchQuery] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("ALL");
  const [severityFilter, setSeverityFilter] = useState("ALL");

  // In-situ resolve modal
  const [resolvingException, setResolvingException] =
    useState<OperationalExceptionRecord | null>(null);
  const [resolutionNote, setResolutionNote] = useState("");
  const [resolvingSubmitting, setResolvingSubmitting] = useState(false);
  const [actionSuccessMessage, setActionSuccessMessage] = useState<
    string | null
  >(null);

  // Raise exception modal
  const [showRaiseModal, setShowRaiseModal] = useState(false);
  const [newShipmentId, setNewShipmentId] = useState("");
  const [newCategory, setNewCategory] = useState("CARRIER");
  const [newSeverity, setNewSeverity] = useState("HIGH");
  const [newTitle, setNewTitle] = useState("");
  const [newDescription, setNewDescription] = useState("");
  const [newIsBlocking, setNewIsBlocking] = useState(true);
  const [raisingSubmitting, setRaisingSubmitting] = useState(false);

  // Live SSE-reactive TanStack Query fetch (invalidated via sse-query-invalidation.ts)
  const {
    data: exceptions = [],
    isLoading: loading,
    error: queryError,
    refetch: fetchExceptions,
  } = useQuery<OperationalExceptionRecord[]>({
    queryKey: ["exceptions"],
    queryFn: async () => {
      const res = await authFetch("/api/scm/v1/operational/exceptions");
      if (!res.ok)
        throw new Error(`HTTP error ${res.status}: Failed to fetch exceptions`);
      const data = await res.json();
      return Array.isArray(data) ? data : (data?.items ?? []);
    },
  });

  const error =
    mutationError ??
    (queryError instanceof Error
      ? queryError.message
      : queryError
        ? "Error loading operational exceptions"
        : null);

  // Submit in-situ resolution
  const handleResolveSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resolvingException) return;

    try {
      setResolvingSubmitting(true);
      setMutationError(null);
      const res = await authFetch(
        `/api/scm/v1/operational/exceptions/${resolvingException.exceptionId}/resolve`,
        {
          method: "POST",
          body: JSON.stringify({
            resolutionNote:
              resolutionNote.trim() ||
              "Resolved via Exception Center Portfolio",
          }),
        },
      );

      if (!res.ok) throw new Error("Failed to resolve exception");
      setActionSuccessMessage(
        `Exception '${resolvingException.title}' resolved. Invariants restored & outbox event propagated.`,
      );
      setResolvingException(null);
      setResolutionNote("");
      await queryClient.invalidateQueries({ queryKey: ["exceptions"] });
    } catch (err: unknown) {
      setMutationError(
        err instanceof Error ? err.message : "Error resolving exception",
      );
    } finally {
      setResolvingSubmitting(false);
    }
  };

  // Submit new exception
  const handleRaiseSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newShipmentId || !newTitle) return;

    try {
      setRaisingSubmitting(true);
      setMutationError(null);
      const res = await authFetch("/api/scm/v1/operational/exceptions", {
        method: "POST",
        body: JSON.stringify({
          shipmentId: newShipmentId.trim(),
          category: newCategory,
          severity: newSeverity,
          title: newTitle.trim(),
          description: newDescription.trim(),
          isBlocking: newIsBlocking,
        }),
      });

      if (!res.ok) throw new Error("Failed to raise operational exception");
      setActionSuccessMessage(
        `Exception logged against shipment ${newShipmentId}.`,
      );
      setShowRaiseModal(false);
      setNewShipmentId("");
      setNewTitle("");
      setNewDescription("");
      await queryClient.invalidateQueries({ queryKey: ["exceptions"] });
    } catch (err: unknown) {
      setMutationError(
        err instanceof Error ? err.message : "Error raising exception",
      );
    } finally {
      setRaisingSubmitting(false);
    }
  };

  // Tab filtering
  const openCount = exceptions.filter(
    (e) => e.status === "OPEN" || e.status === "IN_PROGRESS",
  ).length;
  const blockingCount = exceptions.filter(
    (e) => e.isBlocking && (e.status === "OPEN" || e.status === "IN_PROGRESS"),
  ).length;
  const assignedCount = exceptions.filter(
    (e) =>
      (e.status === "OPEN" || e.status === "IN_PROGRESS") &&
      Boolean(e.assignedTo || e.assignedToUserId || e.assignedTeam),
  ).length;
  const resolvedCount = exceptions.filter(
    (e) => e.status === "RESOLVED",
  ).length;

  const tabFiltered = exceptions.filter((e) => {
    switch (activeTab) {
      case "OPEN":
        return e.status === "OPEN" || e.status === "IN_PROGRESS";
      case "BLOCKING":
        return (
          e.isBlocking && (e.status === "OPEN" || e.status === "IN_PROGRESS")
        );
      case "ASSIGNED":
        return (
          (e.status === "OPEN" || e.status === "IN_PROGRESS") &&
          Boolean(e.assignedTo || e.assignedToUserId || e.assignedTeam)
        );
      case "RESOLVED":
        return e.status === "RESOLVED";
      default:
        return true;
    }
  });

  // Query & category & severity filtering
  const filteredExceptions = tabFiltered.filter((e) => {
    if (categoryFilter !== "ALL" && e.category !== categoryFilter) return false;
    if (severityFilter !== "ALL" && e.severity !== severityFilter) return false;
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      const match =
        e.title.toLowerCase().includes(q) ||
        e.description?.toLowerCase().includes(q) ||
        e.shipmentId.toLowerCase().includes(q) ||
        e.assignedTo?.toLowerCase().includes(q);
      if (!match) return false;
    }
    return true;
  });

  return (
    <div className="flex flex-col h-full min-h-screen bg-slate-950 text-slate-100">
      {/* Top Header */}
      <header className="px-6 py-4 border-b border-slate-800 bg-slate-900/60 flex items-center justify-between backdrop-blur">
        <div className="flex items-center gap-3">
          <div className="p-2 rounded-xl bg-rose-600/20 text-rose-400 border border-rose-500/30">
            <ShieldAlert className="w-6 h-6" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-xl font-bold tracking-tight text-white">
                Exception Center
              </h1>
              <span className="text-[10px] px-2 py-0.5 font-bold uppercase rounded bg-rose-500/20 text-rose-300 border border-rose-500/30">
                Portfolio View
              </span>
            </div>
            <p className="text-xs text-slate-400">
              Cross-shipment operational risk mitigation, blocking impediment
              tracking & in-situ resolution
            </p>
          </div>
        </div>

        <div className="flex items-center gap-3">
          <button
            onClick={() => setShowRaiseModal(true)}
            className="px-3.5 py-1.5 text-xs font-semibold rounded-lg bg-rose-600 hover:bg-rose-500 text-white flex items-center gap-1.5 shadow-md shadow-rose-600/30 transition"
          >
            <PlusCircle className="w-3.5 h-3.5" />
            Raise Exception
          </button>

          <button
            onClick={() => void fetchExceptions()}
            disabled={loading}
            className="px-3 py-1.5 text-xs font-medium rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 flex items-center gap-1.5 transition disabled:opacity-50"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`}
            />
            Refresh
          </button>
        </div>
      </header>

      {/* Main Container */}
      <div className="p-6 space-y-6 max-w-7xl w-full mx-auto flex-1 overflow-y-auto">
        {actionSuccessMessage && (
          <div className="p-4 rounded-xl bg-emerald-500/10 border border-emerald-500/30 flex items-center justify-between text-xs text-emerald-300">
            <div className="flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
              <span>{actionSuccessMessage}</span>
            </div>
            <button
              onClick={() => setActionSuccessMessage(null)}
              className="text-emerald-400 hover:text-emerald-200 font-bold ml-4"
            >
              ✕
            </button>
          </div>
        )}

        {error && (
          <div className="p-4 rounded-xl bg-rose-500/10 border border-rose-500/30 flex items-center justify-between text-xs text-rose-300">
            <div className="flex items-center gap-2">
              <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
              <span>{error}</span>
            </div>
            <button
              onClick={() => setMutationError(null)}
              className="text-rose-400 hover:text-rose-200 font-bold ml-4"
            >
              ✕
            </button>
          </div>
        )}

        {/* Role-Gated Proposed Mitigation Plans (ADR 0082 §5) */}
        <MitigationPlansPanel
          onPlanMutated={(message) => {
            setActionSuccessMessage(message);
            void queryClient.invalidateQueries({ queryKey: ["exceptions"] });
          }}
        />

        {/* 4 Perspectives Filter Tabs */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          {[
            {
              key: "OPEN",
              label: "Open Exceptions",
              count: openCount,
              icon: AlertCircle,
              color: "text-amber-400",
            },
            {
              key: "BLOCKING",
              label: "Blocking Imperatives",
              count: blockingCount,
              icon: Lock,
              color: "text-rose-400",
            },
            {
              key: "ASSIGNED",
              label: "Assigned Portfolio",
              count: assignedCount,
              icon: UserCheck,
              color: "text-indigo-400",
            },
            {
              key: "RESOLVED",
              label: "Resolved Archive",
              count: resolvedCount,
              icon: CheckCircle2,
              color: "text-emerald-400",
            },
          ].map((tab) => {
            const Icon = tab.icon;
            const isActive = activeTab === tab.key;
            return (
              <button
                key={tab.key}
                onClick={() => setActiveTab(tab.key as ExceptionFilterTab)}
                className={`p-4 rounded-2xl border text-left transition flex items-center justify-between ${
                  isActive
                    ? "bg-slate-900 border-indigo-500/60 shadow-lg shadow-indigo-500/5 ring-1 ring-indigo-500/30"
                    : "bg-slate-900/40 border-slate-800 hover:bg-slate-900/80"
                }`}
              >
                <div className="space-y-1">
                  <div className="flex items-center gap-2 text-xs font-semibold text-slate-400">
                    <Icon className={`w-3.5 h-3.5 ${tab.color}`} />
                    <span>{tab.label}</span>
                  </div>
                  <div className="text-2xl font-black text-white">
                    {tab.count}
                  </div>
                </div>
                <ChevronRight
                  className={`w-5 h-5 ${isActive ? "text-indigo-400" : "text-slate-600"}`}
                />
              </button>
            );
          })}
        </div>

        {/* Filters Toolbar */}
        <div className="p-4 rounded-2xl bg-slate-900 border border-slate-800 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3 flex-1 min-w-[280px]">
            <div className="relative flex-1">
              <Search className="w-4 h-4 absolute left-3 top-2.5 text-slate-500" />
              <input
                id="exception-center-search"
                name="exceptionSearch"
                aria-label="Search exceptions"
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search by title, description, shipment ID, owner..."
                className="w-full pl-9 pr-3 py-1.5 text-xs rounded-xl bg-slate-800 border border-slate-700 text-slate-200 placeholder-slate-500 focus:outline-none focus:border-indigo-500"
              />
            </div>
          </div>

          <div className="flex items-center gap-3 flex-wrap">
            {/* Category Filter */}
            <div className="flex items-center gap-1.5 text-xs">
              <label
                htmlFor="filter-exception-category"
                className="text-slate-400"
              >
                Category:
              </label>
              <select
                id="filter-exception-category"
                name="filterCategory"
                aria-label="Filter by Category"
                value={categoryFilter}
                onChange={(e) => setCategoryFilter(e.target.value)}
                className="p-1.5 text-xs rounded-lg bg-slate-800 border border-slate-700 text-slate-200 focus:outline-none focus:border-indigo-500"
              >
                <option value="ALL">All Categories</option>
                <option value="CARRIER">Carrier</option>
                <option value="DOCUMENTATION">Documentation</option>
                <option value="CUSTOMS">Customs</option>
                <option value="EQUIPMENT">Equipment</option>
                <option value="OPERATIONAL">Operational</option>
              </select>
            </div>

            {/* Severity Filter */}
            <div className="flex items-center gap-1.5 text-xs">
              <label
                htmlFor="filter-exception-severity"
                className="text-slate-400"
              >
                Severity:
              </label>
              <select
                id="filter-exception-severity"
                name="filterSeverity"
                aria-label="Filter by Severity"
                value={severityFilter}
                onChange={(e) => setSeverityFilter(e.target.value)}
                className="p-1.5 text-xs rounded-lg bg-slate-800 border border-slate-700 text-slate-200 focus:outline-none focus:border-indigo-500"
              >
                <option value="ALL">All Severities</option>
                <option value="CRITICAL">Critical</option>
                <option value="HIGH">High</option>
                <option value="MEDIUM">Medium</option>
                <option value="LOW">Low</option>
              </select>
            </div>
          </div>
        </div>

        {/* Exceptions Feed / Table */}
        <div className="space-y-3">
          {loading ? (
            <div className="p-16 text-center text-xs text-slate-400">
              Loading portfolio exceptions...
            </div>
          ) : filteredExceptions.length === 0 ? (
            <div className="p-16 text-center text-xs text-slate-400 bg-slate-900/30 rounded-2xl border border-slate-800">
              No operational exceptions found matching the current filters.
            </div>
          ) : (
            filteredExceptions.map((ex) => {
              const isResolved = ex.status === "RESOLVED";
              return (
                <div
                  key={ex.exceptionId}
                  className={`p-5 rounded-2xl border transition flex flex-col md:flex-row md:items-center justify-between gap-5 ${
                    isResolved
                      ? "bg-slate-900/30 border-slate-800/80 opacity-70"
                      : ex.severity === "CRITICAL"
                        ? "bg-rose-500/5 border-rose-500/30 shadow-sm"
                        : "bg-slate-900 border-slate-800 hover:border-slate-700"
                  }`}
                >
                  <div className="space-y-2 flex-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-bold text-sm text-slate-100">
                        {ex.title}
                      </span>

                      {/* Severity badge */}
                      <span
                        className={`text-[10px] px-2 py-0.5 rounded font-bold uppercase ${
                          ex.severity === "CRITICAL"
                            ? "bg-rose-500/20 text-rose-300 border border-rose-500/30"
                            : ex.severity === "HIGH"
                              ? "bg-amber-500/20 text-amber-300 border border-amber-500/30"
                              : "bg-slate-800 text-slate-300 border border-slate-700"
                        }`}
                      >
                        {ex.severity}
                      </span>

                      {/* Blocking tag */}
                      {ex.isBlocking && (
                        <span className="text-[10px] px-2 py-0.5 rounded font-bold uppercase bg-red-950 text-red-400 border border-red-700 flex items-center gap-1">
                          <Lock className="w-2.5 h-2.5" />
                          BLOCKING
                        </span>
                      )}

                      <span className="text-[10px] px-2 py-0.5 rounded bg-slate-800 text-slate-400 font-mono">
                        {ex.category}
                      </span>

                      <span className="text-[10px] px-2 py-0.5 rounded bg-slate-800/80 text-slate-300 font-mono">
                        ID: {ex.exceptionId.slice(0, 10)}
                      </span>
                    </div>

                    <p className="text-xs text-slate-300 max-w-3xl leading-relaxed">
                      {ex.description}
                    </p>

                    <div className="flex items-center gap-4 text-xs text-slate-400 flex-wrap">
                      <button
                        onClick={() =>
                          navigate(`/shipment-360?id=${ex.shipmentId}`)
                        }
                        className="text-indigo-400 hover:text-indigo-300 font-mono font-semibold flex items-center gap-1 underline underline-offset-2"
                      >
                        Shipment: {ex.shipmentId}
                        <ExternalLink className="w-3 h-3" />
                      </button>

                      <span>•</span>
                      <span>
                        Raised:{" "}
                        {ex.raisedAt || ex.createdAt
                          ? new Date(
                              ex.raisedAt || ex.createdAt!,
                            ).toLocaleString()
                          : "Recently"}
                      </span>

                      {(ex.assignedTo ||
                        ex.assignedToUserId ||
                        ex.assignedTeam) && (
                        <>
                          <span>•</span>
                          <span className="text-slate-300">
                            Owner:{" "}
                            {ex.assignedTo ||
                              ex.assignedToUserId ||
                              ex.assignedTeam}
                          </span>
                        </>
                      )}

                      {isResolved &&
                        (ex.resolutionNote || ex.resolutionNotes) && (
                          <>
                            <span>•</span>
                            <span className="text-emerald-400 font-medium">
                              Resolution:{" "}
                              {ex.resolutionNote || ex.resolutionNotes}
                            </span>
                          </>
                        )}
                    </div>
                  </div>

                  {/* Actions column */}
                  <div className="flex items-center gap-3 shrink-0 justify-end">
                    {isResolved ? (
                      <span className="text-xs text-emerald-400 font-semibold flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-500/10 border border-emerald-500/20">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        Resolved
                      </span>
                    ) : (
                      <button
                        onClick={() => {
                          setResolvingException(ex);
                          setResolutionNote("");
                        }}
                        className="px-4 py-2 text-xs font-bold rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white flex items-center gap-1.5 shadow-md shadow-indigo-600/30 transition"
                      >
                        <Zap className="w-3.5 h-3.5" />
                        Resolve In-Situ
                      </button>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>

      {/* In-Situ Resolution Modal */}
      {resolvingException && (
        <ResolveExceptionModal
          exception={resolvingException}
          resolutionNote={resolutionNote}
          onResolutionNoteChange={setResolutionNote}
          submitting={resolvingSubmitting}
          onClose={() => setResolvingException(null)}
          onSubmit={handleResolveSubmit}
        />
      )}

      {/* Raise Exception Modal */}
      {showRaiseModal && (
        <RaiseExceptionModal
          shipmentId={newShipmentId}
          onShipmentIdChange={setNewShipmentId}
          category={newCategory}
          onCategoryChange={setNewCategory}
          severity={newSeverity}
          onSeverityChange={setNewSeverity}
          title={newTitle}
          onTitleChange={setNewTitle}
          description={newDescription}
          onDescriptionChange={setNewDescription}
          isBlocking={newIsBlocking}
          onIsBlockingChange={setNewIsBlocking}
          submitting={raisingSubmitting}
          onClose={() => setShowRaiseModal(false)}
          onSubmit={handleRaiseSubmit}
        />
      )}
    </div>
  );
}
