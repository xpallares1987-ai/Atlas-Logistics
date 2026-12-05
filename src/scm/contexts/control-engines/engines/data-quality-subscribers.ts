/**
 * @file data-quality-subscribers.ts
 * @description Contextual 4-stage Data Quality gate evaluator and reactive outbox
 * subscribers (`control-engines/engines/`).
 * @module @atlas/scm/contexts/control-engines/engines/data-quality-subscribers
 */

import { v4 as uuidv4 } from "uuid";
import { eq, and } from "drizzle-orm";
import { db } from "../../../../db/index.js";
import {
  scmSlaInstances,
  scmQualityAssessments,
  scmOperationalExceptions,
  scmShipment360Views,
} from "../../../../db/schema/scm_foundation.js";
import {
  SecurityActorContext,
  DEFAULT_OPERATOR_ACTOR,
  assertInvariant,
} from "../../../kernel/primitives.js";
import { outboxBus } from "../../../kernel/outbox-bus.js";
import {
  isSolasVgmApplicable,
  resolvePreDepartureCutoffMilestone,
} from "../../../kernel/transport-mode.js";
import {
  initializeSlaClocksForShipment,
  toggleSlaStopClock,
  type DataQualityStage,
  type QualityFinding,
  type SlaRouteLeg,
  type SlaRouteStop,
} from "./sla-management.js";
import { raiseOrDeduplicateException } from "./exceptions-incidents.js";

let controlSubscribersRegistered = false;

/**
 * Contextual 4-Stage Data Quality Gate Assessment:
 * BOOKING -> PRE_DEPARTURE_EXPORT -> CUSTOMS_CLEARANCE -> BILLING_READY.
 */
export async function evaluateShipmentDataQuality(
  shipmentId: string,
  targetStage: DataQualityStage = "PRE_DEPARTURE_EXPORT",
  actor: SecurityActorContext = DEFAULT_OPERATOR_ACTOR,
) {
  const viewRows = await db
    .select()
    .from(scmShipment360Views)
    .where(eq(scmShipment360Views.shipmentId, shipmentId))
    .limit(1);

  assertInvariant(
    viewRows.length > 0,
    "data_quality",
    "SHIPMENT_NOT_FOUND_FOR_DQ",
    `Shipment '${shipmentId}' not found for Data Quality evaluation`,
  );

  const model = JSON.parse(viewRows[0].readModelJson);
  const findings: QualityFinding[] = [];

  if ((model.commercialContext?.linkedOrders || []).length === 0) {
    findings.push({
      findingCode: "DQ_BOOKING_MISSING_ORDER",
      stage: "BOOKING",
      severity: "BLOCKING",
      fieldPath: "commercialContext.linkedOrders",
      message: "El expediente no tiene ninguna CustomerOrder vinculada.",
      remediationHint: "Vincular al menos una orden confirmada del cliente.",
    });
  }
  if ((model.routing?.legs || []).length === 0) {
    findings.push({
      findingCode: "DQ_BOOKING_MISSING_ROUTE",
      stage: "BOOKING",
      severity: "BLOCKING",
      fieldPath: "routing.legs",
      message: "No existe un RoutePlan publicado con tramos de transporte.",
      remediationHint: "Publicar la versión inicial v1 del RoutePlan.",
    });
  }

  const stageOrder: Record<DataQualityStage, number> = {
    BOOKING: 1,
    PRE_DEPARTURE_EXPORT: 2,
    CUSTOMS_CLEARANCE: 3,
    BILLING_READY: 4,
  };

  if (stageOrder[targetStage] >= 2) {
    if ((model.cargoAndEquipment?.totals?.packagesCount || 0) <= 0) {
      findings.push({
        findingCode: "DQ_EXPORT_MISSING_CARGO",
        stage: "PRE_DEPARTURE_EXPORT",
        severity: "BLOCKING",
        fieldPath: "cargoAndEquipment.cargoItems",
        message: "No se ha declarado el manifiesto de carga (bultos y pesos).",
        remediationHint: "Declarar Cargo -> Packages -> Goods.",
      });
    }

    const equipList = model.cargoAndEquipment?.equipment || [];
    if (equipList.length === 0) {
      findings.push({
        findingCode: "DQ_EXPORT_MISSING_EQUIPMENT",
        stage: "PRE_DEPARTURE_EXPORT",
        severity: "BLOCKING",
        fieldPath: "cargoAndEquipment.equipment",
        message: "No hay unidades de equipamiento (contenedor/ULD) asignadas.",
        remediationHint: "Asignar contenedor o ULD con precintos.",
      });
    } else if (isSolasVgmApplicable(model.header?.serviceProduct?.mode)) {
      const missingVgm = equipList.some(
        (eqItem: { equipmentCategory?: string; vgmWeightKg?: number }) =>
          (!eqItem.equipmentCategory ||
            eqItem.equipmentCategory === "CONTAINER") &&
          (!eqItem.vgmWeightKg || eqItem.vgmWeightKg <= 0),
      );
      if (missingVgm) {
        findings.push({
          findingCode: "DQ_EXPORT_MISSING_SOLAS_VGM",
          stage: "PRE_DEPARTURE_EXPORT",
          severity: "BLOCKING",
          fieldPath: "cargoAndEquipment.equipment[*].vgmWeightKg",
          message:
            "Falta certificación de peso verificado SOLAS VGM en contenedor marítimo.",
          remediationHint: "Registrar VGM >= Tara + Payload antes del Cut-Off.",
        });
      }
    }
  }

  if (stageOrder[targetStage] >= 3) {
    const allGoods: Array<Record<string, unknown>> = [];
    for (const ci of model.cargoAndEquipment?.cargoItems || []) {
      for (const pkg of ci.packages || []) {
        for (const g of pkg.goods || []) {
          allGoods.push(g);
        }
      }
    }
    const invalidHs = allGoods.some(
      (g) => !g.hsCode || String(g.hsCode).replace(/\./g, "").length < 6,
    );
    if (invalidHs) {
      findings.push({
        findingCode: "DQ_CUSTOMS_INVALID_HS_CODE",
        stage: "CUSTOMS_CLEARANCE",
        severity: "BLOCKING",
        fieldPath: "cargoAndEquipment.cargoItems[*].goods[*].hsCode",
        message:
          "Alguna partida de mercancía carece de código arancelario HS (mínimo 6 dígitos).",
        remediationHint: "Completar código TARIC/HS de 6+ dígitos.",
      });
    }
  }

  if (stageOrder[targetStage] >= 4) {
    const dbExceptions = await db
      .select()
      .from(scmOperationalExceptions)
      .where(eq(scmOperationalExceptions.shipmentId, shipmentId));
    const openExceptions = dbExceptions.filter((e) => e.status !== "RESOLVED");
    if (openExceptions.length > 0) {
      findings.push({
        findingCode: "DQ_BILLING_OPEN_EXCEPTIONS",
        stage: "BILLING_READY",
        severity: "BLOCKING",
        fieldPath: "actionableItems.exceptions",
        message: `Existen ${openExceptions.length} excepciones operativas abiertas pendientes de cierre.`,
        remediationHint:
          "Resolver las excepciones activas antes del cierre financiero.",
      });
    }
  }

  const blockingCount = findings.filter(
    (f) => f.severity === "BLOCKING",
  ).length;
  const warningCount = findings.filter((f) => f.severity === "WARN").length;
  const score = Math.max(0, 100 - blockingCount * 25 - warningCount * 10);
  const gateStatus: "PASSED" | "WARN" | "BLOCKED" =
    blockingCount > 0 ? "BLOCKED" : warningCount > 0 ? "WARN" : "PASSED";

  const nowIso = new Date().toISOString();

  await db
    .insert(scmQualityAssessments)
    .values({
      id: `dqa_${uuidv4().substring(0, 10)}`,
      shipmentId,
      activeStage: targetStage,
      score,
      gateStatus,
      blockingFindingsCount: blockingCount,
      warningFindingsCount: warningCount,
      findingsJson: JSON.stringify(findings),
      organizationId: actor.organizationId,
      branchId: actor.branchId,
      evaluatedAt: new Date(),
    })
    .onConflictDoUpdate({
      target: scmQualityAssessments.shipmentId,
      set: {
        activeStage: targetStage,
        score,
        gateStatus,
        blockingFindingsCount: blockingCount,
        warningFindingsCount: warningCount,
        findingsJson: JSON.stringify(findings),
        evaluatedAt: new Date(),
      },
    });

  await outboxBus.enqueueEvents([
    {
      eventId: `evt_${uuidv4()}`,
      eventType: "data_quality.QualityAssessmentCompleted.v1",
      schemaVersion: 1,
      producerContext: "data_quality",
      aggregateType: "QualityAssessment",
      aggregateId: shipmentId,
      aggregateVersion: 1,
      correlationId: uuidv4(),
      causationId: uuidv4(),
      actor,
      occurredAt: nowIso,
      payload: {
        shipmentId,
        activeStage: targetStage,
        score,
        gateStatus,
        openFindingsCount: findings.length,
        findings,
      },
    },
  ]);

  if (gateStatus === "BLOCKED") {
    await raiseOrDeduplicateException(
      {
        shipmentId,
        referenceNumber: model.referenceNumber,
        customerName:
          model.commercialContext?.customerAccount?.name || "Customer",
        routeSummary: `${model.routing?.legs?.[0]?.originLocode || "POL"} → ${model.routing?.legs?.[model.routing?.legs?.length - 1]?.destinationLocode || "POD"}`,
        transportMode:
          model.header?.serviceProduct?.mode === "AIR"
            ? "AIR"
            : model.header?.serviceProduct?.mode === "ROAD"
              ? "ROAD"
              : model.header?.serviceProduct?.mode === "RAIL"
                ? "RAIL"
                : "SEA",
        category: "DATA_QUALITY_BLOCK",
        severity: "HIGH",
        title: `Data Quality Gate Bloqueado en etapa ${targetStage} (${blockingCount} hallazgos)`,
        summary: findings.map((f) => f.message).join(" | "),
        milestoneCode: resolvePreDepartureCutoffMilestone(
          model.header?.serviceProduct?.mode,
        ).milestoneCode,
        locationLocode: model.routing?.legs?.[0]?.originLocode || "POL",
        actionCommandName: "data_quality.RemediateAndRevalidateGate",
        actionLabel: "Subsanar Hallazgos y Re-Evaluar Gate",
        defaultResolutionValue: `Subsanados ${blockingCount} hallazgos en etapa ${targetStage}.`,
      },
      actor,
    );
  }

  await outboxBus.relayPendingEvents();

  return {
    shipmentId,
    activeStage: targetStage,
    score,
    gateStatus,
    blockingFindingsCount: blockingCount,
    warningFindingsCount: warningCount,
    findings,
  };
}

/**
 * Registers reactive subscribers connecting Slice 2 (Tracking & Events)
 * to Slice 3 (SLA Stop-Clock, Exception Deduplication, Data Quality & Smart Work Queue).
 */
export function registerControlEnginesSubscribers(): void {
  if (controlSubscribersRegistered) return;

  outboxBus.subscribe<{
    shipmentId: string;
    stops: SlaRouteStop[];
    legs: SlaRouteLeg[];
  }>(
    "transport_planning.RouteVersionPublished.v1",
    "sla_mgmt.OnRouteVersionPublished",
    async (event) => {
      await initializeSlaClocksForShipment(event.payload, event.actor);
    },
  );

  outboxBus.subscribe<{
    shipmentId: string;
    eventCode: string;
    milestoneCode: string;
    locationLocode: string;
    summary: string;
  }>(
    "tracking_events.TransportEventReceived.v1",
    "control_engines.OnTransportEventReceived",
    async (event) => {
      const p = event.payload;
      const viewRows = await db
        .select()
        .from(scmShipment360Views)
        .where(eq(scmShipment360Views.shipmentId, p.shipmentId))
        .limit(1);

      const model =
        viewRows.length > 0 ? JSON.parse(viewRows[0].readModelJson) : null;
      const refNo = model?.referenceNumber || p.shipmentId;
      const custName =
        model?.commercialContext?.customerAccount?.name || "Customer";
      const mode = model?.header?.serviceProduct?.mode || "SEA";
      const routeSummary = `${p.locationLocode} (${p.milestoneCode})`;

      if (p.eventCode === "CUSTOMS_HOLD") {
        await toggleSlaStopClock(
          {
            shipmentId: p.shipmentId,
            slaCode: "SLA_CUSTOMS_RELEASE",
            action: "PAUSE",
            reason: `Stop-Clock automático: ${p.summary}`,
          },
          event.actor,
        );

        await raiseOrDeduplicateException(
          {
            shipmentId: p.shipmentId,
            referenceNumber: refNo,
            customerName: custName,
            routeSummary,
            transportMode: mode,
            category: "CUSTOMS_HOLD",
            severity: "CRITICAL",
            title: `Retención Aduanera en ${p.locationLocode} (Stop-Clock SLA Activo)`,
            summary: p.summary,
            milestoneCode: p.milestoneCode,
            locationLocode: p.locationLocode,
            actionCommandName: "customs.SubmitInspectionClearanceDocs",
            actionLabel: "Aportar Documentación Aduanera y Liberar Hold",
            defaultResolutionValue:
              "Certificado EUR.1 y factura comercial verificados por AEAT. Levante autorizado.",
          },
          event.actor,
        );
      } else if (p.eventCode === "CUSTOMS_RELEASED") {
        await toggleSlaStopClock(
          {
            shipmentId: p.shipmentId,
            slaCode: "SLA_CUSTOMS_RELEASE",
            action: "RESUME",
            reason: `Levante aduanero confirmado: ${p.summary}`,
            simulatedPauseMinutes: 180,
          },
          event.actor,
        );
      } else if (p.eventCode === "TEMP_EXCURSION") {
        await raiseOrDeduplicateException(
          {
            shipmentId: p.shipmentId,
            referenceNumber: refNo,
            customerName: custName,
            routeSummary,
            transportMode: mode,
            category: "TEMPERATURE_EXCURSION",
            severity: "CRITICAL",
            title: `Excursión Térmica IoT en ${p.locationLocode}`,
            summary: p.summary,
            milestoneCode: p.milestoneCode,
            locationLocode: p.locationLocode,
            actionCommandName: "exception_mgmt.ResolveColdChainAlert",
            actionLabel: "Certificar Re-Estabilización Térmica GDP",
            defaultResolutionValue:
              "Set-point restablecido a +5.0°C dentro del margen de estabilidad MKT.",
          },
          event.actor,
        );
      }
    },
  );

  outboxBus.subscribe<{
    shipmentId: string;
    varianceMinutes: number;
    locationLocode: string;
    milestoneCode: string;
    summary: string;
  }>(
    "tracking_events.ETAChanged.v1",
    "control_engines.OnETAChanged",
    async (event) => {
      const p = event.payload;
      if ((p.varianceMinutes ?? 0) <= 120) return;

      const slaRows = await db
        .select()
        .from(scmSlaInstances)
        .where(
          and(
            eq(scmSlaInstances.shipmentId, p.shipmentId),
            eq(scmSlaInstances.slaCode, "SLA_TRANSIT_PUNCTUALITY"),
          ),
        )
        .limit(1);

      const newSlaStatus = p.varianceMinutes >= 1440 ? "BREACHED" : "AT_RISK";

      if (slaRows.length > 0 && slaRows[0].status !== "PAUSED") {
        await db
          .update(scmSlaInstances)
          .set({
            status: newSlaStatus,
            updatedAt: new Date(),
          })
          .where(eq(scmSlaInstances.id, slaRows[0].id));

        await outboxBus.enqueueEvents([
          {
            eventId: `evt_${uuidv4()}`,
            eventType: "sla_mgmt.SLAAtRisk.v1",
            schemaVersion: 1,
            producerContext: "sla_mgmt",
            aggregateType: "SLAInstance",
            aggregateId: slaRows[0].id,
            aggregateVersion: 2,
            correlationId: uuidv4(),
            causationId: uuidv4(),
            actor: event.actor,
            occurredAt: new Date().toISOString(),
            payload: {
              slaId: slaRows[0].id,
              shipmentId: p.shipmentId,
              slaCode: "SLA_TRANSIT_PUNCTUALITY",
              status: newSlaStatus,
              varianceMinutes: p.varianceMinutes,
            },
          },
        ]);
      }

      const viewRows = await db
        .select()
        .from(scmShipment360Views)
        .where(eq(scmShipment360Views.shipmentId, p.shipmentId))
        .limit(1);
      const model =
        viewRows.length > 0 ? JSON.parse(viewRows[0].readModelJson) : null;

      await raiseOrDeduplicateException(
        {
          shipmentId: p.shipmentId,
          referenceNumber: model?.referenceNumber || p.shipmentId,
          customerName:
            model?.commercialContext?.customerAccount?.name || "Customer",
          routeSummary: `${p.locationLocode} (${p.milestoneCode})`,
          transportMode: model?.header?.serviceProduct?.mode || "SEA",
          category: "ETA_DELAY",
          severity: p.varianceMinutes >= 1440 ? "CRITICAL" : "HIGH",
          title: `Retraso de ETA (+${Math.round(p.varianceMinutes / 60)}h) en ${p.locationLocode}`,
          summary: p.summary,
          milestoneCode: p.milestoneCode,
          locationLocode: p.locationLocode,
          actionCommandName: "transport_planning.AcknowledgeAndMitigateDelay",
          actionLabel: "Notificar Cliente y Reprogramar Entrega Destino",
          defaultResolutionValue: `Ventana de descarga en destino reprogramada (+${Math.round(p.varianceMinutes / 60)}h) y cliente notificado.`,
        },
        event.actor,
      );
    },
  );

  controlSubscribersRegistered = true;
}
