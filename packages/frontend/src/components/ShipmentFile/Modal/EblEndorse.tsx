/**
 * @file EblEndorse.tsx
 * @description Dialog that endorses an eBL to a new holder: the holder's name and role.
 * @module @atlas/frontend/components/ShipmentFile/Modal/EblEndorse
 * @see docs/adr/0092-file-legs-documents-consolidations.md
 */

import { useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { useUiFeedbackStore } from "../../../store/useUiFeedbackStore";
import { useDialogFocus } from "../hooks/useDialogFocus";
import { useEndorseEbl } from "../hooks/useTransportDocuments";
import { documentErrorKey } from "../lib/index";
import {
  EBL_TARGET_ROLES,
  type EblTargetRole,
  type TransportDocument,
} from "../types/index";

export interface EblEndorseProps {
  fileId: string;
  doc: TransportDocument;
  returnFocusId?: string;
  onClose: () => void;
}

const INPUT =
  "w-full rounded border border-slate-700 bg-slate-950 px-2 py-1.5 text-sm text-slate-100";

export function EblEndorse({
  fileId,
  doc,
  returnFocusId,
  onClose,
}: EblEndorseProps) {
  const { t } = useTranslation();
  const pushToast = useUiFeedbackStore((s) => s.pushToast);
  const endorse = useEndorseEbl(fileId);
  const [toParty, setToParty] = useState("");
  const [toRole, setToRole] = useState<EblTargetRole>("BANK");
  const { panelRef, initialRef } = useDialogFocus<HTMLFormElement>({
    onClose,
    returnFocusId,
  });
  const k = "shipmentFile.documents.ebl";

  const submit = (event: FormEvent) => {
    event.preventDefault();
    endorse.mutate(
      { docId: doc.id, toParty: toParty.trim(), toRole },
      {
        onSuccess: () => {
          pushToast(t("shipmentFile.saved"), "success");
          onClose();
        },
      },
    );
  };

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/60 p-4">
      <form
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="ebl-endorse-title"
        onSubmit={submit}
        className="w-full max-w-md space-y-4 rounded-2xl border border-slate-700 bg-slate-900 p-6"
      >
        <h2 id="ebl-endorse-title" className="text-lg font-bold text-white">
          {t(`${k}.endorseTitle`)}
        </h2>
        <div className="space-y-1">
          <label htmlFor="ebl-endorse-party" className="text-xs text-slate-300">
            {t(`${k}.toParty`)}
          </label>
          <input
            id="ebl-endorse-party"
            ref={(node) => {
              initialRef.current = node;
            }}
            required
            maxLength={200}
            className={INPUT}
            value={toParty}
            onChange={(e) => setToParty(e.target.value)}
          />
        </div>
        <div className="space-y-1">
          <label htmlFor="ebl-endorse-role" className="text-xs text-slate-300">
            {t(`${k}.toRole`)}
          </label>
          <select
            id="ebl-endorse-role"
            className={INPUT}
            value={toRole}
            onChange={(e) => setToRole(e.target.value as EblTargetRole)}
          >
            {EBL_TARGET_ROLES.map((role) => (
              <option key={role} value={role}>
                {t(`${k}.role.${role}`)}
              </option>
            ))}
          </select>
        </div>
        {endorse.error && (
          <p role="alert" className="text-xs text-red-300">
            {t(documentErrorKey(endorse.error.message))}
          </p>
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
            disabled={endorse.isPending || !toParty.trim()}
            className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-indigo-500 disabled:opacity-40"
          >
            {t("shipmentFile.documents.actions.endorse")}
          </button>
        </div>
      </form>
    </div>
  );
}
