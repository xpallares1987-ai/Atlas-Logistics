/**
 * @file OutboxDlq.tsx
 * @description Lazy-loaded SystemPanel tab for Transactional Outbox telemetry, on-demand relay,
 * and Dead Letter Queue (DLQ) inspection & 1-click idempotent replay (ADR 0082).
 * @module @atlas/frontend/components/SystemPanel/Tab/OutboxDlq
 * @see {@link docs/adr/0082-unified-operational-cohesion-event-backbone.md}
 */

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Play,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
} from "lucide-react";
import { resolveApiUrl } from "../../../hooks/useApiQuery";
import type {
  OutboxDlqItem,
  OutboxDlqResponse,
  OutboxSummaryResponse,
} from "../../../types/system-panel.types";

interface OutboxDlqProps {
  isAdmin: boolean;
}

async function fetchOutboxSummary(): Promise<OutboxSummaryResponse> {
  const res = await fetch(resolveApiUrl("/api/admin/outbox/summary"), {
    credentials: "include",
  });
  if (!res.ok) {
    throw new Error(`Failed to load outbox summary (HTTP ${res.status})`);
  }
  return (await res.json()) as OutboxSummaryResponse;
}

async function fetchOutboxDlq(): Promise<OutboxDlqResponse> {
  const res = await fetch(resolveApiUrl("/api/admin/outbox/dlq?limit=50"), {
    credentials: "include",
  });
  if (!res.ok) {
    throw new Error(`Failed to load outbox DLQ (HTTP ${res.status})`);
  }
  return (await res.json()) as OutboxDlqResponse;
}

export default function OutboxDlq({ isAdmin }: OutboxDlqProps) {
  const queryClient = useQueryClient();
  const [expandedEventId, setExpandedEventId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{
    kind: "success" | "error";
    message: string;
  } | null>(null);

  const summaryQuery = useQuery({
    queryKey: ["outbox-summary"],
    queryFn: fetchOutboxSummary,
    enabled: isAdmin,
    refetchInterval: 15000,
  });

  const dlqQuery = useQuery({
    queryKey: ["outbox-dlq"],
    queryFn: fetchOutboxDlq,
    enabled: isAdmin,
    refetchInterval: 15000,
  });

  const relayMutation = useMutation({
    mutationFn: async () => {
      const res = await fetch(resolveApiUrl("/api/admin/outbox/relay"), {
        method: "POST",
        credentials: "include",
      });
      const body = (await res.json().catch(() => ({}))) as {
        error?: string;
        result?: {
          relayedEventsCount: number;
          consumerDeliveriesCount: number;
          failedEventsCount: number;
        };
      };
      if (!res.ok) {
        throw new Error(
          body.error || `Relay trigger failed (HTTP ${res.status})`,
        );
      }
      return body.result;
    },
    onSuccess: (result) => {
      setFeedback({
        kind: "success",
        message: `Relay pass completed: ${result?.relayedEventsCount ?? 0} relayed, ${result?.consumerDeliveriesCount ?? 0} deliveries, ${result?.failedEventsCount ?? 0} failed.`,
      });
      void queryClient.invalidateQueries({ queryKey: ["outbox-summary"] });
      void queryClient.invalidateQueries({ queryKey: ["outbox-dlq"] });
    },
    onError: (err) => {
      setFeedback({
        kind: "error",
        message:
          err instanceof Error ? err.message : "Failed to run relay pass",
      });
    },
  });

  const replayMutation = useMutation({
    mutationFn: async (eventId: string) => {
      const res = await fetch(
        resolveApiUrl(
          `/api/admin/outbox/${encodeURIComponent(eventId)}/replay`,
        ),
        {
          method: "POST",
          credentials: "include",
        },
      );
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        throw new Error(body.error || `Replay failed (HTTP ${res.status})`);
      }
      return eventId;
    },
    onSuccess: (eventId) => {
      setFeedback({
        kind: "success",
        message: `Replayed dead-letter event ${eventId} through idempotent consumers.`,
      });
      void queryClient.invalidateQueries({ queryKey: ["outbox-summary"] });
      void queryClient.invalidateQueries({ queryKey: ["outbox-dlq"] });
    },
    onError: (err) => {
      setFeedback({
        kind: "error",
        message:
          err instanceof Error ? err.message : "Failed to replay DLQ event",
      });
    },
  });

  if (!isAdmin) {
    return (
      <section
        aria-label="Outbox DLQ access notice"
        className="bg-slate-900 border border-slate-800 rounded-3xl p-8 text-center space-y-3"
      >
        <ShieldAlert className="mx-auto text-amber-400" size={32} />
        <h2 className="text-lg font-bold text-white">
          Administrator Role Required
        </h2>
        <p className="text-sm text-slate-300 max-w-lg mx-auto">
          Outbox telemetry and Dead Letter Queue replay are restricted to ADMIN
          sessions under ADR 0082.
        </p>
      </section>
    );
  }

  const summary = summaryQuery.data?.summary;
  const scheduler = summaryQuery.data?.scheduler;
  const items: OutboxDlqItem[] = dlqQuery.data?.items ?? [];

  return (
    <div className="space-y-6">
      {/* Header & Controls */}
      <div className="bg-slate-900 border border-slate-800 rounded-3xl p-6 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <Activity className="text-indigo-400" size={20} />
            <h2 className="text-lg font-bold text-white">
              Transactional Outbox &amp; Dead Letter Queue
            </h2>
          </div>
          <p className="text-xs text-slate-300">
            Unified SQLite WAL event backbone (ADR 0082). Scheduler:{" "}
            <span className="font-semibold text-white">
              {scheduler?.running ? "Active" : "Standby"}
            </span>{" "}
            · Subscribers:{" "}
            <span className="font-semibold text-white">
              {summary?.registeredSubscribersCount ?? 0}
            </span>
            {scheduler?.lastRunAt
              ? ` · Last relay: ${new Date(scheduler.lastRunAt).toLocaleTimeString()}`
              : ""}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              void summaryQuery.refetch();
              void dlqQuery.refetch();
            }}
            disabled={summaryQuery.isFetching || dlqQuery.isFetching}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-bold border border-slate-700 transition-colors disabled:opacity-50"
          >
            <RefreshCw
              size={14}
              className={
                summaryQuery.isFetching || dlqQuery.isFetching
                  ? "animate-spin"
                  : ""
              }
            />
            <span>Refresh</span>
          </button>

          <button
            type="button"
            onClick={() => relayMutation.mutate()}
            disabled={relayMutation.isPending}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-600 text-white text-xs font-bold transition-colors disabled:opacity-50"
          >
            <Play size={14} />
            <span>
              {relayMutation.isPending ? "Relaying..." : "Run Relay Pass"}
            </span>
          </button>
        </div>
      </div>

      {/* Feedback Banner */}
      {feedback && (
        <div
          role="status"
          className={`p-3.5 rounded-2xl border text-xs flex items-center justify-between gap-3 ${
            feedback.kind === "success"
              ? "bg-emerald-950/60 border-emerald-700/60 text-emerald-200"
              : "bg-rose-950/60 border-rose-700/60 text-rose-200"
          }`}
        >
          <div className="flex items-center gap-2">
            {feedback.kind === "success" ? (
              <CheckCircle2 size={16} className="shrink-0 text-emerald-400" />
            ) : (
              <AlertTriangle size={16} className="shrink-0 text-rose-400" />
            )}
            <span>{feedback.message}</span>
          </div>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="text-slate-300 hover:text-white underline text-xs"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4">
          <p className="text-xs font-semibold text-slate-400 uppercase tracking-wider">
            Pending
          </p>
          <p className="text-2xl font-black text-amber-300 mt-1">
            {summary?.pending ?? 0}
          </p>
        </div>
        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4">
          <p className="text-xs font-semibold text-slate-400 uppercase tracking-wider">
            Processing
          </p>
          <p className="text-2xl font-black text-sky-300 mt-1">
            {summary?.processing ?? 0}
          </p>
        </div>
        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4">
          <p className="text-xs font-semibold text-slate-400 uppercase tracking-wider">
            Processed
          </p>
          <p className="text-2xl font-black text-emerald-300 mt-1">
            {summary?.processed ?? 0}
          </p>
        </div>
        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4">
          <p className="text-xs font-semibold text-slate-400 uppercase tracking-wider">
            Dead Letter (Failed)
          </p>
          <p className="text-2xl font-black text-rose-400 mt-1">
            {summary?.failed ?? 0}
          </p>
        </div>
      </div>

      {/* DLQ List */}
      <section
        aria-label="Dead Letter Queue events"
        className="bg-slate-900 border border-slate-800 rounded-3xl p-6 space-y-4"
      >
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-bold text-white">
            Dead-Lettered Events ({items.length})
          </h3>
          <span className="text-xs text-slate-400">
            Replays enforce Consumer Inbox idempotency
          </span>
        </div>

        {dlqQuery.isLoading ? (
          <p className="text-xs text-slate-300">Loading dead-letter queue...</p>
        ) : dlqQuery.isError ? (
          <p className="text-xs text-rose-300">
            {dlqQuery.error instanceof Error
              ? dlqQuery.error.message
              : "Failed to load DLQ"}
          </p>
        ) : items.length === 0 ? (
          <div className="p-8 rounded-2xl bg-slate-950/60 border border-slate-800 text-center space-y-2">
            <CheckCircle2 className="mx-auto text-emerald-400" size={28} />
            <p className="text-sm font-semibold text-white">
              Dead Letter Queue is empty
            </p>
            <p className="text-xs text-slate-400">
              All transactional outbox events are relaying cleanly across active
              subscribers.
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            {items.map((item) => {
              const isExpanded = expandedEventId === item.eventId;
              return (
                <article
                  key={item.eventId}
                  className="rounded-2xl bg-slate-950/70 border border-slate-800 p-4 space-y-3"
                >
                  <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-xs font-mono font-bold text-rose-300 bg-rose-950/70 border border-rose-800/60 px-2 py-0.5 rounded-lg">
                          {item.eventType}
                        </span>
                        <span className="text-xs text-slate-300 font-mono">
                          {item.aggregateType}:{item.aggregateId}
                        </span>
                        <span className="text-xs text-slate-400">
                          Retries: {item.retryCount}
                        </span>
                      </div>
                      <p className="text-xs text-slate-300 break-words">
                        {item.lastError || "No error message recorded"}
                      </p>
                      <p className="text-[11px] text-slate-400 font-mono">
                        Event: {item.eventId} · Context: {item.producerContext}{" "}
                        · {new Date(item.occurredAt).toLocaleString()}
                      </p>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedEventId(isExpanded ? null : item.eventId)
                        }
                        aria-expanded={isExpanded}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold border border-slate-700"
                      >
                        {isExpanded ? (
                          <ChevronUp size={14} />
                        ) : (
                          <ChevronDown size={14} />
                        )}
                        <span>Payload</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => replayMutation.mutate(item.eventId)}
                        disabled={replayMutation.isPending}
                        className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold transition-colors disabled:opacity-50"
                      >
                        <RotateCcw size={14} />
                        <span>Replay</span>
                      </button>
                    </div>
                  </div>

                  {isExpanded && (
                    <pre
                      aria-label={`JSON payload for ${item.eventId}`}
                      className="p-3 rounded-xl bg-slate-900 border border-slate-800 text-[11px] text-slate-200 font-mono whitespace-pre-wrap break-words"
                    >
                      {JSON.stringify(item.payload, null, 2)}
                    </pre>
                  )}
                </article>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
