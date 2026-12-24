/**
 * @file IssueDocument.tsx
 * @description Confirmation that shows the number a draft would take, issues it and then offers its PDF.
 * @module @atlas/frontend/components/ShipmentFile/Modal/IssueDocument
 * @see docs/adr/0092-file-legs-documents-consolidations.md
 */

import { useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { useUiFeedbackStore } from "../../../store/useUiFeedbackStore";
import { useDialogFocus } from "../hooks/useDialogFocus";
import {
  downloadDocumentPdf,
  useIssueDocument,
  useIssuePreview,
} from "../hooks/useTransportDocuments";
import { documentErrorKey } from "../lib/index";
import type { TransportDocument } from "../types/index";

export interface IssueDocumentProps {
  fileId: string;
  doc: TransportDocument;
  returnFocusId?: string;
  onClose: () => void;
}

export function IssueDocument({
  fileId,
  doc,
  returnFocusId,
  onClose,
}: IssueDocumentProps) {
  const { t } = useTranslation();
  const pushToast = useUiFeedbackStore((s) => s.pushToast);
  const issue = useIssueDocument(fileId);
  // An issued document has no next number: the invalidation that follows an
  // issue must not refetch the preview.
  const preview = useIssuePreview(
    fileId,
    doc.id,
    !issue.isPending && !issue.isSuccess,
  );
  const { panelRef, initialRef } = useDialogFocus<HTMLDivElement>({
    onClose,
    returnFocusId,
  });
  const downloadRef = useRef<HTMLButtonElement>(null);
  const issued = issue.data;

  // The confirm button goes away once issued; focus moves to the download.
  useEffect(() => {
    if (issued) downloadRef.current?.focus();
  }, [issued]);

  const type = t(`shipmentFile.documents.type.${doc.documentType}`);
  const error = issue.error ?? (issued ? null : preview.error);
  const download = () => {
    if (!issued) return;
    downloadDocumentPdf(
      fileId,
      doc.id,
      `${issued.number ?? doc.documentType}.pdf`,
    ).catch((err: Error) =>
      pushToast(t(documentErrorKey(err.message)), "error"),
    );
  };

  const primary =
    "rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-indigo-500 disabled:opacity-40";

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="issue-document-title"
        className="w-full max-w-md space-y-4 rounded-2xl border border-slate-700 bg-slate-900 p-6"
      >
        <h2 id="issue-document-title" className="text-lg font-bold text-white">
          {t("shipmentFile.documents.modal.issueTitle")}
        </h2>
        <p role="status" className="text-sm text-slate-200">
          {issued
            ? t("shipmentFile.documents.modal.issued", {
                type,
                number: issued.number,
              })
            : preview.data
              ? t("shipmentFile.documents.confirmIssue", {
                  type,
                  number: preview.data.number,
                })
              : !error && t("shipmentFile.loading")}
        </p>
        {error && (
          <p role="alert" className="text-xs text-red-300">
            {t(documentErrorKey(error.message))}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <button
            ref={(node) => {
              initialRef.current = node;
            }}
            type="button"
            onClick={onClose}
            className="rounded-lg border border-slate-700 px-3 py-1.5 text-xs font-bold text-slate-300 hover:bg-slate-800"
          >
            {t("shipmentFile.close")}
          </button>
          {issued ? (
            <button
              ref={downloadRef}
              type="button"
              onClick={download}
              className={primary}
            >
              {t("shipmentFile.documents.actions.downloadPdf")}
            </button>
          ) : (
            <button
              type="button"
              onClick={() => issue.mutate(doc.id)}
              disabled={!preview.data || issue.isPending}
              className={primary}
            >
              {t("shipmentFile.documents.actions.issue")}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
