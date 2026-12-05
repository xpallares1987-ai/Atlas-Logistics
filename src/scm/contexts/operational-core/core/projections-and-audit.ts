/**
 * @file projections-and-audit.ts
 * @description CQRS Shipment360OperationalModel queries and outbox audit trail
 * reconstruction (`operational-core/core/`).
 * @module @atlas/scm/contexts/operational-core/core/projections-and-audit
 */

import { eq, or } from "drizzle-orm";
import { db } from "../../../../db/index.js";
import { shipments } from "../../../../db/schema/operations.js";
import {
  scmLogicalShipments,
  scmShipmentReferences,
  scmShipmentPartyRoles,
  scmShipmentAssignments,
  scmLogicalRoutePlans,
  scmLogicalRouteVersions,
  scmLogicalRouteStops,
  scmLogicalTransportLegs,
  scmLogicalMilestonePlans,
  scmLogicalMilestones,
} from "../../../../db/schema/scm_entities_sqlite.js";
import { scmOutboxMessages } from "../../../../db/schema/scm_foundation.js";
import { assertInvariant } from "../../../kernel/primitives.js";
import { getTasksForSubject } from "../../work-management/work-management.context.js";
import type {
  OperationalAuditStep,
  OperationalRoutePlanRecord,
  OperationalShipmentRecord,
  Shipment360OperationalModel,
} from "./types.js";

export async function getOperationalShipmentById(
  shipmentId: string,
): Promise<OperationalShipmentRecord> {
  let shp = await db
    .select()
    .from(scmLogicalShipments)
    .where(eq(scmLogicalShipments.shipmentId, shipmentId))
    .limit(1);

  if (shp.length === 0) {
    shp = await db
      .select()
      .from(scmLogicalShipments)
      .where(eq(scmLogicalShipments.shipmentReference, shipmentId))
      .limit(1);
  }

  if (shp.length === 0) {
    const refMatch = await db
      .select()
      .from(scmShipmentReferences)
      .where(eq(scmShipmentReferences.value, shipmentId))
      .limit(1);
    if (refMatch.length > 0) {
      shp = await db
        .select()
        .from(scmLogicalShipments)
        .where(eq(scmLogicalShipments.shipmentId, refMatch[0].shipmentId))
        .limit(1);
    }
  }

  if (shp.length === 0) {
    const legacy = await db
      .select()
      .from(shipments)
      .where(
        or(
          eq(shipments.id, shipmentId),
          eq(shipments.trackingNumber, shipmentId),
        ),
      )
      .limit(1);

    if (legacy.length > 0) {
      const leg = legacy[0];
      const now = new Date();
      const logicalId = leg.id.startsWith("shp_") ? leg.id : `shp_${leg.id}`;
      const logicalRef =
        leg.trackingNumber || `REF-${leg.id.slice(0, 8).toUpperCase()}`;

      const existing = await db
        .select()
        .from(scmLogicalShipments)
        .where(eq(scmLogicalShipments.shipmentId, logicalId))
        .limit(1);

      if (existing.length > 0) {
        shp = existing;
      } else {
        await db
          .insert(scmLogicalShipments)
          .values({
            shipmentId: logicalId,
            shipmentReference: logicalRef,
            serviceType:
              leg.serviceType === "AIR"
                ? "AIR_EXPRESS"
                : leg.serviceType === "ROAD"
                  ? "ROAD_FTL"
                  : "FCL_DOOR_TO_PORT",
            owningOrganizationId: "org_atlas_freight",
            lifecycle:
              leg.status === "DELIVERED"
                ? "DELIVERED"
                : leg.status === "IN_TRANSIT"
                  ? "IN_TRANSIT"
                  : "CREATED",
            closureStatus:
              leg.status === "DELIVERED" ? "OPERATIONAL_CLOSED" : "OPEN",
            createdAt: leg.createdAt ? new Date(leg.createdAt) : now,
            updatedAt: leg.updatedAt ? new Date(leg.updatedAt) : now,
            version: 1,
          })
          .onConflictDoNothing();

        if (leg.trackingNumber) {
          await db
            .insert(scmShipmentReferences)
            .values({
              referenceId: `ref_${leg.id}_trk`,
              shipmentId: logicalId,
              type: "CARRIER_REFERENCE",
              value: leg.trackingNumber,
              source: "CARRIER",
              isPrimary: true,
            })
            .onConflictDoNothing();
        }

        await db
          .insert(scmShipmentReferences)
          .values({
            referenceId: `ref_${leg.id}_legacy`,
            shipmentId: logicalId,
            type: "EXTERNAL_SYSTEM_REFERENCE",
            value: leg.id,
            source: "INTERNAL",
            isPrimary: false,
          })
          .onConflictDoNothing();

        if (leg.origin && leg.destination) {
          const routePlanId = `rpl_${leg.id}`;
          const routeVersionId = `ver_${leg.id}_1`;
          await db
            .insert(scmLogicalRoutePlans)
            .values({
              routePlanId,
              shipmentId: logicalId,
              currentVersionId: routeVersionId,
              status: "ACTIVE",
              createdAt: now,
              version: 1,
            })
            .onConflictDoNothing();

          await db
            .insert(scmLogicalRouteVersions)
            .values({
              routeVersionId,
              routePlanId,
              versionNumber: 1,
              status: "PUBLISHED",
              changeReason: "Initial freight corridor",
              createdBy: leg.createdBy || "usr_ops_lead",
              createdAt: now,
              publishedAt: now.toISOString(),
            })
            .onConflictDoNothing();

          await db
            .insert(scmLogicalRouteStops)
            .values([
              {
                stopId: `stp_${leg.id}_orig`,
                routeVersionId,
                sequence: 1,
                locationId: leg.origin,
                stopType: "ORIGIN",
                plannedArrival: null,
                plannedDeparture: now.toISOString(),
              },
              {
                stopId: `stp_${leg.id}_dest`,
                routeVersionId,
                sequence: 2,
                locationId: leg.destination,
                stopType: "DESTINATION",
                plannedArrival: new Date(
                  Date.now() + 86400000 * 5,
                ).toISOString(),
                plannedDeparture: null,
              },
            ])
            .onConflictDoNothing();

          await db
            .insert(scmLogicalTransportLegs)
            .values({
              legId: `leg_${leg.id}_1`,
              routeVersionId,
              sequence: 1,
              originLocationId: leg.origin,
              destinationLocationId: leg.destination,
              transportMode:
                leg.serviceType === "AIR"
                  ? "AIR"
                  : leg.serviceType === "ROAD"
                    ? "ROAD"
                    : "SEA",
              providerPartyId: "pty_maersk",
              externalTransportReference: `${leg.vesselName || "Atlas Vessel"} / ${leg.voyageNumber || "V.2026"}`,
              plannedDeparture: now.toISOString(),
              plannedArrival: new Date(Date.now() + 86400000 * 5).toISOString(),
            })
            .onConflictDoNothing();
        }

        shp = await db
          .select()
          .from(scmLogicalShipments)
          .where(eq(scmLogicalShipments.shipmentId, logicalId))
          .limit(1);
      }
    }
  }

  assertInvariant(
    shp.length > 0,
    "shipment_exec",
    "SHIPMENT_NOT_FOUND",
    `Shipment '${shipmentId}' not found`,
  );

  const resolvedShipmentId = shp[0].shipmentId;

  const [refs, partyRoles, assignments] = await Promise.all([
    db
      .select()
      .from(scmShipmentReferences)
      .where(eq(scmShipmentReferences.shipmentId, resolvedShipmentId)),
    db
      .select()
      .from(scmShipmentPartyRoles)
      .where(eq(scmShipmentPartyRoles.shipmentId, resolvedShipmentId)),
    db
      .select()
      .from(scmShipmentAssignments)
      .where(eq(scmShipmentAssignments.shipmentId, resolvedShipmentId)),
  ]);

  return {
    ...shp[0],
    createdAt: new Date(shp[0].createdAt),
    updatedAt: new Date(shp[0].updatedAt),
    references: refs.map((r) => ({
      ...r,
      isPrimary: Boolean(r.isPrimary),
    })),
    partyRoles,
    assignments,
  };
}

export async function getShipment360OperationalModel(
  shipmentId: string,
): Promise<Shipment360OperationalModel> {
  const shipment = await getOperationalShipmentById(shipmentId);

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

  const mplRows = await db
    .select()
    .from(scmLogicalMilestonePlans)
    .where(eq(scmLogicalMilestonePlans.subjectId, shipmentId))
    .limit(1);

  let milestonePlan: Shipment360OperationalModel["milestonePlan"] = null;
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

  const tasks = await getTasksForSubject("SHIPMENT", shipmentId);

  return {
    shipment,
    routePlan,
    milestonePlan,
    tasks: tasks.map((t) => ({
      taskId: t.taskId,
      taskType: t.taskType,
      priority: t.priority,
      status: t.status,
      isBlocked: t.isBlocked,
      dependencies: t.dependencies.map((d) => ({
        predecessorTaskId: d.predecessorTaskId,
        status: d.status,
      })),
    })),
  };
}

export async function getOperationalAuditTrail(
  shipmentId: string,
): Promise<OperationalAuditStep[]> {
  const allMessages = await db
    .select()
    .from(scmOutboxMessages)
    .orderBy(scmOutboxMessages.occurredAt);

  const shipmentEvents = allMessages.filter((m) => {
    try {
      const p = JSON.parse(m.payloadJson);
      return (
        m.aggregateId === shipmentId ||
        p.shipmentId === shipmentId ||
        p.subjectId === shipmentId
      );
    } catch {
      return false;
    }
  });

  const steps: OperationalAuditStep[] = [];
  let index = 1;

  for (const row of shipmentEvents) {
    const payload = JSON.parse(row.payloadJson);
    const actor = JSON.parse(row.actorContextJson);
    let stage: OperationalAuditStep["stage"] | null = null;
    let description = "";

    switch (row.eventType) {
      case "shipment_execution.ShipmentCreated.v2":
        stage = "SHIPMENT_CREATED";
        description = `Shipment '${payload.shipmentReference}' created with service type '${payload.serviceType}'`;
        break;
      case "transport_planning.RoutePlanned.v2":
        stage = "ROUTE_PLANNED";
        description = `Corridor route plan published (${payload.stops?.length || 0} stops, ${payload.legs?.length || 0} transport legs)`;
        break;
      case "tracking.MilestonePlanCreated.v2":
        stage = "MILESTONES_GENERATED";
        description = `Milestone tracking plan initialized with ${payload.milestoneCount || 5} operational milestones`;
        break;
      case "workflow_engine.WorkflowInstanceStarted.v2":
        stage = "WORKFLOW_STARTED";
        description = `Workflow instance '${payload.instanceId}' spawned for version '${payload.workflowVersionId}' (${payload.tasksCount} tasks instantiated)`;
        break;
      case "work_mgmt.TasksGenerated.v2":
        stage = "TASKS_GENERATED";
        description = `Operational task pipeline generated: ${(payload.pipeline || []).join(" -> ")}`;
        break;
      case "work_mgmt.TaskCompleted.v2":
        stage = "TASK_COMPLETED";
        description = `Task '${payload.taskType}' (${payload.taskId}) marked COMPLETED`;
        break;
      case "work_mgmt.TaskUnblocked.v2":
        stage = "TASK_UNBLOCKED";
        description = `Task '${payload.unblockedTaskId}' unblocked and transitioned to OPEN (predecessor '${payload.predecessorTaskId}' resolved)`;
        break;
      case "workflow_engine.WorkflowInstanceCompleted.v2":
        stage = "WORKFLOW_COMPLETED";
        description = `Workflow instance '${payload.instanceId}' all tasks completed and process finalized`;
        break;
    }

    if (stage) {
      steps.push({
        stepIndex: index++,
        stage,
        eventType: row.eventType,
        eventId: row.eventId,
        aggregateType: row.aggregateType,
        aggregateId: row.aggregateId,
        correlationId: row.correlationId,
        causationId: row.causationId,
        actor,
        occurredAt: row.occurredAt.toISOString(),
        description,
        details: payload,
      });
    }
  }

  return steps;
}
