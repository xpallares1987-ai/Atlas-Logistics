/**
 * @file einvoicingNotice.ts
 * @description Pure mapping from the e-invoicing profile view to what the dashboard notice shows. Keeps the rendering component free of rule logic.
 * @module @atlas/frontend/components/Einvoicing/lib/einvoicingNotice
 * @see docs/superpowers/specs/2026-12-26-b2b-einvoicing-phase-1-scope-design.md
 */
import type { EinvoicingChannelMode, EinvoicingProfileView } from "../types";

export type EinvoicingNotice =
  | { kind: "INCOMPLETE" }
  | {
      kind: "DETERMINED";
      issueReceiveFrom: string;
      /** Set only when status reporting starts on a different date than issuing. */
      statusReportingFrom: string | null;
      pdfCompanionUntil: string | null;
      channelMode: EinvoicingChannelMode | null;
    };

/**
 * Chooses the notice for one company. INCOMPLETE asks for the missing inputs; DETERMINED shows the issuing date and, when different, the status reporting date.
 * @param view Profile view from the API.
 */
export function describeEinvoicingNotice(
  view: EinvoicingProfileView,
): EinvoicingNotice {
  const a = view.applicability;
  if (a.status !== "DETERMINED" || a.issueReceiveFrom === null) {
    return { kind: "INCOMPLETE" };
  }
  const reporting =
    a.statusReportingFrom !== null &&
    a.statusReportingFrom !== a.issueReceiveFrom
      ? a.statusReportingFrom
      : null;
  return {
    kind: "DETERMINED",
    issueReceiveFrom: a.issueReceiveFrom,
    statusReportingFrom: reporting,
    pdfCompanionUntil: a.pdfCompanionUntil,
    channelMode: view.profile.channelMode ?? null,
  };
}
