/**
 * @file Legs.tsx
 * @description Transport legs panel of the file workspace: legs grouped by phase in chain order, an amber warning where the chain breaks, and add / propose / move / edit actions on the segments the caller arranges.
 * @module @atlas/frontend/components/ShipmentFile/Panel/Legs
 * @see docs/adr/0092-file-legs-documents-consolidations.md
 */

import { AlertTriangle } from "lucide-react";
import { Fragment, useState } from "react";
import { useTranslation } from "react-i18next";
import { useAuth } from "../../../contexts/AuthContext";
import { useUiFeedbackStore } from "../../../store/useUiFeedbackStore";
import { LegDrawer } from "../Drawer/Leg";
import { MilestoneHistoryDrawer } from "../Drawer/MilestoneHistory";
import { AddToConsolidation } from "../Modal/AddToConsolidation";
import { useReorderLegs } from "../hooks/index";
import {
  draftFromLeg,
  emptyLegDraft,
  groupLegsBySegment,
  isGapAfter,
  legErrorKey,
  moveLegOrder,
  type LegDraft,
} from "../lib/index";
import {
  TRANSPORT_SEGMENT_CODES,
  type FileAggregate,
  type FileLeg,
  type FileMilestone,
} from "../types/index";
import { LegDrafts } from "./LegDrafts";
import { LegRow } from "./LegRow";

interface DrawerState {
  leg?: FileLeg;
  initial: LegDraft;
}

export interface LegsProps {
  aggregate: FileAggregate;
  onReport?: (milestone: FileMilestone) => void;
}

/**
 * File parties (carrier, supplier, forwarder, trader, customs broker) may
 * report milestones and edit one leg; the API denies adding, proposing,
 * moving or bulk-reordering legs to them (route-rbac.ts), so those controls
 * stay hidden for them.
 */
const FILE_PARTY_ROLES: ReadonlySet<string> = new Set([
  "CARRIER",
  "SUPPLIER",
  "FORWARDER",
  "TRADER",
  "CUSTOMS_BROKER",
]);

export function Legs({ aggregate, onReport }: LegsProps) {
  const { t } = useTranslation();
  const { user } = useAuth();
  const pushToast = useUiFeedbackStore((s) => s.pushToast);
  const { file, legs, legGaps, editableLegSegments } = aggregate;
  const fileId = file.id;
  const reorder = useReorderLegs(fileId);
  const [drawer, setDrawer] = useState<DrawerState | null>(null);
  const [proposing, setProposing] = useState(false);
  const [historyFor, setHistoryFor] = useState<FileMilestone | null>(null);
  const [consolidating, setConsolidating] = useState<FileLeg | null>(null);

  const isFileParty = FILE_PARTY_ROLES.has(
    String(user?.role ?? "").toUpperCase(),
  );
  const canAdd = !isFileParty && editableLegSegments.length > 0;
  if (legs.length === 0 && !canAdd) return null;

  const groups = groupLegsBySegment(legs);
  const defaultSegment = editableLegSegments.includes("MAIN_CARRIAGE")
    ? "MAIN_CARRIAGE"
    : editableLegSegments[0];

  const move = (leg: FileLeg, direction: -1 | 1) => {
    const order = moveLegOrder(legs, leg.id, direction);
    if (!order) return;
    reorder.mutate(order, {
      onError: (err) => pushToast(t(legErrorKey(err.message)), "error"),
    });
  };

  const btn =
    "rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-bold text-slate-200 hover:bg-slate-700 disabled:opacity-50";

  return (
    <section
      aria-labelledby="file-legs-title"
      className="space-y-3 rounded-2xl border border-slate-800 bg-slate-900 p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="file-legs-title" className="text-sm font-bold text-white">
          {t("shipmentFile.legs.title")}
        </h2>
        {canAdd && (
          <div className="flex gap-2">
            {legs.length === 0 && !proposing && (
              <button
                type="button"
                className={btn}
                onClick={() => setProposing(true)}
              >
                {t("shipmentFile.legs.propose")}
              </button>
            )}
            <button
              type="button"
              className={btn}
              onClick={() =>
                setDrawer({ initial: emptyLegDraft(defaultSegment) })
              }
            >
              {t("shipmentFile.legs.add")}
            </button>
          </div>
        )}
      </div>
      {legs.length === 0 && !proposing && (
        <p className="text-xs text-slate-400">{t("shipmentFile.legs.empty")}</p>
      )}
      {proposing && legs.length === 0 && (
        <LegDrafts
          fileId={fileId}
          segments={editableLegSegments}
          onClose={() => setProposing(false)}
        />
      )}
      {TRANSPORT_SEGMENT_CODES.map((code) => {
        const group = groups[code];
        if (group.length === 0) return null;
        return (
          <div key={code} className="space-y-2">
            <h3 className="text-[10px] font-bold uppercase tracking-widest text-slate-400">
              {t(`shipmentFile.segment.${code}`)}
            </h3>
            <ol className="space-y-2">
              {group.map((leg, i) => (
                <Fragment key={leg.id}>
                  <LegRow
                    fileId={fileId}
                    leg={leg}
                    canMoveUp={!isFileParty && i > 0}
                    canMoveDown={!isFileParty && i < group.length - 1}
                    moving={reorder.isPending}
                    onMove={(direction) => move(leg, direction)}
                    onEdit={(l) =>
                      setDrawer({ leg: l, initial: draftFromLeg(l) })
                    }
                    onHistory={setHistoryFor}
                    onReport={onReport}
                    onAddToConsolidation={setConsolidating}
                  />
                  {isGapAfter(leg.id, legGaps) && (
                    <li
                      role="note"
                      className="flex items-center gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-1.5 text-xs text-amber-200"
                    >
                      <AlertTriangle aria-hidden="true" className="h-4 w-4" />
                      {t("shipmentFile.legs.gapWarning")}
                    </li>
                  )}
                </Fragment>
              ))}
            </ol>
          </div>
        );
      })}
      {drawer && (
        <LegDrawer
          fileId={fileId}
          leg={drawer.leg}
          initial={drawer.initial}
          segments={editableLegSegments}
          onClose={() => setDrawer(null)}
        />
      )}
      {consolidating && (
        <AddToConsolidation
          fileId={fileId}
          leg={consolidating}
          onClose={() => setConsolidating(null)}
        />
      )}
      {historyFor && (
        <MilestoneHistoryDrawer
          fileId={fileId}
          milestone={historyFor}
          onClose={() => setHistoryFor(null)}
        />
      )}
    </section>
  );
}
