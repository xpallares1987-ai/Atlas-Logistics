/**
 * @file timeline-health.ts
 * @description Operational timeline synthesis, projection health report and full projection rebuild.
 * Part of operations-cockpit-bff.context.ts, which re-exports this module's public API.
 */

import { eq, sql } from "drizzle-orm";
import { db } from "../../../../db/index.js";
import {
  scmOperationalShipment360ViewsV2,
  scmOperationalCockpitWorkItemsV2,
} from "../../../../db/schema/scm_operational_bff_sqlite.js";
import { scmOperationalExceptionsV2 } from "../../../../db/schema/scm_operational_intelligence_sqlite.js";
import {
  scmLogicalShipments,
  scmLogicalOperationalEvents,
} from "../../../../db/schema/scm_entities_sqlite.js";
import { scmOutboxMessages } from "../../../../db/schema/scm_foundation.js";
import type {
  OperationalTimelineEvent,
  ProjectionsHealthReport,
} from "./types.js";
import { computeShipment360View } from "./shipment360-builder.js";
import {
  persistShipmentProjections,
  registerOperationalBffSubscribers,
} from "./projection-persistence.js";

// ============================================================================
// OPERATIONAL TIMELINE SYNTHESIS (CHRONOLOGICAL EVENT-SOURCING AUDIT)
// ============================================================================

export async function getShipmentOperationalTimeline(
  shipmentId: string,
): Promise<OperationalTimelineEvent[]> {
  const timeline: OperationalTimelineEvent[] = [];

  // 1. Fetch Outbox messages for this shipment
  const outboxRows = await db
    .select()
    .from(scmOutboxMessages)
    .where(
      sql`${scmOutboxMessages.aggregateId} = ${shipmentId} OR ${scmOutboxMessages.payloadJson} LIKE ${`%"shipmentId":"${shipmentId}"%`} OR ${scmOutboxMessages.payloadJson} LIKE ${`%"subjectId":"${shipmentId}"%`}`,
    )
    .orderBy(scmOutboxMessages.occurredAt);

  for (const msg of outboxRows) {
    let payload: Record<string, unknown> = {};
    try {
      payload = JSON.parse(msg.payloadJson);
    } catch {
      payload = {};
    }

    let category: OperationalTimelineEvent["category"] = "LIFECYCLE";
    let title = msg.eventType;
    let description = `Event ${msg.eventType} recorded for shipment`;

    if (msg.eventType.includes("ShipmentCreated")) {
      category = "LIFECYCLE";
      title = "Shipment Created";
      description = `Shipment initialized with service ${payload.serviceType || "STANDARD"}`;
    } else if (msg.eventType.includes("RoutePlanned")) {
      category = "PLANNING";
      title = "Route Plan Established";
      description = `Route version ${payload.versionNumber || 1} planned with ${payload.stopsCount || "multiple"} stops`;
    } else if (
      msg.eventType.includes("MilestonePlanCreated") ||
      msg.eventType.includes("Created.v2")
    ) {
      category = "PLANNING";
      title = "Milestone Plan Generated";
      description = `Operational milestone schedule generated`;
    } else if (msg.eventType.includes("WorkflowInstanceStarted")) {
      category = "WORKFLOW";
      title = "Operational Workflow Started";
      description = `Workflow instance initiated for shipment`;
    } else if (msg.eventType.includes("TasksGenerated")) {
      category = "TASK";
      title = "Tasks Generated";
      description = `${payload.tasksCount || "Operational"} tasks materialized into DAG`;
    } else if (msg.eventType.includes("TaskCompleted")) {
      category = "TASK";
      title = `Task Completed: ${payload.taskType || payload.taskId}`;
      description = `Task marked completed successfully`;
    } else if (msg.eventType.includes("TaskUnblocked")) {
      category = "TASK";
      title = `Task Unblocked: ${payload.taskType || payload.taskId}`;
      description = `Predecessor finished; task is now actionable`;
    } else if (msg.eventType.includes("WorkflowInstanceCompleted")) {
      category = "WORKFLOW";
      title = "Workflow Completed";
      description = `All operational workflow tasks fulfilled`;
    } else if (msg.eventType.includes("OperationalExceptionRaised")) {
      category = "EXCEPTION";
      title = `[${payload.severity || "EXCEPTION"}] ${payload.title || "Exception Raised"}`;
      description =
        (typeof payload.description === "string"
          ? payload.description
          : null) || `Category: ${payload.category}`;
    } else if (msg.eventType.includes("OperationalExceptionAssigned")) {
      category = "EXCEPTION";
      title = `Exception Assigned: ${payload.exceptionId}`;
      description = `Assigned to ${payload.assignedTeam || payload.assignedToUserId}`;
    } else if (msg.eventType.includes("OperationalExceptionResolved")) {
      category = "EXCEPTION";
      title = `Exception Resolved: ${payload.category || payload.exceptionId}`;
      description =
        (typeof payload.resolutionNotes === "string"
          ? payload.resolutionNotes
          : null) || "Exception marked resolved";
    }

    let actorId = "system";
    try {
      const actorCtx = JSON.parse(msg.actorContextJson);
      actorId = actorCtx.userId || "system";
    } catch {
      actorId = "system";
    }

    timeline.push({
      timelineId: `tl_outbox_${msg.eventId}`,
      timestamp: new Date(msg.occurredAt).toISOString(),
      eventType: msg.eventType,
      source: "OUTBOX",
      category,
      title,
      description,
      actor: actorId,
      payload,
    });
  }

  // 2. Fetch tracking telemetry events if any
  const trackingRows = await db
    .select()
    .from(scmLogicalOperationalEvents)
    .where(eq(scmLogicalOperationalEvents.subjectId, shipmentId))
    .orderBy(scmLogicalOperationalEvents.occurredAt);

  for (const trk of trackingRows) {
    let payload: Record<string, unknown> = {};
    try {
      payload = JSON.parse(trk.payloadJson);
    } catch {
      payload = {};
    }

    timeline.push({
      timelineId: `tl_trk_${trk.eventId}`,
      timestamp: trk.occurredAt,
      eventType: trk.eventType,
      source: "TELEMETRY",
      category: "TELEMETRY",
      title: `Telemetry: ${trk.eventType}`,
      description: `Source: ${trk.source} at location ${trk.locationId || "In-Transit"}`,
      actor: trk.source,
      payload,
    });
  }

  // Sort timeline chronologically
  timeline.sort(
    (a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime(),
  );

  return timeline;
}

// ============================================================================
// PROJECTION HEALTH & FULL REBUILD
// ============================================================================

export async function getProjectionsHealth(): Promise<ProjectionsHealthReport> {
  const [outboxStats, shp360Stats, cockpitStats, excStats] = await Promise.all([
    db
      .select({
        status: scmOutboxMessages.status,
        count: sql<number>`count(*)`,
        maxOccurredAt: sql<
          number | string | null
        >`max(${scmOutboxMessages.occurredAt})`,
      })
      .from(scmOutboxMessages)
      .groupBy(scmOutboxMessages.status),
    db
      .select({
        count: sql<number>`count(*)`,
        maxUpdatedAt: sql<
          string | null
        >`max(${scmOperationalShipment360ViewsV2.updatedAt})`,
      })
      .from(scmOperationalShipment360ViewsV2),
    db
      .select({ count: sql<number>`count(*)` })
      .from(scmOperationalCockpitWorkItemsV2),
    db
      .select({ count: sql<number>`count(*)` })
      .from(scmOperationalExceptionsV2),
  ]);

  let pendingCount = 0;
  let processingCount = 0;
  let processedCount = 0;
  let failedCount = 0;
  let latestOutboxMs = 0;
  let lastOutboxTimestamp: string | null = null;

  const parseSqlTimestamp = (rawVal: unknown): Date | null => {
    if (rawVal === null || rawVal === undefined) return null;
    if (typeof rawVal === "number") {
      const dt = new Date(rawVal > 1e11 ? rawVal : rawVal * 1000);
      return Number.isFinite(dt.getTime()) ? dt : null;
    }
    if (typeof rawVal === "string" && /^\d+$/.test(rawVal.trim())) {
      const num = Number(rawVal.trim());
      const dt = new Date(num > 1e11 ? num : num * 1000);
      return Number.isFinite(dt.getTime()) ? dt : null;
    }
    const dt = new Date(String(rawVal));
    return Number.isFinite(dt.getTime()) ? dt : null;
  };

  for (const row of outboxStats) {
    const cnt = Number(row.count) || 0;
    if (row.status === "PENDING") pendingCount = cnt;
    else if (row.status === "PROCESSING") processingCount = cnt;
    else if (row.status === "PROCESSED") processedCount = cnt;
    else if (row.status === "FAILED") failedCount = cnt;

    const dt = parseSqlTimestamp(row.maxOccurredAt);
    if (dt && dt.getTime() > latestOutboxMs) {
      latestOutboxMs = dt.getTime();
      lastOutboxTimestamp = dt.toISOString();
    }
  }

  const shipment360Count = Number(shp360Stats[0]?.count) || 0;
  const cockpitItemsCount = Number(cockpitStats[0]?.count) || 0;
  const exceptionsCount = Number(excStats[0]?.count) || 0;

  let latestProjMs = 0;
  let lastProcessedTimestamp: string | null = null;
  const projDt = parseSqlTimestamp(shp360Stats[0]?.maxUpdatedAt);
  if (projDt) {
    latestProjMs = projDt.getTime();
    lastProcessedTimestamp = projDt.toISOString();
  }

  const dlqCount = failedCount;
  const lagMs =
    pendingCount > 0 && latestOutboxMs > latestProjMs
      ? latestOutboxMs - latestProjMs
      : 0;

  let healthStatus: ProjectionsHealthReport["status"] = "HEALTHY";
  if (dlqCount > 0 || failedCount > 0) {
    healthStatus = "DEGRADED";
  } else if (pendingCount > 25 || lagMs > 30000) {
    healthStatus = "OUT_OF_SYNC";
  }

  return {
    status: healthStatus,
    outboxMetrics: {
      pendingCount,
      processingCount,
      processedCount,
      failedCount,
      dlqCount,
    },
    projectionMetrics: {
      shipment360Count,
      cockpitItemsCount,
      exceptionsCount,
    },
    projectorLagMs: lagMs,
    lastProcessedEventTimestamp: lastProcessedTimestamp,
    lastOutboxEventTimestamp: lastOutboxTimestamp,
  };
}

export async function rebuildAllOperationalProjections(): Promise<{
  success: boolean;
  shipmentsRebuiltCount: number;
  cockpitItemsRebuiltCount: number;
  durationMs: number;
}> {
  const startTime = Date.now();

  const shipments = await db.select().from(scmLogicalShipments);
  let cockpitItemsCount = 0;

  const REBUILD_BATCH_SIZE = 50;
  for (let i = 0; i < shipments.length; i += REBUILD_BATCH_SIZE) {
    const batch = shipments.slice(i, i + REBUILD_BATCH_SIZE);
    const views = await Promise.all(
      batch.map((shp) => computeShipment360View(shp.shipmentId)),
    );
    await db.transaction(async (tx) => {
      for (let j = 0; j < batch.length; j++) {
        await persistShipmentProjections(batch[j].shipmentId, views[j], tx);
        cockpitItemsCount += views[j].tasks.length;
      }
    });
  }

  const durationMs = Date.now() - startTime;
  return {
    success: true,
    shipmentsRebuiltCount: shipments.length,
    cockpitItemsRebuiltCount: cockpitItemsCount,
    durationMs,
  };
}

// Automatically register subscribers on module load
registerOperationalBffSubscribers();
