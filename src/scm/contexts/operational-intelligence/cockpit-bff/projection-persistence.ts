/**
 * @file projection-persistence.ts
 * @description Station and department resolution, projection persistence and the reactive outbox subscribers.
 * Part of operations-cockpit-bff.context.ts, which re-exports this module's public API.
 */

import { eq, sql } from "drizzle-orm";
import { db } from "../../../../db/index.js";
import {
  scmOperationalShipment360ViewsV2,
  scmOperationalCockpitWorkItemsV2,
} from "../../../../db/schema/scm_operational_bff_sqlite.js";
import { outboxBus } from "../../../kernel/outbox-bus.js";
import type {
  OperationalShipment360View,
  OperationalCockpitWorkItem,
} from "./types.js";
import { resolveTaskMetadata } from "./task-metadata.js";
import { computeAttentionScoreAndUrgency } from "./attention-score.js";
import { computeShipment360View } from "./shipment360-builder.js";

// ============================================================================
// STATION & DEPARTMENT RESOLUTION HELPERS (Enterprise Forwarding Matrix)
// ============================================================================

export const UNLOCODE_STATION_MAP: Record<string, string> = {
  ESBCN: "stn_esbcn_01",
  BCN: "stn_esbcn_01",
  ESVLC: "stn_esvlc_01",
  VLC: "stn_esvlc_01",
  ESMAD: "stn_esmad_01",
  MAD: "stn_esmad_01",
  NLRTM: "stn_nlrtm_01",
  RTM: "stn_nlrtm_01",
  DEHAM: "stn_deham_01",
  HAM: "stn_deham_01",
  BEANR: "stn_beanr_01",
  ANR: "stn_beanr_01",
  SGSIN: "stn_sgsin_01",
  SIN: "stn_sgsin_01",
  CNSHA: "stn_cnsha_01",
  SHA: "stn_cnsha_01",
  USNYC: "stn_usnyc_01",
  NYC: "stn_usnyc_01",
  USMIA: "stn_usmia_01",
  MIA: "stn_usmia_01",
};

export const STATION_CODE_MAP: Record<string, string> = {
  stn_esbcn_01: "BCN-OCEAN",
  stn_esvlc_01: "VLC-OCEAN",
  stn_esmad_01: "MAD-AIR",
  stn_nlrtm_01: "RTM-GATEWAY",
  stn_deham_01: "HAM-BRANCH",
  stn_beanr_01: "ANR-HUB",
  stn_sgsin_01: "SIN-MEGAHUB",
  stn_cnsha_01: "SHA-GATEWAY",
  stn_usnyc_01: "NYC-AMER",
  stn_usmia_01: "MIA-LATAM",
};

export function resolveStationForShipment(
  directBranchId?: string | null,
  originLocationId?: string | null,
  destinationLocationId?: string | null,
): { branchId: string; stationCode: string } {
  if (directBranchId && directBranchId.trim()) {
    const code = STATION_CODE_MAP[directBranchId] || directBranchId;
    return { branchId: directBranchId, stationCode: code };
  }

  // Fallback to gateway resolution from origin / destination UN/LOCODE
  const originCode = (originLocationId || "").toUpperCase().trim();
  const destCode = (destinationLocationId || "").toUpperCase().trim();

  const matchedStationId =
    UNLOCODE_STATION_MAP[originCode] ||
    UNLOCODE_STATION_MAP[destCode] ||
    "stn_esbcn_01"; // Default fallback to canonical Barcelona hub

  const stationCode = STATION_CODE_MAP[matchedStationId] || "BCN-OCEAN";
  return { branchId: matchedStationId, stationCode };
}

export function resolveDepartmentForTask(
  taskTypeCode: string,
  serviceType?: string,
): string {
  const code = (taskTypeCode || "").toUpperCase();
  if (
    code.includes("CUSTOMS") ||
    code.includes("DECLARATION") ||
    code.includes("DUTY") ||
    code.includes("DUA") ||
    code.includes("TARIC")
  ) {
    return "CUSTOMS";
  }
  if (
    code.includes("DRAYAGE") ||
    code.includes("DELIVERY") ||
    code.includes("HAULAGE") ||
    code.includes("INLAND") ||
    code.includes("PICKUP")
  ) {
    return "DRAYAGE";
  }
  const mode = (serviceType || "").toUpperCase();
  if (mode.includes("AIR")) {
    return "AIR_OPS";
  }
  return "OCEAN_OPS";
}

export async function persistShipmentProjections(
  shipmentId: string,
  view: OperationalShipment360View,
  writer: Pick<typeof db, "insert" | "update"> = db,
): Promise<OperationalShipment360View> {
  const now = new Date();

  // 1. Upsert scmOperationalShipment360ViewsV2
  await writer
    .insert(scmOperationalShipment360ViewsV2)
    .values({
      shipmentId,
      shipmentReference: view.shipmentReference,
      serviceType: view.serviceType,
      lifecycle: view.lifecycle,
      closureStatus: view.closureStatus,
      customerPartyId: view.customerPartyId,
      activeRouteVersion: view.routePlan?.versionNumber || null,
      workflowInstanceId: view.workflow?.instanceId || null,
      workflowStatus: view.workflow?.status || null,
      healthStatus: view.health.status,
      openTasksCount: view.metrics.openTasks,
      blockedTasksCount: view.metrics.blockedTasks,
      completedTasksCount: view.metrics.completedTasks,
      projectionVersion: 1,
      viewJson: JSON.stringify(view),
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: scmOperationalShipment360ViewsV2.shipmentId,
      set: {
        shipmentReference: view.shipmentReference,
        serviceType: view.serviceType,
        lifecycle: view.lifecycle,
        closureStatus: view.closureStatus,
        customerPartyId: view.customerPartyId,
        activeRouteVersion: view.routePlan?.versionNumber || null,
        workflowInstanceId: view.workflow?.instanceId || null,
        workflowStatus: view.workflow?.status || null,
        healthStatus: view.health.status,
        openTasksCount: view.metrics.openTasks,
        blockedTasksCount: view.metrics.blockedTasks,
        completedTasksCount: view.metrics.completedTasks,
        projectionVersion: sql`${scmOperationalShipment360ViewsV2.projectionVersion} + 1`,
        viewJson: JSON.stringify(view),
        updatedAt: now,
      },
    });

  // 2. Resolve Station attribution from shipment route legs or branchId
  const originLoc = view.routePlan?.legs?.[0]?.originLocationId;
  const destLoc =
    view.routePlan?.legs && view.routePlan.legs.length > 0
      ? view.routePlan.legs[view.routePlan.legs.length - 1]
          .destinationLocationId
      : undefined;

  const defaultStationInfo = resolveStationForShipment(
    (view.shipment as unknown as { branchId?: string })?.branchId,
    originLoc,
    destLoc,
  );

  // 3. Upsert Cockpit Items for each task
  const hasActiveBlockingExc = view.exceptions.some(
    (e) => e.isBlocking && e.status !== "RESOLVED" && e.status !== "WAIVED",
  );

  for (const task of view.tasks) {
    const meta = resolveTaskMetadata(task.taskType, view.serviceType);
    const scoreUrgency = computeAttentionScoreAndUrgency(
      {
        itemType: "TASK",
        status: task.status,
        isBlocked: task.isBlocked,
        priority: task.priority,
        hasBlockingException: hasActiveBlockingExc,
      },
      view.serviceType,
    );

    const blockedBy = task.dependencies
      .filter((d) => d.status === "BLOCKING")
      .map((d) => d.predecessorTaskId);

    const stationInfo = defaultStationInfo;
    const departmentId = resolveDepartmentForTask(
      task.taskType,
      view.serviceType,
    );

    const cockpitItem: OperationalCockpitWorkItem = {
      workItemId: task.taskId,
      taskId: task.taskId,
      shipmentId,
      shipmentReference: view.shipmentReference,
      serviceType: view.serviceType,
      taskTypeCode: task.taskType,
      title: meta.title,
      description: meta.description,
      priority: task.priority as OperationalCockpitWorkItem["priority"],
      status: task.status as OperationalCockpitWorkItem["status"],
      isBlocked: task.isBlocked,
      blockedByTasks: blockedBy,
      urgencyBucket: scoreUrgency.urgencyBucket,
      attentionScore: scoreUrgency.attentionScore,
      scoreBreakdown: scoreUrgency.scoreBreakdown,
      itemType: "TASK",
      branchId: stationInfo.branchId,
      stationCode: stationInfo.stationCode,
      departmentId,
      workflowInfo: view.workflow
        ? {
            instanceId: view.workflow.instanceId,
            definitionCode: view.workflow.definitionCode,
            versionNumber: view.workflow.versionNumber,
            status: view.workflow.status,
          }
        : undefined,
      primaryAction: meta.primaryAction,
      updatedAt: now.toISOString(),
    };

    await writer
      .insert(scmOperationalCockpitWorkItemsV2)
      .values({
        workItemId: task.taskId,
        taskId: task.taskId,
        shipmentId,
        shipmentReference: view.shipmentReference,
        serviceType: view.serviceType,
        taskTypeCode: task.taskType,
        title: meta.title,
        priority: task.priority,
        status: task.status,
        isBlocked: task.isBlocked ? 1 : 0,
        urgencyBucket: scoreUrgency.urgencyBucket,
        attentionScore: scoreUrgency.attentionScore,
        workflowInstanceId: view.workflow?.instanceId || null,
        itemJson: JSON.stringify(cockpitItem),
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: scmOperationalCockpitWorkItemsV2.workItemId,
        set: {
          shipmentReference: view.shipmentReference,
          serviceType: view.serviceType,
          taskTypeCode: task.taskType,
          title: meta.title,
          priority: task.priority,
          status: task.status,
          isBlocked: task.isBlocked ? 1 : 0,
          urgencyBucket: scoreUrgency.urgencyBucket,
          attentionScore: scoreUrgency.attentionScore,
          workflowInstanceId: view.workflow?.instanceId || null,
          itemJson: JSON.stringify(cockpitItem),
          updatedAt: now,
        },
      });
  }

  // 3b. Upsert Cockpit Items for each active exception
  const activeExceptions = view.exceptions.filter(
    (e) => e.status !== "RESOLVED" && e.status !== "WAIVED",
  );

  for (const exc of activeExceptions) {
    const scoreUrgency = computeAttentionScoreAndUrgency(
      {
        itemType: "EXCEPTION",
        status: exc.status,
        isBlocked: false,
        priority: exc.severity,
        hasBlockingException: exc.isBlocking,
      },
      view.serviceType,
    );

    const excStationInfo = defaultStationInfo;

    const excWorkItem: OperationalCockpitWorkItem = {
      workItemId: exc.exceptionId,
      taskId: exc.exceptionId,
      shipmentId,
      shipmentReference: view.shipmentReference,
      serviceType: view.serviceType,
      taskTypeCode: exc.category,
      title: `[Exception] ${exc.title}`,
      description: exc.description,
      priority: (exc.severity === "CRITICAL"
        ? "CRITICAL"
        : exc.severity === "MAJOR"
          ? "HIGH"
          : exc.severity === "MINOR"
            ? "MEDIUM"
            : "LOW") as OperationalCockpitWorkItem["priority"],
      status: exc.status === "OPEN" ? "OPEN" : "IN_REVIEW",
      isBlocked: false,
      blockedByTasks: [],
      urgencyBucket: scoreUrgency.urgencyBucket,
      attentionScore: scoreUrgency.attentionScore,
      scoreBreakdown: scoreUrgency.scoreBreakdown,
      itemType: "EXCEPTION",
      branchId: excStationInfo.branchId,
      stationCode: excStationInfo.stationCode,
      departmentId: "EXCEPTIONS",
      primaryAction: {
        command: "RESOLVE_EXCEPTION",
        actionLabel: "Resolve Exception",
        inputFields: [
          {
            name: "resolutionNotes",
            label: "Resolution Notes",
            type: "string",
            required: true,
          },
        ],
      },
      updatedAt: now.toISOString(),
    };

    await writer
      .insert(scmOperationalCockpitWorkItemsV2)
      .values({
        workItemId: exc.exceptionId,
        taskId: exc.exceptionId,
        shipmentId,
        shipmentReference: view.shipmentReference,
        serviceType: view.serviceType,
        taskTypeCode: exc.category,
        title: `[Exception] ${exc.title}`,
        priority: exc.severity,
        status: exc.status === "OPEN" ? "OPEN" : "IN_REVIEW",
        isBlocked: 0,
        urgencyBucket: scoreUrgency.urgencyBucket,
        attentionScore: scoreUrgency.attentionScore,
        workflowInstanceId: view.workflow?.instanceId || null,
        itemJson: JSON.stringify(excWorkItem),
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: scmOperationalCockpitWorkItemsV2.workItemId,
        set: {
          shipmentReference: view.shipmentReference,
          serviceType: view.serviceType,
          taskTypeCode: exc.category,
          title: `[Exception] ${exc.title}`,
          priority: exc.severity,
          status: exc.status === "OPEN" ? "OPEN" : "IN_REVIEW",
          isBlocked: 0,
          urgencyBucket: scoreUrgency.urgencyBucket,
          attentionScore: scoreUrgency.attentionScore,
          workflowInstanceId: view.workflow?.instanceId || null,
          itemJson: JSON.stringify(excWorkItem),
          updatedAt: now,
        },
      });
  }

  // 4. Update resolved exceptions in Cockpit to COMPLETED
  const resolvedExceptions = view.exceptions.filter(
    (e) => e.status === "RESOLVED" || e.status === "WAIVED",
  );
  for (const exc of resolvedExceptions) {
    await writer
      .update(scmOperationalCockpitWorkItemsV2)
      .set({
        status: "COMPLETED",
        attentionScore: 0,
        urgencyBucket: "UPCOMING",
        updatedAt: now,
      })
      .where(eq(scmOperationalCockpitWorkItemsV2.workItemId, exc.exceptionId));
  }

  return view;
}

export async function refreshShipmentProjections(
  shipmentId: string,
): Promise<OperationalShipment360View> {
  const view = await computeShipment360View(shipmentId);
  return persistShipmentProjections(shipmentId, view, db);
}

// ============================================================================
// EVENT SUBSCRIBERS FOR REACTIVE CQRS PROJECTIONS
// ============================================================================

let subscribersRegistered = false;

export function registerOperationalBffSubscribers(): void {
  if (subscribersRegistered) return;

  const eventsToWatch = [
    "shipment_execution.ShipmentCreated.v2",
    "transport_planning.RoutePlanned.v2",
    "milestone_plan.Created.v2",
    "workflow_engine.WorkflowInstanceStarted.v2",
    "work_mgmt.TasksGenerated.v2",
    "work_mgmt.TaskCompleted.v2",
    "work_mgmt.TaskUnblocked.v2",
    "workflow_engine.WorkflowInstanceCompleted.v2",
    "shipment_execution.ShipmentStatusUpdated.v2",
    "op_intelligence.OperationalExceptionRaised.v2",
    "op_intelligence.OperationalExceptionAssigned.v2",
    "op_intelligence.OperationalExceptionResolved.v2",
  ];

  for (const eventType of eventsToWatch) {
    outboxBus.subscribe(
      eventType,
      `op_intelligence.BffProjector.${eventType.replace(/\./g, "_")}`,
      async (envelope) => {
        const payload = envelope.payload as {
          shipmentId?: string;
          subjectType?: string;
          subjectId?: string;
          aggregateId?: string;
        };
        const shipmentId =
          payload.shipmentId ||
          (payload.subjectType === "SHIPMENT" ? payload.subjectId : null) ||
          payload.aggregateId;

        if (shipmentId && typeof shipmentId === "string") {
          await refreshShipmentProjections(shipmentId);
        }
      },
    );
  }

  subscribersRegistered = true;
}
