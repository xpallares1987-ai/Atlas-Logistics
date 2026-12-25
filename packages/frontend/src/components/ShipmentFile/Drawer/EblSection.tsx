/**
 * @file EblSection.tsx
 * @description eBL section of a transport document: current holder and role, record status, the ledger blocks, chain verification, and the endorse and surrender actions the server allows.
 * @module @atlas/frontend/components/ShipmentFile/Drawer/EblSection
 * @see docs/adr/0092-file-legs-documents-consolidations.md
 */

import { useTranslation } from "react-i18next";
import { useEbl, useVerifyEbl } from "../hooks/useTransportDocuments";
import { documentErrorKey } from "../lib/index";
import type {
  EblChainVerification,
  EblLedger,
  TransportDocument,
} from "../types/index";

// ==== 1. VIEW ====

export interface EblSectionViewProps {
  doc: TransportDocument;
  /** Undefined while the ledger loads. */
  ledger: EblLedger | undefined;
  /** Result of the last verification; null before the first one. */
  verification: EblChainVerification | null;
  verifying: boolean;
  verifyError?: Error | null;
  onVerify: () => void;
  onEndorse: () => void;
  onSurrender: () => void;
}

const BUTTON =
  "rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-bold text-slate-200 hover:bg-slate-700 disabled:opacity-40";

/** Stateless rendering of the section; the container below feeds it. */
export function EblSectionView({
  doc,
  ledger,
  verification,
  verifying,
  verifyError,
  onVerify,
  onEndorse,
  onSurrender,
}: EblSectionViewProps) {
  const { t } = useTranslation();
  const ebl = doc.ebl;
  if (!ebl) return null;
  const k = "shipmentFile.documents.ebl";

  return (
    <section aria-labelledby="ebl-section-title" className="space-y-3">
      <h3 id="ebl-section-title" className="text-sm font-bold text-white">
        {t(`${k}.title`)}
      </h3>
      <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-xs">
        <dt className="text-slate-400">{t(`${k}.holder`)}</dt>
        <dd className="text-slate-100">{ebl.currentHolder}</dd>
        <dt className="text-slate-400">{t(`${k}.holderRole`)}</dt>
        <dd className="text-slate-100">
          {t(`${k}.role.${ebl.currentHolderRole}`)}
        </dd>
        <dt className="text-slate-400">{t(`${k}.recordStatus`)}</dt>
        <dd className="text-slate-100">{t(`${k}.status.${ebl.status}`)}</dd>
        <dt className="text-slate-400">{t(`${k}.endorsements`)}</dt>
        <dd className="text-slate-100">{ebl.totalEndorsements}</dd>
      </dl>
      <h4 className="text-[10px] font-bold uppercase tracking-widest text-slate-400">
        {t(`${k}.ledger`)}
      </h4>
      {ledger ? (
        <ol className="space-y-1 text-xs">
          {ledger.blocks.map((block) => (
            <li
              key={block.id}
              className="rounded border border-slate-800 bg-slate-950/40 px-2 py-1"
            >
              <p className="text-slate-100">
                {`#${block.blockNumber} · ${t(`${k}.transfer.${block.transferType}`)}`}
              </p>
              <p className="text-slate-300">
                {`${block.fromParty} → ${block.toParty}`}
              </p>
              <p className="text-slate-400">
                {new Date(block.timestamp).toLocaleString()}
              </p>
            </li>
          ))}
        </ol>
      ) : (
        <p className="text-xs text-slate-400">{t(`${k}.loading`)}</p>
      )}
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          className={BUTTON}
          disabled={verifying}
          onClick={onVerify}
        >
          {t(verifying ? `${k}.verifying` : `${k}.verify`)}
        </button>
        {doc.actions.endorse && (
          <button type="button" className={BUTTON} onClick={onEndorse}>
            {t("shipmentFile.documents.actions.endorse")}
          </button>
        )}
        {doc.actions.surrender && (
          <button type="button" className={BUTTON} onClick={onSurrender}>
            {t("shipmentFile.documents.actions.surrender")}
          </button>
        )}
      </div>
      <p role="status" className="text-xs">
        {verification &&
          (verification.isValid ? (
            <span className="text-emerald-300">
              {t(`${k}.verified`, { n: verification.totalBlocks })}
            </span>
          ) : (
            <span className="text-rose-300">
              {verification.corruptedBlockNumber
                ? t(`${k}.corrupted`, { n: verification.corruptedBlockNumber })
                : t(`${k}.invalid`)}
            </span>
          ))}
      </p>
      {verifyError && (
        <p role="alert" className="text-xs text-red-300">
          {t(documentErrorKey(verifyError.message))}
        </p>
      )}
    </section>
  );
}

// ==== 2. CONTAINER ====

export interface EblSectionProps {
  fileId: string;
  doc: TransportDocument;
  onEndorse: () => void;
  onSurrender: () => void;
}

/** Loads the ledger and runs the verification for the view. */
export function EblSection({
  fileId,
  doc,
  onEndorse,
  onSurrender,
}: EblSectionProps) {
  const ledger = useEbl(fileId, doc.id, Boolean(doc.ebl));
  const verify = useVerifyEbl(fileId);
  return (
    <EblSectionView
      doc={doc}
      ledger={ledger.data}
      verification={verify.data ?? null}
      verifying={verify.isPending}
      verifyError={verify.error ?? ledger.error}
      onVerify={() => verify.mutate(doc.id)}
      onEndorse={onEndorse}
      onSurrender={onSurrender}
    />
  );
}
