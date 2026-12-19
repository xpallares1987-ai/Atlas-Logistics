/**
 * @file PrincipalUnset.tsx
 * @description Warning banner shown when a provider role has no principal (acting-for) set.
 * @module @atlas/frontend/components/ShipmentFile/Banner/PrincipalUnset
 * @see docs/adr/0091-role-aware-door-to-door-shipment-file.md
 */

import { AlertTriangle } from "lucide-react";
import { useTranslation } from "react-i18next";

export interface PrincipalUnsetProps {
  onChangeRole: () => void;
}

export function PrincipalUnset({ onChangeRole }: PrincipalUnsetProps) {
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
        {t("shipmentFile.principalUnset")}
      </span>
      <button
        type="button"
        onClick={onChangeRole}
        className="rounded-lg bg-amber-400 px-3 py-1.5 font-bold text-slate-950 hover:bg-amber-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-200"
      >
        {t("shipmentFile.changeRole")}
      </button>
    </div>
  );
}
