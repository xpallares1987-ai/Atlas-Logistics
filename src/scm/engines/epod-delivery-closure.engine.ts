/**
 * @file epod-delivery-closure.engine.ts
 * @description Pure domain engine for ADR 0087 TMS Road Dispatch & e-POD
 * Delivery Proof, Box 24 OS&D Billing Hold, Job P&L Summary, and Safe-Draft
 * AR Invoice Planning.
 *
 * Strictly framework-independent: zero Drizzle, libSQL, or Fastify imports.
 * @module @atlas/scm/engines/epod-delivery-closure
 * @see {@link docs/adr/0087-tms-road-dispatch-epod-billing-and-delivery-closure.md}
 */

// ==== 1. DOMAIN TYPES ====

export interface EpodCostInput {
  id: string;
  costCategory: string | null;
  description: string | null;
  amountEur: number;
  currency: string;
}

export interface EvaluateEpodClosureInput {
  consignmentId: string;
  consignmentNumber: string;
  consignmentStatus: string;
  shipmentId: string | null;
  companyId: string;
  destinationCity: string;
  goodsDescription: string;
  consigneeName: string;
  consigneeRemarks: string | null;
  hasExplicitDamageReservation: boolean;
  hasConsigneeSignature: boolean;
  landedCosts: readonly EpodCostInput[];
  quotedRevenueCents?: number | null;
  defaultMarginRate?: number; // e.g. 0.15 for 15% cost-plus fallback
  vatRate?: number; // e.g. 0.21 or 0
  existingDraftOrIssuedArInvoiceId?: string | null;
}

export interface PlannedArInvoiceLine {
  description: string;
  quantity: number;
  unitPriceCents: number;
  totalCents: number;
}

export interface EpodJobPnlSummary {
  totalLandedCostsCents: number;
  plannedNetRevenueCents: number;
  taxRate: number;
  taxAmountCents: number;
  plannedGrossInvoiceCents: number;
  grossMarginCents: number;
  grossMarginPct: number;
  currency: "EUR";
  costBreakdownByCategory: Record<string, number>;
}

export type EpodClosureVerdict =
  | "BLOCKED_CONSIGNMENT_CANCELLED"
  | "BLOCKED_NO_SHIPMENT_LINK"
  | "BILLING_HOLD_OSD"
  | "ALREADY_BILLED"
  | "READY_TO_DRAFT_AR";

export interface EpodClosureAssessment {
  consignmentId: string;
  consignmentNumber: string;
  shipmentId: string | null;
  verdict: EpodClosureVerdict;
  canConfirmDelivery: boolean;
  shouldCreateDraftInvoice: boolean;
  shouldOpenOsdException: boolean;
  osdDetected: boolean;
  osdMatchedKeywords: string[];
  hasConsigneeSignature: boolean;
  reason: string;
  jobPnl: EpodJobPnlSummary;
  plannedInvoiceLines: PlannedArInvoiceLine[];
}

// ==== 2. DETERMINISTIC O(N) BOX 24 OS&D DETECTION ====

const OSD_KEYWORDS = new Set([
  "damage",
  "damaged",
  "broken",
  "crushed",
  "wet",
  "leaking",
  "shortage",
  "missing",
  "pilferage",
  "seal",
  "tampered",
  "refused",
  "rejected",
  "danado",
  "roto",
  "faltante",
  "merma",
  "rotura",
  "averia",
  "siniestro",
]);

function normalizeToken(raw: string): string {
  return raw
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]/g, "");
}

function eurToCents(eur: number): number {
  if (!Number.isFinite(eur) || eur <= 0) return 0;
  return Math.round(eur * 100);
}

/**
 * Deterministic O(N) scanner for UNECE e-CMR Box 24 consignee reservations.
 * Uses linear whitespace splitting rather than nested regexes (ReDoS-safe).
 */
export function detectBox24DamageReservation(
  consigneeRemarks: string | null | undefined,
  explicitDamageFlag: boolean = false,
): { detected: boolean; matchedKeywords: string[] } {
  const matched = new Set<string>();
  const text = String(consigneeRemarks || "").trim();
  if (text.length > 0) {
    const tokens = text.split(/\s+/);
    for (const raw of tokens) {
      const clean = normalizeToken(raw);
      if (clean && OSD_KEYWORDS.has(clean)) {
        matched.add(clean);
      }
    }
  }
  const matchedKeywords = [...matched].sort();
  return {
    detected: explicitDamageFlag || matchedKeywords.length > 0,
    matchedKeywords,
  };
}

// ==== 3. CLOSURE & JOB P&L EVALUATOR ====

/**
 * Evaluates e-POD delivery closure, computes integer-cent Job P&L from live
 * landed `costs`, and decides between Safe-Draft AR invoicing vs. Box 24 OS&D
 * billing hold.
 */
export function evaluateEpodDeliveryClosure(
  input: EvaluateEpodClosureInput,
): EpodClosureAssessment {
  const costBreakdownByCategory: Record<string, number> = {};
  let totalLandedCostsCents = 0;

  for (const c of input.landedCosts) {
    const cents = eurToCents(c.amountEur);
    if (cents <= 0) continue;
    const cat = String(c.costCategory || "OTHER").toUpperCase();
    costBreakdownByCategory[cat] = (costBreakdownByCategory[cat] ?? 0) + cents;
    totalLandedCostsCents += cents;
  }

  const marginRate =
    typeof input.defaultMarginRate === "number" &&
    Number.isFinite(input.defaultMarginRate) &&
    input.defaultMarginRate >= 0
      ? input.defaultMarginRate
      : 0.15;

  const hasQuote =
    typeof input.quotedRevenueCents === "number" &&
    Number.isFinite(input.quotedRevenueCents) &&
    input.quotedRevenueCents > 0;

  const plannedNetRevenueCents = hasQuote
    ? Math.round(input.quotedRevenueCents as number)
    : totalLandedCostsCents > 0
      ? Math.round(totalLandedCostsCents * (1 + marginRate))
      : 0;

  const taxRate =
    typeof input.vatRate === "number" &&
    Number.isFinite(input.vatRate) &&
    input.vatRate >= 0
      ? input.vatRate
      : 0;
  const taxAmountCents = Math.round(plannedNetRevenueCents * taxRate);
  const plannedGrossInvoiceCents = plannedNetRevenueCents + taxAmountCents;
  const grossMarginCents = plannedNetRevenueCents - totalLandedCostsCents;
  const grossMarginPct =
    plannedNetRevenueCents > 0
      ? Math.round((grossMarginCents / plannedNetRevenueCents) * 10000) / 100
      : 0;

  const jobPnl: EpodJobPnlSummary = {
    totalLandedCostsCents,
    plannedNetRevenueCents,
    taxRate,
    taxAmountCents,
    plannedGrossInvoiceCents,
    grossMarginCents,
    grossMarginPct,
    currency: "EUR",
    costBreakdownByCategory,
  };

  const plannedInvoiceLines: PlannedArInvoiceLine[] =
    plannedNetRevenueCents > 0
      ? [
          {
            description: `Multimodal Delivery & Freight Closure (${input.consignmentNumber} -> ${input.destinationCity}): ${input.goodsDescription}`,
            quantity: 1,
            unitPriceCents: plannedNetRevenueCents,
            totalCents: plannedNetRevenueCents,
          },
        ]
      : [];

  const osd = detectBox24DamageReservation(
    input.consigneeRemarks,
    input.hasExplicitDamageReservation,
  );

  if (String(input.consignmentStatus || "").toUpperCase() === "CANCELLED") {
    return {
      consignmentId: input.consignmentId,
      consignmentNumber: input.consignmentNumber,
      shipmentId: input.shipmentId,
      verdict: "BLOCKED_CONSIGNMENT_CANCELLED",
      canConfirmDelivery: false,
      shouldCreateDraftInvoice: false,
      shouldOpenOsdException: false,
      osdDetected: osd.detected,
      osdMatchedKeywords: osd.matchedKeywords,
      hasConsigneeSignature: input.hasConsigneeSignature,
      reason: `Consignment "${input.consignmentNumber}" is CANCELLED and cannot be closed with e-POD.`,
      jobPnl,
      plannedInvoiceLines: [],
    };
  }

  if (!input.shipmentId) {
    return {
      consignmentId: input.consignmentId,
      consignmentNumber: input.consignmentNumber,
      shipmentId: null,
      verdict: "BLOCKED_NO_SHIPMENT_LINK",
      canConfirmDelivery: false,
      shouldCreateDraftInvoice: false,
      shouldOpenOsdException: false,
      osdDetected: osd.detected,
      osdMatchedKeywords: osd.matchedKeywords,
      hasConsigneeSignature: input.hasConsigneeSignature,
      reason: `Consignment "${input.consignmentNumber}" is not linked to an operational shipmentId.`,
      jobPnl,
      plannedInvoiceLines: [],
    };
  }

  if (osd.detected) {
    return {
      consignmentId: input.consignmentId,
      consignmentNumber: input.consignmentNumber,
      shipmentId: input.shipmentId,
      verdict: "BILLING_HOLD_OSD",
      canConfirmDelivery: true,
      shouldCreateDraftInvoice: false,
      shouldOpenOsdException: true,
      osdDetected: true,
      osdMatchedKeywords: osd.matchedKeywords,
      hasConsigneeSignature: input.hasConsigneeSignature,
      reason:
        osd.matchedKeywords.length > 0
          ? `Box 24 OS&D reservation detected (${osd.matchedKeywords.join(", ")}). Delivery will be recorded, AR auto-drafting held, and an OS&D exception opened.`
          : "Explicit Box 24 damage/shortage reservation flagged. Delivery will be recorded, AR auto-drafting held, and an OS&D exception opened.",
      jobPnl,
      plannedInvoiceLines: [],
    };
  }

  if (input.existingDraftOrIssuedArInvoiceId) {
    return {
      consignmentId: input.consignmentId,
      consignmentNumber: input.consignmentNumber,
      shipmentId: input.shipmentId,
      verdict: "ALREADY_BILLED",
      canConfirmDelivery: true,
      shouldCreateDraftInvoice: false,
      shouldOpenOsdException: false,
      osdDetected: false,
      osdMatchedKeywords: [],
      hasConsigneeSignature: input.hasConsigneeSignature,
      reason: `AR invoice "${input.existingDraftOrIssuedArInvoiceId}" already exists for shipment "${input.shipmentId}" (idempotent skip).`,
      jobPnl,
      plannedInvoiceLines,
    };
  }

  return {
    consignmentId: input.consignmentId,
    consignmentNumber: input.consignmentNumber,
    shipmentId: input.shipmentId,
    verdict: "READY_TO_DRAFT_AR",
    canConfirmDelivery: true,
    shouldCreateDraftInvoice: plannedNetRevenueCents > 0,
    shouldOpenOsdException: false,
    osdDetected: false,
    osdMatchedKeywords: [],
    hasConsigneeSignature: input.hasConsigneeSignature,
    reason:
      plannedNetRevenueCents > 0
        ? "Clean e-POD ready: shipment will transition to DELIVERED and an idempotent Safe-Draft AR invoice will be created."
        : "Clean e-POD ready: shipment will transition to DELIVERED (no billable revenue/costs recorded yet).",
    jobPnl,
    plannedInvoiceLines,
  };
}
