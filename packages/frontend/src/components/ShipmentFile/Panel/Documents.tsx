/**
 * @file Documents.tsx
 * @description Transport documents panel of the file workspace: documents grouped by level, register / new draft, and the edit, issue, amend, release, void and PDF actions of each row.
 * @module @atlas/frontend/components/ShipmentFile/Panel/Documents
 * @see docs/adr/0092-file-legs-documents-consolidations.md
 */

import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useUiFeedbackStore } from "../../../store/useUiFeedbackStore";
import {
  TransportDocumentDrawer,
  type DocumentDrawerMode,
} from "../Drawer/TransportDocument";
import { EblDrawer } from "../Drawer/Ebl";
import { downloadDocumentPdf } from "../hooks/index";
import { documentErrorKey, groupDocumentsByLevel } from "../lib/index";
import { DocumentStatusAction } from "../Modal/DocumentStatusAction";
import { IssueDocument } from "../Modal/IssueDocument";
import type { FileAggregate, TransportDocument } from "../types/index";
import { DocumentRow, type DocumentAction } from "./DocumentRow";

const TITLE_ID = "file-documents-title";

type Dialog =
  | { kind: "drawer"; mode: DocumentDrawerMode; doc?: TransportDocument }
  | { kind: "issue" | "release" | "void"; doc: TransportDocument }
  /** By id, so the drawer shows the document as the aggregate refreshes. */
  | { kind: "ebl"; docId: string };

export interface DocumentsProps {
  aggregate: FileAggregate;
}

export function Documents({ aggregate }: DocumentsProps) {
  const { t } = useTranslation();
  const pushToast = useUiFeedbackStore((s) => s.pushToast);
  const { file, legs, documents, editableLegSegments } = aggregate;
  const [dialog, setDialog] = useState<Dialog | null>(null);

  const canRegister = editableLegSegments.length > 0;
  const canDraft =
    canRegister &&
    (file.userRole === "FORWARDER" || file.userRole === "CARRIER");
  if (documents.length === 0 && !canRegister) return null;

  const fail = (err: Error) =>
    pushToast(t(documentErrorKey(err.message)), "error");
  const close = () => setDialog(null);
  const eblDoc =
    dialog?.kind === "ebl"
      ? documents.find((d) => d.id === dialog.docId && d.ebl)
      : undefined;

  const onAction = (action: DocumentAction, doc: TransportDocument) => {
    if (action === "ebl") {
      setDialog({ kind: "ebl", docId: doc.id });
    } else if (action === "edit" || action === "amend") {
      setDialog({ kind: "drawer", mode: action, doc });
    } else if (action === "downloadPdf") {
      downloadDocumentPdf(
        file.id,
        doc.id,
        `${doc.number ?? doc.documentType}.pdf`,
      ).catch(fail);
    } else {
      setDialog({ kind: action, doc });
    }
  };

  const btn =
    "rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-bold text-slate-200 hover:bg-slate-700";

  return (
    <section
      aria-labelledby={TITLE_ID}
      className="space-y-3 rounded-2xl border border-slate-800 bg-slate-900 p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2
          id={TITLE_ID}
          tabIndex={-1}
          className="text-sm font-bold text-white"
        >
          {t("shipmentFile.documents.title")}
        </h2>
        {canRegister && (
          <div className="flex gap-2">
            <button
              type="button"
              className={btn}
              onClick={() => setDialog({ kind: "drawer", mode: "register" })}
            >
              {t("shipmentFile.documents.actions.register")}
            </button>
            {canDraft && (
              <button
                type="button"
                className={btn}
                onClick={() => setDialog({ kind: "drawer", mode: "draft" })}
              >
                {t("shipmentFile.documents.actions.newDraft")}
              </button>
            )}
          </div>
        )}
      </div>
      {documents.length === 0 && (
        <p className="text-xs text-slate-400">
          {t("shipmentFile.documents.empty")}
        </p>
      )}
      {groupDocumentsByLevel(documents).map((group) => (
        <div key={group.level} className="space-y-2">
          <h3 className="text-[10px] font-bold uppercase tracking-widest text-slate-400">
            {t(`shipmentFile.documents.level.${group.level}`)}
          </h3>
          <ul className="space-y-2">
            {group.docs.map((doc) => (
              <DocumentRow
                key={doc.id}
                doc={doc}
                legs={legs}
                onAction={onAction}
              />
            ))}
          </ul>
        </div>
      ))}
      {dialog?.kind === "drawer" && (
        <TransportDocumentDrawer
          fileId={file.id}
          legs={legs}
          mode={dialog.mode}
          doc={dialog.doc}
          returnFocusId={TITLE_ID}
          onClose={close}
        />
      )}
      {dialog?.kind === "issue" && (
        <IssueDocument
          fileId={file.id}
          doc={dialog.doc}
          returnFocusId={TITLE_ID}
          onClose={close}
        />
      )}
      {(dialog?.kind === "release" || dialog?.kind === "void") && (
        <DocumentStatusAction
          fileId={file.id}
          doc={dialog.doc}
          kind={dialog.kind}
          returnFocusId={TITLE_ID}
          onClose={close}
        />
      )}
      {eblDoc && (
        <EblDrawer
          fileId={file.id}
          doc={eblDoc}
          returnFocusId={TITLE_ID}
          onClose={close}
        />
      )}
    </section>
  );
}
