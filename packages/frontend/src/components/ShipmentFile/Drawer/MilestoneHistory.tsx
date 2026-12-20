/**
 * @file MilestoneHistory.tsx
 * @description Focus-trapped drawer listing a milestone's corrections and estimates, newest first: when, who, old → new, source and reason.
 * @module @atlas/frontend/components/ShipmentFile/Drawer/MilestoneHistory
 * @see docs/adr/0091-role-aware-door-to-door-shipment-file.md
 */

import { useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { useMilestoneHistory } from "../hooks/index";
import { historyActor, historyValue, mergeHistory } from "../lib/index";
import type { HistoryEntry } from "../lib/index";
import type { FileMilestone } from "../types/index";

const fmt = (iso: string): string => new Date(iso).toLocaleString();

const FOCUSABLE =
  "button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled])";

// ==== 1. ENTRY ====

function Entry({ entry }: { entry: HistoryEntry }) {
  const { t } = useTranslation();
  let who: string | null = null;
  let source: string;
  let change: string;
  let reason: string | null = null;
  if (entry.kind === "correction") {
    const actor = historyActor(entry.row);
    who =
      actor.kind === "user"
        ? actor.email
        : t(`shipmentFile.history.${actor.kind}`);
    change = `${t(`shipmentFile.history.field.${entry.row.field}`)}: ${historyValue(entry.row.previousAt, fmt)} → ${historyValue(entry.row.newAt, fmt)}`;
    source = entry.row.newSource;
    reason = entry.row.reason;
  } else {
    source = entry.row.source;
    change = `${t("shipmentFile.history.estimate")}: ${fmt(entry.row.estimatedAt)}`;
  }
  return (
    <li className="space-y-1 rounded-lg border border-slate-800 p-3 text-xs text-slate-200">
      <p className="font-semibold text-white">{fmt(entry.at)}</p>
      {who && (
        <p>
          <span className="text-slate-400">
            {t("shipmentFile.history.by")}:{" "}
          </span>
          {who}
        </p>
      )}
      <p>{change}</p>
      <p>
        <span className="text-slate-400">
          {t("shipmentFile.history.source")}:{" "}
        </span>
        {source}
      </p>
      {reason && (
        <p>
          <span className="text-slate-400">
            {t("shipmentFile.history.reason")}:{" "}
          </span>
          {reason}
        </p>
      )}
    </li>
  );
}

// ==== 2. DRAWER ====

export interface MilestoneHistoryDrawerProps {
  fileId: string;
  milestone: FileMilestone;
  onClose: () => void;
}

export function MilestoneHistoryDrawer({
  fileId,
  milestone,
  onClose,
}: MilestoneHistoryDrawerProps) {
  const { t } = useTranslation();
  const { data, isLoading, error } = useMilestoneHistory(fileId, milestone.id);
  const panelRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const titleId = `history-title-${milestone.id}`;

  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    closeRef.current?.focus();
    return () => opener?.focus();
  }, []);

  useEffect(() => {
    const panel = panelRef.current;
    if (!panel) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
        return;
      }
      if (e.key !== "Tab") return;
      const items = panel.querySelectorAll<HTMLElement>(FOCUSABLE);
      if (!items || items.length === 0) return;
      const first = items[0];
      const last = items[items.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };
    panel.addEventListener("keydown", onKeyDown);
    return () => panel.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  const entries = data ? mergeHistory(data) : [];
  const errorText = error
    ? t(`shipmentFile.history.errors.${error.message}`, {
        defaultValue: t("shipmentFile.history.error"),
      })
    : null;

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/60">
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="h-full w-full max-w-md space-y-3 overflow-y-auto border-l border-slate-800 bg-slate-900 p-4"
      >
        <div className="flex items-center justify-between gap-2">
          <h2 id={titleId} className="text-sm font-bold text-white">
            {t("shipmentFile.history.title", { code: milestone.code })}
          </h2>
          <button
            ref={closeRef}
            type="button"
            onClick={onClose}
            className="rounded-lg border border-slate-700 px-3 py-1 text-xs font-bold text-slate-200 hover:bg-slate-800"
          >
            {t("shipmentFile.history.close")}
          </button>
        </div>
        {isLoading && (
          <p role="status" className="text-xs text-slate-400">
            {t("shipmentFile.history.loading")}
          </p>
        )}
        {errorText && (
          <p role="alert" className="text-xs text-red-300">
            {errorText}
          </p>
        )}
        {data && entries.length === 0 && (
          <p className="text-xs text-slate-400">
            {t("shipmentFile.history.empty")}
          </p>
        )}
        {entries.length > 0 && (
          <ul className="space-y-2">
            {entries.map((entry) => (
              <Entry key={`${entry.kind}-${entry.row.id}`} entry={entry} />
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
