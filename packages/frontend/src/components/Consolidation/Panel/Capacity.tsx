/**
 * @file Capacity.tsx
 * @description Capacity card of the consolidation workspace: a weight and a volume bar (amber above 90%, red above 100%), the reason of a forced overload and the units table.
 * @module @atlas/frontend/components/Consolidation/Panel/Capacity
 * @see docs/adr/0092-file-legs-documents-consolidations.md
 */

import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { useUiFeedbackStore } from "../../../store/useUiFeedbackStore";
import { useForceCapacity, useRemoveUnit } from "../hooks/useCosting";
import { loadTone, stowagePath, type CapacityTone } from "../lib/capacity";
import { consolidationErrorKey } from "../lib/consolidations";
import { CapacityUnit } from "../Modal/CapacityUnit";
import { ForceCapacity } from "../Modal/ForceCapacity";
import type {
  Capacity as CapacityData,
  CapacityForce,
  CapacityUnit as Unit,
} from "../types/index";

export interface CapacityProps {
  consolidationId: string;
  capacity: CapacityData;
  canEdit: boolean;
}

const BAR: Record<CapacityTone, string> = {
  ok: "bg-emerald-500",
  warning: "bg-amber-400",
  blocked: "bg-rose-500",
};

const TEXT: Record<CapacityTone, string> = {
  ok: "text-emerald-300",
  warning: "text-amber-300",
  blocked: "text-rose-300",
};

function Meter({
  label,
  percent,
  tone,
}: {
  label: string;
  /** Rounded, for display only. */
  percent: number;
  tone: CapacityTone;
}) {
  return (
    <div className="space-y-1">
      <div className="flex justify-between text-xs">
        <span className="text-slate-300">{label}</span>
        <span className={`font-bold ${TEXT[tone]}`}>{percent}%</span>
      </div>
      <div
        role="meter"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={Math.max(100, percent)}
        aria-valuenow={percent}
        aria-valuetext={`${percent}%`}
        className="h-2 overflow-hidden rounded-full bg-slate-800"
      >
        <div
          className={`h-full ${BAR[tone]}`}
          style={{ width: `${Math.min(100, percent)}%` }}
        />
      </div>
    </div>
  );
}

const btn =
  "rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-bold text-slate-200 hover:bg-slate-700 disabled:opacity-50";

export function Capacity({
  consolidationId,
  capacity,
  canEdit,
}: CapacityProps) {
  const { t } = useTranslation();
  const pushToast = useUiFeedbackStore((s) => s.pushToast);
  const openConfirm = useUiFeedbackStore((s) => s.openConfirm);
  const remove = useRemoveUnit(consolidationId);
  const force = useForceCapacity();
  /** `"new"` to add a unit, or the unit being edited. */
  const [editing, setEditing] = useState<Unit | "new" | null>(null);
  const { units, utilisation, override } = capacity;

  const send = (unitId: string, fields: CapacityForce = {}) =>
    remove.mutate(
      { unitId, ...fields },
      {
        onSuccess: () =>
          pushToast(t("consolidations.capacity.removed"), "success"),
        onError: (err) => {
          if (force.intercept(err, (f) => send(unitId, f))) return;
          pushToast(t(consolidationErrorKey(err.message)), "error");
        },
      },
    );

  const askRemove = async (unit: Unit) => {
    const accepted = await openConfirm({
      title: t("consolidations.capacity.removeUnit"),
      message: t("consolidations.capacity.confirmRemove"),
      tone: "danger",
    });
    if (accepted) send(unit.id);
  };

  return (
    <section
      aria-labelledby="cons-capacity-title"
      className="space-y-3 rounded-2xl border border-slate-800 bg-slate-900 p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="cons-capacity-title" className="text-sm font-bold text-white">
          {t("consolidations.capacity.title")}
        </h2>
        {canEdit && (
          <button
            type="button"
            className={btn}
            onClick={() => setEditing("new")}
          >
            {t("consolidations.capacity.addUnit")}
          </button>
        )}
      </div>
      {utilisation && (
        <div className="grid gap-3 sm:grid-cols-2">
          <Meter
            label={t("consolidations.capacity.weight", {
              used: utilisation.weightKg.toLocaleString(),
              max: utilisation.maxPayloadKg.toLocaleString(),
            })}
            percent={utilisation.weightPercent}
            tone={loadTone(utilisation.weightKg, utilisation.maxPayloadKg)}
          />
          <Meter
            label={t("consolidations.capacity.volume", {
              used: utilisation.volumeCbm.toLocaleString(),
              max: utilisation.maxVolumeCbm.toLocaleString(),
            })}
            percent={utilisation.volumePercent}
            tone={loadTone(utilisation.volumeCbm, utilisation.maxVolumeCbm)}
          />
        </div>
      )}
      {override && (
        <p className="rounded-lg border border-amber-500/40 bg-amber-950/60 px-3 py-2 text-xs text-amber-100">
          {t("consolidations.capacity.override", {
            reason: override.reason,
            at: override.at ? new Date(override.at).toLocaleString() : "—",
          })}
        </p>
      )}
      {units.length === 0 ? (
        <p className="text-xs text-slate-400">
          {t("consolidations.capacity.noUnits")}
        </p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="text-[10px] uppercase tracking-widest text-slate-400">
              <tr>
                <th scope="col" className="px-3 py-1">
                  {t("consolidations.capacity.kind")}
                </th>
                <th scope="col" className="px-3 py-1">
                  {t("consolidations.capacity.unitRef")}
                </th>
                <th scope="col" className="px-3 py-1">
                  {t("consolidations.capacity.maxPayloadKg")}
                </th>
                <th scope="col" className="px-3 py-1">
                  {t("consolidations.capacity.maxVolumeCbm")}
                </th>
                <th scope="col" className="px-3 py-1">
                  <span className="sr-only">
                    {t("shipmentFile.legs.actions")}
                  </span>
                </th>
              </tr>
            </thead>
            <tbody>
              {units.map((u) => (
                <tr
                  key={u.id}
                  className="border-t border-slate-800 text-slate-200"
                >
                  <th scope="row" className="px-3 py-1.5 font-semibold">
                    {t(`consolidations.capacity.kinds.${u.unitKind}`)}
                    {u.containerIsoCode ? ` · ${u.containerIsoCode}` : ""}
                  </th>
                  <td className="px-3 py-1.5">{u.unitRef ?? "—"}</td>
                  <td className="px-3 py-1.5">
                    {u.maxPayloadKg.toLocaleString()}
                  </td>
                  <td className="px-3 py-1.5">
                    {u.maxVolumeCbm.toLocaleString()}
                  </td>
                  <td className="px-3 py-1.5">
                    <div className="flex flex-wrap justify-end gap-2">
                      {u.shipmentContainerId && (
                        <Link
                          to={stowagePath(
                            u.shipmentContainerId,
                            u.containerIsoCode,
                          )}
                          className="text-sky-300 underline"
                        >
                          {t("consolidations.capacity.planStowage")}
                        </Link>
                      )}
                      {canEdit && (
                        <>
                          <button
                            type="button"
                            className={btn}
                            onClick={() => setEditing(u)}
                          >
                            {t("consolidations.capacity.editUnit")}
                          </button>
                          <button
                            type="button"
                            className={btn}
                            disabled={remove.isPending}
                            onClick={() => void askRemove(u)}
                          >
                            {t("consolidations.capacity.removeUnit")}
                          </button>
                        </>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {editing && (
        <CapacityUnit
          consolidationId={consolidationId}
          unit={editing === "new" ? undefined : editing}
          containers={capacity.shipmentContainers.filter(
            (c) =>
              // A container linked to another unit cannot be picked again.
              !units.some(
                (u) => u !== editing && u.shipmentContainerId === c.id,
              ),
          )}
          onClose={() => setEditing(null)}
        />
      )}
      {force.prompt && (
        <ForceCapacity prompt={force.prompt} onClose={force.close} />
      )}
    </section>
  );
}
