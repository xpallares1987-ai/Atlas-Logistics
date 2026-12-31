/**
 * @file ShipmentFilesModule.tsx
 * @description List of shipment files with status, role, Incoterm and free-text filters; each row links to its workspace.
 * @module @atlas/frontend/pages
 * @see docs/adr/0091-role-aware-door-to-door-shipment-file.md
 */

import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, Navigate } from "react-router-dom";
import { useAuth } from "../contexts/AuthContext";
import {
  INCOTERM_RULES,
  useShipmentFiles,
} from "../components/ShipmentFile/index";
import type {
  FileListFilters,
  FileOpsStatus,
  FileUserRole,
  IncotermRule,
} from "../components/ShipmentFile/index";

const STATUSES: readonly FileOpsStatus[] = [
  "DRAFT",
  "ORDERED",
  "PLANNED",
  "CARGO_READY",
  "HANDED_OVER",
  "EXPORT_CLEARED",
  "IN_TRANSIT",
  "ARRIVED",
  "IMPORT_CLEARED",
  "RELEASED",
  "DELIVERED",
  "EQUIPMENT_RETURNED",
  "OPS_COMPLETE",
  "CANCELLED",
];
const ROLES: readonly FileUserRole[] = [
  "SELLER",
  "BUYER",
  "TRADER",
  "FORWARDER",
  "CUSTOMS_BROKER",
  "CARRIER",
  "WAREHOUSE",
];

/** Auth roles that act as external parties on a file (see ROLE_FILE_PARTIES). */
const EXTERNAL_PARTY_ROLES: readonly string[] = [
  "SUPPLIER",
  "CARRIER",
  "FORWARDER",
  "TRADER",
  "CUSTOMS_BROKER",
];

const field =
  "rounded border border-slate-700 bg-slate-950 px-2 py-1.5 text-sm text-slate-100";

export default function ShipmentFilesModule() {
  const { t } = useTranslation();
  const [status, setStatus] = useState<FileOpsStatus | "">("");
  const [role, setRole] = useState<FileUserRole | "">("");
  const [incoterm, setIncoterm] = useState<IncotermRule | "">("");
  const [q, setQ] = useState("");

  const filters: FileListFilters = {
    ...(status && { status }),
    ...(role && { role }),
    ...(incoterm && { incoterm }),
    ...(q.trim() && { q: q.trim() }),
  };
  const { data, isLoading, error } = useShipmentFiles(filters);
  const { user } = useAuth();

  // External parties with no file yet go to the onboarding landing.
  const noFilter = !status && !role && !incoterm && !q.trim();
  const isExternalParty = !!user && EXTERNAL_PARTY_ROLES.includes(user.role);
  if (
    isExternalParty &&
    noFilter &&
    !isLoading &&
    !error &&
    data !== undefined &&
    data.length === 0
  ) {
    return <Navigate to="/alta" replace />;
  }

  return (
    <div className="min-h-screen space-y-4 bg-slate-950 p-6 text-slate-100">
      <div>
        <h1 className="text-2xl font-black text-white">
          {t("shipmentFile.title")}
        </h1>
        <p className="text-xs text-slate-400">{t("shipmentFile.subtitle")}</p>
      </div>

      <form
        role="search"
        onSubmit={(e) => e.preventDefault()}
        className="flex flex-wrap items-end gap-3"
      >
        <div className="flex flex-col gap-1">
          <label htmlFor="files-status" className="text-xs text-slate-400">
            {t("shipmentFile.status")}
          </label>
          <select
            id="files-status"
            className={field}
            value={status}
            onChange={(e) => setStatus(e.target.value as FileOpsStatus | "")}
          >
            <option value="">{t("shipmentFile.all")}</option>
            {STATUSES.map((s) => (
              <option key={s} value={s}>
                {t(`shipmentFile.statuses.${s}`)}
              </option>
            ))}
          </select>
        </div>
        <div className="flex flex-col gap-1">
          <label htmlFor="files-role" className="text-xs text-slate-400">
            {t("shipmentFile.role")}
          </label>
          <select
            id="files-role"
            className={field}
            value={role}
            onChange={(e) => setRole(e.target.value as FileUserRole | "")}
          >
            <option value="">{t("shipmentFile.all")}</option>
            {ROLES.map((r) => (
              <option key={r} value={r}>
                {t(`shipmentFile.roles.${r}`)}
              </option>
            ))}
          </select>
        </div>
        <div className="flex flex-col gap-1">
          <label htmlFor="files-incoterm" className="text-xs text-slate-400">
            {t("shipmentFile.incoterm")}
          </label>
          <select
            id="files-incoterm"
            className={field}
            value={incoterm}
            onChange={(e) => setIncoterm(e.target.value as IncotermRule | "")}
          >
            <option value="">{t("shipmentFile.all")}</option>
            {INCOTERM_RULES.map((i) => (
              <option key={i} value={i}>
                {i}
              </option>
            ))}
          </select>
        </div>
        <div className="flex flex-col gap-1">
          <label htmlFor="files-q" className="text-xs text-slate-400">
            {t("shipmentFile.search")}
          </label>
          <input
            id="files-q"
            type="search"
            className={field}
            placeholder={t("shipmentFile.searchPlaceholder")}
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
        </div>
      </form>

      {isLoading ? (
        <p className="text-sm text-slate-400">{t("shipmentFile.loading")}</p>
      ) : error ? (
        <p role="alert" className="text-sm text-rose-300">
          {error.message || t("shipmentFile.error")}
        </p>
      ) : !data || data.length === 0 ? (
        <p className="text-sm text-slate-400">{t("shipmentFile.empty")}</p>
      ) : (
        <div className="overflow-x-auto rounded-2xl border border-slate-800">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-900 text-[10px] uppercase tracking-widest text-slate-400">
              <tr>
                <th scope="col" className="px-3 py-2">
                  {t("shipmentFile.fileNumber")}
                </th>
                <th scope="col" className="px-3 py-2">
                  {t("shipmentFile.fileTitle")}
                </th>
                <th scope="col" className="px-3 py-2">
                  {t("shipmentFile.role")}
                </th>
                <th scope="col" className="px-3 py-2">
                  {t("shipmentFile.incoterm")}
                </th>
                <th scope="col" className="px-3 py-2">
                  {t("shipmentFile.status")}
                </th>
              </tr>
            </thead>
            <tbody>
              {data.map((f) => (
                <tr
                  key={f.id}
                  className="border-t border-slate-800 hover:bg-slate-900/60"
                >
                  <th scope="row" className="px-3 py-2 text-left font-mono">
                    <Link
                      to={`/files/${encodeURIComponent(f.id)}`}
                      className="text-indigo-300 underline"
                    >
                      {f.fileNumber}
                    </Link>
                  </th>
                  <td className="px-3 py-2 text-slate-300">
                    {f.title ?? (
                      // Lazily created files have no title yet: show the
                      // primary shipment so the row is still recognisable.
                      <span className="font-mono text-slate-400">
                        {f.primaryShipmentId ?? "—"}
                      </span>
                    )}
                  </td>
                  <td className="px-3 py-2 text-slate-300">
                    {t(`shipmentFile.roles.${f.userRole}`)}
                  </td>
                  <td className="px-3 py-2 text-slate-300">
                    {f.incotermRule ?? t("shipmentFile.noIncoterm")}
                  </td>
                  <td className="px-3 py-2 text-slate-300">
                    {t(`shipmentFile.statuses.${f.opsStatus}`)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
