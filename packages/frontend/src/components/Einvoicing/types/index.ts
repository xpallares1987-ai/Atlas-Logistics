/**
 * @file index.ts
 * @description Types of the e-invoicing profile as returned by GET /api/einvoicing/profile (phase 1).
 * @module @atlas/frontend/components/Einvoicing/types
 * @see docs/superpowers/specs/2026-12-26-b2b-einvoicing-phase-1-scope-design.md
 */

export type EinvoicingEntityKind =
  "LEGAL_ENTITY" | "INDIVIDUAL" | "INCOME_ATTRIBUTION";

export type EinvoicingChannelMode = "SPFE" | "PRIVATE_PLATFORM" | "BOTH";

export interface EinvoicingProfileView {
  profile: {
    priorYearVatTurnoverEur: number | null;
    entityKind: EinvoicingEntityKind | null;
    channelMode?: EinvoicingChannelMode | null;
    updatedAt: string | null;
  };
  applicability: {
    status: "DETERMINED" | "INCOMPLETE";
    group: "OVER_THRESHOLD" | "AT_OR_BELOW_THRESHOLD" | null;
    ruleId: string | null;
    issueReceiveFrom: string | null;
    statusReportingFrom: string | null;
    pdfCompanionUntil: string | null;
  };
  obligationsToday: {
    issueReceive: boolean;
    statusReporting: boolean;
    pdfCompanion: boolean;
  };
  evaluatedOn: string;
}
