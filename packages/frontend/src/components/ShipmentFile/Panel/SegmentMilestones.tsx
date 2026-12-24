/**
 * @file SegmentMilestones.tsx
 * @description Planned / estimated / actual milestone table for one segment. Each row follows the server-computed flags: `editable` rows get inline editing, `reportable` rows get a "Report" action, and other rows (for example on a cancelled file) are read-only.
 * @module @atlas/frontend/components/ShipmentFile/Panel/SegmentMilestones
 * @see docs/adr/0091-role-aware-door-to-door-shipment-file.md
 */

import { useState } from "react";
import { useTranslation } from "react-i18next";
import type {
  FileMilestone,
  FileSegment,
  ShipmentFileRow,
} from "../types/index";
import { MilestoneHistoryDrawer } from "../Drawer/MilestoneHistory";
import { EditableRow, ReadOnlyRow } from "./MilestoneRows";
import { ScopeControls } from "./ScopeControls";

// ==== 1. TABLE ====

export interface SegmentMilestonesProps {
  file: ShipmentFileRow;
  segment: FileSegment;
  milestones: readonly FileMilestone[];
  onReport: (milestone: FileMilestone) => void;
}

export function SegmentMilestones({
  file,
  segment,
  milestones,
  onReport,
}: SegmentMilestonesProps) {
  const { t } = useTranslation();
  const fileId = file.id;
  const [historyFor, setHistoryFor] = useState<FileMilestone | null>(null);
  const label = t(`shipmentFile.segment.${segment.segmentCode}`);
  return (
    <section
      aria-label={label}
      className="rounded-2xl border border-slate-800 bg-slate-900 p-4"
    >
      <h2 className="mb-3 text-sm font-bold text-white">{label}</h2>
      <ScopeControls key={segment.id} file={file} segment={segment} />
      {milestones.length === 0 ? (
        <p className="text-xs text-slate-400">
          {t("shipmentFile.noMilestones")}
        </p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left">
            <thead className="text-[10px] uppercase tracking-widest text-slate-400">
              <tr>
                <th scope="col" className="px-3 py-2">
                  {t("shipmentFile.milestone")}
                </th>
                <th scope="col" className="px-3 py-2">
                  {t("shipmentFile.planned")}
                </th>
                <th scope="col" className="px-3 py-2">
                  {t("shipmentFile.estimated")}
                </th>
                <th scope="col" className="px-3 py-2">
                  {t("shipmentFile.actual")}
                </th>
                <th scope="col" className="px-3 py-2" />
              </tr>
            </thead>
            <tbody>
              {milestones.map((m) =>
                m.editable ? (
                  <EditableRow
                    key={m.id}
                    fileId={fileId}
                    milestone={m}
                    onHistory={setHistoryFor}
                  />
                ) : (
                  <ReadOnlyRow
                    key={m.id}
                    milestone={m}
                    onHistory={setHistoryFor}
                    onReport={m.reportable ? onReport : undefined}
                  />
                ),
              )}
            </tbody>
          </table>
        </div>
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
