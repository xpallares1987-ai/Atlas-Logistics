/**
 * @file MissingIncoterm.tsx
 * @description Warning banner shown when a file has no recognised Incoterm rule.
 * @module @atlas/frontend/components/ShipmentFile/Banner/MissingIncoterm
 * @see docs/adr/0091-role-aware-door-to-door-shipment-file.md
 */

import { AlertTriangle } from "lucide-react";
import { useTranslation } from "react-i18next";

export function MissingIncoterm() {
  const { t } = useTranslation();
  return (
    <div
      role="alert"
      className="flex items-start gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 text-xs text-amber-300"
    >
      <AlertTriangle
        className="h-4 w-4 shrink-0 text-amber-400"
        aria-hidden="true"
      />
      <span>{t("shipmentFile.missingIncoterm")}</span>
    </div>
  );
}
