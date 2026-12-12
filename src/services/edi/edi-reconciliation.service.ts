/**
 * @file edi-reconciliation.service.ts
 * @description Fastify service for managing B2B EDI 310/315/214 carrier events,
 * milestone telemetry ingestion, automated invoice reconciliation, and dispute resolution.
 * @module @atlas/services/edi/edi-reconciliation
 * @see {@link docs/adr/0058-b2b-edi-310-315-214-gateway-and-discrepancy-reconciliation.md}
 */

import { v4 as uuidv4 } from "uuid";
import { eq, and, desc } from "drizzle-orm";
import { db } from "../../db/index.js";
import {
  ediStatusMilestones,
  ediCarrierInvoices,
  ediCarrierInvoiceLines,
  ediChargeDiscrepancies,
} from "../../db/schema/edi_reconciliation.js";
import {
  reconcileCarrierInvoice,
  validateMilestoneSequence,
  normalizeEdiChargeCode,
  type ReconcileInvoiceInput,
  type MilestoneEventInput,
  type InvoiceReconciliationResult,
} from "../../scm/engines/edi-reconciliation.engine.js";
import { processCarrierMilestone } from "../lifecycle/carrier-telemetry-ingestion.service.js";

export interface IngestMilestoneInput {
  tenantId?: string;
  shipmentId?: string;
  bookingReference: string;
  containerNumber?: string;
  carrierScac: string;
  transactionSet: "315_OCEAN" | "214_MOTOR";
  statusCode: string;
  milestoneName: string;
  eventTimestamp: string;
  locationUnlocode?: string;
  locationCity?: string;
  locationState?: string;
  locationCountry?: string;
  vesselName?: string;
  voyageNumber?: string;
  latitude?: number;
  longitude?: number;
  isException?: boolean;
  exceptionReason?: string;
  rawEdiSegment?: string;
}

export interface ProcessInvoice310Input {
  tenantId?: string;
  carrierId?: string;
  carrierScac: string;
  invoiceNumber: string;
  transactionSet?: "310_OCEAN_FREIGHT" | "210_MOTOR_FREIGHT";
  invoiceDate: string;
  dueDate?: string;
  bookingReference: string;
  billOfLadingNumber?: string;
  currency?: string;
  paymentTerms?: string;
  lines: {
    lineNumber: number;
    chargeCode: string;
    description: string;
    containerNumber?: string;
    billedAmount: number;
    expectedAmount: number;
  }[];
}

export class EdiReconciliationService {
  /**
   * Ingest and validate a status milestone event from EDI 315 or 214.
   */
  async ingestMilestone(input: IngestMilestoneInput) {
    const existing = await db
      .select()
      .from(ediStatusMilestones)
      .where(eq(ediStatusMilestones.bookingReference, input.bookingReference))
      .orderBy(ediStatusMilestones.eventTimestamp);

    const historyEvents: MilestoneEventInput[] = existing.map((e) => ({
      statusCode: e.statusCode,
      milestoneName: e.milestoneName,
      eventTimestamp: e.eventTimestamp,
      containerNumber: e.containerNumber ?? undefined,
    }));

    historyEvents.push({
      statusCode: input.statusCode,
      milestoneName: input.milestoneName,
      eventTimestamp: input.eventTimestamp,
      containerNumber: input.containerNumber,
    });

    const validation = validateMilestoneSequence(historyEvents);
    const isChronologicallyValid = validation.isValid;

    const id = uuidv4();
    const [created] = await db
      .insert(ediStatusMilestones)
      .values({
        id,
        tenantId: input.tenantId ?? "tenant-default",
        shipmentId: input.shipmentId ?? null,
        bookingReference: input.bookingReference,
        containerNumber: input.containerNumber ?? null,
        carrierScac: input.carrierScac,
        transactionSet: input.transactionSet,
        statusCode: input.statusCode,
        milestoneName: input.milestoneName,
        eventTimestamp: input.eventTimestamp,
        sequenceIndex: existing.length + 1,
        isChronologicallyValid,
        locationUnlocode: input.locationUnlocode ?? null,
        locationCity: input.locationCity ?? null,
        locationState: input.locationState ?? null,
        locationCountry: input.locationCountry ?? null,
        vesselName: input.vesselName ?? null,
        voyageNumber: input.voyageNumber ?? null,
        latitude: input.latitude ?? null,
        longitude: input.longitude ?? null,
        isException: input.isException ?? false,
        exceptionReason: input.exceptionReason ?? null,
        rawEdiSegment: input.rawEdiSegment ?? null,
      })
      .returning();

    await processCarrierMilestone({
      source: "EDI",
      sourceEventId: created.id,
      shipmentId: input.shipmentId,
      bookingReference: input.bookingReference,
      eventCode: input.statusCode || input.milestoneName,
      statusLabel: input.milestoneName,
      eventTimestamp: input.eventTimestamp,
      location:
        input.locationUnlocode || input.locationCity || input.locationCountry,
      containerNumber: input.containerNumber,
      vesselName: input.vesselName,
      voyageNumber: input.voyageNumber,
      carrierCode: input.carrierScac,
      latitude: input.latitude,
      longitude: input.longitude,
      disruptionReason: input.exceptionReason,
    }).catch(() => undefined);

    return {
      milestone: created,
      validation,
    };
  }

  /**
   * Get all milestones for a booking or shipment.
   */
  async getMilestonesByBooking(bookingReference: string) {
    return await db
      .select()
      .from(ediStatusMilestones)
      .where(eq(ediStatusMilestones.bookingReference, bookingReference))
      .orderBy(ediStatusMilestones.eventTimestamp);
  }

  /**
   * Process and reconcile an incoming EDI 310 or 210 freight invoice.
   */
  async processInvoice(
    input: ProcessInvoice310Input,
  ): Promise<InvoiceReconciliationResult> {
    const engineInput: ReconcileInvoiceInput = {
      invoiceNumber: input.invoiceNumber,
      carrierScac: input.carrierScac,
      bookingReference: input.bookingReference,
      currency: input.currency ?? "USD",
      lines: input.lines,
    };

    const reconciliation = reconcileCarrierInvoice(engineInput);

    // Save into database inside transaction
    return await db.transaction(async (tx) => {
      const invoiceId = uuidv4();

      await tx.insert(ediCarrierInvoices).values({
        id: invoiceId,
        tenantId: input.tenantId ?? "tenant-default",
        carrierId: input.carrierId ?? null,
        carrierScac: input.carrierScac,
        invoiceNumber: input.invoiceNumber,
        transactionSet: input.transactionSet ?? "310_OCEAN_FREIGHT",
        invoiceDate: input.invoiceDate,
        dueDate: input.dueDate ?? null,
        bookingReference: input.bookingReference,
        billOfLadingNumber: input.billOfLadingNumber ?? null,
        currency: input.currency ?? "USD",
        totalBilledAmount: reconciliation.totalBilledAmount.toFixed(4),
        totalExpectedAmount: reconciliation.totalExpectedAmount.toFixed(4),
        netVarianceAmount: reconciliation.netVarianceAmount.toFixed(4),
        reconciliationStatus: reconciliation.overallStatus,
        paymentTerms: input.paymentTerms ?? null,
      });

      // Insert lines
      for (const line of reconciliation.reconciledLines) {
        const lineId = uuidv4();
        await tx.insert(ediCarrierInvoiceLines).values({
          id: lineId,
          invoiceId,
          lineNumber: line.lineNumber,
          chargeCode: line.chargeCode,
          canonicalChargeCategory: line.canonicalCategory,
          description: line.description,
          containerNumber: line.containerNumber ?? null,
          rateAmount: line.billedAmount.toFixed(4),
          billedAmount: line.billedAmount.toFixed(4),
          contractedExpectedAmount: line.expectedAmount.toFixed(4),
          varianceAmount: line.varianceAmount.toFixed(4),
          isUnexpectedCharge: !line.isApproved && line.expectedAmount <= 0,
        });

        // Insert discrepancy record if flagged
        if (line.discrepancy) {
          const discId = uuidv4();
          await tx.insert(ediChargeDiscrepancies).values({
            id: discId,
            tenantId: input.tenantId ?? "tenant-default",
            invoiceId,
            lineId,
            carrierScac: input.carrierScac,
            bookingReference: input.bookingReference,
            discrepancyType: line.discrepancy.discrepancyType,
            billedAmount: line.discrepancy.billedAmount.toFixed(4),
            expectedAmount: line.discrepancy.expectedAmount.toFixed(4),
            varianceAmount: line.discrepancy.varianceAmount.toFixed(4),
            variancePercentage: line.discrepancy.variancePercentage,
            disputeStatus: "OPEN",
            resolutionNotes: line.discrepancy.reason,
          });
        }
      }

      return reconciliation;
    });
  }

  /**
   * List all flagged charge discrepancies.
   */
  async listDiscrepancies(options?: {
    carrierScac?: string;
    disputeStatus?: string;
  }) {
    const query = db.select().from(ediChargeDiscrepancies);
    const conditions = [];

    if (options?.carrierScac) {
      conditions.push(
        eq(ediChargeDiscrepancies.carrierScac, options.carrierScac),
      );
    }
    if (options?.disputeStatus) {
      conditions.push(
        eq(
          ediChargeDiscrepancies.disputeStatus,
          options.disputeStatus as
            | "OPEN"
            | "PROTEST_TRANSMITTED"
            | "CARRIER_CREDIT_ISSUED"
            | "ACCEPTED_WITH_CONCESSION"
            | "REJECTED_FINAL",
        ),
      );
    }

    if (conditions.length > 0) {
      return await query
        .where(and(...conditions))
        .orderBy(desc(ediChargeDiscrepancies.createdAt));
    }

    return await query.orderBy(desc(ediChargeDiscrepancies.createdAt));
  }

  /**
   * Resolve an open discrepancy with resolution notes.
   */
  async resolveDiscrepancy(input: {
    discrepancyId: string;
    disputeStatus:
      "CARRIER_CREDIT_ISSUED" | "ACCEPTED_WITH_CONCESSION" | "REJECTED_FINAL";
    resolutionNotes: string;
    disputeNoticeReference?: string;
  }) {
    const now = new Date().toISOString();
    const [updated] = await db
      .update(ediChargeDiscrepancies)
      .set({
        disputeStatus: input.disputeStatus,
        resolutionNotes: input.resolutionNotes,
        disputeNoticeReference: input.disputeNoticeReference ?? null,
        resolvedAt: now,
        updatedAt: now,
      })
      .where(eq(ediChargeDiscrepancies.id, input.discrepancyId))
      .returning();

    return updated;
  }
}

export const ediReconciliationService = new EdiReconciliationService();
