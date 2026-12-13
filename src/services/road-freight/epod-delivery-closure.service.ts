/**
 * @file epod-delivery-closure.service.ts
 * @description ADR 0087 TMS Road Dispatch & e-POD Delivery Proof, Box 24 OS&D
 * Billing Hold, Job P&L Summary, and Safe-Draft AR Invoice Orchestrator.
 * @module @atlas/services/road-freight/epod-delivery-closure
 * @see {@link docs/adr/0087-tms-road-dispatch-epod-billing-and-delivery-closure.md}
 */

import { createHash } from "crypto";
import { and, eq } from "drizzle-orm";
import { v4 as uuidv4 } from "uuid";
import { db } from "../../db/index.js";
import { shipmentEventLogs } from "../../db/schema/audit.js";
import { costs, invoiceItems, invoices } from "../../db/schema/finance.js";
import { shipments } from "../../db/schema/operations.js";
import { roadConsignments } from "../../db/schema/road_freight.js";
import { scmOperationalExceptions } from "../../db/schema/scm_foundation.js";
import {
  evaluateEpodDeliveryClosure,
  type EpodClosureAssessment,
  type EpodCostInput,
} from "../../scm/engines/epod-delivery-closure.engine.js";
import { outboxBus } from "../../scm/kernel/outbox-bus.js";
import {
  DEFAULT_OPERATOR_ACTOR,
  type SecurityActorContext,
} from "../../scm/kernel/primitives.js";

// ==== 1. ERRORS & CONTRACTS ====

export class EpodClosureError extends Error {
  public readonly statusCode: number;
  public readonly code: string;
  public readonly assessment?: EpodClosureAssessment;

  constructor(
    message: string,
    statusCode: number,
    code: string,
    assessment?: EpodClosureAssessment,
  ) {
    super(message);
    this.name = "EpodClosureError";
    this.statusCode = statusCode;
    this.code = code;
    this.assessment = assessment;
  }
}

export interface EpodClosureSummaryResult {
  consignmentId: string;
  consignmentNumber: string;
  consignmentStatus: string;
  shipmentId: string | null;
  companyId: string;
  originCity: string;
  destinationCity: string;
  driverName: string;
  consigneeName: string;
  consigneeRemarks: string | null;
  signatureChainSha256: string | null;
  existingArInvoiceId: string | null;
  existingArInvoiceNumber: string | null;
  assessment: EpodClosureAssessment;
}

export interface ConfirmEpodInput {
  consignmentId: string;
  signatoryName: string;
  consigneeRemarks?: string;
  hasDamageReservation?: boolean;
  gpsCoordinates?: { latitude: number; longitude: number };
  quotedRevenueCents?: number;
  defaultMarginRate?: number;
  vatRate?: number;
  actor?: Partial<SecurityActorContext>;
}

export interface ConfirmEpodResult {
  consignmentId: string;
  consignmentNumber: string;
  shipmentId: string;
  companyId: string;
  deliveredAt: string;
  deliveryProofSha256: string;
  assessment: EpodClosureAssessment;
  draftArInvoice: {
    id: string;
    invoiceNumber: string;
    amountCents: number;
    taxAmountCents: number;
    currency: string;
    status: string;
    created: boolean;
  } | null;
  osdException: {
    id: string;
    dedupKey: string;
    category: string;
    severity: string;
    created: boolean;
  } | null;
}

// ==== 2. HELPERS ====

function buildActor(
  actor?: Partial<SecurityActorContext>,
): SecurityActorContext {
  return {
    ...DEFAULT_OPERATOR_ACTOR,
    ...(actor || {}),
    userId: actor?.userId || DEFAULT_OPERATOR_ACTOR.userId,
    organizationId:
      actor?.organizationId || DEFAULT_OPERATOR_ACTOR.organizationId,
    legalEntityId: actor?.legalEntityId || DEFAULT_OPERATOR_ACTOR.legalEntityId,
    branchId: actor?.branchId || DEFAULT_OPERATOR_ACTOR.branchId,
    teamIds: actor?.teamIds || DEFAULT_OPERATOR_ACTOR.teamIds,
    roles: actor?.roles || DEFAULT_OPERATOR_ACTOR.roles,
  };
}

function extractExistingSignatures(
  raw: unknown,
): Array<Record<string, unknown>> {
  return Array.isArray(raw) ? (raw as Array<Record<string, unknown>>) : [];
}

function hasConsigneeSig(sigs: Array<Record<string, unknown>>): boolean {
  return sigs.some((s) => String(s?.role || "").toUpperCase() === "CONSIGNEE");
}

// ==== 3. SUMMARY EVALUATION ====

export async function getEpodClosureSummary(
  consignmentId: string,
  options: {
    overrideRemarks?: string;
    hasExplicitDamageReservation?: boolean;
    quotedRevenueCents?: number;
    defaultMarginRate?: number;
    vatRate?: number;
  } = {},
): Promise<EpodClosureSummaryResult> {
  const [consignment] = await db
    .select()
    .from(roadConsignments)
    .where(eq(roadConsignments.id, consignmentId))
    .limit(1);

  if (!consignment) {
    throw new EpodClosureError(
      `Road consignment "${consignmentId}" not found.`,
      404,
      "CONSIGNMENT_NOT_FOUND",
    );
  }

  let companyId = "c-1";
  let costRows: Array<typeof costs.$inferSelect> = [];
  let existingArInvoice: typeof invoices.$inferSelect | undefined;

  if (consignment.shipmentId) {
    const [shipment] = await db
      .select()
      .from(shipments)
      .where(eq(shipments.id, consignment.shipmentId))
      .limit(1);

    if (shipment) {
      companyId = shipment.companyId;
    }

    costRows = await db
      .select()
      .from(costs)
      .where(eq(costs.shipmentId, consignment.shipmentId));

    const arRows = await db
      .select()
      .from(invoices)
      .where(
        and(
          eq(invoices.shipmentId, consignment.shipmentId),
          eq(invoices.type, "AR"),
        ),
      )
      .limit(1);
    existingArInvoice = arRows[0];
  }

  const landedCosts: EpodCostInput[] = costRows.map((c) => ({
    id: c.id,
    costCategory: c.costCategory ?? null,
    description: c.description ?? null,
    amountEur: Number(c.amount) || 0,
    currency: c.currency || "EUR",
  }));

  const sigs = extractExistingSignatures(consignment.ecmrSignaturesData);
  const effectiveRemarks =
    options.overrideRemarks !== undefined
      ? options.overrideRemarks
      : (consignment.consigneeRemarks ?? null);

  const assessment = evaluateEpodDeliveryClosure({
    consignmentId: consignment.id,
    consignmentNumber: consignment.consignmentNumber,
    consignmentStatus: consignment.status,
    shipmentId: consignment.shipmentId ?? null,
    companyId,
    destinationCity: consignment.destinationCity,
    goodsDescription: consignment.goodsDescription,
    consigneeName: consignment.consigneeName,
    consigneeRemarks: effectiveRemarks,
    hasExplicitDamageReservation: Boolean(options.hasExplicitDamageReservation),
    hasConsigneeSignature: hasConsigneeSig(sigs),
    landedCosts,
    quotedRevenueCents: options.quotedRevenueCents ?? null,
    defaultMarginRate: options.defaultMarginRate,
    vatRate: options.vatRate,
    existingDraftOrIssuedArInvoiceId: existingArInvoice?.id ?? null,
  });

  return {
    consignmentId: consignment.id,
    consignmentNumber: consignment.consignmentNumber,
    consignmentStatus: consignment.status,
    shipmentId: consignment.shipmentId ?? null,
    companyId,
    originCity: consignment.originCity,
    destinationCity: consignment.destinationCity,
    driverName: consignment.driverName,
    consigneeName: consignment.consigneeName,
    consigneeRemarks: effectiveRemarks,
    signatureChainSha256: consignment.signatureChainSha256 ?? null,
    existingArInvoiceId: existingArInvoice?.id ?? null,
    existingArInvoiceNumber: existingArInvoice?.invoiceNumber ?? null,
    assessment,
  };
}

// ==== 4. CONFIRM e-POD & EXECUTE BILLING / OS&D CLOSURE ====

export async function confirmConsignmentEpod(
  input: ConfirmEpodInput,
): Promise<ConfirmEpodResult> {
  const summary = await getEpodClosureSummary(input.consignmentId, {
    overrideRemarks: input.consigneeRemarks,
    hasExplicitDamageReservation: input.hasDamageReservation,
    quotedRevenueCents: input.quotedRevenueCents,
    defaultMarginRate: input.defaultMarginRate,
    vatRate: input.vatRate,
  });

  const { assessment, companyId } = summary;
  if (!assessment.canConfirmDelivery || !summary.shipmentId) {
    throw new EpodClosureError(
      assessment.reason,
      409,
      assessment.verdict,
      assessment,
    );
  }

  const shipmentId = summary.shipmentId;
  const now = new Date();
  const nowIso = now.toISOString();
  const fullActor = buildActor({
    ...input.actor,
    organizationId: input.actor?.organizationId || companyId,
  });

  const [consignment] = await db
    .select()
    .from(roadConsignments)
    .where(eq(roadConsignments.id, input.consignmentId))
    .limit(1);

  const existingSigs = extractExistingSignatures(
    consignment?.ecmrSignaturesData,
  );
  const previousHash = consignment?.signatureChainSha256 || "GENESIS";
  const deliveryProofSha256 = createHash("sha256")
    .update(
      `${previousHash}|${input.consignmentId}|${shipmentId}|${input.signatoryName.trim()}|${nowIso}|${summary.consigneeRemarks || ""}`,
    )
    .digest("hex");

  const updatedSignatures = [
    ...existingSigs,
    {
      role: "CONSIGNEE",
      signatoryName: input.signatoryName.trim(),
      signedAt: nowIso,
      gpsCoordinates: input.gpsCoordinates ?? null,
      remarks: summary.consigneeRemarks ?? null,
      hashSha256: deliveryProofSha256,
    },
  ];

  // 1. Update road_consignments (raw array for { mode: "json" } column)
  await db
    .update(roadConsignments)
    .set({
      status: "DELIVERED",
      deliveryDate: now,
      consigneeRemarks: summary.consigneeRemarks,
      ecmrSignaturesData: updatedSignatures,
      signatureChainSha256: deliveryProofSha256,
      updatedAt: now,
    })
    .where(eq(roadConsignments.id, input.consignmentId));

  // 2. Update shipments.status -> DELIVERED + append shipment_event_logs proof
  await db
    .update(shipments)
    .set({
      status: "DELIVERED",
      updatedAt: now,
    })
    .where(eq(shipments.id, shipmentId));

  await db.insert(shipmentEventLogs).values({
    id: `ev_pod_${uuidv4().slice(0, 12)}`,
    shipmentId,
    status: assessment.osdDetected
      ? "DELIVERED_WITH_OSD_REMARKS"
      : "DELIVERED_POD",
    location: summary.destinationCity,
    recordedAt: now,
  });

  // 3A. Safe-Draft AR Invoice (idempotent) on clean e-POD
  let draftArInvoice: ConfirmEpodResult["draftArInvoice"] = null;
  if (summary.existingArInvoiceId) {
    const [existingInv] = await db
      .select()
      .from(invoices)
      .where(eq(invoices.id, summary.existingArInvoiceId))
      .limit(1);
    if (existingInv) {
      draftArInvoice = {
        id: existingInv.id,
        invoiceNumber: existingInv.invoiceNumber,
        amountCents: existingInv.amountCents,
        taxAmountCents: existingInv.taxAmountCents ?? 0,
        currency: existingInv.currency,
        status: existingInv.status,
        created: false,
      };
    }
  } else if (assessment.shouldCreateDraftInvoice) {
    const invoiceId = `inv_epod_${uuidv4().slice(0, 12)}`;
    const invoiceNumber = `INV-EPOD-${summary.consignmentNumber.replace(/[^A-Z0-9-]/gi, "").slice(-10)}-${uuidv4().slice(0, 4).toUpperCase()}`;
    const dueDate = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);

    await db.insert(invoices).values({
      id: invoiceId,
      invoiceNumber,
      type: "AR",
      shipmentId,
      companyId,
      amountCents: assessment.jobPnl.plannedGrossInvoiceCents,
      taxAmountCents: assessment.jobPnl.taxAmountCents,
      taxRate: assessment.jobPnl.taxRate,
      currency: assessment.jobPnl.currency,
      status: "DRAFT",
      dueDate,
      createdAt: now,
      updatedAt: now,
    });

    for (const line of assessment.plannedInvoiceLines) {
      await db.insert(invoiceItems).values({
        id: `invi_${uuidv4().slice(0, 12)}`,
        invoiceId,
        description: line.description,
        quantity: line.quantity,
        unitPriceCents: line.unitPriceCents,
        totalCents: line.totalCents,
        createdAt: now,
        updatedAt: now,
      });
    }

    draftArInvoice = {
      id: invoiceId,
      invoiceNumber,
      amountCents: assessment.jobPnl.plannedGrossInvoiceCents,
      taxAmountCents: assessment.jobPnl.taxAmountCents,
      currency: assessment.jobPnl.currency,
      status: "DRAFT",
      created: true,
    };
  }

  // 3B. Box 24 OS&D Billing Hold -> deduplicated operational exception
  let osdException: ConfirmEpodResult["osdException"] = null;
  if (assessment.shouldOpenOsdException) {
    const dedupKey = `${shipmentId}:OSD_DAMAGE_CLAIM:DELIVERED_POD`;
    const [existingEx] = await db
      .select()
      .from(scmOperationalExceptions)
      .where(eq(scmOperationalExceptions.dedupKey, dedupKey))
      .limit(1);

    if (existingEx) {
      osdException = {
        id: existingEx.id,
        dedupKey: existingEx.dedupKey,
        category: existingEx.category,
        severity: existingEx.severity,
        created: false,
      };
    } else {
      const exId = `exc_osd_${uuidv4().slice(0, 12)}`;
      await db.insert(scmOperationalExceptions).values({
        id: exId,
        dedupKey,
        shipmentId,
        referenceNumber: summary.consignmentNumber,
        category: "OSD_DAMAGE_CLAIM",
        severity: "HIGH",
        status: "OPEN",
        title: `Box 24 e-POD OS&D Reservation (${summary.consignmentNumber})`,
        summary:
          summary.consigneeRemarks ||
          "Consignee flagged damage or shortage at e-POD delivery; AR auto-drafting held.",
        milestoneCode: "DELIVERED_POD",
        locationLocode: summary.destinationCity,
        occurrenceCount: 1,
        evidenceLogJson: JSON.stringify([
          {
            timestamp: nowIso,
            signatoryName: input.signatoryName.trim(),
            deliveryProofSha256,
            matchedKeywords: assessment.osdMatchedKeywords,
          },
        ]),
        organizationId: companyId,
        branchId: fullActor.branchId,
        firstDetectedAt: nowIso,
        lastOccurredAt: nowIso,
      });

      osdException = {
        id: exId,
        dedupKey,
        category: "OSD_DAMAGE_CLAIM",
        severity: "HIGH",
        created: true,
      };
    }
  }

  // 4. Emit shipment.delivered_pod outbox event (drives SSE invalidation)
  await outboxBus.publish({
    eventType: "shipment.delivered_pod",
    aggregateType: "shipment",
    aggregateId: shipmentId,
    actor: fullActor,
    payload: {
      shipmentId,
      consignmentId: input.consignmentId,
      consignmentNumber: summary.consignmentNumber,
      companyId,
      deliveredAt: nowIso,
      signatoryName: input.signatoryName.trim(),
      deliveryProofSha256,
      verdict: assessment.verdict,
      osdDetected: assessment.osdDetected,
      draftArInvoiceId: draftArInvoice?.id ?? null,
      osdExceptionId: osdException?.id ?? null,
    },
  });

  return {
    consignmentId: input.consignmentId,
    consignmentNumber: summary.consignmentNumber,
    shipmentId,
    companyId,
    deliveredAt: nowIso,
    deliveryProofSha256,
    assessment: {
      ...assessment,
      hasConsigneeSignature: true,
    },
    draftArInvoice,
    osdException,
  };
}
