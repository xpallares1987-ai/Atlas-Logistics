/**
 * @file SharedLeg.tsx
 * @description Shared-leg panel of the consolidation workspace: mode, start and end, carriers and vehicle that every member leg copies.
 * @module @atlas/frontend/components/Consolidation/Panel/SharedLeg
 * @see docs/adr/0092-file-legs-documents-consolidations.md
 */

import { useTranslation } from "react-i18next";
import type { SharedLeg as SharedLegView } from "../types/index";

export interface SharedLegProps {
  leg: SharedLegView;
}

export function SharedLeg({ leg }: SharedLegProps) {
  const { t } = useTranslation();
  const vehicle =
    [leg.transportMeansName, leg.transportRef].filter(Boolean).join(" / ") ||
    "—";
  const rows: [string, string][] = [
    [
      t("shipmentFile.legs.field.mode"),
      t(`shipmentFile.legs.mode.${leg.mode}`),
    ],
    [t("shipmentFile.legs.field.from"), leg.fromLabel ?? "—"],
    [t("shipmentFile.legs.field.to"), leg.toLabel ?? "—"],
    [
      t("shipmentFile.legs.field.contractingCarrier"),
      leg.contractingCarrierLabel ?? "—",
    ],
    [
      t("shipmentFile.legs.field.performingCarrier"),
      leg.performingCarrierLabel ?? "—",
    ],
    [t("shipmentFile.legs.field.vehicle"), vehicle],
    [t("shipmentFile.legs.field.imoNumber"), leg.imoNumber ?? "—"],
  ];
  return (
    <section
      aria-labelledby="cons-shared-leg-title"
      className="space-y-3 rounded-2xl border border-slate-800 bg-slate-900 p-4"
    >
      <h2 id="cons-shared-leg-title" className="text-sm font-bold text-white">
        {t("consolidations.sharedLeg")}
      </h2>
      <dl className="grid grid-cols-1 gap-x-4 gap-y-1 text-xs sm:grid-cols-2">
        {rows.map(([label, value]) => (
          <div key={label} className="flex gap-2">
            <dt className="text-slate-400">{label}:</dt>
            <dd className="text-slate-100">{value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
