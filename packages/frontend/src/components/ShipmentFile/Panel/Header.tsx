/**
 * @file Header.tsx
 * @description Shipment file header: number, title, role / acting-for, Incoterm with named place, primary mode (marked as derived when the file has legs), status pill and actions.
 * @module @atlas/frontend/components/ShipmentFile/Panel/Header
 * @see docs/adr/0091-role-aware-door-to-door-shipment-file.md
 * @see docs/adr/0092-file-legs-documents-consolidations.md
 */

import { Info } from "lucide-react";
import { useTranslation } from "react-i18next";
import { formatTraderContracts } from "../lib/index";
import type { ShipmentFileRow } from "../types/index";

export interface HeaderProps {
  file: ShipmentFileRow;
  /** True when the file has legs, so the primary mode is derived from them. */
  modeDerived?: boolean;
  onChangeRole: () => void;
  onCancel: () => void;
  cancelling: boolean;
}

export function Header({
  file,
  modeDerived = false,
  onChangeRole,
  onCancel,
  cancelling,
}: HeaderProps) {
  const { t } = useTranslation();
  const cancelled = file.opsStatus === "CANCELLED";
  const traderLine =
    file.userRole === "TRADER"
      ? formatTraderContracts(file, {
          buy: t("shipmentFile.trader.buy"),
          sell: t("shipmentFile.trader.sell"),
        })
      : null;
  return (
    <header className="flex flex-wrap items-start justify-between gap-4 rounded-2xl border border-slate-800 bg-slate-900 p-6">
      <div className="space-y-2">
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-2xl font-black tracking-tight text-white">
            {file.fileNumber}
          </h1>
          <span className="rounded-full border border-indigo-500/40 bg-indigo-500/10 px-3 py-1 text-xs font-semibold text-indigo-300">
            {t(`shipmentFile.statuses.${file.opsStatus}`)}
          </span>
        </div>
        {file.title && <p className="text-sm text-slate-300">{file.title}</p>}
        <dl className="flex flex-wrap gap-x-6 gap-y-1 text-xs text-slate-400">
          <div className="flex gap-1.5">
            <dt>{t("shipmentFile.role")}:</dt>
            <dd className="font-semibold text-slate-200">
              {t(`shipmentFile.roles.${file.userRole}`)}
            </dd>
          </div>
          <div className="flex gap-1.5">
            <dt>{t("shipmentFile.actingFor")}:</dt>
            <dd className="font-semibold text-slate-200">
              {file.actingFor
                ? t(`shipmentFile.roles.${file.actingFor}`)
                : t("shipmentFile.principalNone")}
            </dd>
          </div>
          <div className="flex gap-1.5">
            <dt>{t("shipmentFile.incoterm")}:</dt>
            <dd className="font-semibold text-slate-200">
              {traderLine !== null ? (
                traderLine || t("shipmentFile.noIncoterm")
              ) : (
                <>
                  {file.incotermRule
                    ? `${file.incotermRule} ${file.incotermVersion}`
                    : t("shipmentFile.noIncoterm")}
                  {file.incotermNamedPlace
                    ? ` — ${file.incotermNamedPlace}`
                    : ""}
                </>
              )}
            </dd>
          </div>
          <div className="flex gap-1.5">
            <dt>{t("shipmentFile.primaryMode")}:</dt>
            <dd
              className="inline-flex items-center gap-1 font-semibold text-slate-200"
              title={
                modeDerived ? t("shipmentFile.legs.derivedFromLegs") : undefined
              }
            >
              {t(`shipmentFile.modes.${file.primaryMode}`)}
              {modeDerived && (
                <>
                  <Info aria-hidden="true" className="h-3 w-3 text-slate-400" />
                  <span className="sr-only">
                    ({t("shipmentFile.legs.derivedFromLegs")})
                  </span>
                </>
              )}
            </dd>
          </div>
        </dl>
      </div>
      <div className="flex gap-2">
        <button
          type="button"
          onClick={onChangeRole}
          disabled={cancelled}
          className="rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-bold text-slate-200 hover:bg-slate-700 disabled:opacity-50"
        >
          {t("shipmentFile.changeRole")}
        </button>
        <button
          type="button"
          onClick={onCancel}
          disabled={cancelled || cancelling}
          className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-1.5 text-xs font-bold text-rose-300 hover:bg-rose-500/20 disabled:opacity-50"
        >
          {t("shipmentFile.cancel")}
        </button>
      </div>
    </header>
  );
}
