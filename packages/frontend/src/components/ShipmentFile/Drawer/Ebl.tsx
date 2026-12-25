/**
 * @file Ebl.tsx
 * @description Side drawer with the eBL of one transport document: the eBL section plus the endorse and surrender dialogs it opens.
 * @module @atlas/frontend/components/ShipmentFile/Drawer/Ebl
 * @see docs/adr/0092-file-legs-documents-consolidations.md
 */

import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useDialogFocus } from "../hooks/useDialogFocus";
import { EblEndorse } from "../Modal/EblEndorse";
import { EblSurrender } from "../Modal/EblSurrender";
import type { TransportDocument } from "../types/index";
import { EblSection } from "./EblSection";

export interface EblDrawerProps {
  fileId: string;
  /** The live document from the file aggregate, so it refreshes after a transfer. */
  doc: TransportDocument;
  returnFocusId?: string;
  onClose: () => void;
}

const TITLE_ID = "ebl-drawer-title";
const RETURN_ID = "ebl-drawer-close";

export function EblDrawer({
  fileId,
  doc,
  returnFocusId,
  onClose,
}: EblDrawerProps) {
  const { t } = useTranslation();
  const [modal, setModal] = useState<"endorse" | "surrender" | null>(null);
  const { panelRef, initialRef } = useDialogFocus<HTMLDivElement>({
    onClose,
    returnFocusId,
    suspended: modal !== null,
  });
  const closeModal = () => setModal(null);

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/60">
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={TITLE_ID}
        className="h-full w-full max-w-md space-y-4 overflow-y-auto border-l border-slate-700 bg-slate-900 p-6"
      >
        <div className="flex items-start justify-between gap-2">
          <h2 id={TITLE_ID} className="text-lg font-bold text-white">
            {t(`shipmentFile.documents.type.${doc.documentType}`)}
            {doc.number ? ` · ${doc.number}` : ""}
          </h2>
          <button
            id={RETURN_ID}
            ref={(node) => {
              initialRef.current = node;
            }}
            type="button"
            onClick={onClose}
            className="rounded-lg border border-slate-700 px-3 py-1.5 text-xs font-bold text-slate-300 hover:bg-slate-800"
          >
            {t("shipmentFile.close")}
          </button>
        </div>
        <EblSection
          fileId={fileId}
          doc={doc}
          onEndorse={() => setModal("endorse")}
          onSurrender={() => setModal("surrender")}
        />
      </div>
      {modal === "endorse" && (
        <EblEndorse
          fileId={fileId}
          doc={doc}
          returnFocusId={RETURN_ID}
          onClose={closeModal}
        />
      )}
      {modal === "surrender" && (
        <EblSurrender
          fileId={fileId}
          doc={doc}
          returnFocusId={RETURN_ID}
          onClose={closeModal}
        />
      )}
    </div>
  );
}
