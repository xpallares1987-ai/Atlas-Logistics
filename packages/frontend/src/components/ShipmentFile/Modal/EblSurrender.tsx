/**
 * @file EblSurrender.tsx
 * @description Dialog that surrenders an eBL to the carrier. The server may ask for a passkey step-up; a cancelled prompt keeps the dialog open, and a user without a passkey is pointed to the security settings.
 * @module @atlas/frontend/components/ShipmentFile/Modal/EblSurrender
 * @see docs/adr/0092-file-legs-documents-consolidations.md
 */

import { useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { useUiFeedbackStore } from "../../../store/useUiFeedbackStore";
import { useDialogFocus } from "../hooks/useDialogFocus";
import { useSurrenderEbl } from "../hooks/useTransportDocuments";
import { documentErrorKey } from "../lib/index";
import type { TransportDocument } from "../types/index";

export interface EblSurrenderProps {
  fileId: string;
  doc: TransportDocument;
  returnFocusId?: string;
  onClose: () => void;
}

/** Copy key of a surrender failure; a cancelled passkey prompt is not a server error. */
function surrenderErrorKey(error: Error): string {
  if (error.name === "NotAllowedError" || error.name === "AbortError") {
    return "shipmentFile.documents.ebl.stepUpCancelled";
  }
  return documentErrorKey(error.message);
}

export function EblSurrender({
  fileId,
  doc,
  returnFocusId,
  onClose,
}: EblSurrenderProps) {
  const { t } = useTranslation();
  const pushToast = useUiFeedbackStore((s) => s.pushToast);
  const surrender = useSurrenderEbl(fileId);
  const [notes, setNotes] = useState("");
  const { panelRef, initialRef } = useDialogFocus<HTMLFormElement>({
    onClose,
    returnFocusId,
  });
  const k = "shipmentFile.documents.ebl";
  const error = surrender.error;
  const noPasskey = error?.message === "EBL_PASSKEY_NOT_REGISTERED";

  const submit = (event: FormEvent) => {
    event.preventDefault();
    surrender.mutate(
      { docId: doc.id, notes: notes.trim() || undefined },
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
        aria-labelledby="ebl-surrender-title"
        aria-describedby="ebl-surrender-help"
        onSubmit={submit}
        className="w-full max-w-md space-y-4 rounded-2xl border border-slate-700 bg-slate-900 p-6"
      >
        <h2 id="ebl-surrender-title" className="text-lg font-bold text-white">
          {t(`${k}.surrenderTitle`)}
        </h2>
        <p id="ebl-surrender-help" className="text-sm text-slate-200">
          {t(`${k}.surrenderHelp`)}
        </p>
        <div className="space-y-1">
          <label
            htmlFor="ebl-surrender-notes"
            className="text-xs text-slate-300"
          >
            {t(`${k}.notes`)}
          </label>
          <textarea
            id="ebl-surrender-notes"
            ref={(node) => {
              initialRef.current = node;
            }}
            maxLength={500}
            rows={3}
            className="w-full rounded border border-slate-700 bg-slate-950 px-2 py-1.5 text-sm text-slate-100"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
          />
        </div>
        {error && (
          <div role="alert" className="space-y-1 text-xs text-red-300">
            <p>{t(surrenderErrorKey(error))}</p>
            {noPasskey && (
              <p>
                {t(`${k}.passkeyHint`)}{" "}
                <Link
                  to="/settings#security"
                  className="font-bold text-indigo-300 underline"
                >
                  {t(`${k}.passkeyLink`)}
                </Link>
              </p>
            )}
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
            disabled={surrender.isPending}
            className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-indigo-500 disabled:opacity-40"
          >
            {t("shipmentFile.documents.actions.surrender")}
          </button>
        </div>
      </form>
    </div>
  );
}
