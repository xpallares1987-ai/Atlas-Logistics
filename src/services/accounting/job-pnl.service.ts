/**
 * @file job-pnl.service.ts
 * @description ADR 0083 Phase 3A Unified Accrual-vs-Actual Job P&L & Financial Closure Service.
 * Computes exact integer-cents shipment profitability joining AR invoices (GL `700000` / Suplidos
 * `475000`), operational cost accruals (`FREIGHT_BUY`, `DEMURRAGE`, `DETENTION`, `WMS_STORAGE`,
 * `CFS_HANDLING`, `CUSTOMS_DISBURSEMENT`), and actual AP vendor invoices (GL `600000`), and
 * evaluates strict `isFinanciallyClosed` status with explicit closure blockers.
 * @module @atlas/services/accounting/job-pnl
 * @see {@link docs/adr/0083-procure-to-pay-financial-closure-and-execution-cohesion.md}
 */

import { eq, inArray } from "drizzle-orm";
import { db } from "../../db/index.js";
import { bookings, shipments } from "../../db/schema/operations.js";
import { quotes } from "../../db/schema/pricing.js";
import { costs, invoiceItems, invoices } from "../../db/schema/finance.js";
import {
  consolidationCostAllocations,
  consolidationMasterCosts,
} from "../../db/schema/consolidation-costing.js";
import { consolidations } from "../../db/schema/consolidations.js";
import { GlSyncService } from "./gl-sync.service.js";
import { fromCents, toCents } from "../../lib/money.js";

// ============================================================================
// 1. LOCKED CONTRACT TYPES
// ============================================================================

export interface JobPnlAccrualBreakdown {
  freightBuyCents: number;
  demurrageDetentionCents: number;
  wmsCfsCents: number;
  customsDisbursementCents: number;
  otherCents: number;
  totalAccruedCents: number;
  reconciledAccrualCents: number;
  unreconciledAccrualCents: number;
}

export interface JobPnlInvoiceLineSummary {
  id: string;
  invoiceNumber: string;
  type: string;
  status: string;
  matchStatus: string | null;
  amountCents: number;
  amount: number;
  expectedAccrualCents: number | null;
  varianceCents: number | null;
  payoutTransmissionId: string | null;
  currency: string;
  dueDate: string | null;
  paidDate: string | null;
}

/** A shipment's share of a consolidation's master cost (ADR 0092). */
export interface JobPnlConsolidationShare {
  costId: string;
  consolidationId: string;
  consolidationNumber: string;
  amount: number;
  currency: string;
}

export interface ShipmentJobPnlSummary {
  shipmentId: string;
  trackingNumber: string | null;
  companyId: string;
  currency: string;
  revenue: {
    quoteSellBaselineCents: number;
    arBilledTotalCents: number;
    arPaidTotalCents: number;
    gl700000OperationalCents: number;
    gl475000SuplidosCents: number;
    effectiveRevenueCents: number;
    effectiveRevenue: number;
  };
  accruals: JobPnlAccrualBreakdown;
  payables: {
    apBilledTotalCents: number;
    apApprovedTotalCents: number;
    apPaidTotalCents: number;
    gl600000OperationalCents: number;
    gl475000SuplidosCents: number;
    totalVarianceCents: number;
    disputedCount: number;
    pendingApprovalCount: number;
    approvedCount: number;
    paidCount: number;
    unmatchedCount: number;
  };
  profitability: {
    effectiveCostCents: number;
    effectiveCost: number;
    grossMarginCents: number;
    grossMargin: number;
    grossMarginPercent: number;
    accrualVsActualVarianceCents: number;
  };
  closure: {
    allArSettled: boolean;
    allApSettled: boolean;
    isFinanciallyClosed: boolean;
    blockers: string[];
  };
  arInvoices: JobPnlInvoiceLineSummary[];
  apInvoices: JobPnlInvoiceLineSummary[];
  consolidationShares: JobPnlConsolidationShare[];
}

// ============================================================================
// 2. JOB P&L COMPUTATION ENGINE
// ============================================================================

function toIsoOrNull(value: Date | string | null | undefined): string | null {
  if (!value) return null;
  return value instanceof Date ? value.toISOString() : String(value);
}

/**
 * Computes the authoritative Accrual-vs-Actual Job P&L summary for a shipment.
 * Caller MUST verify tenant ownership (`assertTenantAccess`) and reject external
 * customer roles before returning this payload.
 */
export async function computeShipmentJobPnl(
  shipmentId: string,
): Promise<ShipmentJobPnlSummary | null> {
  const [shipment] = await db
    .select({
      id: shipments.id,
      trackingNumber: shipments.trackingNumber,
      companyId: shipments.companyId,
    })
    .from(shipments)
    .where(eq(shipments.id, shipmentId))
    .limit(1);

  if (!shipment) {
    return null;
  }

  // 1. Resolve quote baseline via linked booking
  const [booking] = await db
    .select({ id: bookings.id, quoteId: bookings.quoteId })
    .from(bookings)
    .where(eq(bookings.shipmentId, shipment.id))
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

  // 2. Fetch shipment cost accruals & invoices
  const shipmentCosts = await db
    .select()
    .from(costs)
    .where(eq(costs.shipmentId, shipment.id));

  // Shares count as open cost below; this says which console each came from.
  const consolidationShares = await db
    .select({
      costId: costs.id,
      consolidationId: consolidations.id,
      consolidationNumber: consolidations.consolidationNumber,
      amount: costs.amount,
      currency: costs.currency,
    })
    .from(consolidationCostAllocations)
    .innerJoin(costs, eq(costs.id, consolidationCostAllocations.costId))
    .innerJoin(
      consolidationMasterCosts,
      eq(
        consolidationMasterCosts.id,
        consolidationCostAllocations.masterCostId,
      ),
    )
    .innerJoin(
      consolidations,
      eq(consolidations.id, consolidationMasterCosts.consolidationId),
    )
    .where(eq(costs.shipmentId, shipment.id));

  const shipmentInvoices = await db
    .select()
    .from(invoices)
    .where(eq(invoices.shipmentId, shipment.id));

  const invoiceIds = shipmentInvoices.map((i) => i.id);
  const allItems =
    invoiceIds.length > 0
      ? await db
          .select()
          .from(invoiceItems)
          .where(inArray(invoiceItems.invoiceId, invoiceIds))
      : [];

  const itemsByInvoiceId = new Map<
    string,
    Array<typeof invoiceItems.$inferSelect>
  >();
  for (const item of allItems) {
    const bucket = itemsByInvoiceId.get(item.invoiceId) ?? [];
    bucket.push(item);
    itemsByInvoiceId.set(item.invoiceId, bucket);
  }

  // 3. Classify AR & AP invoices (excluding Cancelled)
  const activeAr = shipmentInvoices.filter(
    (inv) => inv.type === "AR" && inv.status.toUpperCase() !== "CANCELLED",
  );
  const activeAp = shipmentInvoices.filter(
    (inv) => inv.type === "AP" && inv.status.toUpperCase() !== "CANCELLED",
  );

  let arBilledTotalCents = 0;
  let arPaidTotalCents = 0;
  let arGl700000Cents = 0;
  let arGl475000Cents = 0;

  for (const inv of activeAr) {
    arBilledTotalCents += inv.amountCents;
    if (inv.status.toUpperCase() === "PAID") {
      arPaidTotalCents += inv.amountCents;
    }

    const lines = itemsByInvoiceId.get(inv.id) ?? [];
    if (lines.length === 0) {
      arGl700000Cents += inv.amountCents;
    } else {
      for (const line of lines) {
        const mapped = GlSyncService.mapGlAccount(line.description, "AR");
        const lineCents =
          line.totalCents || Math.round(line.quantity * line.unitPriceCents);
        if (mapped.isDisbursement) {
          arGl475000Cents += lineCents;
        } else {
          arGl700000Cents += lineCents;
        }
      }
    }
  }

  let apBilledTotalCents = 0;
  let apApprovedTotalCents = 0;
  let apPaidTotalCents = 0;
  let apGl600000Cents = 0;
  let apGl475000Cents = 0;
  let totalVarianceCents = 0;
  let disputedCount = 0;
  let pendingApprovalCount = 0;
  let approvedCount = 0;
  let paidCount = 0;
  let unmatchedCount = 0;

  for (const inv of activeAp) {
    apBilledTotalCents += inv.amountCents;
    totalVarianceCents += inv.varianceCents ?? 0;

    const statusUpper = inv.status.toUpperCase();
    const matchUpper = (inv.matchStatus || "UNMATCHED").toUpperCase();

    if (statusUpper === "PAID" || matchUpper === "PAID") {
      apPaidTotalCents += inv.amountCents;
      apApprovedTotalCents += inv.amountCents;
      paidCount++;
    } else if (matchUpper === "APPROVED_FOR_PAYMENT") {
      apApprovedTotalCents += inv.amountCents;
      approvedCount++;
    } else if (matchUpper === "VARIANCE_DISPUTED") {
      disputedCount++;
    } else if (matchUpper === "MATCHED_PENDING_APPROVAL") {
      pendingApprovalCount++;
    } else {
      unmatchedCount++;
    }

    const lines = itemsByInvoiceId.get(inv.id) ?? [];
    if (lines.length === 0) {
      apGl600000Cents += inv.amountCents;
    } else {
      for (const line of lines) {
        const mapped = GlSyncService.mapGlAccount(line.description, "AP");
        const lineCents =
          line.totalCents || Math.round(line.quantity * line.unitPriceCents);
        if (mapped.isDisbursement) {
          apGl475000Cents += lineCents;
        } else {
          apGl600000Cents += lineCents;
        }
      }
    }
  }

  // 4. Categorize operational cost accruals in integer cents
  const accruals: JobPnlAccrualBreakdown = {
    freightBuyCents: 0,
    demurrageDetentionCents: 0,
    wmsCfsCents: 0,
    customsDisbursementCents: 0,
    otherCents: 0,
    totalAccruedCents: 0,
    reconciledAccrualCents: 0,
    unreconciledAccrualCents: 0,
  };

  for (const cost of shipmentCosts) {
    const cents = toCents(cost.amount);
    accruals.totalAccruedCents += cents;

    if (cost.reconciledApInvoiceId) {
      accruals.reconciledAccrualCents += cents;
    } else {
      accruals.unreconciledAccrualCents += cents;
    }

    const cat = (cost.costCategory || "FREIGHT_BUY").toUpperCase();
    if (cat === "DEMURRAGE" || cat === "DETENTION") {
      accruals.demurrageDetentionCents += cents;
    } else if (cat === "WMS_STORAGE" || cat === "CFS_HANDLING") {
      accruals.wmsCfsCents += cents;
    } else if (cat === "CUSTOMS_DISBURSEMENT") {
      accruals.customsDisbursementCents += cents;
    } else if (cat === "OTHER") {
      accruals.otherCents += cents;
    } else {
      accruals.freightBuyCents += cents;
    }
  }

  // 5. Profitability & Financial Closure calculation
  const quoteSellBaselineCents =
    quoteRow?.lockedRateSnapshotJson?.sellRateTotalCents ??
    quoteRow?.sellRateTotalCents ??
    0;

  const effectiveRevenueCents =
    arBilledTotalCents > 0 ? arBilledTotalCents : quoteSellBaselineCents;

  // Actual AP invoices replace reconciled accruals; unreconciled accruals remain live cost
  const effectiveCostCents =
    apBilledTotalCents + accruals.unreconciledAccrualCents;

  const grossMarginCents = effectiveRevenueCents - effectiveCostCents;
  const grossMarginPercent =
    effectiveRevenueCents > 0
      ? Math.round((grossMarginCents / effectiveRevenueCents) * 1000) / 10
      : 0;

  const accrualVsActualVarianceCents =
    apBilledTotalCents - accruals.totalAccruedCents;

  const allArSettled =
    activeAr.length > 0 &&
    activeAr.every((inv) => inv.status.toUpperCase() === "PAID");

  const allApSettled =
    disputedCount === 0 &&
    pendingApprovalCount === 0 &&
    unmatchedCount === 0 &&
    approvedCount === 0 &&
    (activeAp.length === 0 || paidCount === activeAp.length);

  const blockers: string[] = [];
  if (activeAr.length === 0) {
    blockers.push("No AR customer invoice billed yet");
  } else if (!allArSettled) {
    const unpaidAr = activeAr.filter(
      (i) => i.status.toUpperCase() !== "PAID",
    ).length;
    blockers.push(
      `${unpaidAr} AR customer invoice${unpaidAr === 1 ? "" : "s"} awaiting settlement`,
    );
  }
  if (disputedCount > 0) {
    blockers.push(
      `${disputedCount} AP vendor bill${disputedCount === 1 ? "" : "s"} in variance dispute`,
    );
  }
  if (pendingApprovalCount > 0) {
    blockers.push(
      `${pendingApprovalCount} matched AP bill${pendingApprovalCount === 1 ? "" : "s"} awaiting accounting approval`,
    );
  }
  if (approvedCount > 0) {
    blockers.push(
      `${approvedCount} approved AP bill${approvedCount === 1 ? "" : "s"} awaiting bank payout settlement`,
    );
  }
  if (unmatchedCount > 0) {
    blockers.push(
      `${unmatchedCount} AP bill${unmatchedCount === 1 ? "" : "s"} unmatched`,
    );
  }

  const isFinanciallyClosed = allArSettled && allApSettled;

  const currency =
    activeAr[0]?.currency ||
    activeAp[0]?.currency ||
    quoteRow?.lockedRateSnapshotJson?.currency ||
    shipmentCosts[0]?.currency ||
    "EUR";

  const mapInvoice = (
    inv: typeof invoices.$inferSelect,
  ): JobPnlInvoiceLineSummary => ({
    id: inv.id,
    invoiceNumber: inv.invoiceNumber,
    type: inv.type,
    status: inv.status,
    matchStatus: inv.matchStatus ?? null,
    amountCents: inv.amountCents,
    amount: fromCents(inv.amountCents),
    expectedAccrualCents: inv.expectedAccrualCents ?? null,
    varianceCents: inv.varianceCents ?? null,
    payoutTransmissionId: inv.payoutTransmissionId ?? null,
    currency: inv.currency,
    dueDate: toIsoOrNull(inv.dueDate),
    paidDate: toIsoOrNull(inv.paidDate),
  });

  return {
    shipmentId: shipment.id,
    trackingNumber: shipment.trackingNumber,
    companyId: shipment.companyId,
    currency,
    revenue: {
      quoteSellBaselineCents,
      arBilledTotalCents,
      arPaidTotalCents,
      gl700000OperationalCents: arGl700000Cents,
      gl475000SuplidosCents: arGl475000Cents,
      effectiveRevenueCents,
      effectiveRevenue: fromCents(effectiveRevenueCents),
    },
    accruals,
    payables: {
      apBilledTotalCents,
      apApprovedTotalCents,
      apPaidTotalCents,
      gl600000OperationalCents: apGl600000Cents,
      gl475000SuplidosCents: apGl475000Cents,
      totalVarianceCents,
      disputedCount,
      pendingApprovalCount,
      approvedCount,
      paidCount,
      unmatchedCount,
    },
    profitability: {
      effectiveCostCents,
      effectiveCost: fromCents(effectiveCostCents),
      grossMarginCents,
      grossMargin: fromCents(grossMarginCents),
      grossMarginPercent,
      accrualVsActualVarianceCents,
    },
    closure: {
      allArSettled,
      allApSettled,
      isFinanciallyClosed,
      blockers,
    },
    arInvoices: activeAr.map(mapInvoice),
    apInvoices: activeAp.map(mapInvoice),
    consolidationShares,
  };
}
