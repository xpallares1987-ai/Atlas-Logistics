/**
 * @file engine-evaluations.seed.ts
 * @description Deterministic idempotent seeder for the unified `engine_evaluations` SQLite WAL ledger (ADR 0077).
 * Anchors Wave 1 Customs & Demurrage baseline evaluations to canonical shipment `sh_demo_01`.
 * @module @atlas/backend/db/seeds/engine-evaluations
 * @see {@link docs/adr/0077-unified-engine-evaluation-persistence-and-live-entity-binding.md}
 */

import crypto from "node:crypto";
import { eq } from "drizzle-orm";
import { db } from "../index.js";
import * as schema from "../schema/index.js";

function computeSeedSeal(seedKey: string): string {
  return crypto.createHash("sha256").update(seedKey).digest("hex");
}

export async function seedEngineEvaluations(): Promise<void> {
  console.log(
    "📒 [ENGINE-EVALUATIONS] Seeding deterministic ADR 0073 audit history for sh_demo_01...",
  );

  // Defensive parent verification against canonical sh_demo_01
  const [demoShipment] = await db
    .select({ id: schema.shipments.id })
    .from(schema.shipments)
    .where(eq(schema.shipments.id, "sh_demo_01"))
    .limit(1);

  let targetShipmentId = demoShipment?.id;
  if (!targetShipmentId) {
    const [firstShipment] = await db
      .select({ id: schema.shipments.id })
      .from(schema.shipments)
      .limit(1);
    targetShipmentId = firstShipment?.id;
  }

  if (!targetShipmentId) {
    console.warn(
      "⚠️ No canonical shipments found in database; skipping engine_evaluations seed.",
    );
    return;
  }

  const now = new Date();
  const seedRows: Array<typeof schema.engineEvaluations.$inferInsert> = [
    {
      id: "eval_seed_ftz_sh_demo_01",
      tenantId: "c-1",
      stationId: "ALL",
      shipmentId: targetShipmentId,
      engineDomain: "FTZ_OPTIMIZER",
      engineAction: "evaluate-bom",
      referenceCode: "BOM-5G-ROUTER-2026",
      status: "APPROVED",
      inputPayload: {
        productId: "FG-5G-ROUTER",
        productName: "Carrier-Grade 5G Enterprise Router",
        hsCode: "8517.62.00.50",
        finishedProductDutyRatePercentage: 0,
        productionBatchUnits: 10000,
        directExportPercentage: 25,
        domesticConsumptionPercentage: 75,
      },
      resultPayload: {
        productId: "FG-5G-ROUTER",
        totalDutyWithoutFtz: 54500,
        totalDutyWithFtzOptimized: 0,
        invertedTariffSavings: 40875,
        scrapDutyEliminated: 1442.5,
        totalNetFtzBenefit: 55942.5,
        currency: "USD",
      },
      xmlEnvelope:
        '<?xml version="1.0" encoding="UTF-8"?><FtzOptimizationDossier><Reference>BOM-5G-ROUTER-2026</Reference><FtzZoneNumber>FTZ-049</FtzZoneNumber></FtzOptimizationDossier>',
      auditSealSha256: computeSeedSeal("FTZ_OPTIMIZER:BOM-5G-ROUTER-2026"),
      linkedEntityTable: "customs_inventory_lots",
      linkedEntityId: "lot_demo_da_01",
      createdBy: "usr_ops_coordinator_01",
      createdAt: now,
      updatedAt: now,
      isDeleted: false,
      isActive: true,
    },
    {
      id: "eval_seed_val_sh_demo_01",
      tenantId: "c-1",
      stationId: "ALL",
      shipmentId: targetShipmentId,
      engineDomain: "CUSTOMS_VALUATION",
      engineAction: "evaluate",
      referenceCode: "DUA-2026-VAL-0982",
      status: "FILED",
      inputPayload: {
        declarationReference: "DUA-2026-VAL-0982",
        importingCountry: "ES",
        valuationBasis: "CIF",
        invoicePrice: 65000,
        currency: "EUR",
        hsCode: "8471.50.00",
        statutoryDutyRatePercentage: 3.5,
      },
      resultPayload: {
        declarationReference: "DUA-2026-VAL-0982",
        selectedMethod: "ARTICLE_1_TRANSACTION_VALUE",
        hierarchyStep: 1,
        basePriceDeclared: 65000,
        totalAdditions: 4200,
        totalDeductions: 0,
        dutiableCustomsValue: 69200,
        dutyPayable: 2422,
        currency: "EUR",
      },
      xmlEnvelope: null,
      auditSealSha256: computeSeedSeal("CUSTOMS_VALUATION:DUA-2026-VAL-0982"),
      linkedEntityTable: null,
      linkedEntityId: null,
      createdBy: "usr_ops_coordinator_01",
      createdAt: now,
      updatedAt: now,
      isDeleted: false,
      isActive: true,
    },
    {
      id: "eval_seed_pca_sh_demo_01",
      tenantId: "c-1",
      stationId: "ALL",
      shipmentId: targetShipmentId,
      engineDomain: "CUSTOMS_PCA",
      engineAction: "prior-disclosure",
      referenceCode: "PCA-PD-2026-67116",
      status: "DRAFT_DOSSIER",
      inputPayload: {
        jurisdiction: "US_CBP",
        importerName: "Atlas Operator Global Imports",
        entriesCount: 2,
      },
      resultPayload: {
        jurisdiction: "US_CBP",
        totalEntriesAudited: 2,
        entriesWithDiscrepancies: 1,
        totalStatutoryShortfall: 1850,
        priorDisclosureEligible: true,
      },
      xmlEnvelope: null,
      auditSealSha256: computeSeedSeal("CUSTOMS_PCA:PCA-PD-2026-67116"),
      linkedEntityTable: null,
      linkedEntityId: null,
      createdBy: "usr_ops_coordinator_01",
      createdAt: now,
      updatedAt: now,
      isDeleted: false,
      isActive: true,
    },
    {
      id: "eval_seed_grn_sh_demo_01",
      tenantId: "c-1",
      stationId: "ALL",
      shipmentId: targetShipmentId,
      engineDomain: "TRANSIT_GUARANTEE",
      engineAction: "reserve",
      referenceCode: "26ES000001234567T1",
      status: "APPROVED",
      inputPayload: {
        grn: "26ES0000012345678",
        mrn: "26ES000001234567T1",
        potentialDebtEur: 31200,
      },
      resultPayload: {
        success: true,
        grn: "26ES0000012345678",
        mrn: "26ES000001234567T1",
        reservedAmountEur: 31200,
      },
      xmlEnvelope: null,
      auditSealSha256: computeSeedSeal("TRANSIT_GUARANTEE:26ES000001234567T1"),
      linkedEntityTable: "customs_guarantees",
      linkedEntityId: "26ES0000012345678",
      createdBy: "usr_ops_coordinator_01",
      createdAt: now,
      updatedAt: now,
      isDeleted: false,
      isActive: true,
    },
    {
      id: "eval_seed_fmc_sh_demo_01",
      tenantId: "c-1",
      stationId: "ALL",
      shipmentId: targetShipmentId,
      engineDomain: "FMC_DEMURRAGE",
      engineAction: "generate-charge-complaint",
      referenceCode: "INV-DEM-2026-9921",
      status: "DISPUTED",
      inputPayload: {
        complainantName: "Atlas Operator LLC",
        invoiceNumber: "INV-DEM-2026-9921",
        carrierScac: "MAEU",
      },
      resultPayload: {
        dossierId: "FMC-502-2026-9921",
        statutoryVoidStatus: false,
        totalDisputedAmount: 850,
        currency: "USD",
      },
      xmlEnvelope:
        '<?xml version="1.0" encoding="UTF-8"?><FmcChargeComplaint><InvoiceNumber>INV-DEM-2026-9921</InvoiceNumber></FmcChargeComplaint>',
      auditSealSha256: computeSeedSeal("FMC_DEMURRAGE:INV-DEM-2026-9921"),
      linkedEntityTable: "demurrage_disputes",
      linkedEntityId: "ddisp_01",
      createdBy: "usr_ops_coordinator_01",
      createdAt: now,
      updatedAt: now,
      isDeleted: false,
      isActive: true,
    },
    {
      id: "eval_seed_ocr_dnd_sh_demo_01",
      tenantId: "c-1",
      stationId: "ALL",
      shipmentId: targetShipmentId,
      engineDomain: "DEMURRAGE_OCR",
      engineAction: "audit",
      referenceCode: "MSC-DND-2026-98104",
      status: "DISPUTED",
      inputPayload: {
        invoiceNumber: "MSC-DND-2026-98104",
        carrierScac: "MSCU",
        totalInvoiceAmount: 3500,
      },
      resultPayload: {
        invoiceNumber: "MSC-DND-2026-98104",
        totalBilledAmount: 3500,
        totalLegitimateAmount: 1950,
        totalDisputedAmount: 1550,
        overallVerdict: "DISPUTE_RECOMMENDED",
      },
      xmlEnvelope: null,
      auditSealSha256: computeSeedSeal("DEMURRAGE_OCR:MSC-DND-2026-98104"),
      linkedEntityTable: "demurrage_invoices",
      linkedEntityId: "dinv_sh_demo_01",
      createdBy: "usr_ops_coordinator_01",
      createdAt: now,
      updatedAt: now,
      isDeleted: false,
      isActive: true,
    },
  ];

  for (const row of seedRows) {
    await db
      .insert(schema.engineEvaluations)
      .values(row)
      .onConflictDoUpdate({
        target: schema.engineEvaluations.id,
        set: {
          shipmentId: row.shipmentId,
          status: row.status,
          inputPayload: row.inputPayload,
          resultPayload: row.resultPayload,
          xmlEnvelope: row.xmlEnvelope,
          auditSealSha256: row.auditSealSha256,
          linkedEntityTable: row.linkedEntityTable,
          linkedEntityId: row.linkedEntityId,
          updatedAt: now,
        },
      });
  }
}
