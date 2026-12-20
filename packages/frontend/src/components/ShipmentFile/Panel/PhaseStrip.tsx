/**
 * @file PhaseStrip.tsx
 * @description Strip of the 11 door-to-door segments with ownership badges and the "risk: buyer" badge on C-rule risk-transfer segments.
 * @module @atlas/frontend/components/ShipmentFile/Panel/PhaseStrip
 * @see docs/adr/0091-role-aware-door-to-door-shipment-file.md
 */

import { useTranslation } from "react-i18next";
import { hasOverride, segmentBadge } from "../lib/index";
import type { FileSegment, SegmentCode, SegmentTone } from "../types/index";

const TONE_STYLES: Record<SegmentTone, string> = {
  own: "border-emerald-500/40 bg-emerald-500/10 text-emerald-300",
  counterparty: "border-sky-500/40 bg-sky-500/10 text-sky-300",
  provider: "border-violet-500/40 bg-violet-500/10 text-violet-300",
  out: "border-slate-700 bg-slate-800/60 text-slate-400",
  unknown: "border-amber-500/40 bg-amber-500/10 text-amber-300",
};

export interface PhaseStripProps {
  segments: readonly FileSegment[];
  riskTransferPoint: SegmentCode | null;
  isCRule: boolean;
  selected: SegmentCode | null;
  onSelect: (code: SegmentCode) => void;
}

export function PhaseStrip({
  segments,
  riskTransferPoint,
  isCRule,
  selected,
  onSelect,
}: PhaseStripProps) {
  const { t } = useTranslation();
  const ordered = [...segments].sort((a, b) => a.sequence - b.sequence);
  return (
    <nav aria-label={t("shipmentFile.phases")}>
      <ol className="grid grid-cols-2 gap-2 md:grid-cols-4 xl:grid-cols-6">
        {ordered.map((segment) => {
          const { tone } = segmentBadge(segment.ownership);
          const isSelected = selected === segment.segmentCode;
          return (
            <li key={segment.id}>
              <button
                type="button"
                data-testid={`phase-segment-${segment.segmentCode}`}
                onClick={() => onSelect(segment.segmentCode)}
                aria-current={isSelected ? "step" : undefined}
                className={`flex h-full w-full flex-col gap-1.5 rounded-xl border p-3 text-left text-xs transition ${TONE_STYLES[tone]} ${isSelected ? "ring-2 ring-indigo-400" : ""}`}
              >
                <span className="font-bold">
                  {segment.sequence}.{" "}
                  {t(`shipmentFile.segment.${segment.segmentCode}`)}
                </span>
                <span className="opacity-80">
                  {t(`shipmentFile.ownership.${tone}`)}
                </span>
                {hasOverride(segment) && (
                  <span
                    data-testid={`phase-override-${segment.segmentCode}`}
                    title={segment.overrideReason ?? undefined}
                    className="w-fit rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-bold text-amber-300"
                  >
                    {t("shipmentFile.scope.override")}
                    {segment.overrideReason && (
                      <span className="sr-only">
                        {": "}
                        {segment.overrideReason}
                      </span>
                    )}
                  </span>
                )}
                {isCRule && riskTransferPoint === segment.segmentCode && (
                  <span className="w-fit rounded bg-rose-500/20 px-1.5 py-0.5 text-[10px] font-bold text-rose-300">
                    {t("shipmentFile.riskBuyerBadge")}
                  </span>
                )}
              </button>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
