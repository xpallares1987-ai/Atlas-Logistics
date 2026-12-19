/**
 * @file MissingIncoterm.tsx
 * @description Warning banner shown when a file has no recognised Incoterm rule, with an action that opens the role and Incoterm modal.
 * @module @atlas/frontend/components/ShipmentFile/Banner/MissingIncoterm
 * @see docs/adr/0091-role-aware-door-to-door-shipment-file.md
 */

import { AlertTriangle } from "lucide-react";
import { useTranslation } from "react-i18next";

export interface MissingIncotermProps {
  onSetIncoterm: () => void;
}

export function MissingIncoterm({ onSetIncoterm }: MissingIncotermProps) {
  const { t } = useTranslation();
  return (
    <div
      role="alert"
      className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 text-xs text-amber-300"
    >
      <span className="flex items-start gap-2">
        <AlertTriangle
          className="h-4 w-4 shrink-0 text-amber-400"
          aria-hidden="true"
        />
        {t("shipmentFile.missingIncoterm")}
      </span>
      <button
        type="button"
        onClick={onSetIncoterm}
        className="rounded-lg bg-amber-400 px-3 py-1.5 font-bold text-slate-950 hover:bg-amber-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-200"
      >
        {t("shipmentFile.setIncoterm")}
      </button>
    </div>
  );
}
