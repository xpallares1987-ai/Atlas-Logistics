/**
 * @file commands-and-subscribers.ts
 * @description Transactional shipment/route application commands and reactive outbox
 * subscribers (`operational-core/core/`).
 * @module @atlas/scm/contexts/operational-core/core/commands-and-subscribers
 */

import { v4 as uuidv4 } from "uuid";
import { and, eq } from "drizzle-orm";
import { db } from "../../../../db/index.js";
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
import {
  SecurityActorContext,
  DEFAULT_OPERATOR_ACTOR,
  assertInvariant,
  DomainInvariantError,
} from "../../../kernel/primitives.js";
import { outboxBus } from "../../../kernel/outbox-bus.js";
import {
  seedStandardWorkflowDefinitions,
  instantiateWorkflow,
} from "../../workflow-engine/workflow-engine.context.js";
import {
  resolveModeFromLegs,
  resolvePreDepartureCutoffMilestone,
  resolveStandardWorkflowDefinitionKey,
} from "../../../kernel/transport-mode.js";
import type {
  OperationalRoutePlanRecord,
  OperationalShipmentRecord,
} from "./types.js";
import { getOperationalShipmentById } from "./projections-and-audit.js";

async function resolveShipmentModeCode(
  shipmentId: string,
  payload?: { serviceType?: string; legs?: Array<{ mode?: string }> },
): Promise<string | undefined> {
  const rows = await db
    .select({ serviceType: scmLogicalShipments.serviceType })
    .from(scmLogicalShipments)
    .where(eq(scmLogicalShipments.shipmentId, shipmentId))
    .limit(1);
  if (rows[0]?.serviceType) return rows[0].serviceType;
  return (
    payload?.serviceType || resolveModeFromLegs(payload?.legs) || undefined
  );
}

export async function createOperationalShipment(
  input: {
    shipmentId?: string;
    shipmentReference: string;
    serviceType: string;
    customerPartyId: string;
    bookingReference?: string;
    teamId?: string;
    userId?: string;
    idempotencyKey?: string;
  },
  actor: SecurityActorContext = DEFAULT_OPERATOR_ACTOR,
): Promise<OperationalShipmentRecord> {
  const existing = await db
    .select()
    .from(scmLogicalShipments)
    .where(eq(scmLogicalShipments.shipmentReference, input.shipmentReference))
    .limit(1);

  if (existing.length > 0) {
    return getOperationalShipmentById(existing[0].shipmentId);
  }

  const shipmentId = input.shipmentId || `shp_${uuidv4()}`;
  const now = new Date();
  const correlationId = `corr_${uuidv4()}`;
  const causationId = input.idempotencyKey || `cmd_create_shipment`;

  await db.transaction(async (tx) => {
    await tx.insert(scmLogicalShipments).values({
      shipmentId,
      shipmentReference: input.shipmentReference,
      serviceType: input.serviceType,
      owningOrganizationId: actor.organizationId,
      lifecycle: "CREATED",
      closureStatus: "OPEN",
      createdAt: now,
      updatedAt: now,
      version: 1,
    });

    const referenceId = `sref_${uuidv4()}`;
    await tx.insert(scmShipmentReferences).values({
      referenceId,
      shipmentId,
      type: "BOOKING_REFERENCE",
      value: input.bookingReference || `BK-${input.shipmentReference}`,
      source: "INITIAL_DISPATCH",
      isPrimary: true,
    });

    const shipmentPartyRoleId = `spr_${uuidv4()}`;
    await tx.insert(scmShipmentPartyRoles).values({
      shipmentPartyRoleId,
      shipmentId,
      partyId: input.customerPartyId || "pty_default_customer",
      role: "CUSTOMER",
    });

    const assignmentId = `sasg_${uuidv4()}`;
    await tx.insert(scmShipmentAssignments).values({
      assignmentId,
      shipmentId,
      assignmentType: "OPERATIONS_OWNER",
      organizationId: actor.organizationId,
      teamId: input.teamId || "TEAM-DEFAULT-OPS",
      userId: input.userId || actor.userId,
      activeFrom: now.toISOString(),
    });

    await outboxBus.enqueueEvents(
      [
        {
          eventId: `evt_${uuidv4()}`,
          eventType: "shipment_execution.ShipmentCreated.v2",
          schemaVersion: 2,
          producerContext: "shipment_exec",
          aggregateType: "Shipment",
          aggregateId: shipmentId,
          aggregateVersion: 1,
          correlationId,
          causationId,
          actor,
          occurredAt: now.toISOString(),
          payload: {
            shipmentId,
            shipmentReference: input.shipmentReference,
            serviceType: input.serviceType,
            customerPartyId: input.customerPartyId,
          },
        },
      ],
      tx,
    );
  });

  await outboxBus.relayPendingEvents();

  return getOperationalShipmentById(shipmentId);
}

export async function updateOperationalShipment(
  input: {
    shipmentId: string;
    expectedVersion: number;
    lifecycle?: string;
    serviceType?: string;
  },
  actor: SecurityActorContext = DEFAULT_OPERATOR_ACTOR,
): Promise<OperationalShipmentRecord> {
  const existing = await db
    .select()
    .from(scmLogicalShipments)
    .where(eq(scmLogicalShipments.shipmentId, input.shipmentId))
    .limit(1);

  assertInvariant(
    existing.length > 0,
    "shipment_exec",
    "SHIPMENT_NOT_FOUND",
    `Shipment '${input.shipmentId}' not found`,
  );

  const current = existing[0];

  if (current.version !== input.expectedVersion) {
    throw new DomainInvariantError(
      "shipment_exec",
      "CONCURRENCY_CONFLICT",
      `Optimistic locking conflict on Shipment '${input.shipmentId}': expected version ${input.expectedVersion}, but current database version is ${current.version}.`,
    );
  }

  const now = new Date();
  const nextVersion = current.version + 1;

  await db
    .update(scmLogicalShipments)
    .set({
      lifecycle: input.lifecycle || current.lifecycle,
      serviceType: input.serviceType || current.serviceType,
      version: nextVersion,
      updatedAt: now,
    })
    .where(
      and(
        eq(scmLogicalShipments.shipmentId, input.shipmentId),
        eq(scmLogicalShipments.version, input.expectedVersion),
      ),
    );

  await outboxBus.enqueueEvents([
    {
      eventId: `evt_${uuidv4()}`,
      eventType: "shipment_execution.ShipmentUpdated.v2",
      schemaVersion: 2,
      producerContext: "shipment_exec",
      aggregateType: "Shipment",
      aggregateId: input.shipmentId,
      aggregateVersion: nextVersion,
      correlationId: `corr_${uuidv4()}`,
      causationId: `cmd_update_shipment`,
      actor,
      occurredAt: now.toISOString(),
      payload: {
        shipmentId: input.shipmentId,
        version: nextVersion,
      },
    },
  ]);

  await outboxBus.relayPendingEvents();

  return getOperationalShipmentById(input.shipmentId);
}

export async function createInitialRoutePlan(
  input: {
    shipmentId: string;
    stops: Array<{
      sequence: number;
      locationId: string;
      stopType: string;
      plannedArrival?: string;
      plannedDeparture?: string;
    }>;
    legs: Array<{
      sequence: number;
      originLocationId: string;
      destinationLocationId: string;
      transportMode: string;
      plannedDeparture: string;
      plannedArrival: string;
    }>;
    idempotencyKey?: string;
  },
  actor: SecurityActorContext = DEFAULT_OPERATOR_ACTOR,
): Promise<OperationalRoutePlanRecord> {
  const existing = await db
    .select()
    .from(scmLogicalRoutePlans)
    .where(eq(scmLogicalRoutePlans.shipmentId, input.shipmentId))
    .limit(1);

  if (existing.length > 0) {
    const plan = existing[0];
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
      return {
        routePlanId: plan.routePlanId,
        shipmentId: input.shipmentId,
        versionNumber: ver.versionNumber,
        status: ver.status,
        changeReason: ver.changeReason,
        stops,
        legs,
      };
    }
  }

  const routePlanId = `rpl_${uuidv4()}`;
  const routeVersionId = `rver_${uuidv4()}`;
  const now = new Date();
  const correlationId = `corr_${uuidv4()}`;
  const causationId = input.idempotencyKey || `cmd_plan_route`;

  await db.transaction(async (tx) => {
    await tx.insert(scmLogicalRoutePlans).values({
      routePlanId,
      shipmentId: input.shipmentId,
      currentVersionId: routeVersionId,
      status: "ACTIVE",
      createdAt: now,
      version: 1,
    });

    await tx.insert(scmLogicalRouteVersions).values({
      routeVersionId,
      routePlanId,
      versionNumber: 1,
      status: "PUBLISHED",
      changeReason: "Initial published corridor plan",
      createdBy: actor.userId,
      createdAt: now,
      publishedAt: now.toISOString(),
    });

    for (const stop of input.stops) {
      await tx.insert(scmLogicalRouteStops).values({
        stopId: `stp_${uuidv4()}`,
        routeVersionId,
        sequence: stop.sequence,
        locationId: stop.locationId,
        stopType: stop.stopType,
        plannedArrival: stop.plannedArrival || null,
        plannedDeparture: stop.plannedDeparture || null,
      });
    }

    for (const leg of input.legs) {
      await tx.insert(scmLogicalTransportLegs).values({
        legId: `leg_${uuidv4()}`,
        routeVersionId,
        sequence: leg.sequence,
        originLocationId: leg.originLocationId,
        destinationLocationId: leg.destinationLocationId,
        transportMode: leg.transportMode,
        plannedDeparture: leg.plannedDeparture,
        plannedArrival: leg.plannedArrival,
      });
    }

    await tx
      .update(scmLogicalShipments)
      .set({ lifecycle: "PLANNED", updatedAt: now })
      .where(eq(scmLogicalShipments.shipmentId, input.shipmentId));

    await outboxBus.enqueueEvents(
      [
        {
          eventId: `evt_${uuidv4()}`,
          eventType: "transport_planning.RoutePlanned.v2",
          schemaVersion: 2,
          producerContext: "transport_plan",
          aggregateType: "RoutePlan",
          aggregateId: routePlanId,
          aggregateVersion: 1,
          correlationId,
          causationId,
          actor,
          occurredAt: now.toISOString(),
          payload: {
            routePlanId,
            shipmentId: input.shipmentId,
            versionNumber: 1,
            stops: input.stops,
            legs: input.legs,
          },
        },
      ],
      tx,
    );
  });

  await outboxBus.relayPendingEvents();

  return {
    routePlanId,
    shipmentId: input.shipmentId,
    versionNumber: 1,
    status: "PUBLISHED",
    changeReason: "Initial published corridor plan",
    stops: input.stops.map((s, idx) => ({ ...s, stopId: `stp_${idx + 1}` })),
    legs: input.legs.map((l, idx) => ({ ...l, legId: `leg_${idx + 1}` })),
  };
}

let operationalSubscribersRegistered = false;

export function registerOperationalSubscribers(): void {
  if (operationalSubscribersRegistered) return;

  outboxBus.subscribe<{
    shipmentId: string;
    serviceType?: string;
    stops?: Array<{ locationId?: string }>;
    legs?: Array<{ mode?: string }>;
  }>(
    "transport_planning.RoutePlanned.v2",
    "tracking.MilestonePlanGenerator.OnRoutePlanned",
    async (event) => {
      const p = event.payload;
      const milestonePlanId = `mpl_${uuidv4()}`;
      const now = new Date();

      await db.insert(scmLogicalMilestonePlans).values({
        milestonePlanId,
        subjectType: "SHIPMENT",
        subjectId: p.shipmentId,
        planType: "END_TO_END_SHIPMENT",
        status: "ACTIVE",
        createdAt: now,
        updatedAt: now,
        version: 1,
      });

      const modeCode = await resolveShipmentModeCode(p.shipmentId, p);
      const cutoff = resolvePreDepartureCutoffMilestone(modeCode);
      const milestoneTypes = [
        "GATE_IN",
        cutoff.milestoneCode,
        "POL_DEPARTURE",
        "ETA_POD",
        "POD_DELIVERY",
      ];

      for (let i = 0; i < milestoneTypes.length; i++) {
        await db.insert(scmLogicalMilestones).values({
          milestoneId: `ms_${uuidv4()}`,
          milestonePlanId,
          milestoneType: milestoneTypes[i],
          sequence: i + 1,
          locationId: p.stops?.[0]?.locationId || "ESBCN",
          status: "PLANNED",
        });
      }

      await outboxBus.enqueueEvents([
        {
          eventId: `evt_${uuidv4()}`,
          eventType: "tracking.MilestonePlanCreated.v2",
          schemaVersion: 2,
          producerContext: "tracking",
          aggregateType: "MilestonePlan",
          aggregateId: milestonePlanId,
          aggregateVersion: 1,
          correlationId: event.correlationId,
          causationId: event.eventId,
          actor: event.actor,
          occurredAt: now.toISOString(),
          payload: {
            milestonePlanId,
            shipmentId: p.shipmentId,
            milestoneCount: milestoneTypes.length,
          },
        },
      ]);
    },
  );

  outboxBus.subscribe<{
    shipmentId: string;
    serviceType?: string;
    legs?: Array<{ mode?: string }>;
  }>(
    "tracking.MilestonePlanCreated.v2",
    "work_mgmt.InitialTasksGenerator.OnMilestonePlanCreated",
    async (event) => {
      const p = event.payload;

      await seedStandardWorkflowDefinitions();

      const definitionKey = resolveStandardWorkflowDefinitionKey(
        await resolveShipmentModeCode(p.shipmentId, p),
      );
      const wfInstance = await instantiateWorkflow(
        {
          definitionKey,
          subjectType: "SHIPMENT",
          subjectId: p.shipmentId,
        },
        event.actor,
      );

      await outboxBus.enqueueEvents([
        {
          eventId: `evt_${uuidv4()}`,
          eventType: "work_mgmt.TasksGenerated.v2",
          schemaVersion: 2,
          producerContext: "work_mgmt",
          aggregateType: "TaskDAG",
          aggregateId: p.shipmentId,
          aggregateVersion: 1,
          correlationId: event.correlationId,
          causationId: event.eventId,
          actor: event.actor,
          occurredAt: new Date().toISOString(),
          payload: {
            shipmentId: p.shipmentId,
            workflowInstanceId: wfInstance.instanceId,
            taskIds: wfInstance.tasks.map((t) => t.taskId),
            pipeline: wfInstance.tasks.map((t) => t.taskTypeCode),
          },
        },
      ]);
    },
  );

  operationalSubscribersRegistered = true;
}

registerOperationalSubscribers();
