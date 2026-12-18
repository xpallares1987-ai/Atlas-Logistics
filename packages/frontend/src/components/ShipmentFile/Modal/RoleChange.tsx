/**
 * @file RoleChange.tsx
 * @description Modal for changing the user's role on a file and, for provider roles, who they act for.
 * @module @atlas/frontend/components/ShipmentFile/Modal/RoleChange
 * @see docs/adr/0091-role-aware-door-to-door-shipment-file.md
 */

import { useState } from "react";
import type { FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { useUiFeedbackStore } from "../../../store/useUiFeedbackStore";
import { usePatchFile } from "../hooks/index";
import { isProviderRole } from "../lib/index";
import type {
  FilePrincipal,
  FileUserRole,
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
  const provider = isProviderRole(role);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    patch.mutate(
      { role, actingFor: provider && actingFor !== "" ? actingFor : null },
      {
        onSuccess: () => {
          pushToast(t("shipmentFile.saved"), "success");
          onClose();
        },
        onError: (err) =>
          pushToast(err.message || t("shipmentFile.error"), "error"),
      },
    );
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
          {t("shipmentFile.changeRole")}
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
