/**
 * @file StatusTimeline.tsx
 * @description Displays the append-only B2B e-invoice lifecycle timeline, explicit event source (MESSAGE/USER/SYSTEM), reporting schedule notice, and replacement guidance on REJECTED invoices.
 * @module @atlas/frontend/components/Einvoicing/Panel/StatusTimeline
 * @see docs/superpowers/specs/2026-12-26-b2b-einvoicing-phase-4-status-design.md
 */
import { useTranslation } from "react-i18next";
import type {
  EinvoicingDocumentStatusView,
  EinvoicingLifecycleState,
} from "../types";

export interface StatusTimelineProps {
  status: EinvoicingDocumentStatusView;
  onAccept?: () => void;
  onReject?: () => void;
  onRecordPayment?: () => void;
  onCreateReplacement?: (rejectedCode: string) => void;
}

const STATE_BADGE_CLASSES: Record<EinvoicingLifecycleState, string> = {
  DRAFT: "bg-slate-700 text-white",
  ISSUED: "bg-sky-800 text-white",
  ACCEPTED: "bg-emerald-800 text-white",
  REJECTED: "bg-rose-800 text-white",
  PAID_IN_FULL: "bg-teal-800 text-white",
};

export function StatusTimeline({
  status,
  onAccept,
  onReject,
  onRecordPayment,
  onCreateReplacement,
}: StatusTimelineProps) {
  const { t } = useTranslation();
  const current = status.state.currentState;
  const canAcceptOrReject = current === "ISSUED";
  const canRecordPayment = current === "ISSUED" || current === "ACCEPTED";

  return (
    <section
      aria-labelledby="einvoicing-status-title"
      className="rounded-2xl border border-slate-800 bg-slate-900/60 p-5 space-y-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2
            id="einvoicing-status-title"
            className="text-sm font-bold uppercase tracking-wide text-slate-200"
          >
            {t("einvoicing.status.title")}
          </h2>
          <p className="text-xs text-slate-400 mt-0.5">
            {status.uniqueInvoiceCode}
          </p>
        </div>
        <span
          className={`inline-flex items-center rounded-full px-3 py-1 text-xs font-semibold ${STATE_BADGE_CLASSES[current]}`}
        >
          {t(`einvoicing.status.states.${current}`)}
        </span>
      </div>

      {!status.reporting.statusReportingRequired && (
        <div
          role="note"
          className="rounded-lg border border-amber-300/40 bg-amber-200 px-3 py-2 text-xs font-medium text-amber-950"
        >
          {status.reporting.statusReportingFrom
            ? t("einvoicing.status.reportingNotYetDue", {
                date: status.reporting.statusReportingFrom,
              })
            : t("einvoicing.status.reportingProfileIncomplete")}
        </div>
      )}

      {status.state.dueDate && (
        <p className="text-xs text-slate-300">
          {t("einvoicing.status.dueDate", { date: status.state.dueDate })}
        </p>
      )}

      {status.replacesInvoiceCode && (
        <p className="text-xs text-slate-300">
          {t("einvoicing.status.replacesInvoice", {
            code: status.replacesInvoiceCode,
          })}
        </p>
      )}

      {current === "REJECTED" && (
        <div className="rounded-lg border border-rose-700/50 bg-rose-950/50 p-3 space-y-2">
          <p className="text-xs text-slate-200">
            {t("einvoicing.status.rejectedGuidance")}
          </p>
          {onCreateReplacement && (
            <button
              type="button"
              onClick={() => onCreateReplacement(status.uniqueInvoiceCode)}
              className="rounded-lg bg-rose-800 px-3 py-1.5 text-xs font-semibold text-white hover:bg-rose-700 focus:outline-none focus:ring-2 focus:ring-rose-400"
            >
              {t("einvoicing.status.issueReplacement")}
            </button>
          )}
        </div>
      )}

      <div className="flex flex-wrap gap-2">
        {canAcceptOrReject && onAccept && (
          <button
            type="button"
            onClick={onAccept}
            className="rounded-lg bg-emerald-800 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 focus:outline-none focus:ring-2 focus:ring-emerald-400"
          >
            {t("einvoicing.status.actions.accept")}
          </button>
        )}
        {canAcceptOrReject && onReject && (
          <button
            type="button"
            onClick={onReject}
            className="rounded-lg bg-rose-800 px-3 py-1.5 text-xs font-semibold text-white hover:bg-rose-700 focus:outline-none focus:ring-2 focus:ring-rose-400"
          >
            {t("einvoicing.status.actions.reject")}
          </button>
        )}
        {canRecordPayment && onRecordPayment && (
          <button
            type="button"
            onClick={onRecordPayment}
            className="rounded-lg bg-teal-800 px-3 py-1.5 text-xs font-semibold text-white hover:bg-teal-700 focus:outline-none focus:ring-2 focus:ring-teal-400"
          >
            {t("einvoicing.status.actions.recordPayment")}
          </button>
        )}
      </div>

      {status.events.length === 0 ? (
        <p className="text-xs text-slate-400">
          {t("einvoicing.status.emptyTimeline")}
        </p>
      ) : (
        <ol className="space-y-2 border-l border-slate-700 pl-4">
          {status.events.map((ev) => (
            <li key={ev.id} className="space-y-0.5 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-semibold text-slate-100">
                  {t(`einvoicing.status.events.${ev.eventType}`)}
                </span>
                <span className="rounded bg-slate-800 px-2 py-0.5 text-[11px] font-medium text-slate-300">
                  {t(`einvoicing.status.sources.${ev.source}`)}
                </span>
                {!ev.applied && (
                  <span className="rounded bg-amber-200 px-2 py-0.5 text-[11px] font-semibold text-amber-950">
                    {t("einvoicing.status.bufferedOutOfOrder")}
                  </span>
                )}
                <span className="text-slate-400">{ev.effectiveDate}</span>
              </div>
              {ev.dueDate && (
                <p className="text-slate-400">
                  {t("einvoicing.status.dueDate", { date: ev.dueDate })}
                </p>
              )}
              {ev.reason && <p className="text-slate-300">{ev.reason}</p>}
              {ev.actorUserId && (
                <p className="text-slate-400">
                  {t("einvoicing.status.actor", { actor: ev.actorUserId })}
                </p>
              )}
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

export default StatusTimeline;
