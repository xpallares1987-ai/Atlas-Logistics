/**
 * @file ConsolidationsModule.tsx
 * @description List of consolidations (LCL consoles, air consoles, road groupage, buyer's consolidations) with type, status and free-text filters; each row links to its workspace.
 * @module @atlas/frontend/pages
 * @see docs/adr/0092-file-legs-documents-consolidations.md
 */

import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import {
  CONSOLIDATION_STATUSES,
  CONSOLIDATION_TYPES,
  Create,
  formatSharedLeg,
  useConsolidations,
} from "../components/Consolidation/index";
import type {
  ConsolidationStatus,
  ConsolidationType,
} from "../components/Consolidation/index";

const field =
  "rounded border border-slate-700 bg-slate-950 px-2 py-1.5 text-sm text-slate-100";

export default function ConsolidationsModule() {
  const { t } = useTranslation();
  const [type, setType] = useState<ConsolidationType | "">("");
  const [status, setStatus] = useState<ConsolidationStatus | "">("");
  const [q, setQ] = useState("");
  const [creating, setCreating] = useState(false);
  const { data, isLoading, error } = useConsolidations({ type, status, q });

  return (
    <div className="min-h-screen space-y-4 bg-slate-950 p-6 text-slate-100">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-black text-white">
            {t("consolidations.title")}
          </h1>
          <p className="text-xs text-slate-400">
            {t("consolidations.subtitle")}
          </p>
        </div>
        <button
          type="button"
          onClick={() => setCreating(true)}
          className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-indigo-500"
        >
          {t("consolidations.new")}
        </button>
      </div>

      <form
        role="search"
        onSubmit={(e) => e.preventDefault()}
        className="flex flex-wrap items-end gap-3"
      >
        <div className="flex flex-col gap-1">
          <label htmlFor="cons-type" className="text-xs text-slate-400">
            {t("consolidations.type")}
          </label>
          <select
            id="cons-type"
            className={field}
            value={type}
            onChange={(e) => setType(e.target.value as ConsolidationType | "")}
          >
            <option value="">{t("consolidations.all")}</option>
            {CONSOLIDATION_TYPES.map((c) => (
              <option key={c} value={c}>
                {t(`consolidations.types.${c}`)}
              </option>
            ))}
          </select>
        </div>
        <div className="flex flex-col gap-1">
          <label htmlFor="cons-status" className="text-xs text-slate-400">
            {t("consolidations.status")}
          </label>
          <select
            id="cons-status"
            className={field}
            value={status}
            onChange={(e) =>
              setStatus(e.target.value as ConsolidationStatus | "")
            }
          >
            <option value="">{t("consolidations.all")}</option>
            {CONSOLIDATION_STATUSES.map((s) => (
              <option key={s} value={s}>
                {t(`consolidations.statuses.${s}`)}
              </option>
            ))}
          </select>
        </div>
        <div className="flex flex-col gap-1">
          <label htmlFor="cons-q" className="text-xs text-slate-400">
            {t("consolidations.search")}
          </label>
          <input
            id="cons-q"
            type="search"
            className={field}
            placeholder={t("consolidations.searchPlaceholder")}
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
        </div>
      </form>

      {isLoading ? (
        <p className="text-sm text-slate-400">{t("consolidations.loading")}</p>
      ) : error ? (
        <p role="alert" className="text-sm text-rose-300">
          {t("consolidations.errors.GENERIC")}
        </p>
      ) : !data || data.length === 0 ? (
        <p className="text-sm text-slate-400">{t("consolidations.empty")}</p>
      ) : (
        <div className="overflow-x-auto rounded-2xl border border-slate-800">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-900 text-[10px] uppercase tracking-widest text-slate-400">
              <tr>
                <th scope="col" className="px-3 py-2">
                  {t("consolidations.number")}
                </th>
                <th scope="col" className="px-3 py-2">
                  {t("consolidations.type")}
                </th>
                <th scope="col" className="px-3 py-2">
                  {t("consolidations.status")}
                </th>
                <th scope="col" className="px-3 py-2">
                  {t("consolidations.sharedLeg")}
                </th>
                <th scope="col" className="px-3 py-2">
                  {t("consolidations.members")}
                </th>
              </tr>
            </thead>
            <tbody>
              {data.map((c) => (
                <tr
                  key={c.id}
                  className="border-t border-slate-800 hover:bg-slate-900/60"
                >
                  <th scope="row" className="px-3 py-2 text-left font-mono">
                    <Link
                      to={`/consolidations/${encodeURIComponent(c.id)}`}
                      className="text-indigo-300 underline"
                    >
                      {c.consolidationNumber}
                    </Link>
                  </th>
                  <td className="px-3 py-2 text-slate-300">
                    {t(`consolidations.types.${c.type}`)} ·{" "}
                    {t(`shipmentFile.legs.mode.${c.mode}`)}
                  </td>
                  <td className="px-3 py-2 text-slate-300">
                    {t(`consolidations.statuses.${c.status}`)}
                  </td>
                  <td className="px-3 py-2 text-slate-300">
                    {formatSharedLeg(c) || "—"}
                  </td>
                  <td className="px-3 py-2 text-slate-300">{c.memberCount}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {creating && <Create onClose={() => setCreating(false)} />}
    </div>
  );
}
