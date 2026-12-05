/**
 * @file work-item-execution.ts
 * @description In-situ cockpit execution of tasks and operational exceptions, including automatic document emission.
 * Part of operations-cockpit-bff.context.ts, which re-exports this module's public API.
 */

import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { db } from "../../../../db/index.js";
import { scmOperationalCockpitWorkItemsV2 } from "../../../../db/schema/scm_operational_bff_sqlite.js";
import { scmOperationalExceptionsV2 } from "../../../../db/schema/scm_operational_intelligence_sqlite.js";
import { scmLogicalTasks } from "../../../../db/schema/scm_entities_sqlite.js";
import {
  scmCargos,
  scmEquipmentAssignments,
} from "../../../../db/schema/scm_foundation.js";
import {
  DocumentSignerService,
  type SignerInfo,
} from "../../../../services/documents/document-signer.service.js";
import {
  SecurityActorContext,
  DEFAULT_OPERATOR_ACTOR,
  assertInvariant,
} from "../../../kernel/primitives.js";
import { outboxBus } from "../../../kernel/outbox-bus.js";
import {
  completeTask,
  TaskRecord,
} from "../../work-management/work-management.context.js";
import {
  resolveOperationalException,
  OperationalExceptionRecord,
} from "../operational-exceptions.context.js";
import type {
  OperationalShipment360View,
  OperationalCockpitWorkItem,
} from "./types.js";
import { remapTaskTypeForMode, resolveTaskMetadata } from "./task-metadata.js";
import { computeAttentionScoreAndUrgency } from "./attention-score.js";
import { refreshShipmentProjections } from "./projection-persistence.js";

// ============================================================================
// IN-SITU COCKPIT EXECUTION (TASKS & OPERATIONAL EXCEPTIONS)
// ============================================================================

interface DocumentEmissionPayload {
  awbNumber?: string;
  cmrNumber?: string;
  blNumber?: string;
  documentReference?: string;
  chargeableWeightKg?: number | string;
  airline?: string;
  vehicleReg?: string;
  carrier?: string;
  driverName?: string;
  vessel?: string;
  voyage?: string;
  [key: string]: unknown;
}

/**
 * Automatically generates, cryptographically signs (PKI) and archives
 * official multimodal transport documents (e-AWB, e-CMR, HBL) when completing
 * an issuance task in the Operations Cockpit or Shipment 360.
 */
async function handleAutomaticDocumentEmission(
  taskTypeCode: string,
  shipmentId: string,
  view: OperationalShipment360View,
  resultPayload: DocumentEmissionPayload,
  actor: SecurityActorContext,
): Promise<{
  id: string;
  name: string;
  type: string;
  documentReference: string;
  sha256Hash: string;
  status: string;
  signedBy?: string | null;
  signedAt?: Date | null;
  downloadUrl: string;
} | null> {
  const effectiveTask = remapTaskTypeForMode(taskTypeCode, view.serviceType);

  if (
    effectiveTask !== "ISSUE_AIR_WAYBILL" &&
    effectiveTask !== "ISSUE_ECMR_WAYBILL" &&
    effectiveTask !== "ISSUE_BILL_OF_LADING"
  ) {
    return null;
  }

  // Fetch cargo and equipment details for this shipment
  const [cargoRows, equipRows] = await Promise.all([
    db.select().from(scmCargos).where(eq(scmCargos.shipmentId, shipmentId)),
    db
      .select()
      .from(scmEquipmentAssignments)
      .where(eq(scmEquipmentAssignments.shipmentId, shipmentId)),
  ]);

  const legs = view.routePlan?.legs || [];
  const stops = view.routePlan?.stops || [];
  const firstLeg = legs[0];
  const lastLeg = legs[legs.length - 1];
  const _mainLeg =
    legs.find(
      (l) =>
        l.transportMode === "AIR" ||
        l.transportMode === "ROAD" ||
        l.transportMode === "SEA",
    ) || firstLeg;
  const firstStop = stops[0];
  const lastStop = stops[stops.length - 1];

  const totalPackages =
    cargoRows.reduce((acc, c) => acc + (c.totalPackages || 0), 0) || 12;
  const totalWeight =
    cargoRows.reduce((acc, c) => acc + (c.totalGrossWeightKg || 0), 0) || 1840;
  const totalVolume =
    cargoRows.reduce((acc, c) => acc + (c.totalVolumeCbm || 0), 0) || 9.6;
  let goodsDescription = "Biologic Therapeutic Vials (+2°C to +8°C Active GDP)";
  if (cargoRows[0]?.packagesJson) {
    try {
      const parsed = JSON.parse(cargoRows[0].packagesJson);
      if (Array.isArray(parsed) && parsed[0]?.goodsDescription) {
        goodsDescription = parsed[0].goodsDescription;
      }
    } catch {
      // fallback
    }
  }
  const hasDangerousGoods = cargoRows.some((c) => Boolean(c.hasDangerousGoods));

  const signerInfo: SignerInfo = {
    signedBy: actor.userId || "Atlas Operations Specialist",
    signerTitle: (actor.roles && actor.roles[0]) || "OPERATIONS_COORDINATOR",
    signerCertificate: `CERT-ATLAS-PKI-${Date.now()}`,
  };

  if (effectiveTask === "ISSUE_AIR_WAYBILL") {
    const awbNumber =
      resultPayload.awbNumber ||
      resultPayload.documentReference ||
      `075-${view.shipmentReference?.replace(/\D/g, "")?.slice(0, 8) || "88192031"}`;
    const chargeableWeight =
      Number(resultPayload.chargeableWeightKg) ||
      Math.max(totalWeight, Math.round(totalVolume * 167));

    const emitted = await DocumentSignerService.emitDocument({
      type: "AWB",
      documentReference: awbNumber,
      shipmentId,
      payloadData: {
        awbNumber,
        airline: resultPayload.airline || "Iberia Cargo (IB-075)",
        airportOfDeparture:
          firstStop?.locationId ||
          firstLeg?.originLocationId ||
          "MAD - Madrid Barajas",
        airportOfDestination:
          lastStop?.locationId ||
          lastLeg?.destinationLocationId ||
          "MIA - Miami International",
        totalPieces: totalPackages,
        grossWeightKg: totalWeight,
        chargeableWeightKg: chargeableWeight,
        natureOfGoods: goodsDescription,
        securityStatus: "SPX - Secure for Passenger and All-Cargo Aircraft",
        handlingInformation: "PERISHABLE / GDP PHARMA CONFORME",
      },
      signer: signerInfo,
      userId: actor.userId,
    });

    return {
      id: emitted.id,
      name: emitted.name,
      type: emitted.type,
      documentReference: emitted.documentReference,
      sha256Hash: emitted.sha256Hash,
      status: emitted.status,
      signedBy: emitted.signedBy,
      signedAt: emitted.signedAt,
      downloadUrl: emitted.downloadUrl,
    };
  }

  if (effectiveTask === "ISSUE_ECMR_WAYBILL") {
    const cmrNumber =
      resultPayload.cmrNumber ||
      resultPayload.documentReference ||
      `CMR-${view.shipmentReference || Date.now()}`;
    const vehicleReg =
      equipRows[0]?.equipmentNumber || resultPayload.vehicleReg || "8812-LZB";

    const emitted = await DocumentSignerService.emitDocument({
      type: "ECMR",
      documentReference: cmrNumber,
      shipmentId,
      payloadData: {
        consignmentNumber: cmrNumber,
        pickupDate: firstLeg?.plannedDeparture || new Date().toISOString(),
        deliveryDate: lastLeg?.plannedArrival || new Date().toISOString(),
        originCity:
          firstStop?.locationId ||
          firstLeg?.originLocationId ||
          "Madrid Logistics Hub",
        destinationCity:
          lastStop?.locationId ||
          lastLeg?.destinationLocationId ||
          "Paris Logistics Center",
        carrier: resultPayload.carrier || "Atlas Ground Logistics S.L.",
        vehicleReg,
        driverName:
          resultPayload.driverName ||
          "Carlos Mendez (Conductor Certificado ADR)",
        adrGoods: hasDangerousGoods
          ? "HAZARDOUS (ADR CLASE 9)"
          : "NON_HAZARDOUS",
        grossWeightKg: totalWeight,
        totalGrossWeightKg: totalWeight,
        packagesCount: totalPackages,
        goodsDescription,
      },
      signer: signerInfo,
      userId: actor.userId,
    });

    return {
      id: emitted.id,
      name: emitted.name,
      type: emitted.type,
      documentReference: emitted.documentReference,
      sha256Hash: emitted.sha256Hash,
      status: emitted.status,
      signedBy: emitted.signedBy,
      signedAt: emitted.signedAt,
      downloadUrl: emitted.downloadUrl,
    };
  }

  if (effectiveTask === "ISSUE_BILL_OF_LADING") {
    const blNumber =
      resultPayload.blNumber ||
      resultPayload.documentReference ||
      `HBL-${view.shipmentReference || Date.now()}`;

    const emitted = await DocumentSignerService.emitDocument({
      type: "HBL",
      documentReference: blNumber,
      shipmentId,
      payloadData: {
        shipmentId,
        blNumber,
        shipper: "Global Industrial Exporter S.L.",
        consignee: "Atlas International Consignee Corp",
        portOfLoading:
          firstLeg?.originLocationId || "ESBCN - Port of Barcelona",
        portOfDischarge:
          lastLeg?.destinationLocationId || "SGSIN - Port of Singapore",
        vessel: resultPayload.vessel || "MSC GULSUN",
        voyage: resultPayload.voyage || "2601E",
        containers: equipRows.map((e) => {
          let sealNum = "SL-ISO-88192";
          try {
            const parsed = JSON.parse(e.sealsJson || "[]");
            if (Array.isArray(parsed) && parsed[0]) sealNum = parsed[0];
          } catch {
            // fallback
          }
          return {
            containerId: e.equipmentNumber,
            type: e.isoTypeCode || "40HC",
            sealNumber: sealNum,
            grossWeightKg: e.vgmWeightKg || 25450,
          };
        }),
        commodities: [
          {
            description: goodsDescription,
            pieces: totalPackages,
            grossWeightKg: totalWeight,
            volumeCbm: totalVolume,
          },
        ],
      },
      signer: signerInfo,
      userId: actor.userId,
    });

    return {
      id: emitted.id,
      name: emitted.name,
      type: emitted.type,
      documentReference: emitted.documentReference,
      sha256Hash: emitted.sha256Hash,
      status: emitted.status,
      signedBy: emitted.signedBy,
      signedAt: emitted.signedAt,
      downloadUrl: emitted.downloadUrl,
    };
  }

  return null;
}

export async function executeCockpitWorkItem(
  workItemId: string,
  input: {
    result?: Record<string, unknown>;
    notes?: string;
    resolutionNotes?: string;
    resolutionStatus?: "RESOLVED" | "WAIVED";
    [key: string]: unknown;
  },
  actor: SecurityActorContext = DEFAULT_OPERATOR_ACTOR,
): Promise<{
  success: boolean;
  executedWorkItemId: string;
  completedTask: (TaskRecord & { title?: string }) | null;
  resolvedException?: OperationalExceptionRecord;
  unlockedWorkItems: OperationalCockpitWorkItem[];
  workflowStatus?: string;
  shipment360: OperationalShipment360View;
  emittedDocument?: {
    id: string;
    name: string;
    type: string;
    documentReference: string;
    sha256Hash: string;
    status: string;
    signedBy?: string | null;
    signedAt?: Date | null;
    downloadUrl: string;
  } | null;
}> {
  // 1. Check if the work item is an Operational Exception
  const excRows = await db
    .select()
    .from(scmOperationalExceptionsV2)
    .where(eq(scmOperationalExceptionsV2.exceptionId, workItemId))
    .limit(1);

  if (excRows.length > 0) {
    const targetShipmentId = excRows[0].shipmentId;
    const resolutionNotes =
      input.resolutionNotes ||
      input.notes ||
      "Resolved in-situ via Operations Cockpit";

    const resolvedException = await resolveOperationalException(
      workItemId,
      {
        resolutionNotes,
        resolutionStatus: input.resolutionStatus || "RESOLVED",
      },
      actor,
    );

    // Relay pending outbox events (cascades reactive projections)
    await outboxBus.relayPendingEvents();

    // Refresh projections for this shipment
    const freshView = await refreshShipmentProjections(targetShipmentId);

    // Find any newly unblocked work items
    const unlockedWorkItems: OperationalCockpitWorkItem[] = freshView.tasks
      .filter((t) => t.status === "OPEN" && !t.isBlocked)
      .map((t) => {
        const meta = resolveTaskMetadata(t.taskType, freshView.serviceType);
        const scoreUrgency = computeAttentionScoreAndUrgency(
          { status: t.status, isBlocked: t.isBlocked, priority: t.priority },
          freshView.serviceType,
        );
        return {
          workItemId: t.taskId,
          taskId: t.taskId,
          shipmentId: targetShipmentId,
          shipmentReference: freshView.shipmentReference,
          serviceType: freshView.serviceType,
          taskTypeCode: t.taskType,
          title: meta.title,
          description: meta.description,
          priority: t.priority as OperationalCockpitWorkItem["priority"],
          status: t.status as OperationalCockpitWorkItem["status"],
          isBlocked: false,
          blockedByTasks: [],
          urgencyBucket: scoreUrgency.urgencyBucket,
          attentionScore: scoreUrgency.attentionScore,
          primaryAction: meta.primaryAction,
          updatedAt: freshView.lastUpdatedAt,
        };
      });

    return {
      success: true,
      executedWorkItemId: workItemId,
      completedTask: null,
      resolvedException,
      unlockedWorkItems,
      workflowStatus: freshView.workflow?.status,
      shipment360: freshView,
      emittedDocument: null,
    };
  }

  // 2. Otherwise handle as a regular Operational Task
  const itemRows = await db
    .select()
    .from(scmOperationalCockpitWorkItemsV2)
    .where(eq(scmOperationalCockpitWorkItemsV2.workItemId, workItemId))
    .limit(1);

  let targetShipmentId: string;
  let executedTaskTypeCode: string | undefined;
  if (itemRows.length > 0) {
    targetShipmentId = itemRows[0].shipmentId;
    executedTaskTypeCode = itemRows[0].taskTypeCode;
  } else {
    const taskRows = await db
      .select()
      .from(scmLogicalTasks)
      .where(eq(scmLogicalTasks.taskId, workItemId))
      .limit(1);

    assertInvariant(
      taskRows.length > 0,
      "work_management",
      "WORK_ITEM_NOT_FOUND",
      `Cockpit work item '${workItemId}' not found`,
    );
    targetShipmentId = taskRows[0].subjectId;
    executedTaskTypeCode = taskRows[0].taskType;
  }

  const resultPayload = input.result || input;
  const completedTask = await completeTask(workItemId, resultPayload, actor);

  // Relay pending outbox events (cascades unblocking and workflow completion)
  await outboxBus.relayPendingEvents();

  // Refresh projections for this shipment
  const freshView = await refreshShipmentProjections(targetShipmentId);

  // Automatically emit and sign official transport document if completing an issuance task
  const emittedDocument = await handleAutomaticDocumentEmission(
    executedTaskTypeCode || "",
    targetShipmentId,
    freshView,
    resultPayload,
    actor,
  );

  if (emittedDocument) {
    await outboxBus.enqueueEvents([
      {
        eventId: `evt_${randomUUID()}`,
        eventType: "document_mgmt.DocumentEmitted.v1",
        schemaVersion: 1,
        producerContext: "document_mgmt",
        aggregateType: "Document",
        aggregateId: emittedDocument.id,
        aggregateVersion: 1,
        correlationId: `corr_${randomUUID()}`,
        causationId: `cmd_complete_task_${workItemId}`,
        actor,
        occurredAt: new Date().toISOString(),
        payload: {
          documentId: emittedDocument.id,
          shipmentId: targetShipmentId,
          documentType: emittedDocument.type,
          documentReference: emittedDocument.documentReference,
          sha256Hash: emittedDocument.sha256Hash,
          status: emittedDocument.status,
          signedBy: emittedDocument.signedBy,
          downloadUrl: emittedDocument.downloadUrl,
        },
      },
    ]);
    await outboxBus.relayPendingEvents();
  }

  // Detect newly unblocked items for this shipment
  const unlockedWorkItems: OperationalCockpitWorkItem[] = freshView.tasks
    .filter(
      (t) => t.status === "OPEN" && !t.isBlocked && t.taskId !== workItemId,
    )
    .map((t) => {
      const meta = resolveTaskMetadata(t.taskType, freshView.serviceType);
      const scoreUrgency = computeAttentionScoreAndUrgency(
        { status: t.status, isBlocked: t.isBlocked, priority: t.priority },
        freshView.serviceType,
      );
      return {
        workItemId: t.taskId,
        taskId: t.taskId,
        shipmentId: targetShipmentId,
        shipmentReference: freshView.shipmentReference,
        serviceType: freshView.serviceType,
        taskTypeCode: t.taskType,
        title: meta.title,
        description: meta.description,
        priority: t.priority as OperationalCockpitWorkItem["priority"],
        status: t.status as OperationalCockpitWorkItem["status"],
        isBlocked: false,
        blockedByTasks: [],
        urgencyBucket: scoreUrgency.urgencyBucket,
        attentionScore: scoreUrgency.attentionScore,
        workflowInfo: freshView.workflow
          ? {
              instanceId: freshView.workflow.instanceId,
              definitionCode: freshView.workflow.definitionCode,
              versionNumber: freshView.workflow.versionNumber,
              status: freshView.workflow.status,
            }
          : undefined,
        primaryAction: meta.primaryAction,
        updatedAt: freshView.lastUpdatedAt,
      };
    });

  return {
    success: true,
    executedWorkItemId: workItemId,
    completedTask,
    unlockedWorkItems,
    workflowStatus: freshView.workflow?.status,
    shipment360: freshView,
    emittedDocument: emittedDocument || null,
  };
}
