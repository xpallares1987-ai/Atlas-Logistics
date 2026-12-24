/**
 * @file LegDrafts.tsx
 * @description The one-time leg proposal built from the file's links, shown as draft rows the user can edit in the leg drawer, remove, and save together, or discard.
 * @module @atlas/frontend/components/ShipmentFile/Panel/LegDrafts
 * @see docs/adr/0092-file-legs-documents-consolidations.md
 */

import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useUiFeedbackStore } from "../../../store/useUiFeedbackStore";
import { LegDrawer } from "../Drawer/Leg";
import { useBulkAddLegs, useLegProposal } from "../hooks/index";
import {
  bulkInputFromDraft,
  draftFromProposal,
  draftIsIncomplete,
  legErrorKey,
  type LegDraft,
} from "../lib/index";
import type { TransportSegmentCode } from "../types/index";

export interface LegDraftsProps {
  fileId: string;
  segments: readonly TransportSegmentCode[];
  onClose: () => void;
}

export function LegDrafts({ fileId, segments, onClose }: LegDraftsProps) {
  const { t } = useTranslation();
  const pushToast = useUiFeedbackStore((s) => s.pushToast);
  const { data, isLoading, error } = useLegProposal(fileId, true);
  const bulk = useBulkAddLegs(fileId);
  const [edited, setEdited] = useState<LegDraft[] | null>(null);
  const [editing, setEditing] = useState<number | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const drafts = edited ?? data?.legs.map(draftFromProposal) ?? null;

  const replace = (index: number, draft: LegDraft | null) => {
    if (!drafts) return;
    setEdited(
      draft === null
        ? drafts.filter((_, i) => i !== index)
        : drafts.map((d, i) => (i === index ? draft : d)),
    );
  };

  const saveAll = () => {
    if (!drafts || drafts.length === 0) return;
    setSaveError(null);
    bulk.mutate(drafts.map(bulkInputFromDraft), {
      onSuccess: () => {
        pushToast(t("shipmentFile.legs.proposalSaved"), "success");
        onClose();
      },
      onError: (err) => setSaveError(t(legErrorKey(err.message))),
    });
  };

  const loadError = error ? t(legErrorKey(error.message)) : null;
  const btn =
    "rounded-lg border border-slate-700 px-3 py-1 text-xs font-bold text-slate-200 hover:bg-slate-800 disabled:opacity-50";

  return (
    <div className="space-y-3 rounded-xl border border-indigo-500/40 bg-indigo-500/5 p-3">
      <h3 className="text-xs font-bold uppercase tracking-widest text-indigo-200">
        {t("shipmentFile.legs.proposalTitle")}
      </h3>
      {isLoading && (
        <p role="status" className="text-xs text-slate-300">
          {t("shipmentFile.legs.loadingProposal")}
        </p>
      )}
      {(loadError || saveError) && (
        <p role="alert" className="text-xs text-red-300">
          {saveError ?? loadError}
        </p>
      )}
      {drafts && drafts.length === 0 && (
        <p className="text-xs text-slate-300">
          {t("shipmentFile.legs.noProposal")}
        </p>
      )}
      {drafts && drafts.length > 0 && (
        <ol className="space-y-2">
          {drafts.map((d, i) => (
            <li
              key={`${d.proposedFromLinkId ?? "draft"}-${i}`}
              className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-dashed border-slate-600 p-2 text-xs"
            >
              <span className="space-y-0.5">
                <span className="block font-semibold text-slate-100">
                  {t(`shipmentFile.segment.${d.segmentCode}`)} ·{" "}
                  {t(`shipmentFile.legs.mode.${d.mode}`)}
                  {d.transportRef ? ` · ${d.transportRef}` : ""}
                </span>
                {draftIsIncomplete(d) && (
                  <span className="block text-amber-300">
                    {t("shipmentFile.legs.incomplete")}
                  </span>
                )}
              </span>
              <span className="flex gap-1">
                <button
                  type="button"
                  className={btn}
                  onClick={() => setEditing(i)}
                  aria-label={t("shipmentFile.legs.editDraftLabel", {
                    index: i + 1,
                  })}
                >
                  {t("shipmentFile.legs.editDraft")}
                </button>
                <button
                  type="button"
                  className={btn}
                  onClick={() => replace(i, null)}
                  aria-label={t("shipmentFile.legs.removeDraftLabel", {
                    index: i + 1,
                  })}
                >
                  {t("shipmentFile.legs.removeDraft")}
                </button>
              </span>
            </li>
          ))}
        </ol>
      )}
      <div className="flex justify-end gap-2">
        <button type="button" className={btn} onClick={onClose}>
          {t("shipmentFile.legs.discard")}
        </button>
        <button
          type="button"
          onClick={saveAll}
          disabled={!drafts || drafts.length === 0 || bulk.isPending}
          className="rounded-lg bg-indigo-600 px-3 py-1 text-xs font-bold text-white hover:bg-indigo-500 disabled:opacity-50"
        >
          {t("shipmentFile.legs.saveAll")}
        </button>
      </div>
      {editing !== null && drafts?.[editing] && (
        <LegDrawer
          fileId={fileId}
          initial={drafts[editing]}
          segments={segments}
          onDraftSave={(draft) => replace(editing, draft)}
          onClose={() => setEditing(null)}
        />
      )}
    </div>
  );
}
