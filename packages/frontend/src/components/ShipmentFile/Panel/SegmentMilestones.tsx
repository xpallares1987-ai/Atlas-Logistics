/**
 * @file SegmentMilestones.tsx
 * @description Planned / estimated / actual milestone table for one segment. Owned segments get inline editing; counterparty segments get a "Report" action.
 * @module @atlas/frontend/components/ShipmentFile/Panel/SegmentMilestones
 * @see docs/adr/0091-role-aware-door-to-door-shipment-file.md
 */

import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useUiFeedbackStore } from "../../../store/useUiFeedbackStore";
import { usePatchMilestone } from "../hooks/index";
import {
  fromDatetimeLocal,
  isSegmentEditable,
  toDatetimeLocal,
} from "../lib/index";
import type {
  FileMilestone,
  FileSegment,
  PatchMilestoneInput,
} from "../types/index";

// ==== 1. EDITABLE ROW ====

interface EditableRowProps {
  fileId: string;
  milestone: FileMilestone;
}

function EditableRow({ fileId, milestone }: EditableRowProps) {
  const { t } = useTranslation();
  const pushToast = useUiFeedbackStore((s) => s.pushToast);
  const patch = usePatchMilestone(fileId);
  const [planned, setPlanned] = useState(toDatetimeLocal(milestone.plannedAt));
  const [estimated, setEstimated] = useState(
    toDatetimeLocal(milestone.estimatedAt),
  );
  const [actual, setActual] = useState(toDatetimeLocal(milestone.actualAt));
  const [reason, setReason] = useState("");

  const actualChanged = actual !== toDatetimeLocal(milestone.actualAt);
  const needsReason = actualChanged && milestone.actualAt !== null;
  const dirty =
    planned !== toDatetimeLocal(milestone.plannedAt) ||
    estimated !== toDatetimeLocal(milestone.estimatedAt) ||
    actualChanged;

  const save = () => {
    if (needsReason && reason.trim() === "") {
      pushToast(t("shipmentFile.correctionRequired"), "warning");
      return;
    }
    const body: PatchMilestoneInput = { milestoneId: milestone.id };
    if (planned !== toDatetimeLocal(milestone.plannedAt)) {
      body.plannedAt = fromDatetimeLocal(planned) ?? null;
    }
    if (estimated !== toDatetimeLocal(milestone.estimatedAt)) {
      body.estimatedAt = fromDatetimeLocal(estimated);
    }
    if (actualChanged) body.actualAt = fromDatetimeLocal(actual);
    if (needsReason) body.correctionReason = reason.trim();
    patch.mutate(body, {
      onSuccess: () => {
        setReason("");
        pushToast(t("shipmentFile.saved"), "success");
      },
      onError: (err) =>
        pushToast(err.message || t("shipmentFile.error"), "error"),
    });
  };

  const id = `ms-${milestone.id}`;
  const input =
    "w-full rounded border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-slate-100";
  return (
    <tr className="border-t border-slate-800 align-top">
      <th
        scope="row"
        className="px-3 py-2 text-left font-mono text-xs text-slate-200"
      >
        {milestone.code}
        {milestone.occurrence > 0 ? ` #${milestone.occurrence + 1}` : ""}
      </th>
      <td className="px-3 py-2">
        <label htmlFor={`${id}-planned`} className="sr-only">
          {t("shipmentFile.planned")}
        </label>
        <input
          id={`${id}-planned`}
          type="datetime-local"
          className={input}
          value={planned}
          onChange={(e) => setPlanned(e.target.value)}
        />
      </td>
      <td className="px-3 py-2">
        <label htmlFor={`${id}-estimated`} className="sr-only">
          {t("shipmentFile.estimated")}
        </label>
        <input
          id={`${id}-estimated`}
          type="datetime-local"
          className={input}
          value={estimated}
          onChange={(e) => setEstimated(e.target.value)}
        />
      </td>
      <td className="space-y-1 px-3 py-2">
        <label htmlFor={`${id}-actual`} className="sr-only">
          {t("shipmentFile.actual")}
        </label>
        <input
          id={`${id}-actual`}
          type="datetime-local"
          className={input}
          value={actual}
          onChange={(e) => setActual(e.target.value)}
        />
        {needsReason && (
          <>
            <label htmlFor={`${id}-reason`} className="sr-only">
              {t("shipmentFile.correctionReason")}
            </label>
            <input
              id={`${id}-reason`}
              type="text"
              className={input}
              placeholder={t("shipmentFile.correctionReason")}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </>
        )}
      </td>
      <td className="px-3 py-2 text-right">
        <button
          type="button"
          onClick={save}
          disabled={!dirty || patch.isPending}
          className="rounded-lg bg-indigo-600 px-3 py-1 text-xs font-bold text-white hover:bg-indigo-500 disabled:opacity-40"
        >
          {t("shipmentFile.save")}
        </button>
      </td>
    </tr>
  );
}

// ==== 2. READ-ONLY ROW ====

const fmt = (iso: string | null): string =>
  iso ? new Date(iso).toLocaleString() : "—";

interface ReadOnlyRowProps {
  milestone: FileMilestone;
  onReport?: (milestone: FileMilestone) => void;
}

function ReadOnlyRow({ milestone, onReport }: ReadOnlyRowProps) {
  const { t } = useTranslation();
  return (
    <tr className="border-t border-slate-800">
      <th
        scope="row"
        className="px-3 py-2 text-left font-mono text-xs text-slate-200"
      >
        {milestone.code}
        {milestone.occurrence > 0 ? ` #${milestone.occurrence + 1}` : ""}
      </th>
      <td className="px-3 py-2 text-xs text-slate-300">
        {fmt(milestone.plannedAt)}
      </td>
      <td className="px-3 py-2 text-xs text-slate-300">
        {fmt(milestone.estimatedAt)}
      </td>
      <td className="px-3 py-2 text-xs text-slate-300">
        {fmt(milestone.actualAt)}
      </td>
      <td className="px-3 py-2 text-right">
        {onReport && (
          <button
            type="button"
            onClick={() => onReport(milestone)}
            className="rounded-lg border border-sky-500/40 bg-sky-500/10 px-3 py-1 text-xs font-bold text-sky-300 hover:bg-sky-500/20"
          >
            {t("shipmentFile.reportMilestone")}
          </button>
        )}
      </td>
    </tr>
  );
}

// ==== 3. TABLE ====

export interface SegmentMilestonesProps {
  fileId: string;
  segment: FileSegment;
  milestones: readonly FileMilestone[];
  onReport: (milestone: FileMilestone) => void;
}

export function SegmentMilestones({
  fileId,
  segment,
  milestones,
  onReport,
}: SegmentMilestonesProps) {
  const { t } = useTranslation();
  const editable = isSegmentEditable(segment.ownership);
  const reportable = segment.ownership === "COUNTERPARTY";
  const label = t(`shipmentFile.segment.${segment.segmentCode}`);
  return (
    <section
      aria-label={label}
      className="rounded-2xl border border-slate-800 bg-slate-900 p-4"
    >
      <h2 className="mb-3 text-sm font-bold text-white">{label}</h2>
      {milestones.length === 0 ? (
        <p className="text-xs text-slate-500">
          {t("shipmentFile.noMilestones")}
        </p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left">
            <thead className="text-[10px] uppercase tracking-widest text-slate-500">
              <tr>
                <th scope="col" className="px-3 py-2">
                  {t("shipmentFile.milestone")}
                </th>
                <th scope="col" className="px-3 py-2">
                  {t("shipmentFile.planned")}
                </th>
                <th scope="col" className="px-3 py-2">
                  {t("shipmentFile.estimated")}
                </th>
                <th scope="col" className="px-3 py-2">
                  {t("shipmentFile.actual")}
                </th>
                <th scope="col" className="px-3 py-2" />
              </tr>
            </thead>
            <tbody>
              {milestones.map((m) =>
                editable ? (
                  <EditableRow key={m.id} fileId={fileId} milestone={m} />
                ) : (
                  <ReadOnlyRow
                    key={m.id}
                    milestone={m}
                    onReport={reportable ? onReport : undefined}
                  />
                ),
              )}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
