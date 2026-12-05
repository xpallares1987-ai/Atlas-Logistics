/**
 * @file shipment360-builder.ts
 * @description Builds the Shipment 360 read model from the operational core.
 * Part of operations-cockpit-bff.context.ts, which re-exports this module's public API.
 */

import { eq } from "drizzle-orm";
import { db } from "../../../../db/index.js";
import {
  scmLogicalRoutePlans,
  scmLogicalRouteVersions,
  scmLogicalRouteStops,
  scmLogicalTransportLegs,
  scmLogicalMilestonePlans,
  scmLogicalMilestones,
} from "../../../../db/schema/scm_entities_sqlite.js";
import {
  scmWorkflowEngineInstancesV2,
  scmWorkflowEngineDefinitionsV2,
  scmWorkflowEngineDefinitionVersionsV2,
} from "../../../../db/schema/scm_workflow_engine_sqlite.js";
import {
  getOperationalShipmentById,
  OperationalRoutePlanRecord,
} from "../../operational-core/operational-core.context.js";
import { getTasksForSubject } from "../../work-management/work-management.context.js";
import { listOperationalExceptionsForShipment } from "../operational-exceptions.context.js";
import type {
  OperationalSignal,
  ExplainabilityModel,
  OperationalShipment360View,
} from "./types.js";
import {
  remapTaskTypeForMode,
  remapWorkflowDefinitionKeyForMode,
  resolveTaskMetadata,
} from "./task-metadata.js";

// ============================================================================
// PROJECTION BUILDER (CQRS READ MODEL GENERATION)
// ============================================================================

export async function computeShipment360View(
  shipmentId: string,
): Promise<OperationalShipment360View> {
  const shipment = await getOperationalShipmentById(shipmentId);

  // Fetch RoutePlan & RouteVersion
  const rplRows = await db
    .select()
    .from(scmLogicalRoutePlans)
    .where(eq(scmLogicalRoutePlans.shipmentId, shipmentId))
    .limit(1);

  let routePlan: OperationalRoutePlanRecord | null = null;
  if (rplRows.length > 0) {
    const plan = rplRows[0];
    const verRows = await db
      .select()
      .from(scmLogicalRouteVersions)
      .where(eq(scmLogicalRouteVersions.routePlanId, plan.routePlanId))
      .limit(1);

    if (verRows.length > 0) {
      const ver = verRows[0];
      const [stops, legs] = await Promise.all([
        db
          .select()
          .from(scmLogicalRouteStops)
          .where(eq(scmLogicalRouteStops.routeVersionId, ver.routeVersionId)),
        db
          .select()
          .from(scmLogicalTransportLegs)
          .where(
            eq(scmLogicalTransportLegs.routeVersionId, ver.routeVersionId),
          ),
      ]);

      routePlan = {
        routePlanId: plan.routePlanId,
        shipmentId,
        versionNumber: ver.versionNumber,
        status: ver.status,
        changeReason: ver.changeReason,
        stops,
        legs,
      };
    }
  }

  // Fetch MilestonePlan
  const mplRows = await db
    .select()
    .from(scmLogicalMilestonePlans)
    .where(eq(scmLogicalMilestonePlans.subjectId, shipmentId))
    .limit(1);

  let milestonePlan: OperationalShipment360View["milestonePlan"] = null;
  if (mplRows.length > 0) {
    const mpl = mplRows[0];
    const msRows = await db
      .select()
      .from(scmLogicalMilestones)
      .where(eq(scmLogicalMilestones.milestonePlanId, mpl.milestonePlanId));

    milestonePlan = {
      milestonePlanId: mpl.milestonePlanId,
      status: mpl.status,
      milestones: msRows,
    };
  }

  // Fetch Tasks for this Shipment
  const rawTasks = await getTasksForSubject("SHIPMENT", shipmentId);

  // Fetch WorkflowInstance if any
  const wfInstRows = await db
    .select()
    .from(scmWorkflowEngineInstancesV2)
    .where(eq(scmWorkflowEngineInstancesV2.subjectId, shipmentId))
    .limit(1);

  let workflow: OperationalShipment360View["workflow"] = null;
  if (wfInstRows.length > 0) {
    const wf = wfInstRows[0];
    const defRows = await db
      .select()
      .from(scmWorkflowEngineDefinitionsV2)
      .where(
        eq(
          scmWorkflowEngineDefinitionsV2.workflowDefinitionId,
          wf.workflowDefinitionId,
        ),
      )
      .limit(1);

    const verRows = await db
      .select()
      .from(scmWorkflowEngineDefinitionVersionsV2)
      .where(
        eq(
          scmWorkflowEngineDefinitionVersionsV2.workflowVersionId,
          wf.workflowVersionId,
        ),
      )
      .limit(1);

    const totalTasksCount = rawTasks.length;
    const completedTasksCount = rawTasks.filter(
      (t) => t.status === "COMPLETED",
    ).length;
    const progressPercentage =
      totalTasksCount > 0
        ? Math.round((completedTasksCount / totalTasksCount) * 100)
        : 0;

    workflow = {
      instanceId: wf.instanceId,
      definitionCode: remapWorkflowDefinitionKeyForMode(
        defRows[0]?.definitionKey || "WORKFLOW",
        shipment.serviceType,
      ),
      versionNumber: verRows[0]?.versionNumber || 1,
      status: wf.status,
      progressPercentage,
    };
  }

  const enrichedTasks = rawTasks.map((t) => {
    const meta = resolveTaskMetadata(t.taskType, shipment.serviceType);
    return {
      taskId: t.taskId,
      taskType: remapTaskTypeForMode(t.taskType, shipment.serviceType),
      title: meta.title,
      priority: t.priority,
      status: t.status,
      isBlocked: t.isBlocked,
      dependencies: t.dependencies.map((d) => ({
        predecessorTaskId: d.predecessorTaskId,
        status: d.status,
      })),
      primaryAction: meta.primaryAction,
    };
  });

  const totalTasks = enrichedTasks.length;
  const completedTasks = enrichedTasks.filter(
    (t) => t.status === "COMPLETED",
  ).length;
  const blockedTasks = enrichedTasks.filter(
    (t) => t.isBlocked && t.status !== "COMPLETED",
  ).length;
  const openTasks = enrichedTasks.filter(
    (t) => !t.isBlocked && t.status === "OPEN",
  ).length;
  const progressPercentage =
    totalTasks > 0 ? Math.round((completedTasks / totalTasks) * 100) : 0;

  // Fetch Exceptions for this Shipment
  const exceptions = await listOperationalExceptionsForShipment(shipmentId);
  const activeExceptions = exceptions.filter(
    (e) => e.status !== "RESOLVED" && e.status !== "WAIVED",
  );
  const blockingExceptions = activeExceptions.filter((e) => e.isBlocking);

  let healthStatus: "ON_TRACK" | "AT_RISK" | "CRITICAL" = "ON_TRACK";
  let healthScore = 100;
  const blockers: string[] = [];

  if (blockedTasks > 0) {
    healthScore -= blockedTasks * 15;
    blockers.push(`${blockedTasks} task(s) currently blocked by dependencies`);
  }

  // Exception impacts on health
  for (const exc of blockingExceptions) {
    if (exc.severity === "CRITICAL") {
      healthScore -= 40;
      healthStatus = "CRITICAL";
    } else if (exc.severity === "MAJOR") {
      healthScore -= 25;
      if (healthStatus !== "CRITICAL") healthStatus = "AT_RISK";
    } else {
      healthScore -= 10;
    }
    blockers.push(
      `[${exc.severity}] Exception (${exc.category}): ${exc.title}`,
    );
  }

  if (healthScore < 50) {
    healthStatus = "CRITICAL";
  } else if (healthScore < 80 && healthStatus !== "CRITICAL") {
    healthStatus = "AT_RISK";
  }

  // Synthesize Operational Signals
  const signals: OperationalSignal[] = [];
  for (const exc of activeExceptions) {
    signals.push({
      signalId: `sig_${exc.exceptionId}`,
      signalType: exc.isBlocking ? "BLOCKING_EXCEPTION" : "ROUTE_DEVIATION",
      severity:
        exc.severity === "CRITICAL"
          ? "CRITICAL"
          : exc.severity === "MAJOR"
            ? "MAJOR"
            : "WARNING",
      title: exc.title,
      explanation: exc.description,
      source: "EXCEPTION_ENGINE",
      createdAt: exc.createdAt,
    });
  }
  if (blockedTasks > 0) {
    signals.push({
      signalId: `sig_blocked_tasks_${shipmentId}`,
      signalType: "TASK_BLOCKED",
      severity: "WARNING",
      title: `${blockedTasks} Task(s) Blocked`,
      explanation:
        "Operational tasks are awaiting upstream dependency resolution",
      source: "WORK_MANAGEMENT",
      createdAt: new Date().toISOString(),
    });
  }

  // Explainability & Recommended Action
  let recommendedAction: ExplainabilityModel["recommendedAction"];
  if (blockingExceptions.length > 0) {
    const topExc = blockingExceptions[0];
    recommendedAction = {
      actionKey: "RESOLVE_EXCEPTION",
      title: `Resolve ${topExc.category}`,
      description: topExc.description,
      actionType: "RESOLVE_EXCEPTION",
      targetId: topExc.exceptionId,
      isBlocking: true,
    };
  } else if (openTasks > 0) {
    const firstOpen =
      enrichedTasks.find((t) => !t.isBlocked && t.status === "OPEN") ||
      enrichedTasks[0];
    recommendedAction = {
      actionKey: "COMPLETE_TASK",
      title: firstOpen.title,
      description: `Execute operational action: ${firstOpen.title}`,
      actionType: "COMPLETE_TASK",
      targetId: firstOpen.taskId,
      isBlocking: false,
    };
  } else {
    recommendedAction = {
      actionKey: "INSPECT_ROUTE",
      title: "Monitor Tracking Milestones",
      description: "All immediate operational tasks are up to date",
      actionType: "INSPECT_ROUTE",
      targetId: shipmentId,
      isBlocking: false,
    };
  }

  const attentionBreakdown = [
    {
      factor: "BASE_WEIGHT",
      points: 40,
      explanation: "Standard shipment operational monitoring",
    },
    ...(blockingExceptions.length > 0
      ? [
          {
            factor: "ACTIVE_BLOCKING_EXCEPTIONS",
            points: 40,
            explanation: `${blockingExceptions.length} active blocking exception(s) require intervention`,
          },
        ]
      : []),
    ...(blockedTasks > 0
      ? [
          {
            factor: "BLOCKED_DEPENDENCIES",
            points: 15,
            explanation: `${blockedTasks} task(s) currently blocked by dependencies`,
          },
        ]
      : []),
  ];

  const explainability: ExplainabilityModel = {
    isBlocked: blockers.length > 0,
    blockReasons: blockers,
    slaStatus:
      healthStatus === "CRITICAL"
        ? "BREACHED"
        : healthStatus === "AT_RISK"
          ? "AT_RISK"
          : "ON_TRACK",
    slaRiskExplanation:
      blockers.length > 0
        ? blockers.join("; ")
        : "Operations progressing according to planned schedule",
    activeWorkflowKey: workflow?.definitionCode,
    recommendedAction,
    attentionScoreBreakdown: attentionBreakdown,
  };

  const customerRole = shipment.partyRoles.find((r) => r.role === "CUSTOMER");

  return {
    shipmentId,
    shipmentReference: shipment.shipmentReference,
    serviceType: shipment.serviceType,
    lifecycle: shipment.lifecycle,
    closureStatus: shipment.closureStatus,
    customerPartyId: customerRole?.partyId || null,
    shipment,
    routePlan,
    milestonePlan,
    workflow,
    tasks: enrichedTasks,
    exceptions,
    signals,
    health: {
      status: healthStatus,
      score: Math.max(0, healthScore),
      blockers,
    },
    explainability,
    metrics: {
      totalTasks,
      openTasks,
      blockedTasks,
      completedTasks,
      progressPercentage,
      activeExceptionsCount: activeExceptions.length,
    },
    projectionVersion: 1,
    lastUpdatedAt: new Date().toISOString(),
  };
}
