/**
 * @file Members.tsx
 * @description Members panel of the consolidation workspace: the files that travel on the shared leg with their house document and cargo, and add / remove actions while the consolidation is open.
 * @module @atlas/frontend/components/Consolidation/Panel/Members
 * @see docs/adr/0092-file-legs-documents-consolidations.md
 */

import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { useUiFeedbackStore } from "../../../store/useUiFeedbackStore";
import { useLeaveConsolidation } from "../hooks/useConsolidations";
import { consolidationErrorKey } from "../lib/consolidations";
import { AddMember } from "../Modal/AddMember";
import type { ConsolidationMember } from "../types/index";

export interface MembersProps {
  consolidationId: string;
  members: ConsolidationMember[];
  canChangeMembers: boolean;
}

const num = (v: number | null) => (v === null ? "—" : v.toLocaleString());

export function Members({
  consolidationId,
  members,
  canChangeMembers,
}: MembersProps) {
  const { t } = useTranslation();
  const pushToast = useUiFeedbackStore((s) => s.pushToast);
  const openConfirm = useUiFeedbackStore((s) => s.openConfirm);
  const leave = useLeaveConsolidation(consolidationId);
  const [adding, setAdding] = useState(false);

  const remove = async (member: ConsolidationMember) => {
    const accepted = await openConfirm({
      title: t("consolidations.removeMember"),
      message: t("consolidations.confirmRemove", { file: member.fileNumber }),
      tone: "danger",
    });
    if (!accepted) return;
    leave.mutate(member.id, {
      onSuccess: () => pushToast(t("consolidations.memberRemoved"), "success"),
      onError: (err) =>
        pushToast(t(consolidationErrorKey(err.message)), "error"),
    });
  };

  const btn =
    "rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-bold text-slate-200 hover:bg-slate-700 disabled:opacity-50";

  return (
    <section
      aria-labelledby="cons-members-title"
      className="space-y-3 rounded-2xl border border-slate-800 bg-slate-900 p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="cons-members-title" className="text-sm font-bold text-white">
          {t("consolidations.members")} ({members.length})
        </h2>
        {canChangeMembers && (
          <button type="button" className={btn} onClick={() => setAdding(true)}>
            {t("consolidations.addMember")}
          </button>
        )}
      </div>
      {members.length === 0 ? (
        <p className="text-xs text-slate-400">
          {t("consolidations.noMembers")}
        </p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="text-[10px] uppercase tracking-widest text-slate-400">
              <tr>
                <th scope="col" className="px-3 py-1">
                  {t("consolidations.file")}
                </th>
                <th scope="col" className="px-3 py-1">
                  {t("consolidations.houseDocument")}
                </th>
                <th scope="col" className="px-3 py-1">
                  {t("consolidations.packages")}
                </th>
                <th scope="col" className="px-3 py-1">
                  {t("consolidations.grossWeightKg")}
                </th>
                <th scope="col" className="px-3 py-1">
                  {t("consolidations.volumeCbm")}
                </th>
                {canChangeMembers && (
                  <th scope="col" className="px-3 py-1">
                    <span className="sr-only">
                      {t("shipmentFile.legs.actions")}
                    </span>
                  </th>
                )}
              </tr>
            </thead>
            <tbody>
              {members.map((m) => (
                <tr
                  key={m.id}
                  className="border-t border-slate-800 text-slate-200"
                >
                  <th scope="row" className="px-3 py-1.5 font-semibold">
                    <Link
                      to={`/files/${encodeURIComponent(m.fileId)}`}
                      className="text-sky-300 hover:underline"
                    >
                      {m.fileNumber}
                    </Link>
                  </th>
                  <td className="px-3 py-1.5">
                    {m.houseDocumentNumber ?? "—"}
                  </td>
                  <td className="px-3 py-1.5">{num(m.packages)}</td>
                  <td className="px-3 py-1.5">{num(m.grossWeightKg)}</td>
                  <td className="px-3 py-1.5">{num(m.volumeCbm)}</td>
                  {canChangeMembers && (
                    <td className="px-3 py-1.5 text-right">
                      <button
                        type="button"
                        className={btn}
                        disabled={leave.isPending}
                        onClick={() => void remove(m)}
                        aria-label={t("consolidations.removeMemberLabel", {
                          file: m.fileNumber,
                        })}
                      >
                        {t("consolidations.removeMember")}
                      </button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {adding && (
        <AddMember
          consolidationId={consolidationId}
          onClose={() => setAdding(false)}
        />
      )}
    </section>
  );
}
