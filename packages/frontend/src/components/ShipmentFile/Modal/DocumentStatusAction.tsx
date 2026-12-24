/**
 * @file DocumentStatusAction.tsx
 * @description Modal that releases a transport document, with an optional date, or voids it, with a required reason.
 * @module @atlas/frontend/components/ShipmentFile/Modal/DocumentStatusAction
 * @see docs/adr/0092-file-legs-documents-consolidations.md
 */

import { useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { useUiFeedbackStore } from "../../../store/useUiFeedbackStore";
import { useDialogFocus } from "../hooks/useDialogFocus";
import {
  useReleaseDocument,
  useVoidDocument,
} from "../hooks/useTransportDocuments";
import { documentErrorKey, fromDatetimeLocal } from "../lib/index";
import type { TransportDocument } from "../types/index";

export interface DocumentStatusActionProps {
  fileId: string;
  doc: TransportDocument;
  kind: "release" | "void";
  returnFocusId?: string;
  onClose: () => void;
}

export function DocumentStatusAction({
  fileId,
  doc,
  kind,
  returnFocusId,
  onClose,
}: DocumentStatusActionProps) {
  const { t } = useTranslation();
  const pushToast = useUiFeedbackStore((s) => s.pushToast);
  const release = useReleaseDocument(fileId);
  const voiding = useVoidDocument(fileId);
  const [value, setValue] = useState("");
  const { panelRef, initialRef } = useDialogFocus<HTMLFormElement>({
    onClose,
    returnFocusId,
  });

  const isVoid = kind === "void";
  const pending = release.isPending || voiding.isPending;
  const error = release.error ?? voiding.error;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const options = {
      onSuccess: () => {
        pushToast(t("shipmentFile.saved"), "success");
        onClose();
      },
    };
    if (isVoid) {
      voiding.mutate({ docId: doc.id, reason: value.trim() }, options);
    } else {
      release.mutate(
        { docId: doc.id, releasedAt: fromDatetimeLocal(value) },
        options,
      );
    }
  };

  const input =
    "w-full rounded border border-slate-700 bg-slate-950 px-2 py-1.5 text-sm text-slate-100";

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
      <form
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="document-action-title"
        onSubmit={submit}
        className="w-full max-w-md space-y-4 rounded-2xl border border-slate-700 bg-slate-900 p-6"
      >
        <h2 id="document-action-title" className="text-lg font-bold text-white">
          {t(
            isVoid
              ? "shipmentFile.documents.modal.voidTitle"
              : "shipmentFile.documents.modal.releaseTitle",
          )}
        </h2>
        <p className="text-xs text-slate-400">
          {t(`shipmentFile.documents.type.${doc.documentType}`)}
          {doc.number ? ` · ${doc.number}` : ""}
        </p>
        <div className="space-y-1">
          <label
            htmlFor="document-action-value"
            className="text-xs text-slate-300"
          >
            {t(
              isVoid
                ? "shipmentFile.documents.voidReason"
                : "shipmentFile.documents.field.releasedAt",
            )}
          </label>
          {isVoid ? (
            <textarea
              id="document-action-value"
              ref={(node) => {
                initialRef.current = node;
              }}
              required
              maxLength={500}
              rows={3}
              className={input}
              value={value}
              onChange={(e) => setValue(e.target.value)}
            />
          ) : (
            <input
              id="document-action-value"
              ref={(node) => {
                initialRef.current = node;
              }}
              type="datetime-local"
              aria-describedby="document-action-help"
              className={input}
              value={value}
              onChange={(e) => setValue(e.target.value)}
            />
          )}
          {!isVoid && (
            <p id="document-action-help" className="text-xs text-slate-400">
              {t("shipmentFile.documents.modal.releaseHelp")}
            </p>
          )}
        </div>
        {error && (
          <p role="alert" className="text-xs text-red-300">
            {t(documentErrorKey(error.message))}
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
            disabled={pending || (isVoid && !value.trim())}
            className={`rounded-lg px-3 py-1.5 text-xs font-bold text-white disabled:opacity-40 ${
              isVoid
                ? "bg-rose-600 hover:bg-rose-500"
                : "bg-indigo-600 hover:bg-indigo-500"
            }`}
          >
            {t(`shipmentFile.documents.actions.${kind}`)}
          </button>
        </div>
      </form>
    </div>
  );
}
