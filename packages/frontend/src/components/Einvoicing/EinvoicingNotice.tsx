/**
 * @file EinvoicingNotice.tsx
 * @description Dashboard notice that tells the company when mandatory B2B e-invoicing applies to it, or asks for the inputs when they are missing. Reads GET /api/einvoicing/profile; renders nothing while loading or on error.
 * @module @atlas/frontend/components/Einvoicing/EinvoicingNotice
 * @see docs/superpowers/specs/2026-12-26-b2b-einvoicing-phase-1-scope-design.md
 */
import { useTranslation } from "react-i18next";
import { useApiQuery } from "../../hooks/useApiQuery";
import { describeEinvoicingNotice } from "./lib/einvoicingNotice";
import type { EinvoicingProfileView } from "./types";

function formatDate(iso: string, locale: string): string {
  return new Date(`${iso}T00:00:00Z`).toLocaleDateString(locale, {
    timeZone: "UTC",
    year: "numeric",
    month: "long",
    day: "numeric",
  });
}

export function EinvoicingNotice() {
  const { t, i18n } = useTranslation();
  const query = useApiQuery<EinvoicingProfileView>(
    ["einvoicing", "profile"],
    "/api/einvoicing/profile",
  );
  if (!query.data) return null;

  const notice = describeEinvoicingNotice(query.data);
  const locale = i18n.language;

  return (
    <section
      aria-labelledby="einvoicing-notice-title"
      className="rounded-2xl border border-slate-800 bg-slate-900/60 p-5 space-y-2"
    >
      <h2
        id="einvoicing-notice-title"
        className="text-sm font-bold uppercase tracking-wide text-slate-300"
      >
        {t("einvoicing.notice.title")}
      </h2>
      {notice.kind === "INCOMPLETE" ? (
        <p className="text-sm text-slate-400">
          {t("einvoicing.notice.incomplete")}
        </p>
      ) : (
        <div className="space-y-1 text-sm text-slate-200">
          <p>
            {t("einvoicing.notice.issueFrom", {
              date: formatDate(notice.issueReceiveFrom, locale),
            })}
          </p>
          {notice.statusReportingFrom && (
            <p>
              {t("einvoicing.notice.reportingFrom", {
                date: formatDate(notice.statusReportingFrom, locale),
              })}
            </p>
          )}
          {notice.pdfCompanionUntil && (
            <p className="text-slate-400">
              {t("einvoicing.notice.pdfUntil", {
                date: formatDate(notice.pdfCompanionUntil, locale),
              })}
            </p>
          )}
        </div>
      )}
    </section>
  );
}

export default EinvoicingNotice;
