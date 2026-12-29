/**
 * @file ForceCapacity.tsx
 * @description Dialog over a refused change that would load the consolidation above 100%: shows the figures and repeats the change once a reason is given.
 * @module @atlas/frontend/components/Consolidation/Modal/ForceCapacity
 * @see docs/adr/0092-file-legs-documents-consolidations.md
 */

import { useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { useDialogFocus } from "../../ShipmentFile/hooks/useDialogFocus";
import type { ForcePrompt } from "../hooks/useCosting";

export interface ForceCapacityProps {
  prompt: ForcePrompt;
  onClose: () => void;
}

export function ForceCapacity({ prompt, onClose }: ForceCapacityProps) {
  const { t } = useTranslation();
  const [reason, setReason] = useState("");
  const { panelRef, initialRef } = useDialogFocus<HTMLFormElement>({
    onClose,
  });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    // The dialog is rendered beside forms; keep their submit out of this one.
    event.stopPropagation();
    if (!reason.trim()) return;
    onClose();
    prompt.retry({ forceCapacity: true, capacityReason: reason.trim() });
  };

  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/70 p-4">
      <form
        ref={panelRef}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="cons-force-title"
        aria-describedby="cons-force-figures"
        onSubmit={submit}
        className="w-full max-w-md space-y-4 rounded-2xl border border-rose-700 bg-slate-900 p-6"
      >
        <h2 id="cons-force-title" className="text-lg font-bold text-white">
          {t("consolidations.capacity.forceTitle")}
        </h2>
        <p id="cons-force-figures" className="text-sm text-slate-200">
          {t("consolidations.capacity.forceFigures", {
            weight: prompt.figures.weightPercent,
            volume: prompt.figures.volumePercent,
          })}
        </p>
        <div className="space-y-1">
          <label htmlFor="cons-force-reason" className="text-xs text-slate-300">
            {t("consolidations.capacity.reason")}
          </label>
          <textarea
            id="cons-force-reason"
            ref={(node) => {
              initialRef.current = node;
            }}
            required
            maxLength={500}
            rows={3}
            className="w-full rounded border border-slate-700 bg-slate-950 px-2 py-1.5 text-sm text-slate-100"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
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
            disabled={!reason.trim()}
            className="rounded-lg bg-rose-700 px-3 py-1.5 text-xs font-bold text-white hover:bg-rose-600 disabled:opacity-40"
          >
            {t("consolidations.capacity.force")}
          </button>
        </div>
      </form>
    </div>
  );
}
