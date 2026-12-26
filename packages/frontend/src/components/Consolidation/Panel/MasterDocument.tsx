/**
 * @file MasterDocument.tsx
 * @description Master-document panel of the consolidation workspace: the MBL / SWB / MAWB the carrier issued, or a short form to register it.
 * @module @atlas/frontend/components/Consolidation/Panel/MasterDocument
 * @see docs/adr/0092-file-legs-documents-consolidations.md
 */

import { useState } from "react";
import type { FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { useUiFeedbackStore } from "../../../store/useUiFeedbackStore";
import { useAddMasterDocument } from "../hooks/useConsolidations";
import { consolidationErrorKey } from "../lib/consolidations";
import {
  MASTER_DOCUMENT_TYPES,
  type MasterDocument as MasterDocumentView,
  type MasterDocumentType,
} from "../types/index";

export interface MasterDocumentProps {
  consolidationId: string;
  document: MasterDocumentView | null;
  canEdit: boolean;
}

const field =
  "rounded border border-slate-700 bg-slate-950 px-2 py-1.5 text-sm text-slate-100";

export function MasterDocument({
  consolidationId,
  document,
  canEdit,
}: MasterDocumentProps) {
  const { t } = useTranslation();
  const pushToast = useUiFeedbackStore((s) => s.pushToast);
  const add = useAddMasterDocument(consolidationId);
  const [type, setType] = useState<MasterDocumentType>("MBL");
  const [number, setNumber] = useState("");

  const submit = (event: FormEvent) => {
    event.preventDefault();
    add.mutate(
      {
        level: "MASTER",
        documentType: type,
        number: number.trim(),
        status: "ISSUED",
      },
      {
        onSuccess: () => {
          setNumber("");
          pushToast(t("consolidations.masterSaved"), "success");
        },
        onError: (err) =>
          pushToast(t(consolidationErrorKey(err.message)), "error"),
      },
    );
  };

  return (
    <section
      aria-labelledby="cons-master-title"
      className="space-y-3 rounded-2xl border border-slate-800 bg-slate-900 p-4"
    >
      <h2 id="cons-master-title" className="text-sm font-bold text-white">
        {t("consolidations.masterDocument")}
      </h2>
      {document ? (
        <p className="text-xs text-slate-200">
          <span className="font-semibold">{document.documentType}</span>{" "}
          {document.number ?? "—"} · {document.status}
        </p>
      ) : (
        <p className="text-xs text-slate-400">{t("consolidations.noMaster")}</p>
      )}
      {!document && canEdit && (
        <form onSubmit={submit} className="flex flex-wrap items-end gap-2">
          <div className="flex flex-col gap-1">
            <label
              htmlFor="cons-master-type"
              className="text-xs text-slate-300"
            >
              {t("consolidations.documentType")}
            </label>
            <select
              id="cons-master-type"
              className={field}
              value={type}
              onChange={(e) => setType(e.target.value as MasterDocumentType)}
            >
              {MASTER_DOCUMENT_TYPES.map((d) => (
                <option key={d} value={d}>
                  {d}
                </option>
              ))}
            </select>
          </div>
          <div className="flex flex-col gap-1">
            <label
              htmlFor="cons-master-number"
              className="text-xs text-slate-300"
            >
              {t("consolidations.documentNumber")}
            </label>
            <input
              id="cons-master-number"
              className={field}
              value={number}
              onChange={(e) => setNumber(e.target.value)}
            />
          </div>
          <button
            type="submit"
            disabled={!number.trim() || add.isPending}
            className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-indigo-500 disabled:opacity-40"
          >
            {t("consolidations.registerMaster")}
          </button>
        </form>
      )}
    </section>
  );
}
