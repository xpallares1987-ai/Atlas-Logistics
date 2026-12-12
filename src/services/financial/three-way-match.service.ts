/**
 * @file three-way-match.service.ts
 * @description Domain Service managing Freight Invoice OCR Ingestion, Line-Item Normalization,
 * and automated 3-Way Match Reconciliations against Quotes, Shipments, and Demurrage Accruals.
 * @module @atlas/services/financial/three-way-match
 * @see {@link docs/adr/0045-freight-invoice-ocr-extraction-and-3way-match-reconciler.md}
 */

import { eq, desc } from "drizzle-orm";
import { db } from "../../db/index.js";
import {
  freightOcrExtractions,
  freightInvoiceLines,
  threeWayMatchAudits,
} from "../../db/schema/freight_matching.js";
import { demurrageAccruals } from "../../db/schema/containers.js";
import { shipments } from "../../db/schema/operations.js";
import { resolveShipmentApBenchmark } from "../accounting/three-way-match.service.js";
import {
  parseFreightInvoiceText,
  reconcileThreeWayMatch,
  OperationalQuoteItem,
} from "../../scm/engines/freight-ocr-matcher.engine.js";

export class ThreeWayMatchService {
  /**
   * Lists extracted invoices with itemized line count and status
   */
  async listExtractions(tenantId = "tenant-default") {
    return db
      .select()
      .from(freightOcrExtractions)
      .where(eq(freightOcrExtractions.tenantId, tenantId))
      .orderBy(desc(freightOcrExtractions.createdAt));
  }

  /**
   * Retrieves single invoice extraction with lines and 3-way match audits
   */
  async getExtractionById(id: string) {
    const [extraction] = await db
      .select()
      .from(freightOcrExtractions)
      .where(eq(freightOcrExtractions.id, id))
      .limit(1);

    if (!extraction) return null;

    const lines = await db
      .select()
      .from(freightInvoiceLines)
      .where(eq(freightInvoiceLines.extractionId, id))
      .orderBy(freightInvoiceLines.lineIndex);

    const [audit] = await db
      .select()
      .from(threeWayMatchAudits)
      .where(eq(threeWayMatchAudits.extractionId, id))
      .limit(1);

    return { ...extraction, lines, audit };
  }

  /**
   * Ingests and parses unstructured freight invoice text via layout-aware engine
   */
  async parseAndIngestInvoiceText(
    rawText: string,
    params?: {
      carrierAddressId?: string;
      shipmentReference?: string;
      tenantId?: string;
    },
  ) {
    const tenantId = params?.tenantId ?? "tenant-default";
    const parsed = parseFreightInvoiceText(rawText);
    const extractionId = `ocr_ext_${Date.now()}_${Math.floor(Math.random() * 1000)}`;

    const [inserted] = await db
      .insert(freightOcrExtractions)
      .values({
        id: extractionId,
        tenantId,
        carrierAddressId: params?.carrierAddressId,
        carrierName: parsed.carrierName,
        carrierInvoiceNumber: parsed.carrierInvoiceNumber,
        invoiceDate: parsed.invoiceDate,
        dueDate: parsed.dueDate,
        invoiceCurrency: parsed.invoiceCurrency,
        exchangeRateToEur: parsed.exchangeRateToEur,
        totalInvoiceAmountEur: parsed.totalInvoiceAmountEur,
        totalTaxAmountEur: parsed.totalTaxAmountEur,
        shipmentReference:
          params?.shipmentReference ?? parsed.shipmentReference,
        mblReference: parsed.mblReference,
        rawOcrText: rawText,
        extractionConfidence: parsed.extractionConfidence,
        extractionStatus: "PARSED_NORMALIZED",
        lineCount: parsed.lines.length,
      })
      .returning();

    // Insert itemized lines
    for (const l of parsed.lines) {
      await db.insert(freightInvoiceLines).values({
        id: `fline_${Date.now()}_${l.lineIndex}`,
        tenantId,
        extractionId,
        lineIndex: l.lineIndex,
        chargeCode: l.chargeCode,
        chargeDescription: l.chargeDescription,
        billedAmount: l.billedAmount,
        billedCurrency: l.billedCurrency,
        exchangeRateToEur: l.exchangeRateToEur,
        billedAmountEur: l.billedAmountEur,
        containerNumber: l.containerNumber,
        mblNumber: l.mblNumber,
        matchingStatus: "MATCH_EXACT",
      });
    }

    return this.getExtractionById(extractionId);
  }

  /**
   * Executes 3-Way Reconciliation matching invoice lines against quote & demurrage
   */
  async reconcileInvoice(extractionId: string, toleranceThresholdEur = 25.0) {
    const extraction = await this.getExtractionById(extractionId);
    if (!extraction)
      throw new Error(`Invoice extraction '${extractionId}' not found.`);

    // 1. Fetch benchmark operational quote lines if shipmentId is linked
    const expectedBenchmarkLines: OperationalQuoteItem[] = [];

    if (extraction.shipmentReference) {
      // Prefer live DB benchmark (costs accruals, frozen quote buy rate, demurrage accruals) per ADR 0083
      const liveBenchmark = await resolveShipmentApBenchmark(
        extraction.shipmentReference,
      );
      if (liveBenchmark && liveBenchmark.hasLiveBenchmark) {
        expectedBenchmarkLines.push(...liveBenchmark.benchmarkLines);
      } else {
        // Backward-compatible baseline when a shipment has no seeded accruals/quotes yet
        const [shipment] = await db
          .select()
          .from(shipments)
          .where(eq(shipments.id, extraction.shipmentReference))
          .limit(1);

        if (shipment) {
          expectedBenchmarkLines.push({
            chargeCode: "BAS_FREIGHT",
            expectedAmountEur: 2400.0,
          });
          expectedBenchmarkLines.push({
            chargeCode: "BAF_FUEL",
            expectedAmountEur: 360.0,
          });
          expectedBenchmarkLines.push({
            chargeCode: "THC_DESTINATION",
            expectedAmountEur: 210.0,
          });
        }

        const [demurrage] = await db
          .select()
          .from(demurrageAccruals)
          .where(eq(demurrageAccruals.shipmentId, extraction.shipmentReference))
          .limit(1);

        if (demurrage && (demurrage.accrualAmount ?? 0) > 0) {
          expectedBenchmarkLines.push({
            chargeCode: "DEMURRAGE",
            expectedAmountEur: demurrage.accrualAmount ?? 0,
            containerNumber: demurrage.containerNumber,
          });
        }
      }
    }

    // Fallback baseline benchmark if no quote was stored
    if (expectedBenchmarkLines.length === 0) {
      expectedBenchmarkLines.push({
        chargeCode: "BAS_FREIGHT",
        expectedAmountEur: 2200.0,
      });
      expectedBenchmarkLines.push({
        chargeCode: "BAF_FUEL",
        expectedAmountEur: 380.0,
      });
    }

    // 2. Compute 3-Way Match using pure domain engine
    const matchResult = reconcileThreeWayMatch(
      extraction.lines,
      expectedBenchmarkLines,
      toleranceThresholdEur,
    );

    // 3. Update Line statuses in database
    for (const recLine of matchResult.reconciledLines) {
      if (recLine.id) {
        await db
          .update(freightInvoiceLines)
          .set({
            expectedAmountEur: recLine.expectedAmountEur,
            varianceAmountEur: recLine.varianceAmountEur,
            matchingStatus: recLine.matchingStatus,
            notes: recLine.notes,
            updatedAt: new Date().toISOString(),
          })
          .where(eq(freightInvoiceLines.id, recLine.id));
      }
    }

    // 4. Record 3-Way Match Audit
    const auditId = `audit_3way_${Date.now()}`;
    await db.insert(threeWayMatchAudits).values({
      id: auditId,
      tenantId: extraction.tenantId,
      extractionId,
      shipmentId: extraction.shipmentReference,
      carrierInvoiceTotalEur: matchResult.carrierInvoiceTotalEur,
      expectedTotalEur: matchResult.expectedTotalEur,
      netVarianceEur: matchResult.netVarianceEur,
      toleranceThresholdEur,
      toleranceExceeded: matchResult.toleranceExceeded,
      auditVerdict: matchResult.verdict,
      auditedAt: new Date().toISOString(),
    });

    // 5. Update master extraction status
    const extractionStatus =
      matchResult.verdict === "APPROVED_AUTO"
        ? "RECONCILED_MATCH"
        : matchResult.verdict === "DISPUTED_REJECTED"
          ? "DISCREPANCY_DETECTED"
          : "PARSED_NORMALIZED";

    await db
      .update(freightOcrExtractions)
      .set({
        extractionStatus,
        discrepancyCount: matchResult.discrepancyCount,
        updatedAt: new Date().toISOString(),
      })
      .where(eq(freightOcrExtractions.id, extractionId));

    return { matchResult, auditId };
  }
}

export const threeWayMatchService = new ThreeWayMatchService();
