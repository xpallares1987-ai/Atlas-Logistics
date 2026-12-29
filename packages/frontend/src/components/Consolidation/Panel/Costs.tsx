/**
 * @file Costs.tsx
 * @description Costs card of the consolidation workspace: the master cost lines and, per line, each member file's basis value, ratio and share, with a total.
 * @module @atlas/frontend/components/Consolidation/Panel/Costs
 * @see docs/adr/0092-file-legs-documents-consolidations.md
 */

import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { useUiFeedbackStore } from "../../../store/useUiFeedbackStore";
import { useRemoveMasterCost } from "../hooks/useCosting";
import { allocationRows } from "../lib/capacity";
import { consolidationErrorKey } from "../lib/consolidations";
import { MasterCost as MasterCostModal } from "../Modal/MasterCost";
import type {
  Allocation,
  ConsolidationMember,
  MasterCost,
} from "../types/index";

export interface CostsProps {
  consolidationId: string;
  lines: MasterCost[];
  members: ConsolidationMember[];
  allocations: Allocation[];
  canEdit: boolean;
}

const btn =
  "rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-bold text-slate-200 hover:bg-slate-700 disabled:opacity-50";

const money = (amount: number, currency: string) =>
  `${amount.toFixed(2)} ${currency}`;

export function Costs({
  consolidationId,
  lines,
  members,
  allocations,
  canEdit,
}: CostsProps) {
  const { t } = useTranslation();
  const pushToast = useUiFeedbackStore((s) => s.pushToast);
  const openConfirm = useUiFeedbackStore((s) => s.openConfirm);
  const remove = useRemoveMasterCost(consolidationId);
  /** `"new"` to add a line, or the line being edited. */
  const [editing, setEditing] = useState<MasterCost | "new" | null>(null);
  const groups = allocationRows(lines, members, allocations);
  const pending = allocations.some((a) => a.status === "PENDING_NO_SHIPMENT");
  const incomplete = members.some((m) => m.cargoIncomplete);

  const askRemove = async (line: MasterCost) => {
    const accepted = await openConfirm({
      title: t("consolidations.costs.removeLine"),
      message: t("consolidations.costs.confirmRemove", {
        line: line.description,
      }),
      tone: "danger",
    });
    if (!accepted) return;
    remove.mutate(line.id, {
      onSuccess: () => pushToast(t("consolidations.costs.removed"), "success"),
      onError: (err) =>
        pushToast(t(consolidationErrorKey(err.message)), "error"),
    });
  };

  return (
    <section
      aria-labelledby="cons-costs-title"
      className="space-y-3 rounded-2xl border border-slate-800 bg-slate-900 p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="cons-costs-title" className="text-sm font-bold text-white">
          {t("consolidations.costs.title")}
        </h2>
        {canEdit && (
          <button
            type="button"
            className={btn}
            onClick={() => setEditing("new")}
          >
            {t("consolidations.costs.addLine")}
          </button>
        )}
      </div>
      {pending && (
        <p className="text-xs text-amber-300">
          {t("consolidations.costs.pendingWarning")}
        </p>
      )}
      {incomplete && (
        <p className="text-xs text-amber-300">
          {t("consolidations.costs.incompleteWarning")}
        </p>
      )}
      {groups.length === 0 && (
        <p className="text-xs text-slate-400">
          {t("consolidations.costs.noLines")}
        </p>
      )}
      {groups.map(({ line, rows, total }) => (
        <div key={line.id} data-testid="master-cost-line" className="space-y-1">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-slate-200">
              <span className="font-semibold">{line.description}</span> ·{" "}
              {t(`consolidations.costs.categories.${line.costCategory}`)}
              {line.vendorLabel ? ` · ${line.vendorLabel}` : ""} ·{" "}
              {money(line.amount, line.currency)} ·{" "}
              {t(`consolidations.costs.bases.${line.allocationBasis}`)}
            </p>
            {canEdit && (
              <div className="flex gap-2">
                <button
                  type="button"
                  className={btn}
                  onClick={() => setEditing(line)}
                >
                  {t("consolidations.costs.editLine")}
                </button>
                <button
                  type="button"
                  className={btn}
                  disabled={remove.isPending}
                  onClick={() => void askRemove(line)}
                >
                  {t("consolidations.costs.removeLine")}
                </button>
              </div>
            )}
          </div>
          {rows.length > 0 && (
            <div className="overflow-x-auto">
              <table
                aria-label={line.description}
                className="w-full text-left text-xs"
              >
                <thead className="text-[10px] uppercase tracking-widest text-slate-400">
                  <tr>
                    <th scope="col" className="px-3 py-1">
                      {t("consolidations.file")}
                    </th>
                    <th scope="col" className="px-3 py-1">
                      {t("consolidations.costs.basisValue")}
                    </th>
                    <th scope="col" className="px-3 py-1">
                      {t("consolidations.costs.ratio")}
                    </th>
                    <th scope="col" className="px-3 py-1 text-right">
                      {t("consolidations.costs.amount")}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => (
                    <tr
                      key={row.id}
                      className="border-t border-slate-800 text-slate-200"
                    >
                      <th scope="row" className="px-3 py-1.5 font-semibold">
                        <Link
                          to={`/files/${encodeURIComponent(row.fileId)}`}
                          className="text-sky-300 hover:underline"
                        >
                          {row.fileNumber}
                        </Link>
                        {row.pending && (
                          <span className="ml-2 font-normal text-amber-300">
                            {t("consolidations.costs.pending")}
                          </span>
                        )}
                        {row.cargoIncomplete && (
                          <span className="ml-2 font-normal text-amber-300">
                            {t("consolidations.cargoIncomplete")}
                          </span>
                        )}
                      </th>
                      <td className="px-3 py-1.5">
                        {row.basisValue.toLocaleString()}
                      </td>
                      <td className="px-3 py-1.5">
                        {(row.shareRatio * 100).toFixed(2)}%
                      </td>
                      <td className="px-3 py-1.5 text-right">
                        {money(row.amount, line.currency)}
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="border-t border-slate-700 font-bold text-white">
                    <th scope="row" colSpan={3} className="px-3 py-1.5">
                      {t("consolidations.costs.total")}
                    </th>
                    <td className="px-3 py-1.5 text-right">
                      {money(total, line.currency)}
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>
          )}
        </div>
      ))}
      {editing && (
        <MasterCostModal
          consolidationId={consolidationId}
          line={editing === "new" ? undefined : editing}
          onClose={() => setEditing(null)}
        />
      )}
    </section>
  );
}
