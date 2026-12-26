/**
 * @file Milestones.tsx
 * @description Milestones panel of the consolidation workspace: the shared-leg DEPARTED / ARRIVED / TRANSHIPPED milestones, a form to record one, and the list of members the last write skipped.
 * @module @atlas/frontend/components/Consolidation/Panel/Milestones
 * @see docs/adr/0092-file-legs-documents-consolidations.md
 */

import { AlertTriangle } from "lucide-react";
import { useState } from "react";
import type { FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { useUiFeedbackStore } from "../../../store/useUiFeedbackStore";
import { fromDatetimeLocal } from "../../ShipmentFile/lib/index";
import { useRecordConsolidationMilestone } from "../hooks/useConsolidations";
import { consolidationErrorKey } from "../lib/consolidations";
import {
  CONSOLIDATION_MILESTONE_CODES,
  type ConsolidationMilestone,
  type ConsolidationMilestoneCode,
  type PropagationResult,
} from "../types/index";

export interface MilestonesProps {
  consolidationId: string;
  milestones: ConsolidationMilestone[];
  canEdit: boolean;
}

const field =
  "rounded border border-slate-700 bg-slate-950 px-2 py-1.5 text-sm text-slate-100";
const date = (v: string | null) => (v ? new Date(v).toLocaleString() : "—");

export function Milestones({
  consolidationId,
  milestones,
  canEdit,
}: MilestonesProps) {
  const { t } = useTranslation();
  const pushToast = useUiFeedbackStore((s) => s.pushToast);
  const record = useRecordConsolidationMilestone(consolidationId);
  const [code, setCode] = useState<ConsolidationMilestoneCode>("DEPARTED");
  const [planned, setPlanned] = useState("");
  const [actual, setActual] = useState("");
  const [skipped, setSkipped] = useState<PropagationResult["skipped"]>([]);

  const plannedIso = fromDatetimeLocal(planned);
  const actualIso = fromDatetimeLocal(actual);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    record.mutate(
      { code, plannedAt: plannedIso, actualAt: actualIso },
      {
        onSuccess: (result) => {
          setSkipped(result.skipped);
          setPlanned("");
          setActual("");
          pushToast(
            t("consolidations.milestoneRecorded", {
              count: result.applied.length,
            }),
            "success",
          );
        },
        onError: (err) =>
          pushToast(t(consolidationErrorKey(err.message)), "error"),
      },
    );
  };

  return (
    <section
      aria-labelledby="cons-milestones-title"
      className="space-y-3 rounded-2xl border border-slate-800 bg-slate-900 p-4"
    >
      <h2 id="cons-milestones-title" className="text-sm font-bold text-white">
        {t("consolidations.milestones")}
      </h2>
      {milestones.length === 0 ? (
        <p className="text-xs text-slate-400">
          {t("consolidations.noMilestones")}
        </p>
      ) : (
        <table className="w-full text-left text-xs">
          <thead className="text-[10px] uppercase tracking-widest text-slate-400">
            <tr>
              <th scope="col" className="px-3 py-1">
                {t("shipmentFile.milestone")}
              </th>
              <th scope="col" className="px-3 py-1">
                {t("shipmentFile.planned")}
              </th>
              <th scope="col" className="px-3 py-1">
                {t("shipmentFile.actual")}
              </th>
            </tr>
          </thead>
          <tbody>
            {milestones.map((m) => (
              <tr
                key={m.id}
                className="border-t border-slate-800 text-slate-200"
              >
                <th scope="row" className="px-3 py-1.5 font-semibold">
                  {t(`consolidations.milestoneCode.${m.code}`)}
                </th>
                <td className="px-3 py-1.5">{date(m.plannedAt)}</td>
                <td className="px-3 py-1.5">{date(m.actualAt)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {skipped.length > 0 && (
        <ul
          aria-label={t("consolidations.skippedTitle")}
          className="space-y-1 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-200"
        >
          {skipped.map((s) => (
            <li key={s.fileId} className="flex items-center gap-2">
              <AlertTriangle aria-hidden="true" className="h-4 w-4" />
              {t(`consolidations.skipReason.${s.reason}`, {
                file: s.fileNumber,
              })}
            </li>
          ))}
        </ul>
      )}
      {canEdit && (
        <form onSubmit={submit} className="flex flex-wrap items-end gap-2">
          <div className="flex flex-col gap-1">
            <label htmlFor="cons-ms-code" className="text-xs text-slate-300">
              {t("shipmentFile.milestone")}
            </label>
            <select
              id="cons-ms-code"
              className={field}
              value={code}
              onChange={(e) =>
                setCode(e.target.value as ConsolidationMilestoneCode)
              }
            >
              {CONSOLIDATION_MILESTONE_CODES.map((c) => (
                <option key={c} value={c}>
                  {t(`consolidations.milestoneCode.${c}`)}
                </option>
              ))}
            </select>
          </div>
          <div className="flex flex-col gap-1">
            <label htmlFor="cons-ms-planned" className="text-xs text-slate-300">
              {t("shipmentFile.planned")}
            </label>
            <input
              id="cons-ms-planned"
              type="datetime-local"
              className={field}
              value={planned}
              onChange={(e) => setPlanned(e.target.value)}
            />
          </div>
          <div className="flex flex-col gap-1">
            <label htmlFor="cons-ms-actual" className="text-xs text-slate-300">
              {t("shipmentFile.actual")}
            </label>
            <input
              id="cons-ms-actual"
              type="datetime-local"
              className={field}
              value={actual}
              onChange={(e) => setActual(e.target.value)}
            />
          </div>
          <button
            type="submit"
            disabled={(!plannedIso && !actualIso) || record.isPending}
            className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-indigo-500 disabled:opacity-40"
          >
            {t("consolidations.recordMilestone")}
          </button>
        </form>
      )}
    </section>
  );
}
