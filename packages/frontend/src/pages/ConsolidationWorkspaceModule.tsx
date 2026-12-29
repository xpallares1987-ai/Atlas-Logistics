/**
 * @file ConsolidationWorkspaceModule.tsx
 * @description Workspace of one consolidation: status actions, the shared leg, the master document, the member files, capacity, costs and the shared-leg milestones that propagate to them.
 * @module @atlas/frontend/pages
 * @see docs/adr/0092-file-legs-documents-consolidations.md
 */

import { useTranslation } from "react-i18next";
import { Link, useParams } from "react-router-dom";
import {
  Capacity,
  Costs,
  MasterDocument,
  Members,
  Milestones,
  SharedLeg,
  consolidationErrorKey,
  nextStatuses,
  useConsolidation,
  useSetConsolidationStatus,
} from "../components/Consolidation/index";
import type { ConsolidationStatus } from "../components/Consolidation/index";
import { useUiFeedbackStore } from "../store/useUiFeedbackStore";

export default function ConsolidationWorkspaceModule() {
  const { t } = useTranslation();
  const { id = "" } = useParams<{ id: string }>();
  const { data, isLoading, error } = useConsolidation(id);
  const setStatus = useSetConsolidationStatus(id);
  const pushToast = useUiFeedbackStore((s) => s.pushToast);
  const openConfirm = useUiFeedbackStore((s) => s.openConfirm);

  if (isLoading) {
    return (
      <div className="min-h-screen bg-slate-950 p-6 text-sm text-slate-400">
        {t("consolidations.loading")}
      </div>
    );
  }
  if (error || !data) {
    return (
      <div className="min-h-screen space-y-3 bg-slate-950 p-6">
        <p role="alert" className="text-sm text-rose-300">
          {t("consolidations.notFound")}
        </p>
        <Link
          to="/consolidations"
          className="text-xs text-indigo-300 underline"
        >
          ← {t("consolidations.title")}
        </Link>
      </div>
    );
  }

  const { consolidation: c } = data;

  const move = async (to: ConsolidationStatus) => {
    const accepted = await openConfirm({
      title: t(`consolidations.action.${to}`),
      message: t("consolidations.confirmStatus", {
        status: t(`consolidations.statuses.${to}`),
      }),
      tone: to === "CANCELLED" ? "danger" : "primary",
    });
    if (!accepted) return;
    setStatus.mutate(to, {
      onError: (err) =>
        pushToast(t(consolidationErrorKey(err.message)), "error"),
    });
  };

  return (
    <div className="min-h-screen space-y-4 bg-slate-950 p-6 text-slate-100">
      <Link to="/consolidations" className="text-xs text-indigo-300 underline">
        ← {t("consolidations.title")}
      </Link>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="font-mono text-2xl font-black text-white">
            {c.consolidationNumber}
          </h1>
          <p className="text-xs text-slate-400">
            {t(`consolidations.types.${c.type}`)} ·{" "}
            {t(`shipmentFile.legs.mode.${c.mode}`)} ·{" "}
            {t(`consolidations.statuses.${c.status}`)}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {nextStatuses(c.status, data.members.length).map((to) => (
            <button
              key={to}
              type="button"
              disabled={setStatus.isPending}
              onClick={() => void move(to)}
              className="rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-bold text-slate-200 hover:bg-slate-700 disabled:opacity-50"
            >
              {t(`consolidations.action.${to}`)}
            </button>
          ))}
        </div>
      </div>
      <SharedLeg leg={data.sharedLeg} />
      <MasterDocument
        consolidationId={c.id}
        document={data.masterDocument}
        canEdit={data.canEdit}
      />
      <Members
        consolidationId={c.id}
        members={data.members}
        canChangeMembers={data.canChangeMembers}
        canEdit={data.canEdit}
      />
      <Capacity
        consolidationId={c.id}
        capacity={data.capacity}
        canEdit={data.canEdit}
      />
      <Costs
        consolidationId={c.id}
        lines={data.masterCosts}
        members={data.members}
        allocations={data.allocations}
        canEdit={data.canEdit}
      />
      <Milestones
        consolidationId={c.id}
        milestones={data.milestones}
        canEdit={data.canEdit}
      />
    </div>
  );
}
