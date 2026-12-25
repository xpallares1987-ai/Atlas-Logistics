/**
 * @file DocumentRow.tsx
 * @description One transport document of the documents panel: type, number, status, release type, eBL holder role, leg range and the actions the server allows on it.
 * @module @atlas/frontend/components/ShipmentFile/Panel/DocumentRow
 * @see docs/adr/0092-file-legs-documents-consolidations.md
 */

import { useTranslation } from "react-i18next";
import { legRangeText } from "../lib/index";
import type {
  FileLeg,
  TransportDocument,
  TransportDocumentStatus,
} from "../types/index";

const STATUS_TONE: Record<TransportDocumentStatus, string> = {
  DRAFT: "border-slate-600 bg-slate-800 text-slate-200",
  ISSUED: "border-emerald-500/40 bg-emerald-500/10 text-emerald-300",
  RELEASED: "border-indigo-500/40 bg-indigo-500/10 text-indigo-300",
  VOID: "border-rose-500/40 bg-rose-500/10 text-rose-300",
};

export type DocumentAction =
  "edit" | "issue" | "amend" | "release" | "void" | "ebl" | "downloadPdf";

/** Button order of a row; `ebl` and `downloadPdf` are not server actions. */
const ACTIONS = ["edit", "issue", "amend", "release", "void"] as const;

export interface DocumentRowProps {
  doc: TransportDocument;
  legs: readonly FileLeg[];
  onAction: (action: DocumentAction, doc: TransportDocument) => void;
}

export function DocumentRow({ doc, legs, onAction }: DocumentRowProps) {
  const { t } = useTranslation();
  const titleId = `file-document-${doc.id}`;
  const range = legRangeText(legs, doc.fromLegId, doc.toLegId, t);
  const actions: DocumentAction[] = [
    ...ACTIONS.filter((action) => doc.actions[action]),
    ...(doc.ebl ? (["ebl"] as const) : []),
    ...(doc.pdfDocumentId ? (["downloadPdf"] as const) : []),
  ];
  return (
    <li
      data-testid="file-document-row"
      className="flex flex-wrap items-start justify-between gap-3 rounded-xl border border-slate-700 bg-slate-950/40 p-3"
    >
      <div className="space-y-0.5 text-xs">
        <p id={titleId} className="font-semibold text-slate-100">
          {t(`shipmentFile.documents.type.${doc.documentType}`)}
          <span className="ml-2 text-slate-300">
            {doc.number ?? t("shipmentFile.documents.status.DRAFT")}
          </span>
        </p>
        <p className="flex flex-wrap items-center gap-2 text-slate-300">
          <span
            className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${STATUS_TONE[doc.status]}`}
          >
            {t(`shipmentFile.documents.status.${doc.status}`)}
          </span>
          {doc.revision > 0 && (
            <span>
              {t("shipmentFile.documents.amendment", { n: doc.revision })}
            </span>
          )}
          {doc.ebl && (
            <span className="rounded-full border border-amber-500/40 bg-amber-500/10 px-2 py-0.5 text-[10px] font-semibold text-amber-300">
              {t(
                `shipmentFile.documents.ebl.role.${doc.ebl.currentHolderRole}`,
              )}
            </span>
          )}
          {doc.releaseType && (
            <span>
              {t(`shipmentFile.documents.releaseType.${doc.releaseType}`)}
            </span>
          )}
        </p>
        {range && <p className="text-slate-400">{range}</p>}
      </div>
      <div className="flex flex-wrap gap-1">
        {actions.map((action) => (
          <button
            key={action}
            type="button"
            aria-describedby={titleId}
            onClick={() => onAction(action, doc)}
            className="rounded border border-slate-600 px-2 py-1 text-xs font-bold text-slate-200 hover:bg-slate-800"
          >
            {t(`shipmentFile.documents.actions.${action}`)}
          </button>
        ))}
      </div>
    </li>
  );
}
