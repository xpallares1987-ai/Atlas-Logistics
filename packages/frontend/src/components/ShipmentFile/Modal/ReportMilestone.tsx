/**
 * @file ReportMilestone.tsx
 * @description Modal for reporting an estimate or actual on a counterparty milestone. Sends only estimatedAt / actualAt (never plannedAt or correctionReason).
 * @module @atlas/frontend/components/ShipmentFile/Modal/ReportMilestone
 * @see docs/adr/0091-role-aware-door-to-door-shipment-file.md
 */

import { useState } from "react";
import type { FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { useUiFeedbackStore } from "../../../store/useUiFeedbackStore";
import { usePatchMilestone } from "../hooks/index";
import { fromDatetimeLocal } from "../lib/index";
import type { FileMilestone, PatchMilestoneInput } from "../types/index";

export interface ReportMilestoneProps {
  fileId: string;
  milestone: FileMilestone;
  onClose: () => void;
}

export function ReportMilestone({
  fileId,
  milestone,
  onClose,
}: ReportMilestoneProps) {
  const { t } = useTranslation();
  const pushToast = useUiFeedbackStore((s) => s.pushToast);
  const patch = usePatchMilestone(fileId);
  const [estimated, setEstimated] = useState("");
  const [actual, setActual] = useState("");

  const estimatedIso = fromDatetimeLocal(estimated);
  const actualIso = fromDatetimeLocal(actual);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const body: PatchMilestoneInput = { milestoneId: milestone.id };
    if (estimatedIso) body.estimatedAt = estimatedIso;
    if (actualIso) body.actualAt = actualIso;
    patch.mutate(body, {
      onSuccess: () => {
        pushToast(t("shipmentFile.saved"), "success");
        onClose();
      },
      onError: (err) =>
        pushToast(err.message || t("shipmentFile.error"), "error"),
    });
  };

  const input =
    "w-full rounded border border-slate-700 bg-slate-950 px-2 py-1.5 text-sm text-slate-100";
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
      <form
        role="dialog"
        aria-modal="true"
        aria-labelledby="report-milestone-title"
        onSubmit={submit}
        className="w-full max-w-md space-y-4 rounded-2xl border border-slate-700 bg-slate-900 p-6"
      >
        <h2
          id="report-milestone-title"
          className="text-lg font-bold text-white"
        >
          {t("shipmentFile.reportMilestone")} · {milestone.code}
        </h2>
        <p className="text-xs text-slate-400">{t("shipmentFile.reportHelp")}</p>
        <div className="space-y-1">
          <label htmlFor="report-estimated" className="text-xs text-slate-300">
            {t("shipmentFile.estimated")}
          </label>
          <input
            id="report-estimated"
            type="datetime-local"
            className={input}
            value={estimated}
            onChange={(e) => setEstimated(e.target.value)}
          />
        </div>
        <div className="space-y-1">
          <label htmlFor="report-actual" className="text-xs text-slate-300">
            {t("shipmentFile.actual")}
          </label>
          <input
            id="report-actual"
            type="datetime-local"
            className={input}
            value={actual}
            onChange={(e) => setActual(e.target.value)}
          />
        </div>
        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-slate-700 px-3 py-1.5 text-xs font-bold text-slate-300 hover:bg-slate-800"
          >
            {t("shipmentFile.close")}
          </button>
          <button
            type="submit"
            disabled={(!estimatedIso && !actualIso) || patch.isPending}
            className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-indigo-500 disabled:opacity-40"
          >
            {t("shipmentFile.save")}
          </button>
        </div>
      </form>
    </div>
  );
}
