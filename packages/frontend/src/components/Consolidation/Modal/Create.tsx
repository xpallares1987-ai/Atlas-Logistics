/**
 * @file Create.tsx
 * @description Modal that opens a consolidation: its type, the leg mode the type allows, and the vehicle of the shared leg. On success it opens the new consolidation's workspace.
 * @module @atlas/frontend/components/Consolidation/Modal/Create
 * @see docs/adr/0092-file-legs-documents-consolidations.md
 */

import { useState } from "react";
import type { FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { useUiFeedbackStore } from "../../../store/useUiFeedbackStore";
import { LEG_MODES, type LegMode } from "../../ShipmentFile/types/index";
import { useCreateConsolidation } from "../hooks/useConsolidations";
import { consolidationErrorKey, typeTakesMode } from "../lib/consolidations";
import { CONSOLIDATION_TYPES, type ConsolidationType } from "../types/index";

export interface CreateProps {
  onClose: () => void;
}

const input =
  "w-full rounded border border-slate-700 bg-slate-950 px-2 py-1.5 text-sm text-slate-100";

export function Create({ onClose }: CreateProps) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const pushToast = useUiFeedbackStore((s) => s.pushToast);
  const create = useCreateConsolidation();
  const [type, setType] = useState<ConsolidationType>("LCL_CONSOLE");
  const [mode, setMode] = useState<LegMode>("SEA");
  const [means, setMeans] = useState("");
  const [ref, setRef] = useState("");

  const modes = LEG_MODES.filter((m) => typeTakesMode(type, m));

  const changeType = (next: ConsolidationType) => {
    setType(next);
    if (!typeTakesMode(next, mode)) {
      setMode(LEG_MODES.find((m) => typeTakesMode(next, m)) ?? "SEA");
    }
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    create.mutate(
      {
        type,
        mode,
        transportMeansName: means.trim() || null,
        transportRef: ref.trim() || null,
      },
      {
        onSuccess: (created) => {
          pushToast(t("consolidations.created"), "success");
          onClose();
          void navigate(`/consolidations/${encodeURIComponent(created.id)}`);
        },
        onError: (err) =>
          pushToast(t(consolidationErrorKey(err.message)), "error"),
      },
    );
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
      <form
        role="dialog"
        aria-modal="true"
        aria-labelledby="cons-create-title"
        onSubmit={submit}
        className="w-full max-w-md space-y-4 rounded-2xl border border-slate-700 bg-slate-900 p-6"
      >
        <h2 id="cons-create-title" className="text-lg font-bold text-white">
          {t("consolidations.new")}
        </h2>
        <div className="space-y-1">
          <label htmlFor="cons-create-type" className="text-xs text-slate-300">
            {t("consolidations.type")}
          </label>
          <select
            id="cons-create-type"
            className={input}
            value={type}
            onChange={(e) => changeType(e.target.value as ConsolidationType)}
          >
            {CONSOLIDATION_TYPES.map((c) => (
              <option key={c} value={c}>
                {t(`consolidations.types.${c}`)}
              </option>
            ))}
          </select>
        </div>
        <div className="space-y-1">
          <label htmlFor="cons-create-mode" className="text-xs text-slate-300">
            {t("shipmentFile.legs.field.mode")}
          </label>
          <select
            id="cons-create-mode"
            className={input}
            value={mode}
            onChange={(e) => setMode(e.target.value as LegMode)}
          >
            {modes.map((m) => (
              <option key={m} value={m}>
                {t(`shipmentFile.legs.mode.${m}`)}
              </option>
            ))}
          </select>
        </div>
        <div className="space-y-1">
          <label htmlFor="cons-create-means" className="text-xs text-slate-300">
            {t("shipmentFile.legs.field.transportMeansName")}
          </label>
          <input
            id="cons-create-means"
            className={input}
            maxLength={100}
            value={means}
            onChange={(e) => setMeans(e.target.value)}
          />
        </div>
        <div className="space-y-1">
          <label htmlFor="cons-create-ref" className="text-xs text-slate-300">
            {t("shipmentFile.legs.field.transportRef")}
          </label>
          <input
            id="cons-create-ref"
            className={input}
            maxLength={100}
            value={ref}
            onChange={(e) => setRef(e.target.value)}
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
            disabled={create.isPending}
            className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-indigo-500 disabled:opacity-40"
          >
            {t("consolidations.create")}
          </button>
        </div>
      </form>
    </div>
  );
}
