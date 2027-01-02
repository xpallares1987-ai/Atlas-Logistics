/**
 * @file state-machine.ts
 * @description Pure append-only state machine for Spain B2B e-invoice lifecycle and payment reporting (#291). Never infers acceptance or payment from silence.
 * @module @atlas/modules/einvoicing/status/state-machine
 * @see docs/superpowers/specs/2026-12-26-b2b-einvoicing-phase-4-status-design.md
 */
import {
  evaluateEinvoicingApplicability,
  obligationsOn,
  type ApplicabilityInput,
} from "../applicability.js";

// ==== 1. CONSTANTS & TYPES ====

export const STATUS_EVENT_TYPES = [
  "ISSUED",
  "ACCEPTED",
  "REJECTED",
  "DUE_DATE_SET",
  "PAID_IN_FULL",
] as const;
export type EinvoicingStatusEventType = (typeof STATUS_EVENT_TYPES)[number];

export const STATUS_SOURCES = ["MESSAGE", "USER", "SYSTEM"] as const;
export type EinvoicingStatusSource = (typeof STATUS_SOURCES)[number];

export type EinvoicingLifecycleState =
  "DRAFT" | "ISSUED" | "ACCEPTED" | "REJECTED" | "PAID_IN_FULL";

export interface StatusEventLike {
  eventType: EinvoicingStatusEventType;
  effectiveDate: string;
  dueDate: string | null;
  reason: string | null;
  source: EinvoicingStatusSource;
  sequenceNo: number | null;
  applied: boolean;
  createdAt: string;
}

export interface ReplayedInvoiceStatus {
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
}

export interface TransitionCheckResult {
  ok: true;
  nextState: EinvoicingLifecycleState;
}

export interface TransitionRejectedResult {
  ok: false;
  code:
    | "INVALID_DATE"
    | "REJECTED_IS_TERMINAL"
    | "ALREADY_PAID"
    | "DUPLICATE_TRANSITION"
    | "REQUIRES_ISSUED_STATE"
    | "REASON_REQUIRED_ON_REJECT";
  message: string;
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

// ==== 2. PURE REPLAY & VALIDATION ====

export function isValidIsoDate(value: string): boolean {
  if (!ISO_DATE.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return (
    !Number.isNaN(parsed.getTime()) &&
    parsed.toISOString().slice(0, 10) === value
  );
}

/**
 * Replays append-only events strictly using applied=true rows in deterministic order.
 * Never infers ACCEPTED or PAID_IN_FULL from elapsed time or missing events.
 */
export function replayStatusEvents(
  events: ReadonlyArray<StatusEventLike>,
): ReplayedInvoiceStatus {
  let currentState: EinvoicingLifecycleState = "DRAFT";
  let issuedDate: string | null = null;
  let acceptedDate: string | null = null;
  let rejectedDate: string | null = null;
  let rejectedReason: string | null = null;
  let dueDate: string | null = null;
  let paidDate: string | null = null;
  let appliedCount = 0;
  let pendingOutOfOrderCount = 0;
  let lastAppliedSequenceNo = 0;

  const applied = events.filter((e) => e.applied);
  pendingOutOfOrderCount = events.length - applied.length;

  const ordered = [...applied].sort((a, b) => {
    if (
      a.sequenceNo !== null &&
      b.sequenceNo !== null &&
      a.sequenceNo !== b.sequenceNo
    ) {
      return a.sequenceNo - b.sequenceNo;
    }
    return a.createdAt.localeCompare(b.createdAt);
  });

  for (const ev of ordered) {
    appliedCount += 1;
    if (ev.sequenceNo !== null && ev.sequenceNo > lastAppliedSequenceNo) {
      lastAppliedSequenceNo = ev.sequenceNo;
    }
    if (ev.dueDate) dueDate = ev.dueDate;

    switch (ev.eventType) {
      case "ISSUED":
        currentState = "ISSUED";
        issuedDate = ev.effectiveDate;
        break;
      case "ACCEPTED":
        currentState = "ACCEPTED";
        acceptedDate = ev.effectiveDate;
        break;
      case "REJECTED":
        currentState = "REJECTED";
        rejectedDate = ev.effectiveDate;
        rejectedReason = ev.reason;
        break;
      case "DUE_DATE_SET":
        if (ev.dueDate) dueDate = ev.dueDate;
        break;
      case "PAID_IN_FULL":
        currentState = "PAID_IN_FULL";
        paidDate = ev.effectiveDate;
        break;
    }
  }

  return {
    currentState,
    issuedDate,
    acceptedDate,
    rejectedDate,
    rejectedReason,
    dueDate,
    paidDate,
    appliedCount,
    pendingOutOfOrderCount,
    lastAppliedSequenceNo,
  };
}

/** Validates whether an explicit event may transition from the current lifecycle state. */
export function validateStatusTransition(
  currentState: EinvoicingLifecycleState,
  eventType: EinvoicingStatusEventType,
  effectiveDate: string,
  options: { dueDate?: string | null; reason?: string | null } = {},
): TransitionCheckResult | TransitionRejectedResult {
  if (!isValidIsoDate(effectiveDate)) {
    return {
      ok: false,
      code: "INVALID_DATE",
      message: "effectiveDate must be a valid YYYY-MM-DD calendar date.",
    };
  }
  if (
    options.dueDate !== undefined &&
    options.dueDate !== null &&
    !isValidIsoDate(options.dueDate)
  ) {
    return {
      ok: false,
      code: "INVALID_DATE",
      message: "dueDate must be a valid YYYY-MM-DD calendar date.",
    };
  }
  if (currentState === "REJECTED") {
    return {
      ok: false,
      code: "REJECTED_IS_TERMINAL",
      message:
        "Rejected invoices are immutable; issue a new replacement invoice linking replacesInvoiceCode.",
    };
  }
  if (currentState === "PAID_IN_FULL") {
    return {
      ok: false,
      code: "ALREADY_PAID",
      message: "Invoice is already recorded as PAID_IN_FULL.",
    };
  }
  if (eventType === "ISSUED") {
    if (currentState !== "DRAFT") {
      return {
        ok: false,
        code: "DUPLICATE_TRANSITION",
        message: "Invoice has already been marked ISSUED.",
      };
    }
    return { ok: true, nextState: "ISSUED" };
  }
  if (currentState === "DRAFT") {
    return {
      ok: false,
      code: "REQUIRES_ISSUED_STATE",
      message: `Cannot record '${eventType}' before the invoice is ISSUED.`,
    };
  }
  if (eventType === "ACCEPTED") {
    if (currentState === "ACCEPTED") {
      return {
        ok: false,
        code: "DUPLICATE_TRANSITION",
        message: "Invoice is already ACCEPTED.",
      };
    }
    return { ok: true, nextState: "ACCEPTED" };
  }
  if (eventType === "REJECTED") {
    if (!options.reason || options.reason.trim().length === 0) {
      return {
        ok: false,
        code: "REASON_REQUIRED_ON_REJECT",
        message:
          "A non-empty rejection reason is required for REJECTED events.",
      };
    }
    return { ok: true, nextState: "REJECTED" };
  }
  if (eventType === "DUE_DATE_SET") {
    if (!options.dueDate) {
      return {
        ok: false,
        code: "INVALID_DATE",
        message: "DUE_DATE_SET requires a valid dueDate (YYYY-MM-DD).",
      };
    }
    return { ok: true, nextState: currentState };
  }
  return { ok: true, nextState: "PAID_IN_FULL" };
}

/**
 * Evaluates whether status/payment reporting is legally mandatory on effectiveDate
 * under the 2027/2028/2029 calendar of RD 238/2026 & Orden HAC/1028/2026.
 */
export function evaluateStatusReportingObligation(
  issuerProfile: ApplicabilityInput,
  effectiveDate: string,
): {
  statusReportingFrom: string | null;
  statusReportingRequired: boolean;
  applicabilityStatus: "DETERMINED" | "INCOMPLETE";
} {
  const applicability = evaluateEinvoicingApplicability(
    issuerProfile,
    effectiveDate,
  );
  if (applicability.status !== "DETERMINED") {
    return {
      statusReportingFrom: null,
      statusReportingRequired: false,
      applicabilityStatus: "INCOMPLETE",
    };
  }
  const obs = obligationsOn(applicability, effectiveDate);
  return {
    statusReportingFrom: applicability.statusReportingFrom,
    statusReportingRequired: obs.statusReporting,
    applicabilityStatus: "DETERMINED",
  };
}
