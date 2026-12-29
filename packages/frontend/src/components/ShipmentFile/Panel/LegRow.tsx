/**
 * @file LegRow.tsx
 * @description One transport leg of the legs panel: mode, start and end, carrier and vehicle, the leg's DEPARTED / ARRIVED milestones with inline editing, and move / edit / add-to-consolidation actions on legs the caller arranges. Legs of other parties' segments show locked; a consolidated leg shows a link to its consolidation and its fields and milestones read-only.
 * @module @atlas/frontend/components/ShipmentFile/Panel/LegRow
 * @see docs/adr/0092-file-legs-documents-consolidations.md
 */

import {
  ArrowDown,
  ArrowUp,
  Layers,
  Lock,
  Pencil,
  Plane,
  Sailboat,
  Ship,
  TrainFront,
  Truck,
  type LucideIcon,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { legVehicleLabel } from "../lib/index";
import type { FileLeg, FileMilestone, LegMode } from "../types/index";
import { EditableRow, ReadOnlyRow } from "./MilestoneRows";

const MODE_ICONS: Record<LegMode, LucideIcon> = {
  SEA: Ship,
  AIR: Plane,
  ROAD: Truck,
  RAIL: TrainFront,
  BARGE: Sailboat,
};

export interface LegRowProps {
  fileId: string;
  leg: FileLeg;
  canMoveUp: boolean;
  canMoveDown: boolean;
  moving: boolean;
  onMove: (direction: -1 | 1) => void;
  onEdit: (leg: FileLeg) => void;
  onHistory: (milestone: FileMilestone) => void;
  onReport?: (milestone: FileMilestone) => void;
  /** Offered on editable legs that travel alone. */
  onAddToConsolidation?: (leg: FileLeg) => void;
}

export function LegRow({
  fileId,
  leg,
  canMoveUp,
  canMoveDown,
  moving,
  onMove,
  onEdit,
  onHistory,
  onReport,
  onAddToConsolidation,
}: LegRowProps) {
  const { t } = useTranslation();
  const Icon = MODE_ICONS[leg.mode];
  const mode = t(`shipmentFile.legs.mode.${leg.mode}`);
  const locked = leg.consolidation !== null;
  const iconBtn =
    "rounded border border-slate-600 p-1 text-slate-200 hover:bg-slate-800 disabled:opacity-40";
  return (
    <li
      data-testid="file-leg-row"
      className={`space-y-2 rounded-xl border p-3 ${
        leg.canEdit
          ? "border-slate-700 bg-slate-950/40"
          : "border-slate-800 bg-slate-900/60 opacity-90"
      }`}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <Icon aria-hidden="true" className="mt-0.5 h-5 w-5 text-sky-300" />
          <div className="space-y-0.5 text-xs">
            <p className="font-semibold text-slate-100">
              <span className="mr-2 text-slate-400">#{leg.sequence}</span>
              {mode}
              {leg.loadType ? ` · ${leg.loadType}` : ""}
            </p>
            <p className="text-slate-200">
              {leg.fromLabel ?? "—"}
              <span aria-hidden="true"> → </span>
              <span className="sr-only">
                {" "}
                {t("shipmentFile.legs.field.to")}{" "}
              </span>
              {leg.toLabel ?? "—"}
            </p>
            <p className="text-slate-400">
              {t("shipmentFile.legs.field.contractingCarrier")}:{" "}
              <span className="text-slate-200">
                {leg.contractingCarrierLabel ?? "—"}
              </span>
              {leg.performingCarrierLabel && (
                <>
                  {" · "}
                  {t("shipmentFile.legs.field.performingCarrier")}:{" "}
                  <span className="text-slate-200">
                    {leg.performingCarrierLabel}
                  </span>
                </>
              )}
            </p>
            <p className="text-slate-400">
              {t("shipmentFile.legs.field.vehicle")}:{" "}
              <span className="text-slate-200">{legVehicleLabel(leg)}</span>
            </p>
          </div>
        </div>
        {leg.consolidation ? (
          <div className="flex flex-col items-end gap-1">
            <Link
              to={`/consolidations/${encodeURIComponent(leg.consolidation.id)}`}
              className="inline-flex items-center gap-1 rounded-full border border-indigo-500/50 bg-indigo-500/10 px-2 py-0.5 text-[10px] font-semibold text-indigo-200 hover:bg-indigo-500/20"
            >
              <Lock aria-hidden="true" className="h-3 w-3" />
              {t("shipmentFile.legs.consolidatedIn", {
                number: leg.consolidation.number,
              })}
            </Link>
            {leg.consolidation.pendingShares > 0 && (
              <span className="text-[10px] font-semibold text-amber-300">
                {t("shipmentFile.legs.pendingShares", {
                  count: leg.consolidation.pendingShares,
                })}
              </span>
            )}
          </div>
        ) : leg.canEdit ? (
          <div className="flex gap-1">
            <button
              type="button"
              onClick={() => onMove(-1)}
              disabled={!canMoveUp || moving}
              aria-label={t("shipmentFile.legs.moveUp", {
                sequence: leg.sequence,
              })}
              className={iconBtn}
            >
              <ArrowUp aria-hidden="true" className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => onMove(1)}
              disabled={!canMoveDown || moving}
              aria-label={t("shipmentFile.legs.moveDown", {
                sequence: leg.sequence,
              })}
              className={iconBtn}
            >
              <ArrowDown aria-hidden="true" className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => onEdit(leg)}
              aria-label={t("shipmentFile.legs.editLabel", {
                sequence: leg.sequence,
              })}
              className={iconBtn}
            >
              <Pencil aria-hidden="true" className="h-4 w-4" />
            </button>
            {onAddToConsolidation && (
              <button
                type="button"
                onClick={() => onAddToConsolidation(leg)}
                aria-label={t("shipmentFile.legs.addToConsolidationLabel", {
                  sequence: leg.sequence,
                })}
                title={t("shipmentFile.legs.addToConsolidation")}
                className={iconBtn}
              >
                <Layers aria-hidden="true" className="h-4 w-4" />
              </button>
            )}
          </div>
        ) : (
          <span className="inline-flex items-center gap-1 rounded-full border border-slate-700 px-2 py-0.5 text-[10px] font-semibold text-slate-300">
            <Lock aria-hidden="true" className="h-3 w-3" />
            {t("shipmentFile.legs.readOnly")}
          </span>
        )}
      </div>
      {leg.milestones.length > 0 && (
        <div className="overflow-x-auto">
          <table className="w-full text-left">
            <caption className="sr-only">
              {t("shipmentFile.legs.milestonesCaption", {
                sequence: leg.sequence,
              })}
            </caption>
            <thead className="text-[10px] uppercase tracking-widest text-slate-400">
              <tr>
                <th scope="col" className="px-3 py-1">
                  {t("shipmentFile.milestone")}
                </th>
                <th scope="col" className="px-3 py-1">
                  {t("shipmentFile.planned")}
                </th>
                <th scope="col" className="px-3 py-1">
                  {t("shipmentFile.estimated")}
                </th>
                <th scope="col" className="px-3 py-1">
                  {t("shipmentFile.actual")}
                </th>
                <th scope="col" className="px-3 py-1">
                  <span className="sr-only">
                    {t("shipmentFile.legs.actions")}
                  </span>
                </th>
              </tr>
            </thead>
            <tbody>
              {leg.milestones.map((m) =>
                m.editable && !locked ? (
                  <EditableRow
                    key={m.id}
                    fileId={fileId}
                    milestone={m}
                    onHistory={onHistory}
                  />
                ) : (
                  <ReadOnlyRow
                    key={m.id}
                    milestone={m}
                    onHistory={onHistory}
                    onReport={m.reportable ? onReport : undefined}
                  />
                ),
              )}
            </tbody>
          </table>
        </div>
      )}
    </li>
  );
}
