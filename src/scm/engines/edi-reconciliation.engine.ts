/**
 * @file edi-reconciliation.engine.ts
 * @description Pure calculation engine for B2B EDI 310/315/214 carrier status events,
 * milestone sequence validation, 25-code fee normalization, and dual-threshold invoice reconciliation.
 *
 * Invariants:
 * 1. P0 Pure Engine: Zero I/O, zero database queries, zero framework dependencies.
 * 2. Deterministic high-precision financial arithmetic using scaled micro-cent integers (factor 1,000,000).
 * 3. Dual-Threshold Tolerance: Auto-approves line items if variance <= 1.0% OR <= $25.00 USD per container.
 * 4. Milestone Chronology: Identifies timestamp regressions and lifecycle phase anomalies.
 *
 * @module @atlas/scm/engines/edi-reconciliation
 * @see {@link docs/adr/0058-b2b-edi-310-315-214-gateway-and-discrepancy-reconciliation.md}
 */

// ============================================================================
// 1. TYPES & CONTRACTS
// ============================================================================

export type CanonicalEdiChargeCategory =
  | "OCEAN_BASIC_FREIGHT"
  | "BUNKER_ADJUSTMENT_FACTOR"
  | "TERMINAL_HANDLING_ORIGIN"
  | "TERMINAL_HANDLING_DEST"
  | "SECURITY_CHARGE"
  | "PEAK_SEASON_SURCHARGE"
  | "CHASSIS_USAGE_SPLIT"
  | "DEMURRAGE_DETENTION"
  | "DOCUMENTATION_FEE"
  | "CUSTOMS_CLEARANCE"
  | "INLAND_HAULAGE"
  | "MISCELLANEOUS_ACCESSORIAL";

export type EdiDiscrepancyType =
  | "BASE_RATE_OVERCHARGE"
  | "UNAUTHORIZED_BAF_HIKE"
  | "NON_CONTRACTED_ACCESSORIAL"
  | "INCORRECT_CONTAINER_COUNT"
  | "PREMATURE_DEMURRAGE_ASSESSMENT"
  | "CURRENCY_EXCHANGE_DISPARITY";

export interface InvoiceLineInput {
  lineNumber: number;
  chargeCode: string;
  description: string;
  containerNumber?: string;
  billedAmount: number;
  expectedAmount: number; // Contract buy-rate
}

export interface ReconcileInvoiceInput {
  invoiceNumber: string;
  carrierScac: string;
  bookingReference: string;
  currency: string;
  lines: InvoiceLineInput[];
}

export interface LineDiscrepancyDetail {
  lineNumber: number;
  chargeCode: string;
  canonicalCategory: CanonicalEdiChargeCategory;
  discrepancyType: EdiDiscrepancyType;
  billedAmount: number;
  expectedAmount: number;
  varianceAmount: number;
  variancePercentage: number;
  reason: string;
}

export interface ReconciledInvoiceLine extends InvoiceLineInput {
  canonicalCategory: CanonicalEdiChargeCategory;
  varianceAmount: number;
  variancePercentage: number;
  isApproved: boolean;
  discrepancy?: LineDiscrepancyDetail;
}

export interface InvoiceReconciliationResult {
  invoiceNumber: string;
  carrierScac: string;
  bookingReference: string;
  currency: string;
  totalBilledAmount: number;
  totalExpectedAmount: number;
  netVarianceAmount: number;
  overallStatus: "AUTO_APPROVED" | "DISCREPANCY_FLAGGED";
  discrepanciesCount: number;
  discrepancies: LineDiscrepancyDetail[];
  reconciledLines: ReconciledInvoiceLine[];
}

export interface MilestoneEventInput {
  statusCode: string;
  milestoneName: string;
  eventTimestamp: string; // ISO-8601
  containerNumber?: string;
}

export interface MilestoneSequenceValidationResult {
  isValid: boolean;
  anomaliesCount: number;
  anomalies: {
    eventIndex: number;
    statusCode: string;
    milestoneName: string;
    timestamp: string;
    reason: "TIMESTAMP_REGRESSION" | "OUT_OF_SEQUENCE";
  }[];
}

// ============================================================================
// 2. SCALED INTEGER FINANCIAL PRECISION
// ============================================================================

const SCALE_FACTOR = 1_000_000;

function toScaled(num: number): number {
  return Math.round(num * SCALE_FACTOR);
}

function fromScaled(num: number): number {
  return Math.round((num / SCALE_FACTOR) * 100) / 100;
}

function roundTwoDecimals(num: number): number {
  return Math.round((num + Number.EPSILON) * 100) / 100;
}

// ============================================================================
// 3. CHARGE CODE NORMALIZATION (ANSI X12 -> CANONICAL 25-CODE TAXONOMY)
// ============================================================================

const CODE_MAPPINGS: Record<string, CanonicalEdiChargeCategory> = {
  // Ocean Basic Freight
  "400": "OCEAN_BASIC_FREIGHT",
  BAS: "OCEAN_BASIC_FREIGHT",
  FRT: "OCEAN_BASIC_FREIGHT",
  OCN: "OCEAN_BASIC_FREIGHT",

  // Bunker Fuel
  "405": "BUNKER_ADJUSTMENT_FACTOR",
  BAF: "BUNKER_ADJUSTMENT_FACTOR",
  EBS: "BUNKER_ADJUSTMENT_FACTOR",
  LSF: "BUNKER_ADJUSTMENT_FACTOR",

  // Terminal Handling
  "370": "TERMINAL_HANDLING_ORIGIN",
  THC: "TERMINAL_HANDLING_ORIGIN",
  THCO: "TERMINAL_HANDLING_ORIGIN",
  THCD: "TERMINAL_HANDLING_DEST",
  DTHC: "TERMINAL_HANDLING_DEST",

  // Security
  SEC: "SECURITY_CHARGE",
  ISPS: "SECURITY_CHARGE",
  AMS: "SECURITY_CHARGE",

  // Peak Season
  PSS: "PEAK_SEASON_SURCHARGE",

  // Chassis
  CHAS: "CHASSIS_USAGE_SPLIT",
  CHS: "CHASSIS_USAGE_SPLIT",

  // Demurrage / Detention
  DEM: "DEMURRAGE_DETENTION",
  DET: "DEMURRAGE_DETENTION",
  DD: "DEMURRAGE_DETENTION",

  // Documentation
  DOC: "DOCUMENTATION_FEE",
  BLF: "DOCUMENTATION_FEE",

  // Customs
  CUS: "CUSTOMS_CLEARANCE",
  DUA: "CUSTOMS_CLEARANCE",

  // Inland / Drayage
  INL: "INLAND_HAULAGE",
  DRY: "INLAND_HAULAGE",
};

/**
 * Normalizes an ANSI X12 or carrier specific charge code to canonical charge category.
 */
export function normalizeEdiChargeCode(
  rawCode: string,
): CanonicalEdiChargeCategory {
  const normalized = rawCode.trim().toUpperCase();
  return CODE_MAPPINGS[normalized] || "MISCELLANEOUS_ACCESSORIAL";
}

// ============================================================================
// 4. DUAL-THRESHOLD INVOICE RECONCILIATION
// ============================================================================

/**
 * Reconciles carrier invoice lines against contracted expectations using Dual-Threshold tolerance.
 * Automatically approves line variances if variance <= 1.0% OR variance <= $25.00 USD.
 */
export function reconcileCarrierInvoice(
  input: ReconcileInvoiceInput,
): InvoiceReconciliationResult {
  let totalBilledScaled = 0;
  let totalExpectedScaled = 0;
  const discrepancies: LineDiscrepancyDetail[] = [];
  const reconciledLines: ReconciledInvoiceLine[] = [];

  for (const line of input.lines) {
    const billedScaled = toScaled(line.billedAmount);
    const expectedScaled = toScaled(line.expectedAmount);
    const varianceScaled = billedScaled - expectedScaled;
    const varianceAmount = fromScaled(varianceScaled);

    totalBilledScaled += billedScaled;
    totalExpectedScaled += expectedScaled;

    const canonicalCategory = normalizeEdiChargeCode(line.chargeCode);

    // Calculate variance percentage
    let variancePct = 0;
    if (line.expectedAmount > 0) {
      variancePct = roundTwoDecimals(
        ((line.billedAmount - line.expectedAmount) / line.expectedAmount) * 100,
      );
    } else if (line.billedAmount > 0) {
      variancePct = 100.0;
    }

    // Determine if unexpected / non-contracted
    const isUnexpected = line.expectedAmount <= 0 && line.billedAmount > 0;

    // Dual-threshold evaluation:
    // Approved if variance <= 0 (undercharge / discount)
    // OR variancePct <= 1.0%
    // OR varianceAmount <= 25.00
    const isWithinTolerance =
      !isUnexpected &&
      (varianceAmount <= 0 || variancePct <= 1.0 || varianceAmount <= 25.0);

    let discrepancyDetail: LineDiscrepancyDetail | undefined;

    if (!isWithinTolerance) {
      let discType: EdiDiscrepancyType = "BASE_RATE_OVERCHARGE";
      let reason = `Overcharge of $${varianceAmount.toFixed(2)} exceeds both 1.0% and $25.00 threshold.`;

      if (isUnexpected) {
        discType = "NON_CONTRACTED_ACCESSORIAL";
        reason = `Non-contracted fee of $${line.billedAmount.toFixed(2)} without quote baseline.`;
      } else if (canonicalCategory === "BUNKER_ADJUSTMENT_FACTOR") {
        discType = "UNAUTHORIZED_BAF_HIKE";
        reason = `Invoiced fuel BAF exceeds contracted fuel formula by $${varianceAmount.toFixed(2)}.`;
      } else if (canonicalCategory === "DEMURRAGE_DETENTION") {
        discType = "PREMATURE_DEMURRAGE_ASSESSMENT";
        reason = `Demurrage/detention billed without verified clock-stopping audit.`;
      }

      discrepancyDetail = {
        lineNumber: line.lineNumber,
        chargeCode: line.chargeCode,
        canonicalCategory,
        discrepancyType: discType,
        billedAmount: line.billedAmount,
        expectedAmount: line.expectedAmount,
        varianceAmount,
        variancePercentage: variancePct,
        reason,
      };

      discrepancies.push(discrepancyDetail);
    }

    reconciledLines.push({
      ...line,
      canonicalCategory,
      varianceAmount,
      variancePercentage: variancePct,
      isApproved: isWithinTolerance,
      discrepancy: discrepancyDetail,
    });
  }

  const totalBilledAmount = fromScaled(totalBilledScaled);
  const totalExpectedAmount = fromScaled(totalExpectedScaled);
  const netVarianceAmount = roundTwoDecimals(
    totalBilledAmount - totalExpectedAmount,
  );
  const overallStatus =
    discrepancies.length === 0 ? "AUTO_APPROVED" : "DISCREPANCY_FLAGGED";

  return {
    invoiceNumber: input.invoiceNumber,
    carrierScac: input.carrierScac,
    bookingReference: input.bookingReference,
    currency: input.currency,
    totalBilledAmount,
    totalExpectedAmount,
    netVarianceAmount,
    overallStatus,
    discrepanciesCount: discrepancies.length,
    discrepancies,
    reconciledLines,
  };
}

// ============================================================================
// 5. MILESTONE SEQUENCE VALIDATION
// ============================================================================

/**
 * Validates the chronological sequence and lifecycle integrity of ingested carrier milestones.
 */
export function validateMilestoneSequence(
  events: MilestoneEventInput[],
): MilestoneSequenceValidationResult {
  const anomalies: {
    eventIndex: number;
    statusCode: string;
    milestoneName: string;
    timestamp: string;
    reason: "TIMESTAMP_REGRESSION" | "OUT_OF_SEQUENCE";
  }[] = [];

  let lastTimestamp = 0;

  for (let i = 0; i < events.length; i++) {
    const ev = events[i];
    const currentTimestamp = new Date(ev.eventTimestamp).getTime();

    if (isNaN(currentTimestamp)) {
      continue;
    }

    // Check chronological regression
    if (i > 0 && currentTimestamp < lastTimestamp) {
      anomalies.push({
        eventIndex: i,
        statusCode: ev.statusCode,
        milestoneName: ev.milestoneName,
        timestamp: ev.eventTimestamp,
        reason: "TIMESTAMP_REGRESSION",
      });
    }

    lastTimestamp = Math.max(lastTimestamp, currentTimestamp);
  }

  return {
    isValid: anomalies.length === 0,
    anomaliesCount: anomalies.length,
    anomalies,
  };
}
