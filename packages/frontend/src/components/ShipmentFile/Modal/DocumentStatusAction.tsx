/**
 * @file DocumentStatusAction.tsx
 * @description Modal that releases a transport document, with an optional date, voids it, with a required reason, or confirms an amendment.
 * @module @atlas/frontend/components/ShipmentFile/Modal/DocumentStatusAction
 * @see docs/adr/0092-file-legs-documents-consolidations.md
 */

import { useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { useUiFeedbackStore } from "../../../store/useUiFeedbackStore";
import { useForceCapacity } from "../../Consolidation/hooks/useCosting";
import { ForceCapacity } from "../../Consolidation/Modal/ForceCapacity";
import type { CapacityForce } from "../../Consolidation/types/index";
import { useDialogFocus } from "../hooks/useDialogFocus";
import {
  useAmendDocument,
  useReleaseDocument,
  useVoidDocument,
} from "../hooks/useTransportDocuments";
import { documentErrorKey, fromDatetimeLocal } from "../lib/index";
import type { AmendDocumentChanges, TransportDocument } from "../types/index";

export interface DocumentStatusActionProps {
  fileId: string;
  doc: TransportDocument;
  kind: "release" | "void" | "amend";
  /** Kind `amend`: the fields to change; none seals the same content again. */
  changes?: AmendDocumentChanges;
  returnFocusId?: string;
  onClose: () => void;
  /** Called instead of `onClose` once the action has succeeded. */
  onDone?: () => void;
}

export function DocumentStatusAction({
  fileId,
  doc,
  kind,
  changes,
  returnFocusId,
  onClose,
  onDone,
}: DocumentStatusActionProps) {
  const { t } = useTranslation();
  const pushToast = useUiFeedbackStore((s) => s.pushToast);
  const amend = useAmendDocument(fileId);
  const release = useReleaseDocument(fileId);
  const voiding = useVoidDocument(fileId);
  const [value, setValue] = useState("");
  const force = useForceCapacity();
  const { panelRef, initialRef } = useDialogFocus<HTMLFormElement>({
    onClose,
    returnFocusId,
    suspended: force.prompt !== null,
  });

  const isVoid = kind === "void";
  const isAmend = kind === "amend";
  const pending = amend.isPending || release.isPending || voiding.isPending;
  const error = amend.error ?? release.error ?? voiding.error;
  const type = t(`shipmentFile.documents.type.${doc.documentType}`);

  const options = {
    onSuccess: () => {
      pushToast(t("shipmentFile.saved"), "success");
      (onDone ?? onClose)();
    },
  };
  const sendAmend = (fields: CapacityForce = {}) =>
    amend.mutate(
      { docId: doc.id, ...changes, ...fields },
      {
        ...options,
        onError: (err) => {
          force.intercept(err, sendAmend);
        },
      },
    );

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (isAmend) {
      sendAmend();
    } else if (isVoid) {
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
        aria-describedby={isAmend ? "document-action-question" : undefined}
        onSubmit={submit}
        className="w-full max-w-md space-y-4 rounded-2xl border border-slate-700 bg-slate-900 p-6"
      >
        <h2 id="document-action-title" className="text-lg font-bold text-white">
          {t(`shipmentFile.documents.modal.${kind}Title`)}
        </h2>
        {isAmend ? (
          <p id="document-action-question" className="text-sm text-slate-200">
            {t("shipmentFile.documents.modal.amendConfirm", {
              type,
              number: doc.number,
              n: doc.revision + 1,
            })}
          </p>
        ) : (
          <p className="text-xs text-slate-400">
            {type}
            {doc.number ? ` · ${doc.number}` : ""}
          </p>
        )}
        {!isAmend && (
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
        )}
        {error && (
          <p role="alert" className="text-xs text-red-300">
            {t(documentErrorKey(error.message))}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <button
            ref={(node) => {
              if (isAmend) initialRef.current = node;
            }}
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
      {force.prompt && (
        <ForceCapacity prompt={force.prompt} onClose={force.close} />
      )}
    </div>
  );
}
