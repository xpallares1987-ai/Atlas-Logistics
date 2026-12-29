/**
 * @file three-way-match.service.ts
 * @description ADR 0083 Phase 1A Procure-to-Pay (AP) Safe-Draft 3-Way Match Engine.
 * Evaluates carrier/vendor AP bills in integer cents against persisted shipment cost accruals,
 * frozen `quotes.lockedRateSnapshotJson.buyRateTotalCents`, and `demurrage_accruals`.
 * - Within tolerance (`|variance| <= 2%` OR `|variance| <= 2,500 cents`): moves AP invoice to
 *   `MATCHED_PENDING_APPROVAL` (safe draft; explicit `ACCOUNTING` approval required for GL 600000
 *   and ISO 20022 `pain.001`) and emits `ap.invoice.matched` on `outboxBus`.
 * - Over tolerance: moves AP invoice to `VARIANCE_DISPUTED`, generates a structured carrier dispute
 *   draft, opens an idempotent blocking exception in `op_intelligence_exceptions_v2`, and emits
 *   `ap.invoice.variance_detected` on `outboxBus`.
 * @module @atlas/services/accounting/three-way-match
 * @see {@link docs/adr/0083-procure-to-pay-financial-closure-and-execution-cohesion.md}
 */

import crypto from "node:crypto";
import { and, eq, isNull, ne, or } from "drizzle-orm";
import { db } from "../../db/index.js";
import { bookings, shipments } from "../../db/schema/operations.js";
import { quotes } from "../../db/schema/pricing.js";
import { demurrageAccruals } from "../../db/schema/containers.js";
import { costs, invoices, invoiceItems } from "../../db/schema/finance.js";
import {
  freightInvoiceLines,
  freightOcrExtractions,
  threeWayMatchAudits,
} from "../../db/schema/freight_matching.js";
import { scmOperationalExceptionsV2 } from "../../db/schema/scm_operational_intelligence_sqlite.js";
import { outboxBus } from "../../scm/kernel/outbox-bus.js";
import {
  DEFAULT_OPERATOR_ACTOR,
  type SecurityActorContext,
} from "../../scm/kernel/primitives.js";
import {
  classifyChargeCode,
  reconcileThreeWayMatch,
  type CanonicalChargeCode,
  type OperationalQuoteItem,
  type ParsedLineItem,
} from "../../scm/engines/freight-ocr-matcher.engine.js";
import { fromCents, toCents } from "../../lib/money.js";
import { CONSOLIDATION_PRORATE_SOURCE } from "../../scm/engines/shipment-file.vocabulary.js";

// ============================================================================
// 1. TYPES & TOLERANCE CONSTANTS
// ============================================================================

export const DEFAULT_AP_TOLERANCE_CENTS = 2_500; // 25.00 EUR / USD
export const DEFAULT_AP_TOLERANCE_PERCENT = 2.0; // 2.0%

export type ApMatchStatus =
  | "UNMATCHED"
  | "MATCHED_PENDING_APPROVAL"
  | "VARIANCE_DISPUTED"
  | "APPROVED_FOR_PAYMENT"
  | "PAID";

export interface ApToleranceEvaluation {
  billedCents: number;
  expectedCents: number;
  varianceCents: number;
  absVarianceCents: number;
  variancePercent: number;
  maxToleranceCents: number;
  maxTolerancePercent: number;
  withinTolerance: boolean;
  matchStatus: "MATCHED_PENDING_APPROVAL" | "VARIANCE_DISPUTED";
  auditVerdict: "APPROVED_AUTO" | "DISPUTED_REJECTED";
}

export interface ApDisputeDraftLine {
  chargeCode: string;
  description: string;
  billedCents: number;
  expectedCents: number;
  varianceCents: number;
  matchingStatus: string;
}

export interface ApDisputeDraft {
  disputeRef: string;
  carrierName: string;
  carrierInvoiceNumber: string;
  shipmentId: string;
  apInvoiceId: string;
  currency: string;
  billedCents: number;
  expectedCents: number;
  varianceCents: number;
  variancePercent: number;
  recommendedCreditNoteCents: number;
  reason: string;
  discrepantLines: ApDisputeDraftLine[];
  generatedAt: string;
}

export interface ShipmentApBenchmark {
  shipmentId: string;
  companyId: string;
  trackingNumber: string | null;
  bookingId: string | null;
  quoteId: string | null;
  currency: string;
  expectedTotalCents: number;
  benchmarkLines: OperationalQuoteItem[];
  costIds: string[];
  hasLiveBenchmark: boolean;
}

export interface ApBillLineInput {
  chargeCode?: CanonicalChargeCode;
  description: string;
  amountCents: number;
  currency?: string;
  containerNumber?: string | null;
}

export interface ExecuteApThreeWayMatchInput {
  apInvoiceId?: string;
  extractionId?: string;
  shipmentId?: string;
  vendorCompanyId?: string;
  carrierName?: string;
  carrierInvoiceNumber?: string;
  currency?: string;
  dueDate?: string;
  lines?: ApBillLineInput[];
  billedAmountCents?: number;
  maxToleranceCents?: number;
  maxTolerancePercent?: number;
  actor?: Partial<SecurityActorContext>;
}

export interface ExecuteApThreeWayMatchResult {
  apInvoiceId: string;
  invoiceNumber: string;
  extractionId: string | null;
  auditId: string;
  shipmentId: string;
  matchStatus: "MATCHED_PENDING_APPROVAL" | "VARIANCE_DISPUTED";
  evaluation: ApToleranceEvaluation;
  blockingExceptionId: string | null;
  disputeDraft: ApDisputeDraft | null;
}

// ============================================================================
// 2. PURE TOLERANCE & DISPUTE DRAFT LOGIC
// ============================================================================

/**
 * Evaluates AP 3-way match variance strictly in integer cents using ADR 0083 dual tolerance:
 * within tolerance when `|variance| <= maxToleranceCents` (default 2,500 cents / $25)
 * OR `expectedCents > 0 && variancePercent <= maxTolerancePercent` (default 2.0%).
 */
export function evaluateApMatchTolerance(params: {
  billedCents: number;
  expectedCents: number;
  maxToleranceCents?: number;
  maxTolerancePercent?: number;
}): ApToleranceEvaluation {
  const billedCents = Math.max(0, Math.round(params.billedCents));
  const expectedCents = Math.max(0, Math.round(params.expectedCents));
  const maxToleranceCents = Math.max(
    0,
    Math.round(params.maxToleranceCents ?? DEFAULT_AP_TOLERANCE_CENTS),
  );
  const maxTolerancePercent = Math.max(
    0,
    params.maxTolerancePercent ?? DEFAULT_AP_TOLERANCE_PERCENT,
  );

  const varianceCents = billedCents - expectedCents;
  const absVarianceCents = Math.abs(varianceCents);
  const variancePercent =
    expectedCents > 0
      ? Math.round((absVarianceCents / expectedCents) * 10_000) / 100
      : billedCents > 0
        ? 100
        : 0;

  const withinAmountTolerance = absVarianceCents <= maxToleranceCents;
  const withinPercentTolerance =
    expectedCents > 0 && variancePercent <= maxTolerancePercent;
  const withinTolerance = withinAmountTolerance || withinPercentTolerance;

  return {
    billedCents,
    expectedCents,
    varianceCents,
    absVarianceCents,
    variancePercent,
    maxToleranceCents,
    maxTolerancePercent,
    withinTolerance,
    matchStatus: withinTolerance
      ? "MATCHED_PENDING_APPROVAL"
      : "VARIANCE_DISPUTED",
    auditVerdict: withinTolerance ? "APPROVED_AUTO" : "DISPUTED_REJECTED",
  };
}

/**
 * Builds a structured carrier variance dispute draft when an AP bill exceeds tolerance.
 */
export function buildCarrierDisputeDraft(params: {
  carrierName: string;
  carrierInvoiceNumber: string;
  shipmentId: string;
  apInvoiceId: string;
  currency: string;
  evaluation: ApToleranceEvaluation;
  discrepantLines: ApDisputeDraftLine[];
}): ApDisputeDraft {
  const { evaluation } = params;
  const varianceEurStr = fromCents(evaluation.absVarianceCents).toFixed(2);
  const expectedEurStr = fromCents(evaluation.expectedCents).toFixed(2);
  const billedEurStr = fromCents(evaluation.billedCents).toFixed(2);
  const direction =
    evaluation.varianceCents >= 0 ? "overcharge" : "undercharge";

  return {
    disputeRef: `DSP-AP-${params.carrierInvoiceNumber.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 20)}`,
    carrierName: params.carrierName,
    carrierInvoiceNumber: params.carrierInvoiceNumber,
    shipmentId: params.shipmentId,
    apInvoiceId: params.apInvoiceId,
    currency: params.currency,
    billedCents: evaluation.billedCents,
    expectedCents: evaluation.expectedCents,
    varianceCents: evaluation.varianceCents,
    variancePercent: evaluation.variancePercent,
    recommendedCreditNoteCents: Math.max(0, evaluation.varianceCents),
    reason: `AP invoice ${params.carrierInvoiceNumber} exhibits ${params.currency} ${varianceEurStr} (${evaluation.variancePercent.toFixed(2)}%) ${direction} vs expected accrual ${params.currency} ${expectedEurStr} (billed ${params.currency} ${billedEurStr}), exceeding safe-draft tolerance (${evaluation.maxTolerancePercent}% / ${fromCents(evaluation.maxToleranceCents).toFixed(2)}).`,
    discrepantLines: params.discrepantLines,
    generatedAt: new Date().toISOString(),
  };
}

// ============================================================================
// 3. LIVE DB BENCHMARK RESOLVER (ZERO HARDCODED RATES)
// ============================================================================

function mapCostCategoryToChargeCode(
  category?: string | null,
  description?: string | null,
  sourceType?: string | null,
): CanonicalChargeCode {
  const cat = (category || "").trim().toUpperCase();
  const src = (sourceType || "").trim().toUpperCase();
  if (cat === "FREIGHT_BUY" || src === "QUOTE_ACCRUAL") return "BAS_FREIGHT";
  if (cat === "DEMURRAGE") return "DEMURRAGE";
  if (cat === "DETENTION") return "DETENTION";
  if (cat === "WMS_STORAGE" || cat === "CFS_HANDLING") return "STORAGE_PORT";
  if (cat === "CUSTOMS_DISBURSEMENT") return "CUSTOMS_CLEARANCE";
  if ((description || "").toUpperCase().includes("FREIGHT")) {
    return "BAS_FREIGHT";
  }
  return classifyChargeCode(description || "Ocean Freight");
}

/**
 * Resolves live operational AP cost benchmarks for a shipment from:
 * 1. Persisted `costs` accruals (freight buy, D&D, WMS/CFS)
 * 2. Frozen `quotes.lockedRateSnapshotJson.buyRateTotalCents` (fallback when no freight cost row exists)
 * 3. `demurrage_accruals` (deduplicated against any DEMURRAGE cost row)
 */
export async function resolveShipmentApBenchmark(
  shipmentId: string,
): Promise<ShipmentApBenchmark | null> {
  const [shipment] = await db
    .select()
    .from(shipments)
    .where(eq(shipments.id, shipmentId))
    .limit(1);

  if (!shipment) return null;

  const [booking] = await db
    .select({
      id: bookings.id,
      quoteId: bookings.quoteId,
    })
    .from(bookings)
    .where(eq(bookings.shipmentId, shipmentId))
    .limit(1);

  let quoteRow: typeof quotes.$inferSelect | null = null;
  if (booking?.quoteId) {
    const [q] = await db
      .select()
      .from(quotes)
      .where(eq(quotes.id, booking.quoteId))
      .limit(1);
    quoteRow = q ?? null;
  } else if (booking?.id) {
    const [q] = await db
      .select()
      .from(quotes)
      .where(eq(quotes.convertedBookingId, booking.id))
      .limit(1);
    quoteRow = q ?? null;
  }

  // Without consolidation shares (ADR 0092 D7): the carrier bills the master,
  // not the member shipment. NULL sources stay in.
  const shipmentCosts = await db
    .select()
    .from(costs)
    .where(
      and(
        eq(costs.shipmentId, shipmentId),
        or(
          isNull(costs.sourceType),
          ne(costs.sourceType, CONSOLIDATION_PRORATE_SOURCE),
        ),
      ),
    );

  const benchmarkLines: OperationalQuoteItem[] = [];
  const costIds: string[] = [];
  let hasDemurrageCost = false;
  let hasFreightCost = false;
  let currency =
    quoteRow?.lockedRateSnapshotJson?.currency ||
    shipmentCosts[0]?.currency ||
    "EUR";

  for (const c of shipmentCosts) {
    const cents = Math.max(0, toCents(c.amount));
    if (cents <= 0) continue;
    const chargeCode = mapCostCategoryToChargeCode(
      c.costCategory,
      c.description,
      c.sourceType,
    );
    if (chargeCode === "DEMURRAGE") hasDemurrageCost = true;
    if (chargeCode === "BAS_FREIGHT") hasFreightCost = true;
    costIds.push(c.id);
    benchmarkLines.push({
      chargeCode,
      expectedAmountEur: fromCents(cents),
    });
    if (c.currency) currency = c.currency;
  }

  // Fallback to frozen quote buy rate when no freight cost accrual row exists
  if (!hasFreightCost && quoteRow) {
    const quoteBuyCents =
      quoteRow.lockedRateSnapshotJson?.buyRateTotalCents ??
      quoteRow.buyRateTotalCents ??
      0;
    if (quoteBuyCents > 0) {
      benchmarkLines.push({
        chargeCode: "BAS_FREIGHT",
        expectedAmountEur: fromCents(quoteBuyCents),
      });
    }
  }

  // Include demurrage_accruals when not already represented in costs
  if (!hasDemurrageCost) {
    const dRows = await db
      .select()
      .from(demurrageAccruals)
      .where(eq(demurrageAccruals.shipmentId, shipmentId));

    for (const d of dRows) {
      const dCents = Math.max(0, toCents(d.accrualAmount ?? 0));
      if (dCents > 0) {
        benchmarkLines.push({
          chargeCode: "DEMURRAGE",
          expectedAmountEur: fromCents(dCents),
          containerNumber: d.containerNumber,
        });
      }
    }
  }

  const expectedTotalCents = benchmarkLines.reduce(
    (sum, item) => sum + toCents(item.expectedAmountEur),
    0,
  );

  return {
    shipmentId,
    companyId: shipment.companyId,
    trackingNumber: shipment.trackingNumber,
    bookingId: booking?.id ?? null,
    quoteId: quoteRow?.id ?? null,
    currency,
    expectedTotalCents,
    benchmarkLines,
    costIds,
    hasLiveBenchmark: benchmarkLines.length > 0,
  };
}

// ============================================================================
// 4. CORE SAFE-DRAFT AP 3-WAY MATCH ORCHESTRATOR
// ============================================================================

/**
 * Executes ADR 0083 safe-draft AP 3-way match against live shipment accruals,
 * persists the linked AP `invoices` row (`MATCHED_PENDING_APPROVAL` vs `VARIANCE_DISPUTED`)
 * and `three_way_match_audits`, opens a blocking exception on over-tolerance variance,
 * and emits `ap.invoice.matched` or `ap.invoice.variance_detected` on `outboxBus`.
 */
export async function executeSafeDraftApThreeWayMatch(
  input: ExecuteApThreeWayMatchInput,
): Promise<ExecuteApThreeWayMatchResult> {
  const now = new Date();
  const nowIso = now.toISOString();

  // 1. Resolve existing extraction or AP invoice if provided
  let existingApInvoice: typeof invoices.$inferSelect | null = null;
  if (input.apInvoiceId) {
    const [inv] = await db
      .select()
      .from(invoices)
      .where(eq(invoices.id, input.apInvoiceId))
      .limit(1);
    if (!inv) {
      throw new Error(`AP invoice '${input.apInvoiceId}' not found.`);
    }
    if (inv.type !== "AP") {
      throw new Error(
        `Invoice '${input.apInvoiceId}' has type '${inv.type}'; expected 'AP'.`,
      );
    }
    existingApInvoice = inv;
  }

  let extractionRow: typeof freightOcrExtractions.$inferSelect | null = null;
  const resolvedExtractionId =
    input.extractionId ?? existingApInvoice?.sourceExtractionId ?? undefined;
  if (resolvedExtractionId) {
    const [ext] = await db
      .select()
      .from(freightOcrExtractions)
      .where(eq(freightOcrExtractions.id, resolvedExtractionId))
      .limit(1);
    if (!ext && input.extractionId) {
      throw new Error(`Freight extraction '${input.extractionId}' not found.`);
    }
    extractionRow = ext ?? null;
  }

  const shipmentId =
    input.shipmentId ??
    existingApInvoice?.shipmentId ??
    extractionRow?.shipmentReference ??
    null;
  if (!shipmentId) {
    throw new Error(
      "shipmentId is required to execute AP 3-way match against operational accruals.",
    );
  }

  const benchmark = await resolveShipmentApBenchmark(shipmentId);
  if (!benchmark) {
    throw new Error(`Shipment '${shipmentId}' not found.`);
  }

  // 2. Build billed line items & integer-cents total
  let parsedLines: ParsedLineItem[] = [];
  let billedCents = 0;
  const currency =
    input.currency ??
    existingApInvoice?.currency ??
    extractionRow?.invoiceCurrency ??
    benchmark.currency;

  if (extractionRow) {
    const dbLines = await db
      .select()
      .from(freightInvoiceLines)
      .where(eq(freightInvoiceLines.extractionId, extractionRow.id))
      .orderBy(freightInvoiceLines.lineIndex);

    parsedLines = dbLines.map((l) => ({
      id: l.id,
      lineIndex: l.lineIndex,
      chargeCode: l.chargeCode,
      chargeDescription: l.chargeDescription,
      billedAmount: l.billedAmount,
      billedCurrency: l.billedCurrency,
      exchangeRateToEur: l.exchangeRateToEur,
      billedAmountEur: l.billedAmountEur,
      containerNumber: l.containerNumber,
      hblNumber: l.hblNumber,
      mblNumber: l.mblNumber,
    }));
    billedCents =
      parsedLines.length > 0
        ? parsedLines.reduce((sum, l) => sum + toCents(l.billedAmountEur), 0)
        : toCents(extractionRow.totalInvoiceAmountEur);
  } else if (input.lines && input.lines.length > 0) {
    parsedLines = input.lines.map((l, idx) => ({
      lineIndex: idx + 1,
      chargeCode: l.chargeCode ?? classifyChargeCode(l.description),
      chargeDescription: l.description,
      billedAmount: fromCents(l.amountCents),
      billedCurrency: l.currency ?? currency,
      exchangeRateToEur: 1.0,
      billedAmountEur: fromCents(l.amountCents),
      containerNumber: l.containerNumber ?? null,
    }));
    billedCents = input.lines.reduce(
      (sum, l) => sum + Math.max(0, Math.round(l.amountCents)),
      0,
    );
  } else if (existingApInvoice) {
    const dbInvItems = await db
      .select()
      .from(invoiceItems)
      .where(eq(invoiceItems.invoiceId, existingApInvoice.id));

    if (dbInvItems.length > 0) {
      parsedLines = dbInvItems.map((item, idx) => ({
        lineIndex: idx + 1,
        chargeCode: classifyChargeCode(item.description),
        chargeDescription: item.description,
        billedAmount: fromCents(item.totalCents),
        billedCurrency: existingApInvoice.currency,
        exchangeRateToEur: 1.0,
        billedAmountEur: fromCents(item.totalCents),
      }));
    }
    billedCents = existingApInvoice.amountCents;
  } else if (
    typeof input.billedAmountCents === "number" &&
    input.billedAmountCents > 0
  ) {
    billedCents = Math.round(input.billedAmountCents);
    parsedLines = [
      {
        lineIndex: 1,
        chargeCode: "BAS_FREIGHT",
        chargeDescription: `Carrier Freight AP Charge — ${benchmark.trackingNumber || shipmentId}`,
        billedAmount: fromCents(billedCents),
        billedCurrency: currency,
        exchangeRateToEur: 1.0,
        billedAmountEur: fromCents(billedCents),
      },
    ];
  } else {
    throw new Error(
      "AP 3-way match requires extractionId, apInvoiceId, lines[], or positive billedAmountCents.",
    );
  }

  // 3. Evaluate ADR 0083 integer-cents dual tolerance (<= 2% OR <= $25)
  const evaluation = evaluateApMatchTolerance({
    billedCents,
    expectedCents: benchmark.expectedTotalCents,
    maxToleranceCents: input.maxToleranceCents,
    maxTolerancePercent: input.maxTolerancePercent,
  });

  // Also run line-level reconciliation for detailed variance breakdown
  const lineMatch = reconcileThreeWayMatch(
    parsedLines,
    benchmark.benchmarkLines,
    fromCents(evaluation.maxToleranceCents),
  );

  // 4. Materialize / link AP invoice + OCR extraction header idempotently
  const carrierName =
    input.carrierName ?? extractionRow?.carrierName ?? "Carrier Vendor";
  const carrierInvoiceNumber =
    input.carrierInvoiceNumber ??
    existingApInvoice?.invoiceNumber ??
    extractionRow?.carrierInvoiceNumber ??
    `AP-${shipmentId.slice(-8)}-${crypto.randomBytes(3).toString("hex").toUpperCase()}`;

  const ownerCompanyId =
    existingApInvoice?.companyId ??
    input.vendorCompanyId ??
    benchmark.companyId;

  let extractionId = extractionRow?.id ?? null;
  if (!extractionId) {
    const [byInvNum] = await db
      .select()
      .from(freightOcrExtractions)
      .where(
        eq(freightOcrExtractions.carrierInvoiceNumber, carrierInvoiceNumber),
      )
      .limit(1);

    if (byInvNum) {
      extractionId = byInvNum.id;
    } else {
      extractionId = `ocr_ap_${crypto.randomBytes(6).toString("hex")}`;
      await db.insert(freightOcrExtractions).values({
        id: extractionId,
        tenantId: benchmark.companyId,
        carrierName,
        carrierInvoiceNumber,
        invoiceDate: nowIso.slice(0, 10),
        dueDate: input.dueDate ?? null,
        invoiceCurrency: currency,
        exchangeRateToEur: 1.0,
        totalInvoiceAmountEur: fromCents(billedCents),
        totalTaxAmountEur: 0,
        shipmentReference: shipmentId,
        extractionConfidence: 1.0,
        extractionStatus: evaluation.withinTolerance
          ? "RECONCILED_MATCH"
          : "DISCREPANCY_DETECTED",
        lineCount: parsedLines.length,
        discrepancyCount: lineMatch.discrepancyCount,
        createdAt: nowIso,
        updatedAt: nowIso,
      });

      for (const rec of lineMatch.reconciledLines) {
        await db.insert(freightInvoiceLines).values({
          id: `fline_${crypto.randomBytes(6).toString("hex")}`,
          tenantId: benchmark.companyId,
          extractionId,
          lineIndex: rec.lineIndex,
          chargeCode: rec.chargeCode,
          chargeDescription: rec.chargeDescription,
          billedAmount: rec.billedAmount,
          billedCurrency: rec.billedCurrency,
          exchangeRateToEur: rec.exchangeRateToEur,
          billedAmountEur: rec.billedAmountEur,
          containerNumber: rec.containerNumber ?? null,
          expectedAmountEur: rec.expectedAmountEur,
          varianceAmountEur: rec.varianceAmountEur,
          matchingStatus: rec.matchingStatus,
          notes: rec.notes ?? null,
          createdAt: nowIso,
          updatedAt: nowIso,
        });
      }
    }
  } else {
    // Update existing extraction line statuses & header
    for (const rec of lineMatch.reconciledLines) {
      if (rec.id) {
        await db
          .update(freightInvoiceLines)
          .set({
            expectedAmountEur: rec.expectedAmountEur,
            varianceAmountEur: rec.varianceAmountEur,
            matchingStatus: rec.matchingStatus,
            notes: rec.notes ?? null,
            updatedAt: nowIso,
          })
          .where(eq(freightInvoiceLines.id, rec.id));
      }
    }
    await db
      .update(freightOcrExtractions)
      .set({
        extractionStatus: evaluation.withinTolerance
          ? "RECONCILED_MATCH"
          : "DISCREPANCY_DETECTED",
        discrepancyCount: lineMatch.discrepancyCount,
        updatedAt: nowIso,
      })
      .where(eq(freightOcrExtractions.id, extractionId));
  }

  // Upsert / update linked AP invoice (always Draft on safe-draft match — ACCOUNTING approves in Phase 2A!)
  let apInvoiceId: string;
  if (existingApInvoice) {
    apInvoiceId = existingApInvoice.id;
    await db
      .update(invoices)
      .set({
        matchStatus: evaluation.matchStatus,
        sourceExtractionId: extractionId,
        expectedAccrualCents: evaluation.expectedCents,
        varianceCents: evaluation.varianceCents,
        updatedAt: now,
      })
      .where(eq(invoices.id, apInvoiceId));
  } else {
    const [existingByNum] = await db
      .select()
      .from(invoices)
      .where(
        and(
          eq(invoices.invoiceNumber, carrierInvoiceNumber),
          eq(invoices.type, "AP"),
        ),
      )
      .limit(1);

    if (existingByNum) {
      apInvoiceId = existingByNum.id;
      await db
        .update(invoices)
        .set({
          amountCents: billedCents,
          matchStatus: evaluation.matchStatus,
          sourceExtractionId: extractionId,
          expectedAccrualCents: evaluation.expectedCents,
          varianceCents: evaluation.varianceCents,
          updatedAt: now,
        })
        .where(eq(invoices.id, apInvoiceId));
    } else {
      apInvoiceId = `inv_ap_3way_${crypto.randomBytes(6).toString("hex")}`;
      const dueDateObj = input.dueDate
        ? new Date(input.dueDate)
        : new Date(now.getTime() + 30 * 86_400_000);

      await db.transaction(async (tx) => {
        await tx.insert(invoices).values({
          id: apInvoiceId,
          invoiceNumber: carrierInvoiceNumber,
          type: "AP",
          shipmentId,
          companyId: ownerCompanyId,
          amountCents: billedCents,
          taxAmountCents: 0,
          taxRate: 0,
          currency,
          status: "Draft",
          dueDate: Number.isNaN(dueDateObj.getTime())
            ? new Date(now.getTime() + 30 * 86_400_000)
            : dueDateObj,
          matchStatus: evaluation.matchStatus,
          sourceExtractionId: extractionId,
          expectedAccrualCents: evaluation.expectedCents,
          varianceCents: evaluation.varianceCents,
          createdAt: now,
          updatedAt: now,
        });

        for (let idx = 0; idx < parsedLines.length; idx++) {
          const pl = parsedLines[idx];
          const lineCents = toCents(pl.billedAmountEur);
          await tx.insert(invoiceItems).values({
            id: `item_ap_${apInvoiceId.slice(-8)}_${idx}`,
            invoiceId: apInvoiceId,
            description: pl.chargeDescription,
            quantity: 1,
            unitPriceCents: lineCents,
            totalCents: lineCents,
            createdAt: now,
            updatedAt: now,
          });
        }
      });
    }
  }

  // 5. On over-tolerance variance: generate dispute draft + open idempotent blocking exception
  let blockingExceptionId: string | null = null;
  let disputeDraft: ApDisputeDraft | null = null;

  if (!evaluation.withinTolerance) {
    const discrepantLines: ApDisputeDraftLine[] = lineMatch.reconciledLines
      .filter(
        (l) =>
          l.matchingStatus !== "MATCH_EXACT" &&
          l.matchingStatus !== "MATCH_WITHIN_TOLERANCE",
      )
      .map((l) => ({
        chargeCode: l.chargeCode,
        description: l.chargeDescription,
        billedCents: toCents(l.billedAmountEur),
        expectedCents: toCents(l.expectedAmountEur),
        varianceCents: toCents(l.varianceAmountEur),
        matchingStatus: l.matchingStatus,
      }));

    disputeDraft = buildCarrierDisputeDraft({
      carrierName,
      carrierInvoiceNumber,
      shipmentId,
      apInvoiceId,
      currency,
      evaluation,
      discrepantLines,
    });

    blockingExceptionId = `exc_ap_var_${apInvoiceId.slice(-12)}`;
    const severity =
      evaluation.absVarianceCents >= 50_000 ? "CRITICAL" : "MAJOR";

    await db
      .insert(scmOperationalExceptionsV2)
      .values({
        exceptionId: blockingExceptionId,
        shipmentId,
        category: "DOCUMENTATION_ERROR",
        severity,
        status: "OPEN",
        isBlocking: 1,
        title: `AP Invoice Variance Dispute (${carrierInvoiceNumber})`,
        description: disputeDraft.reason,
        rootCause: `3-Way Match exceeded tolerance (${evaluation.variancePercent.toFixed(2)}% / ${fromCents(evaluation.absVarianceCents).toFixed(2)} ${currency})`,
        assignedTeam: "ACCOUNTING",
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: scmOperationalExceptionsV2.exceptionId,
        set: {
          severity,
          status: "OPEN",
          isBlocking: 1,
          description: disputeDraft.reason,
          updatedAt: now,
        },
      });
  }

  // 6. Persist 3-Way Match Audit row
  const auditId = `audit_3way_${crypto.randomBytes(6).toString("hex")}`;
  await db.insert(threeWayMatchAudits).values({
    id: auditId,
    tenantId: benchmark.companyId,
    extractionId,
    shipmentId,
    quoteId: benchmark.quoteId,
    apInvoiceId,
    carrierInvoiceTotalEur: fromCents(evaluation.billedCents),
    expectedTotalEur: fromCents(evaluation.expectedCents),
    netVarianceEur: fromCents(evaluation.varianceCents),
    toleranceThresholdEur: fromCents(evaluation.maxToleranceCents),
    tolerancePercent: evaluation.maxTolerancePercent,
    variancePercent: evaluation.variancePercent,
    toleranceExceeded: !evaluation.withinTolerance,
    auditVerdict: evaluation.auditVerdict,
    auditedBy: input.actor?.userId || "SYSTEM_3WAY_ENGINE",
    auditedAt: nowIso,
    disputeReason: disputeDraft?.reason ?? null,
    blockingExceptionId,
    disputeDraftJson: disputeDraft ? JSON.stringify(disputeDraft) : null,
    createdAt: nowIso,
    updatedAt: nowIso,
  });

  // 7. Emit canonical ADR 0083 outbox event
  const eventType = evaluation.withinTolerance
    ? "ap.invoice.matched"
    : "ap.invoice.variance_detected";

  await outboxBus.publish({
    eventType,
    producerContext: "ap-three-way-match",
    aggregateType: "Invoice",
    aggregateId: apInvoiceId,
    correlationId: benchmark.trackingNumber || shipmentId,
    causationId: auditId,
    actor: {
      ...DEFAULT_OPERATOR_ACTOR,
      ...input.actor,
      organizationId: benchmark.companyId,
    },
    payload: {
      apInvoiceId,
      invoiceNumber: carrierInvoiceNumber,
      extractionId,
      auditId,
      shipmentId,
      companyId: benchmark.companyId,
      carrierName,
      currency,
      billedCents: evaluation.billedCents,
      expectedCents: evaluation.expectedCents,
      varianceCents: evaluation.varianceCents,
      variancePercent: evaluation.variancePercent,
      withinTolerance: evaluation.withinTolerance,
      matchStatus: evaluation.matchStatus,
      blockingExceptionId,
      disputeRef: disputeDraft?.disputeRef ?? null,
      auditedAt: nowIso,
    },
  });

  return {
    apInvoiceId,
    invoiceNumber: carrierInvoiceNumber,
    extractionId,
    auditId,
    shipmentId,
    matchStatus: evaluation.matchStatus,
    evaluation,
    blockingExceptionId,
    disputeDraft,
  };
}
