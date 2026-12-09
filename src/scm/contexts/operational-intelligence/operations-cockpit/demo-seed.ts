/**
 * @file demo-seed.ts
 * @description Idempotent initializer populating Smart Work Queue demo items
 * backed by the two canonical Operations Cockpit demo shipments.
 * @module @atlas/scm/contexts/operational-intelligence/operations-cockpit/demo-seed
 * @see {@link docs/adr/0020-modular-frontend-decomposition-and-naming-standards.md}
 */

import { eq } from "drizzle-orm";
import { db } from "../../../../db/index.js";
import { scmCockpitWorkItems } from "../../../../db/schema/scm_foundation.js";
import { DEFAULT_OPERATOR_ACTOR } from "../../../kernel/primitives.js";
import { registerShipment360Projectors } from "../shipment360.projector.js";
import { seedCockpitDemoShipments } from "./demo-seed-shipments.js";
import { isRuntimeDemoDataEnabled } from "../../../../lib/demo-data.js";
import {
  calculateAttentionScore,
  type OperationsCockpitItemReadModel,
} from "./types.js";

// ============================================================================
// 1. SMART WORK QUEUE DEMO SEEDER
// ============================================================================

let seedInitialized = false;

/**
 * Ensures idempotent seeding of baseline Operations Cockpit work items and demo shipments.
 */
export async function ensureScmDemoSeedData(): Promise<void> {
  if (seedInitialized) return;
  registerShipment360Projectors();
  // Demo work items are for development and tests only.
  if (!isRuntimeDemoDataEnabled()) return;

  const existingSeedItem = await db
    .select({ workItemId: scmCockpitWorkItems.workItemId })
    .from(scmCockpitWorkItems)
    .where(eq(scmCockpitWorkItems.workItemId, "wrk_imo_dg_approval_01"))
    .limit(1);

  if (existingSeedItem.length > 0) {
    seedInitialized = true;
    return;
  }

  seedInitialized = true;
  const actor = DEFAULT_OPERATOR_ACTOR;
  const { shp1, shp2 } = await seedCockpitDemoShipments(actor);

  // ==========================================================================
  // SEED SMART WORK QUEUE ITEMS (OperationsCockpitReadModel)
  // ==========================================================================
  const now = new Date();
  const sampleWorkItems: OperationsCockpitItemReadModel[] = [
    {
      workItemId: "wrk_imo_dg_approval_01",
      workItemType: "APPROVAL",
      title:
        "Validar Declaración IMO DG (UN3480 Clase 9) y Certificado MSDS antes de Cut-Off",
      description:
        "El expediente ATLS-2026-84102 declara 50 pallets de baterías de litio (UN3480). El motor de Reglas requiere firma de Dangerous Goods Safety Advisor y verificación de ficha MSDS para liberar el embarque en CNSHA.",
      scoreBreakdown: calculateAttentionScore({
        slaScore: 98,
        healthScore: 90,
        severityScore: 95,
        commercialTierScore: 100,
        workflowGateScore: 100,
      }),
      attentionScore: 96,
      urgencyBucket: "IMMEDIATE_ACTION",
      status: "OPEN",
      organizationId: actor.organizationId,
      branchId: actor.branchId,
      teamId: "team_ocean_import",
      assigneeUserId: actor.userId,
      assigneeName: "Coordinator Desk (Tú)",
      subject: {
        entityType: "SHIPMENT",
        entityId: shp1.id,
        referenceNumber: shp1.shipmentReference,
        shipmentId: shp1.id,
        customerName: shp1.customerName,
        customerTier: "STRATEGIC_VIP",
        routeSummary: "CNSHA → SGSIN → ESBCN (FCL 40HC)",
        transportMode: "SEA",
      },
      shipmentHealth: "CRITICAL",
      slaSnapshot: {
        slaInstanceId: "sla_dg_cutoff_84102",
        slaName: "IMDG Dangerous Goods Terminal Cut-Off",
        status: "AT_RISK",
        deadlineAt: new Date(now.getTime() + 95 * 60 * 1000).toISOString(),
        remainingMinutes: 95,
      },
      dataQualityGate: "BLOCKED",
      primaryAction: {
        commandName: "cargo_equipment.ApproveDangerousGoodsManifest",
        actionLabel: "Aprobar DGD IMO & Desbloquear Gate",
        inputPlaceholder: "Nº Autorización IMDG / Notas de validación...",
        defaultResolutionValue:
          "IMDG-AUTH-2026-UN3480-OK — MSDS y embalaje Packing Group II verificados.",
      },
      updatedAt: now.toISOString(),
    },
    {
      workItemId: "wrk_pharma_temp_review_02",
      workItemType: "ACTIVE_EXCEPTION",
      title:
        "Confirmar Pre-Acondicionamiento Activo (+5°C) de ULD RKN40912LH en Frankfurt",
      description:
        "El sensor de telemetría del contenedor activo Envirotainer RKN40912LH reportó apertura de puerta en rampa DEFRA (+7.4°C). Verificar estabilización térmica antes del despegue del vuelo LH8314.",
      scoreBreakdown: calculateAttentionScore({
        slaScore: 92,
        healthScore: 85,
        severityScore: 90,
        commercialTierScore: 100,
        workflowGateScore: 85,
      }),
      attentionScore: 90,
      urgencyBucket: "IMMEDIATE_ACTION",
      status: "OPEN",
      organizationId: actor.organizationId,
      branchId: actor.branchId,
      teamId: "team_air_pharma",
      assigneeUserId: actor.userId,
      assigneeName: "Coordinator Desk (Tú)",
      subject: {
        entityType: "SHIPMENT",
        entityId: shp2.id,
        referenceNumber: shp2.shipmentReference,
        shipmentId: shp2.id,
        customerName: shp2.customerName,
        customerTier: "STRATEGIC_VIP",
        routeSummary: "DEFRA → ESMAD (AIR RKN Cold-Chain)",
        transportMode: "AIR",
      },
      shipmentHealth: "AT_RISK",
      slaSnapshot: {
        slaInstanceId: "sla_gdp_temp_84215",
        slaName: "EU GDP Cold-Chain Excursion SLA",
        status: "AT_RISK",
        deadlineAt: new Date(now.getTime() + 140 * 60 * 1000).toISOString(),
        remainingMinutes: 140,
      },
      dataQualityGate: "PASSED",
      primaryAction: {
        commandName: "exception_mgmt.ResolveColdChainAlert",
        actionLabel: "Certificar Estabilidad +5.0°C y Cerrar Excepción",
        inputPlaceholder: "Lectura de sonda certificada y lote de batería...",
        defaultResolutionValue:
          "Sonda interna estabilizada en +4.8°C, batería RKN al 98%. Autorizado embarque LH8314.",
      },
      updatedAt: now.toISOString(),
    },
    {
      workItemId: "wrk_hbl_draft_review_03",
      workItemType: "REVIEW",
      title:
        "Emitir y Aprobar House Bill of Lading (HBL-ATLS-84102) tras cierre de SI",
      description:
        "Las Shipping Instructions (EDI 304) de Iberian EV Motors están completas. Revisar correspondencia de partidas arancelarias (8507.60 / 8504.40) y emitir HBL versión v1.",
      scoreBreakdown: calculateAttentionScore({
        slaScore: 78,
        healthScore: 65,
        severityScore: 70,
        commercialTierScore: 100,
        workflowGateScore: 80,
      }),
      attentionScore: 76,
      urgencyBucket: "DUE_TODAY",
      status: "OPEN",
      organizationId: actor.organizationId,
      branchId: actor.branchId,
      teamId: "team_ocean_import",
      assigneeUserId: actor.userId,
      assigneeName: "Coordinator Desk (Tú)",
      subject: {
        entityType: "DOCUMENT",
        entityId: "doc_hbl_84102",
        referenceNumber: shp1.shipmentReference,
        shipmentId: shp1.id,
        customerName: shp1.customerName,
        customerTier: "STRATEGIC_VIP",
        routeSummary: "CNSHA → SGSIN → ESBCN (FCL 40HC)",
        transportMode: "SEA",
      },
      shipmentHealth: "AT_RISK",
      slaSnapshot: {
        slaInstanceId: "sla_si_cutoff_84102",
        slaName: "DCSA Shipping Instructions & HBL Issuance",
        status: "ON_TRACK",
        deadlineAt: new Date(now.getTime() + 320 * 60 * 1000).toISOString(),
        remainingMinutes: 320,
      },
      dataQualityGate: "WARN",
      primaryAction: {
        commandName: "document_mgmt.ApproveAndIssueDocument",
        actionLabel: "Aprobar y Emitir HBL v1",
        inputPlaceholder: "Observaciones de emisión documental...",
        defaultResolutionValue:
          "HBL-ATLS-84102 revisado contra Packing List y VGM (25,450 kg). Emitido sin discrepancias.",
      },
      updatedAt: now.toISOString(),
    },
    {
      workItemId: "wrk_customs_sanitary_04",
      workItemType: "HUMAN_TASK",
      title:
        "Presentar Pre-Declaración Sanitaria AEMPS / DUA Importación en Aduana Madrid",
      description:
        "El expediente aéreo farmacéutico ATLS-2026-84215 permite despacho anticipado antes del aterrizaje de LH8314. Verificar certificado de análisis (CoA) y transmitir MRN.",
      scoreBreakdown: calculateAttentionScore({
        slaScore: 68,
        healthScore: 60,
        severityScore: 65,
        commercialTierScore: 90,
        workflowGateScore: 75,
      }),
      attentionScore: 68,
      urgencyBucket: "DUE_TODAY",
      status: "OPEN",
      organizationId: actor.organizationId,
      branchId: actor.branchId,
      teamId: "team_customs_desk",
      assigneeUserId: actor.userId,
      assigneeName: "Customs Specialist",
      subject: {
        entityType: "CUSTOMS_CASE",
        entityId: "cst_mad_84215",
        referenceNumber: shp2.shipmentReference,
        shipmentId: shp2.id,
        customerName: shp2.customerName,
        customerTier: "STRATEGIC_VIP",
        routeSummary: "DEFRA → ESMAD (AIR RKN Cold-Chain)",
        transportMode: "AIR",
      },
      shipmentHealth: "ON_TRACK",
      slaSnapshot: {
        slaInstanceId: "sla_customs_prefile_84215",
        slaName: "Customs Pre-Clearance Filing Window",
        status: "ON_TRACK",
        deadlineAt: new Date(now.getTime() + 480 * 60 * 1000).toISOString(),
        remainingMinutes: 480,
      },
      dataQualityGate: "PASSED",
      primaryAction: {
        commandName: "customs.SubmitCustomsDeclaration",
        actionLabel: "Transmitir DUA Anticipado y Registrar MRN",
        inputPlaceholder: "Número MRN asignado por AEAT...",
        defaultResolutionValue:
          "MRN 26ES002801948271R4 asignado — Canal VERDE / Levante automático autorizado.",
      },
      updatedAt: now.toISOString(),
    },
  ];

  for (const item of sampleWorkItems) {
    await db
      .insert(scmCockpitWorkItems)
      .values({
        workItemId: item.workItemId,
        workItemType: item.workItemType,
        title: item.title,
        description: item.description,
        attentionScore: item.attentionScore,
        urgencyBucket: item.urgencyBucket,
        status: item.status,
        organizationId: item.organizationId,
        branchId: item.branchId,
        teamId: item.teamId,
        assigneeUserId: item.assigneeUserId,
        shipmentId: item.subject.shipmentId,
        referenceNumber: item.subject.referenceNumber,
        itemModelJson: JSON.stringify(item),
        updatedAt: now,
      })
      .onConflictDoNothing();
  }
}
