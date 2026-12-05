/**
 * @file billing-invoices.ts
 * @description Billing bounded context issuing immutable SalesInvoices, CreditNotes, and
 * 3-Way Matched PurchaseInvoices (`finance-billing/finance/`).
 * @module @atlas/scm/contexts/finance-billing/finance/billing-invoices
 */

import { v4 as uuidv4 } from "uuid";
import { randomInt } from "node:crypto";
import { eq } from "drizzle-orm";
import { db } from "../../../../db/index.js";
import {
  scmShipmentFinances,
  scmSalesInvoices,
  scmPurchaseInvoices,
  scmShipments,
} from "../../../../db/schema/scm_foundation.js";
import {
  SecurityActorContext,
  DEFAULT_OPERATOR_ACTOR,
  assertInvariant,
} from "../../../kernel/primitives.js";
import { outboxBus } from "../../../kernel/outbox-bus.js";
import { raiseOrDeduplicateException } from "../../control-engines/control-engines.context.js";
import {
  recalculateFinanceMetrics,
  type FinancialLineItem,
  type PurchaseInvoiceReadModel,
  type SalesInvoiceReadModel,
} from "./types-and-metrics.js";
import { getShipmentFinanceReadModel } from "./shipment-finance.js";

export async function issueSalesInvoice(
  input: {
    shipmentId: string;
    billToCustomerPartyId?: string;
    customerName?: string;
    customerTaxId?: string;
    financialLineIds?: string[];
    taxRatePercent?: number;
  },
  actor: SecurityActorContext = DEFAULT_OPERATOR_ACTOR,
): Promise<SalesInvoiceReadModel> {
  const finModel = await getShipmentFinanceReadModel(input.shipmentId, actor);

  const finRows = await db
    .select()
    .from(scmShipmentFinances)
    .where(eq(scmShipmentFinances.shipmentId, input.shipmentId))
    .limit(1);
  const fin = finRows[0];
  const allLines: FinancialLineItem[] = JSON.parse(fin.linesJson || "[]");

  const targetRevLines = allLines.filter(
    (l) =>
      l.lineType === "REVENUE" &&
      l.invoiceLinkState !== "FULLY_INVOICED" &&
      (!input.financialLineIds || input.financialLineIds.includes(l.lineId)),
  );

  assertInvariant(
    targetRevLines.length > 0,
    "billing",
    "BILLING_NO_UNINVOICED_REVENUE_LINES",
    "Cannot issue SalesInvoice: no uninvoiced REVENUE lines available on ShipmentFinance",
  );

  const taxRatePercent = input.taxRatePercent ?? 21.0;
  const netAmountEur =
    Math.round(
      targetRevLines.reduce((acc, l) => acc + l.functionalAmountEur, 0) * 100,
    ) / 100;
  const taxAmountEur =
    Math.round(netAmountEur * (taxRatePercent / 100) * 100) / 100;
  const grossAmountEur = Math.round((netAmountEur + taxAmountEur) * 100) / 100;

  const invoiceId = `sinv_${uuidv4()}`;
  const randomSeq = randomInt(100000, 1000000);
  const invoiceNumber = `INV-2026-${randomSeq}`;
  const now = new Date();

  const invoiceLines = targetRevLines.map((l) => ({
    invoiceLineId: `sil_${uuidv4()}`,
    sourceFinancialLineId: l.lineId,
    chargeCode: l.chargeCode,
    description: l.description,
    netAmountEur: l.functionalAmountEur,
    taxRatePercent,
    taxAmountEur:
      Math.round(l.functionalAmountEur * (taxRatePercent / 100) * 100) / 100,
  }));

  await db.insert(scmSalesInvoices).values({
    id: invoiceId,
    invoiceNumber,
    shipmentId: input.shipmentId,
    billToCustomerPartyId:
      input.billToCustomerPartyId || targetRevLines[0].partnerPartyId,
    customerName: input.customerName || targetRevLines[0].partnerName,
    customerTaxId: input.customerTaxId || "ESA08192837",
    currency: "EUR",
    netAmountEur,
    taxRatePercent,
    taxAmountEur,
    grossAmountEur,
    status: "ISSUED",
    linesJson: JSON.stringify(invoiceLines),
    creditNoteNumber: null,
    creditReason: null,
    issuedAt: now.toISOString(),
    organizationId: fin.organizationId,
    branchId: fin.branchId,
    version: 1,
    createdAt: now,
    updatedAt: now,
  });

  for (const line of allLines) {
    if (targetRevLines.some((tl) => tl.lineId === line.lineId)) {
      line.invoiceLinkState = "FULLY_INVOICED";
      line.confirmationState = "FINALIZED";
      line.linkedInvoiceIds.push(invoiceId);
    }
  }

  const metrics = recalculateFinanceMetrics(allLines);
  await db
    .update(scmShipmentFinances)
    .set({
      ...metrics,
      linesJson: JSON.stringify(allLines),
      version: fin.version + 1,
      updatedAt: now,
    })
    .where(eq(scmShipmentFinances.id, fin.id));

  await outboxBus.enqueueEvents([
    {
      eventId: `evt_${uuidv4()}`,
      eventType: "billing.InvoiceIssued.v1",
      schemaVersion: 1,
      producerContext: "billing",
      aggregateType: "SalesInvoice",
      aggregateId: invoiceId,
      aggregateVersion: 1,
      correlationId: `corr_${uuidv4()}`,
      causationId: `cmd_issue_sales_invoice`,
      actor,
      occurredAt: now.toISOString(),
      payload: {
        invoiceId,
        invoiceNumber,
        shipmentId: input.shipmentId,
        netAmountEur,
        grossAmountEur,
        status: "ISSUED",
      },
    },
  ]);

  await outboxBus.relayPendingEvents();

  const updatedFin = await getShipmentFinanceReadModel(
    finModel.shipmentId,
    actor,
  );
  return updatedFin.salesInvoices.find((i) => i.invoiceId === invoiceId)!;
}

/**
 * Enforces Fiscal Immutability Invariant: once a SalesInvoice is ISSUED,
 * any attempt to mutate its amounts or lines in-place fails with 422.
 */
export async function attemptModifyIssuedSalesInvoice(input: {
  invoiceId: string;
  newNetAmountEur: number;
}): Promise<never> {
  const rows = await db
    .select()
    .from(scmSalesInvoices)
    .where(eq(scmSalesInvoices.id, input.invoiceId))
    .limit(1);

  assertInvariant(
    rows.length > 0,
    "billing",
    "SALES_INVOICE_NOT_FOUND",
    `SalesInvoice '${input.invoiceId}' not found`,
  );

  const inv = rows[0];
  assertInvariant(
    inv.status !== "ISSUED",
    "billing",
    "BILLING_ISSUED_INVOICE_IMMUTABLE",
    `SalesInvoice '${inv.invoiceNumber}' is already ISSUED (${inv.netAmountEur} EUR) and is strictly immutable; issue a CreditNote to rectify`,
  );

  throw new Error("Unreachable");
}

export async function issueSalesCreditNote(
  input: {
    invoiceId: string;
    creditReason: string;
  },
  actor: SecurityActorContext = DEFAULT_OPERATOR_ACTOR,
): Promise<SalesInvoiceReadModel> {
  assertInvariant(
    Boolean(input.creditReason) && input.creditReason.trim().length >= 5,
    "billing",
    "BILLING_CREDIT_REASON_REQUIRED",
    "Issuing a CreditNote requires an audit creditReason (>= 5 chars)",
  );

  const rows = await db
    .select()
    .from(scmSalesInvoices)
    .where(eq(scmSalesInvoices.id, input.invoiceId))
    .limit(1);

  assertInvariant(
    rows.length > 0,
    "billing",
    "SALES_INVOICE_NOT_FOUND",
    `SalesInvoice '${input.invoiceId}' not found`,
  );

  const inv = rows[0];
  const randomSeq = randomInt(100000, 1000000);
  const creditNoteNumber = `CN-2026-${randomSeq}`;
  const now = new Date();

  await db
    .update(scmSalesInvoices)
    .set({
      status: "CREDITED",
      creditNoteNumber,
      creditReason: input.creditReason,
      version: inv.version + 1,
      updatedAt: now,
    })
    .where(eq(scmSalesInvoices.id, inv.id));

  const finRows = await db
    .select()
    .from(scmShipmentFinances)
    .where(eq(scmShipmentFinances.shipmentId, inv.shipmentId))
    .limit(1);

  if (finRows.length > 0) {
    const fin = finRows[0];
    const lines: FinancialLineItem[] = JSON.parse(fin.linesJson || "[]");
    for (const l of lines) {
      if (l.linkedInvoiceIds.includes(inv.id)) {
        l.invoiceLinkState = "UNINVOICED";
        l.confirmationState = "CONFIRMED";
      }
    }
    const metrics = recalculateFinanceMetrics(lines);
    await db
      .update(scmShipmentFinances)
      .set({
        ...metrics,
        linesJson: JSON.stringify(lines),
        version: fin.version + 1,
        updatedAt: now,
      })
      .where(eq(scmShipmentFinances.id, fin.id));
  }

  await outboxBus.enqueueEvents([
    {
      eventId: `evt_${uuidv4()}`,
      eventType: "billing.CreditNoteIssued.v1",
      schemaVersion: 1,
      producerContext: "billing",
      aggregateType: "SalesInvoice",
      aggregateId: inv.id,
      aggregateVersion: inv.version + 1,
      correlationId: `corr_${uuidv4()}`,
      causationId: `cmd_issue_credit_note`,
      actor,
      occurredAt: now.toISOString(),
      payload: {
        invoiceId: inv.id,
        invoiceNumber: inv.invoiceNumber,
        creditNoteNumber,
        shipmentId: inv.shipmentId,
        creditReason: input.creditReason,
      },
    },
  ]);

  await outboxBus.relayPendingEvents();
  const updatedFin = await getShipmentFinanceReadModel(inv.shipmentId, actor);
  return updatedFin.salesInvoices.find((i) => i.invoiceId === inv.id)!;
}

/**
 * Registers a Vendor PurchaseInvoice and executes automated 3-Way Matching
 * against the target COST FinancialLine in ShipmentFinance.
 */
export async function registerAndMatchPurchaseInvoice(
  input: {
    shipmentId: string;
    supplierPartyId: string;
    supplierName: string;
    supplierInvoiceNumber: string;
    fiscalYear?: number;
    matchedFinancialLineId?: string;
    claimedAmountEur: number;
    tolerancePercent?: number;
  },
  actor: SecurityActorContext = DEFAULT_OPERATOR_ACTOR,
): Promise<PurchaseInvoiceReadModel> {
  const finModel = await getShipmentFinanceReadModel(input.shipmentId, actor);
  const fiscalYear = input.fiscalYear || 2026;
  const dedupVendorKey = `${input.supplierPartyId}:${input.supplierInvoiceNumber}:${fiscalYear}`;

  const duplicateRows = await db
    .select()
    .from(scmPurchaseInvoices)
    .where(eq(scmPurchaseInvoices.dedupVendorKey, dedupVendorKey))
    .limit(1);

  assertInvariant(
    duplicateRows.length === 0,
    "billing",
    "BILLING_DUPLICATE_VENDOR_INVOICE",
    `Vendor invoice '${input.supplierInvoiceNumber}' for supplier '${input.supplierPartyId}' in fiscal year ${fiscalYear} is already registered (Anti-Double-Payment guard)`,
  );

  const costLines = finModel.lines.filter((l) => l.lineType === "COST");
  const matchedLine = input.matchedFinancialLineId
    ? costLines.find((l) => l.lineId === input.matchedFinancialLineId)
    : costLines[0];

  assertInvariant(
    Boolean(matchedLine),
    "billing",
    "BILLING_MATCHED_COST_LINE_NOT_FOUND",
    "No matching COST FinancialLine found on ShipmentFinance for 3-Way Match",
  );

  const expectedCostAmountEur = matchedLine!.functionalAmountEur;
  const varianceAmountEur =
    Math.round((input.claimedAmountEur - expectedCostAmountEur) * 100) / 100;
  const variancePercent =
    expectedCostAmountEur > 0
      ? Math.round(
          (Math.abs(varianceAmountEur) / expectedCostAmountEur) * 10000,
        ) / 100
      : 100;
  const tolerancePercent = input.tolerancePercent ?? 2.0;

  let matchOutcome:
    | "EXACT_MATCH"
    | "WITHIN_TOLERANCE"
    | "OVERCHARGE_DISCREPANCY"
    | "UNPLANNED_CHARGE" = "EXACT_MATCH";
  let threeWayMatchStatus:
    | "AUTO_MATCHED"
    | "BLOCKED_FOR_VARIANCE"
    | "VARIANCE_APPROVED"
    | "REJECTED_TO_VENDOR" = "AUTO_MATCHED";
  let status: "REGISTERED" | "APPROVED_FOR_PAYMENT" | "DISPUTED" | "PAID" =
    "APPROVED_FOR_PAYMENT";

  if (varianceAmountEur === 0) {
    matchOutcome = "EXACT_MATCH";
    threeWayMatchStatus = "AUTO_MATCHED";
    status = "APPROVED_FOR_PAYMENT";
  } else if (varianceAmountEur <= 0 || variancePercent <= tolerancePercent) {
    matchOutcome = "WITHIN_TOLERANCE";
    threeWayMatchStatus = "AUTO_MATCHED";
    status = "APPROVED_FOR_PAYMENT";
  } else {
    matchOutcome = "OVERCHARGE_DISCREPANCY";
    threeWayMatchStatus = "BLOCKED_FOR_VARIANCE";
    status = "DISPUTED";
  }

  const purchaseInvoiceId = `pinv_${uuidv4()}`;
  const now = new Date();

  await db.insert(scmPurchaseInvoices).values({
    id: purchaseInvoiceId,
    dedupVendorKey,
    supplierPartyId: input.supplierPartyId,
    supplierName: input.supplierName,
    supplierInvoiceNumber: input.supplierInvoiceNumber,
    fiscalYear,
    shipmentId: input.shipmentId,
    matchedFinancialLineId: matchedLine!.lineId,
    claimedAmountEur: input.claimedAmountEur,
    expectedCostAmountEur,
    varianceAmountEur,
    variancePercent,
    tolerancePercent,
    matchOutcome,
    threeWayMatchStatus,
    status,
    approvalNotes: null,
    organizationId: actor.organizationId,
    branchId: actor.branchId,
    version: 1,
    createdAt: now,
    updatedAt: now,
  });

  if (threeWayMatchStatus === "BLOCKED_FOR_VARIANCE") {
    const shpRows = await db
      .select()
      .from(scmShipments)
      .where(eq(scmShipments.id, input.shipmentId))
      .limit(1);
    const shp = shpRows[0];

    await raiseOrDeduplicateException(
      {
        shipmentId: input.shipmentId,
        referenceNumber: shp?.shipmentReference || input.shipmentId,
        customerName: shp?.customerName || "Customer Account",
        routeSummary: "Corredor Multimodal 360",
        transportMode:
          shp?.serviceMode === "AIR"
            ? "AIR"
            : shp?.serviceMode === "ROAD"
              ? "ROAD"
              : shp?.serviceMode === "RAIL"
                ? "RAIL"
                : "SEA",
        category: "DATA_QUALITY_BLOCK",
        severity: "HIGH",
        title: `Discrepancia 3-Way Match Factura Proveedor ${input.supplierInvoiceNumber} (+€${varianceAmountEur})`,
        summary: `Proveedor ${input.supplierName} reclama €${input.claimedAmountEur} frente a €${expectedCostAmountEur} esperados (+${variancePercent}% > tolerancia ${tolerancePercent}%). Pago bloqueado.`,
        milestoneCode: "POD_DELIVERY",
        locationLocode: "ESBCN",
        actionCommandName: "billing.ResolvePurchaseInvoiceDiscrepancy",
        actionLabel: "Revisar y Aprobar Variación 3-Way Match",
        defaultResolutionValue:
          "Variación auditada y aprobada por Finanzas Operativas",
      },
      actor,
    );
  }

  await outboxBus.enqueueEvents([
    {
      eventId: `evt_${uuidv4()}`,
      eventType:
        threeWayMatchStatus === "BLOCKED_FOR_VARIANCE"
          ? "billing.PurchaseInvoiceDisputed.v1"
          : "billing.PurchaseInvoiceMatched.v1",
      schemaVersion: 1,
      producerContext: "billing",
      aggregateType: "PurchaseInvoice",
      aggregateId: purchaseInvoiceId,
      aggregateVersion: 1,
      correlationId: `corr_${uuidv4()}`,
      causationId: `cmd_register_purchase_invoice`,
      actor,
      occurredAt: now.toISOString(),
      payload: {
        purchaseInvoiceId,
        supplierInvoiceNumber: input.supplierInvoiceNumber,
        shipmentId: input.shipmentId,
        claimedAmountEur: input.claimedAmountEur,
        expectedCostAmountEur,
        varianceAmountEur,
        variancePercent,
        matchOutcome,
        threeWayMatchStatus,
        status,
      },
    },
  ]);

  await outboxBus.relayPendingEvents();

  const updatedFin = await getShipmentFinanceReadModel(input.shipmentId, actor);
  return updatedFin.purchaseInvoices.find(
    (p) => p.purchaseInvoiceId === purchaseInvoiceId,
  )!;
}

/**
 * Approves a PurchaseInvoice for payment.
 */
export async function approvePurchaseInvoicePayment(
  input: {
    purchaseInvoiceId: string;
    approveVarianceOverride?: boolean;
    approvalNotes?: string;
  },
  actor: SecurityActorContext = DEFAULT_OPERATOR_ACTOR,
): Promise<PurchaseInvoiceReadModel> {
  const rows = await db
    .select()
    .from(scmPurchaseInvoices)
    .where(eq(scmPurchaseInvoices.id, input.purchaseInvoiceId))
    .limit(1);

  assertInvariant(
    rows.length > 0,
    "billing",
    "PURCHASE_INVOICE_NOT_FOUND",
    `PurchaseInvoice '${input.purchaseInvoiceId}' not found`,
  );

  const pinv = rows[0];

  if (pinv.threeWayMatchStatus === "BLOCKED_FOR_VARIANCE") {
    assertInvariant(
      Boolean(input.approveVarianceOverride) &&
        Boolean(input.approvalNotes) &&
        input.approvalNotes!.trim().length >= 5,
      "billing",
      "BILLING_PURCHASE_INVOICE_VARIANCE_BLOCKED",
      `PurchaseInvoice '${pinv.supplierInvoiceNumber}' has a +${pinv.variancePercent}% overcharge discrepancy (€${pinv.varianceAmountEur}) and cannot be approved for payment without explicit variance override and audit approvalNotes`,
    );
  }

  const now = new Date();
  await db
    .update(scmPurchaseInvoices)
    .set({
      threeWayMatchStatus: "VARIANCE_APPROVED",
      status: "APPROVED_FOR_PAYMENT",
      approvalNotes:
        input.approvalNotes || "Variación aprobada por Controlling Operativo",
      version: pinv.version + 1,
      updatedAt: now,
    })
    .where(eq(scmPurchaseInvoices.id, pinv.id));

  const finRows = await db
    .select()
    .from(scmShipmentFinances)
    .where(eq(scmShipmentFinances.shipmentId, pinv.shipmentId))
    .limit(1);

  if (finRows.length > 0) {
    const fin = finRows[0];
    const lines: FinancialLineItem[] = JSON.parse(fin.linesJson || "[]");
    const targetLine = lines.find(
      (l) => l.lineId === pinv.matchedFinancialLineId,
    );
    if (targetLine) {
      targetLine.unitPrice = pinv.claimedAmountEur;
      targetLine.quantity = 1;
      targetLine.transactionAmount = pinv.claimedAmountEur;
      targetLine.functionalAmountEur = pinv.claimedAmountEur;
      targetLine.confirmationState = "FINALIZED";
      targetLine.invoiceLinkState = "FULLY_INVOICED";
      if (!targetLine.linkedInvoiceIds.includes(pinv.id)) {
        targetLine.linkedInvoiceIds.push(pinv.id);
      }
    }
    const metrics = recalculateFinanceMetrics(lines);
    await db
      .update(scmShipmentFinances)
      .set({
        ...metrics,
        linesJson: JSON.stringify(lines),
        version: fin.version + 1,
        updatedAt: now,
      })
      .where(eq(scmShipmentFinances.id, fin.id));
  }

  await outboxBus.enqueueEvents([
    {
      eventId: `evt_${uuidv4()}`,
      eventType: "billing.PurchaseInvoiceVarianceApproved.v1",
      schemaVersion: 1,
      producerContext: "billing",
      aggregateType: "PurchaseInvoice",
      aggregateId: pinv.id,
      aggregateVersion: pinv.version + 1,
      correlationId: `corr_${uuidv4()}`,
      causationId: `cmd_approve_purchase_invoice_variance`,
      actor,
      occurredAt: now.toISOString(),
      payload: {
        purchaseInvoiceId: pinv.id,
        supplierInvoiceNumber: pinv.supplierInvoiceNumber,
        shipmentId: pinv.shipmentId,
        approvedAmountEur: pinv.claimedAmountEur,
        approvalNotes: input.approvalNotes,
      },
    },
  ]);

  await outboxBus.relayPendingEvents();

  const updatedFin = await getShipmentFinanceReadModel(pinv.shipmentId, actor);
  return updatedFin.purchaseInvoices.find(
    (p) => p.purchaseInvoiceId === pinv.id,
  )!;
}
