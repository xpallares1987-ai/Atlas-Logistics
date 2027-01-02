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

export type EinvoicingStatusEventType =
  "ISSUED" | "ACCEPTED" | "REJECTED" | "DUE_DATE_SET" | "PAID_IN_FULL";

export type EinvoicingStatusSource = "MESSAGE" | "USER" | "SYSTEM";

export type EinvoicingLifecycleState =
  "DRAFT" | "ISSUED" | "ACCEPTED" | "REJECTED" | "PAID_IN_FULL";

export interface EinvoicingStatusEvent {
  id: string;
  companyId: string;
  documentId: string;
  uniqueInvoiceCode: string;
  eventType: EinvoicingStatusEventType;
  effectiveDate: string;
  dueDate: string | null;
  reason: string | null;
  source: EinvoicingStatusSource;
  actorUserId: string | null;
  externalEventId: string | null;
  sequenceNo: number | null;
  applied: boolean;
  createdAt: string;
}

export interface EinvoicingDocumentStatusView {
  documentId: string;
  uniqueInvoiceCode: string;
  direction: string;
  replacesInvoiceCode: string | null;
  replacementDocuments: Array<{ id: string; uniqueInvoiceCode: string }>;
  state: {
    currentState: EinvoicingLifecycleState;
    issuedDate: string | null;
    acceptedDate: string | null;
    rejectedDate: string | null;
    rejectedReason: string | null;
    dueDate: string | null;
    paidDate: string | null;
    appliedCount: number;
    pendingOutOfOrderCount: number;
    lastAppliedSequenceNo: number;
  };
  reporting: {
    statusReportingFrom: string | null;
    statusReportingRequired: boolean;
    applicabilityStatus: "DETERMINED" | "INCOMPLETE";
  };
  events: EinvoicingStatusEvent[];
}
