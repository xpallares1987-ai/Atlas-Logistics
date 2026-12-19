/**
 * @file RoleChange.tsx
 * @description Modal for changing the user's role on a file, who a provider acts for, and the file's Incoterm rule.
 * @module @atlas/frontend/components/ShipmentFile/Modal/RoleChange
 * @see docs/adr/0091-role-aware-door-to-door-shipment-file.md
 */

import { useState } from "react";
import type { FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { useUiFeedbackStore } from "../../../store/useUiFeedbackStore";
import { usePatchFile } from "../hooks/index";
import { isProviderRole } from "../lib/index";
import { INCOTERM_RULES } from "../types/index";
import type {
  FilePrincipal,
  FileUserRole,
  IncotermRule,
  PatchFileInput,
  ShipmentFileRow,
} from "../types/index";

/** TRADER is rejected by the server (422 ROLE_NOT_YET_SUPPORTED) so it is not offered. */
const SELECTABLE_ROLES: readonly FileUserRole[] = [
  "SELLER",
  "BUYER",
  "FORWARDER",
  "CUSTOMS_BROKER",
  "CARRIER",
  "WAREHOUSE",
];
const PRINCIPALS: readonly FilePrincipal[] = ["SELLER", "BUYER"];

export interface RoleChangeProps {
  file: ShipmentFileRow;
  onClose: () => void;
}

export function RoleChange({ file, onClose }: RoleChangeProps) {
  const { t } = useTranslation();
  const pushToast = useUiFeedbackStore((s) => s.pushToast);
  const patch = usePatchFile(file.id);
  const [role, setRole] = useState<FileUserRole>(file.userRole);
  const [actingFor, setActingFor] = useState<FilePrincipal | "">(
    file.actingFor ?? "",
  );
  const [incoterm, setIncoterm] = useState<IncotermRule | "">(
    file.incotermRule ?? "",
  );
  const provider = isProviderRole(role);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const incotermRule = incoterm === "" ? null : incoterm;
    const body: PatchFileInput = {
      role,
      actingFor: provider && actingFor !== "" ? actingFor : null,
      // Sent only when changed: the server re-derives segments and milestones.
      ...(incotermRule !== file.incotermRule ? { incotermRule } : {}),
    };
    patch.mutate(body, {
      onSuccess: () => {
        pushToast(t("shipmentFile.saved"), "success");
        onClose();
      },
      onError: (err) =>
        pushToast(err.message || t("shipmentFile.error"), "error"),
    });
  };

  const input =
    "w-full rounded border border-slate-700 bg-slate-950 px-2 py-1.5 text-sm text-slate-100";
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
      <form
        role="dialog"
        aria-modal="true"
        aria-labelledby="role-change-title"
        onSubmit={submit}
        className="w-full max-w-md space-y-4 rounded-2xl border border-slate-700 bg-slate-900 p-6"
      >
        <h2 id="role-change-title" className="text-lg font-bold text-white">
          {t("shipmentFile.roleAndIncoterm")}
        </h2>
        <div className="space-y-1">
          <label htmlFor="role-change-role" className="text-xs text-slate-300">
            {t("shipmentFile.role")}
          </label>
          <select
            id="role-change-role"
            className={input}
            value={role}
            onChange={(e) => setRole(e.target.value as FileUserRole)}
          >
            {SELECTABLE_ROLES.map((r) => (
              <option key={r} value={r}>
                {t(`shipmentFile.roles.${r}`)}
              </option>
            ))}
          </select>
        </div>
        {provider && (
          <div className="space-y-1">
            <label
              htmlFor="role-change-acting"
              className="text-xs text-slate-300"
            >
              {t("shipmentFile.actingFor")}
            </label>
            <select
              id="role-change-acting"
              className={input}
              value={actingFor}
              onChange={(e) =>
                setActingFor(e.target.value as FilePrincipal | "")
              }
            >
              <option value="">{t("shipmentFile.principalNone")}</option>
              {PRINCIPALS.map((p) => (
                <option key={p} value={p}>
                  {t(`shipmentFile.roles.${p}`)}
                </option>
              ))}
            </select>
          </div>
        )}
        <div className="space-y-1">
          <label
            htmlFor="role-change-incoterm"
            className="text-xs text-slate-300"
          >
            {t("shipmentFile.incoterm")}
          </label>
          <select
            id="role-change-incoterm"
            className={input}
            value={incoterm}
            onChange={(e) => setIncoterm(e.target.value as IncotermRule | "")}
          >
            <option value="">{t("shipmentFile.noIncoterm")}</option>
            {INCOTERM_RULES.map((rule) => (
              <option key={rule} value={rule}>
                {rule}
              </option>
            ))}
          </select>
        </div>
        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-slate-700 px-3 py-1.5 text-xs font-bold text-slate-300 hover:bg-slate-800"
          >
            {t("shipmentFile.close")}
          </button>
          <button
            type="submit"
            disabled={patch.isPending}
            className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-indigo-500 disabled:opacity-40"
          >
            {t("shipmentFile.save")}
          </button>
        </div>
      </form>
    </div>
  );
}
