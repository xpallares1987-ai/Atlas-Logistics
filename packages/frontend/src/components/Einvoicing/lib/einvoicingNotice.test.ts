/**
 * @file einvoicingNotice.test.ts
 * @description Tests of the pure mapping from the e-invoicing profile view to the dashboard notice: incomplete inputs ask for data, determined inputs show the issuing date and, when different, the status reporting date.
 * @module @atlas/frontend/components/Einvoicing/lib/einvoicingNotice.test
 * @see docs/superpowers/specs/2026-12-26-b2b-einvoicing-phase-1-scope-design.md
 */
import { describe, expect, it } from "vitest";
import { describeEinvoicingNotice } from "./einvoicingNotice";
import type { EinvoicingProfileView } from "../types";

function view(
  over: Partial<EinvoicingProfileView["applicability"]>,
): EinvoicingProfileView {
  return {
    profile: {
      priorYearVatTurnoverEur: null,
      entityKind: null,
      updatedAt: null,
    },
    applicability: {
      status: "INCOMPLETE",
      group: null,
      ruleId: null,
      issueReceiveFrom: null,
      statusReportingFrom: null,
      pdfCompanionUntil: null,
      ...over,
    },
    obligationsToday: {
      issueReceive: false,
      statusReporting: false,
      pdfCompanion: false,
    },
    evaluatedOn: "2026-12-26",
  };
}

describe("describeEinvoicingNotice", () => {
  it("asks for inputs when the applicability is incomplete", () => {
    expect(describeEinvoicingNotice(view({}))).toEqual({ kind: "INCOMPLETE" });
  });

  it("shows the issuing date when reporting starts on the same day", () => {
    const n = describeEinvoicingNotice(
      view({
        status: "DETERMINED",
        group: "OVER_THRESHOLD",
        issueReceiveFrom: "2027-10-06",
        statusReportingFrom: "2027-10-06",
        pdfCompanionUntil: "2028-10-05",
      }),
    );
    expect(n).toEqual({
      kind: "DETERMINED",
      issueReceiveFrom: "2027-10-06",
      statusReportingFrom: null,
      pdfCompanionUntil: "2028-10-05",
      channelMode: null,
    });
  });

  it("also shows the later status reporting date when it differs", () => {
    const n = describeEinvoicingNotice(
      view({
        status: "DETERMINED",
        group: "AT_OR_BELOW_THRESHOLD",
        issueReceiveFrom: "2028-10-06",
        statusReportingFrom: "2029-10-06",
        pdfCompanionUntil: null,
      }),
    );
    expect(n).toEqual({
      kind: "DETERMINED",
      issueReceiveFrom: "2028-10-06",
      statusReportingFrom: "2029-10-06",
      pdfCompanionUntil: null,
      channelMode: null,
    });
  });

  it("passes through channelMode only when configured", () => {
    const v = view({
      status: "DETERMINED",
      group: "OVER_THRESHOLD",
      issueReceiveFrom: "2027-10-06",
      statusReportingFrom: "2027-10-06",
      pdfCompanionUntil: "2028-10-05",
    });
    v.profile.channelMode = "SPFE";
    expect(describeEinvoicingNotice(v)).toEqual({
      kind: "DETERMINED",
      issueReceiveFrom: "2027-10-06",
      statusReportingFrom: null,
      pdfCompanionUntil: "2028-10-05",
      channelMode: "SPFE",
    });
  });
});
