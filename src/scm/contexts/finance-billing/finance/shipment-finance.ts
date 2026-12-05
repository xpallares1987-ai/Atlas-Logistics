/**
 * @file shipment-finance.ts
 * @description Operational Finance read model hydration and financial line mutation commands
 * (`finance-billing/finance/`).
 * @module @atlas/scm/contexts/finance-billing/finance/shipment-finance
 */

import { v4 as uuidv4 } from "uuid";
import { eq, desc } from "drizzle-orm";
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
import {
  recalculateFinanceMetrics,
  type FinancialConfirmationState,
  type FinancialLineItem,
  type FinancialLineType,
  type PurchaseInvoiceReadModel,
  type ShipmentFinanceReadModel,
} from "./types-and-metrics.js";

export async function getShipmentFinanceReadModel(
  shipmentId: string,
  actor: SecurityActorContext = DEFAULT_OPERATOR_ACTOR,
): Promise<ShipmentFinanceReadModel> {
  let finRows = await db
    .select()
    .from(scmShipmentFinances)
    .where(eq(scmShipmentFinances.shipmentId, shipmentId))
    .limit(1);

  if (finRows.length === 0) {
    const shpRows = await db
      .select()
      .from(scmShipments)
      .where(eq(scmShipments.id, shipmentId))
      .limit(1);

    const orgId = shpRows[0]?.organizationId || actor.organizationId;
    const branchId = shpRows[0]?.branchId || actor.branchId;
    const customerId = shpRows[0]?.customerAccountId || "pty_customer_default";
    const customerName = shpRows[0]?.customerName || "Customer Account";
    const now = new Date();

    const defaultLines: FinancialLineItem[] = [
      {
        lineId: `flin_cost_ocean_${shipmentId}`,
        lineType: "COST",
        chargeCode: "OCEAN_FREIGHT",
        description: "Flete Principal Carrier (All-In Container Rate)",
        partnerPartyId: "pty_carrier_maersk",
        partnerName: "Maersk Line A/S",
        calculationBasis: "PER_CONTAINER",
        quantity: 1,
        unitPrice: 2800,
        transactionCurrency: "EUR",
        exchangeRate: 1.0,
        transactionAmount: 2800,
        functionalAmountEur: 2800,
        confirmationState: "CONFIRMED",
        invoiceLinkState: "UNINVOICED",
        linkedInvoiceIds: [],
        updatedAt: now.toISOString(),
      },
      {
        lineId: `flin_cost_thc_${shipmentId}`,
        lineType: "COST",
        chargeCode: "THC_DEST",
        description: "Terminal Handling Charges & Port Dues en Destino",
        partnerPartyId: "pty_term_bcn",
        partnerName: "APM Terminals Barcelona",
        calculationBasis: "PER_CONTAINER",
        quantity: 1,
        unitPrice: 450,
        transactionCurrency: "EUR",
        exchangeRate: 1.0,
        transactionAmount: 450,
        functionalAmountEur: 450,
        confirmationState: "ACCRUED",
        invoiceLinkState: "UNINVOICED",
        linkedInvoiceIds: [],
        updatedAt: now.toISOString(),
      },
      {
        lineId: `flin_rev_freight_${shipmentId}`,
        lineType: "REVENUE",
        chargeCode: "OCEAN_FREIGHT",
        description: "Venta Flete Internacional Puerta-Puerto + Gestión SCM",
        partnerPartyId: customerId,
        partnerName: customerName,
        calculationBasis: "PER_CONTAINER",
        quantity: 1,
        unitPrice: 4250,
        transactionCurrency: "EUR",
        exchangeRate: 1.0,
        transactionAmount: 4250,
        functionalAmountEur: 4250,
        confirmationState: "CONFIRMED",
        invoiceLinkState: "UNINVOICED",
        linkedInvoiceIds: [],
        updatedAt: now.toISOString(),
      },
    ];

    const metrics = recalculateFinanceMetrics(defaultLines);

    await db
      .insert(scmShipmentFinances)
      .values({
        id: `sfin_${uuidv4()}`,
        shipmentId,
        functionalCurrency: "EUR",
        financialState: metrics.financiallyReady ? "FINANCIALLY_READY" : "OPEN",
        ...metrics,
        linesJson: JSON.stringify(defaultLines),
        organizationId: orgId,
        branchId,
        version: 1,
        updatedAt: now,
      })
      .onConflictDoNothing();

    finRows = await db
      .select()
      .from(scmShipmentFinances)
      .where(eq(scmShipmentFinances.shipmentId, shipmentId))
      .limit(1);
  }

  const row = finRows[0];
  const lines: FinancialLineItem[] = JSON.parse(row.linesJson || "[]");

  const [salesRows, purchaseRows] = await Promise.all([
    db
      .select()
      .from(scmSalesInvoices)
      .where(eq(scmSalesInvoices.shipmentId, shipmentId))
      .orderBy(desc(scmSalesInvoices.updatedAt)),
    db
      .select()
      .from(scmPurchaseInvoices)
      .where(eq(scmPurchaseInvoices.shipmentId, shipmentId))
      .orderBy(desc(scmPurchaseInvoices.updatedAt)),
  ]);

  return {
    shipmentFinanceId: row.id,
    shipmentId: row.shipmentId,
    functionalCurrency: row.functionalCurrency,
    financialState: row.financialState as
      | "OPEN"
      | "ACCRUALS_POSTED"
      | "FINANCIALLY_READY"
      | "SOFT_CLOSED"
      | "HARD_LOCKED",
    expectedCostTotalEur: row.expectedCostTotalEur,
    confirmedCostTotalEur: row.confirmedCostTotalEur,
    expectedRevenueTotalEur: row.expectedRevenueTotalEur,
    confirmedRevenueTotalEur: row.confirmedRevenueTotalEur,
    expectedGrossMarginEur: row.expectedGrossMarginEur,
    actualGrossMarginEur: row.actualGrossMarginEur,
    marginPercent: row.marginPercent,
    openAccrualAmountEur: row.openAccrualAmountEur,
    financiallyReady: Boolean(row.financiallyReady),
    lines,
    salesInvoices: salesRows.map((s) => ({
      invoiceId: s.id,
      invoiceNumber: s.invoiceNumber,
      shipmentId: s.shipmentId,
      billToCustomerPartyId: s.billToCustomerPartyId,
      customerName: s.customerName,
      customerTaxId: s.customerTaxId,
      currency: s.currency,
      netAmountEur: s.netAmountEur,
      taxRatePercent: s.taxRatePercent,
      taxAmountEur: s.taxAmountEur,
      grossAmountEur: s.grossAmountEur,
      status: s.status,
      lines: JSON.parse(s.linesJson || "[]"),
      creditNoteNumber: s.creditNoteNumber,
      creditReason: s.creditReason,
      issuedAt: s.issuedAt,
      updatedAt: s.updatedAt.toISOString(),
    })),
    purchaseInvoices: purchaseRows.map((p) => ({
      purchaseInvoiceId: p.id,
      supplierPartyId: p.supplierPartyId,
      supplierName: p.supplierName,
      supplierInvoiceNumber: p.supplierInvoiceNumber,
      fiscalYear: p.fiscalYear,
      shipmentId: p.shipmentId,
      matchedFinancialLineId: p.matchedFinancialLineId,
      claimedAmountEur: p.claimedAmountEur,
      expectedCostAmountEur: p.expectedCostAmountEur,
      varianceAmountEur: p.varianceAmountEur,
      variancePercent: p.variancePercent,
      tolerancePercent: p.tolerancePercent,
      matchOutcome: p.matchOutcome as PurchaseInvoiceReadModel["matchOutcome"],
      threeWayMatchStatus:
        p.threeWayMatchStatus as PurchaseInvoiceReadModel["threeWayMatchStatus"],
      status: p.status as PurchaseInvoiceReadModel["status"],
      approvalNotes: p.approvalNotes,
      updatedAt: p.updatedAt.toISOString(),
    })),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export async function addOrUpdateFinancialLine(
  input: {
    shipmentId: string;
    lineId?: string;
    lineType: FinancialLineType;
    chargeCode: string;
    description: string;
    partnerPartyId: string;
    partnerName: string;
    calculationBasis?:
      | "PER_CONTAINER"
      | "PER_KG"
      | "PER_CBM"
      | "PER_SHIPMENT"
      | "PERCENTAGE";
    quantity: number;
    unitPrice: number;
    transactionCurrency?: string;
    exchangeRate?: number;
    confirmationState?: FinancialConfirmationState;
  },
  actor: SecurityActorContext = DEFAULT_OPERATOR_ACTOR,
): Promise<ShipmentFinanceReadModel> {
  await getShipmentFinanceReadModel(input.shipmentId, actor);

  const exchangeRate = input.exchangeRate ?? 1.0;

  assertInvariant(
    input.quantity > 0 && input.unitPrice > 0 && exchangeRate > 0,
    "op_finance",
    "FINANCE_INVALID_LINE_AMOUNTS",
    "FinancialLine requires quantity > 0, unitPrice > 0, and exchangeRate > 0",
  );

  const finRows = await db
    .select()
    .from(scmShipmentFinances)
    .where(eq(scmShipmentFinances.shipmentId, input.shipmentId))
    .limit(1);

  const fin = finRows[0];
  const lines: FinancialLineItem[] = JSON.parse(fin.linesJson || "[]");

  const transactionAmount =
    Math.round(input.quantity * input.unitPrice * 100) / 100;
  const functionalAmountEur =
    Math.round(transactionAmount * exchangeRate * 100) / 100;
  const now = new Date();

  if (input.lineId) {
    const existingIdx = lines.findIndex((l) => l.lineId === input.lineId);
    assertInvariant(
      existingIdx >= 0,
      "op_finance",
      "FINANCE_LINE_NOT_FOUND",
      `FinancialLine '${input.lineId}' not found`,
    );

    const existingLine = lines[existingIdx];

    assertInvariant(
      existingLine.invoiceLinkState !== "FULLY_INVOICED",
      "op_finance",
      "FINANCE_INVOICED_LINE_IMMUTABLE",
      `FinancialLine '${existingLine.lineId}' is FULLY_INVOICED and cannot be modified in-place; add a separate adjustment/credit line`,
    );

    lines[existingIdx] = {
      ...existingLine,
      chargeCode: input.chargeCode,
      description: input.description,
      partnerPartyId: input.partnerPartyId,
      partnerName: input.partnerName,
      quantity: input.quantity,
      unitPrice: input.unitPrice,
      transactionCurrency:
        input.transactionCurrency || existingLine.transactionCurrency,
      exchangeRate,
      transactionAmount,
      functionalAmountEur,
      confirmationState:
        input.confirmationState || existingLine.confirmationState,
      updatedAt: now.toISOString(),
    };
  } else {
    lines.push({
      lineId: `flin_${uuidv4()}`,
      lineType: input.lineType,
      chargeCode: input.chargeCode,
      description: input.description,
      partnerPartyId: input.partnerPartyId,
      partnerName: input.partnerName,
      calculationBasis: input.calculationBasis || "PER_SHIPMENT",
      quantity: input.quantity,
      unitPrice: input.unitPrice,
      transactionCurrency: input.transactionCurrency || "EUR",
      exchangeRate,
      transactionAmount,
      functionalAmountEur,
      confirmationState: input.confirmationState || "CONFIRMED",
      invoiceLinkState: "UNINVOICED",
      linkedInvoiceIds: [],
      updatedAt: now.toISOString(),
    });
  }

  const metrics = recalculateFinanceMetrics(lines);
  const nextFinancialState = metrics.financiallyReady
    ? "FINANCIALLY_READY"
    : metrics.openAccrualAmountEur > 0
      ? "ACCRUALS_POSTED"
      : "OPEN";

  await db
    .update(scmShipmentFinances)
    .set({
      financialState: nextFinancialState,
      ...metrics,
      linesJson: JSON.stringify(lines),
      version: fin.version + 1,
      updatedAt: now,
    })
    .where(eq(scmShipmentFinances.id, fin.id));

  await outboxBus.enqueueEvents([
    {
      eventId: `evt_${uuidv4()}`,
      eventType: "op_finance.FinancialLineAdded.v1",
      schemaVersion: 1,
      producerContext: "op_finance",
      aggregateType: "ShipmentFinance",
      aggregateId: fin.id,
      aggregateVersion: fin.version + 1,
      correlationId: `corr_${uuidv4()}`,
      causationId: `cmd_add_financial_line`,
      actor,
      occurredAt: now.toISOString(),
      payload: {
        shipmentFinanceId: fin.id,
        shipmentId: input.shipmentId,
        ...metrics,
      },
    },
  ]);

  await outboxBus.relayPendingEvents();
  return getShipmentFinanceReadModel(input.shipmentId, actor);
}
