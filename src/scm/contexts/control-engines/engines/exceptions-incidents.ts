/**
 * @file exceptions-incidents.ts
 * @description Deduplicated exception raising, Smart Work Queue synchronization, and N:1 macro
 * incident promotion (`control-engines/engines/`).
 * @module @atlas/scm/contexts/control-engines/engines/exceptions-incidents
 */

import { randomInt } from "node:crypto";
import { v4 as uuidv4 } from "uuid";
import { eq } from "drizzle-orm";
import { db } from "../../../../db/index.js";
import {
  scmOperationalExceptions,
  scmOperationalIncidents,
  scmCockpitWorkItems,
} from "../../../../db/schema/scm_foundation.js";
import {
  SecurityActorContext,
  DEFAULT_OPERATOR_ACTOR,
  assertInvariant,
} from "../../../kernel/primitives.js";
import { outboxBus } from "../../../kernel/outbox-bus.js";

function calculateAttentionScore(params: {
  slaScore: number;
  healthScore: number;
  severityScore: number;
  commercialTierScore: number;
  workflowGateScore: number;
}) {
  const total = Math.round(
    0.35 * params.slaScore +
      0.25 * params.healthScore +
      0.2 * params.severityScore +
      0.1 * params.commercialTierScore +
      0.1 * params.workflowGateScore,
  );
  return {
    ...params,
    totalAttentionScore: Math.min(100, Math.max(0, total)),
  };
}

/**
 * Deduplicates exceptions by (shipmentId + category + milestoneCode) and synchronizes
 * corresponding Smart Work Queue items (`scmCockpitWorkItems`).
 */
export async function raiseOrDeduplicateException(
  input: {
    shipmentId: string;
    referenceNumber: string;
    customerName: string;
    routeSummary: string;
    transportMode: "SEA" | "AIR" | "ROAD" | "RAIL" | "MULTIMODAL";
    category:
      | "ETA_DELAY"
      | "CUTOFF_AT_RISK"
      | "CUSTOMS_HOLD"
      | "TEMPERATURE_EXCURSION"
      | "DATA_QUALITY_BLOCK";
    severity: "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";
    title: string;
    summary: string;
    milestoneCode: string;
    locationLocode: string;
    actionCommandName: string;
    actionLabel: string;
    defaultResolutionValue: string;
  },
  actor: SecurityActorContext = DEFAULT_OPERATOR_ACTOR,
) {
  const dedupKey = `${input.shipmentId}:${input.category}:${input.milestoneCode}`;
  const nowIso = new Date().toISOString();

  const existingRows = await db
    .select()
    .from(scmOperationalExceptions)
    .where(eq(scmOperationalExceptions.dedupKey, dedupKey))
    .limit(1);

  const severityRank: Record<string, number> = {
    LOW: 1,
    MEDIUM: 2,
    HIGH: 3,
    CRITICAL: 4,
  };

  if (existingRows.length > 0 && existingRows[0].status !== "RESOLVED") {
    const prev = existingRows[0];
    const newCount = prev.occurrenceCount + 1;
    const upgradedSeverity =
      severityRank[input.severity] > severityRank[prev.severity]
        ? input.severity
        : prev.severity;

    const evidence: Array<Record<string, unknown>> = JSON.parse(
      prev.evidenceLogJson,
    );
    evidence.unshift({
      occurredAt: nowIso,
      summary: input.summary,
      severity: input.severity,
    });

    await db
      .update(scmOperationalExceptions)
      .set({
        severity: upgradedSeverity,
        summary: input.summary,
        occurrenceCount: newCount,
        evidenceLogJson: JSON.stringify(evidence),
        lastOccurredAt: nowIso,
      })
      .where(eq(scmOperationalExceptions.id, prev.id));

    await outboxBus.enqueueEvents([
      {
        eventId: `evt_${uuidv4()}`,
        eventType: "exception_mgmt.ExceptionEscalated.v1",
        schemaVersion: 1,
        producerContext: "exception_mgmt",
        aggregateType: "Exception",
        aggregateId: prev.id,
        aggregateVersion: newCount,
        correlationId: uuidv4(),
        causationId: uuidv4(),
        actor,
        occurredAt: nowIso,
        payload: {
          exceptionId: prev.id,
          dedupKey,
          shipmentId: input.shipmentId,
          category: input.category,
          severity: upgradedSeverity,
          occurrenceCount: newCount,
          summary: input.summary,
          milestoneCode: input.milestoneCode,
          locationLocode: input.locationLocode,
        },
      },
    ]);

    return {
      exceptionId: prev.id,
      deduplicated: true,
      occurrenceCount: newCount,
      severity: upgradedSeverity,
      linkedWorkItemId: prev.linkedWorkItemId,
    };
  }

  const exceptionId = `exc_${uuidv4().substring(0, 12)}`;
  const workItemId = `wrk_exc_${uuidv4().substring(0, 10)}`;

  const evidence = [
    {
      occurredAt: nowIso,
      summary: input.summary,
      severity: input.severity,
    },
  ];

  await db.insert(scmOperationalExceptions).values({
    id: exceptionId,
    dedupKey,
    shipmentId: input.shipmentId,
    referenceNumber: input.referenceNumber,
    category: input.category,
    severity: input.severity,
    status: "OPEN",
    title: input.title,
    summary: input.summary,
    milestoneCode: input.milestoneCode,
    locationLocode: input.locationLocode,
    occurrenceCount: 1,
    linkedWorkItemId: workItemId,
    evidenceLogJson: JSON.stringify(evidence),
    organizationId: actor.organizationId,
    branchId: actor.branchId,
    firstDetectedAt: nowIso,
    lastOccurredAt: nowIso,
  });

  const scoreBreakdown = calculateAttentionScore({
    slaScore: input.severity === "CRITICAL" ? 96 : 84,
    healthScore: input.severity === "CRITICAL" ? 92 : 80,
    severityScore: input.severity === "CRITICAL" ? 98 : 85,
    commercialTierScore: 95,
    workflowGateScore: 90,
  });

  const cockpitItem = {
    workItemId,
    workItemType: "ACTIVE_EXCEPTION" as const,
    title: input.title,
    description: input.summary,
    attentionScore: scoreBreakdown.totalAttentionScore,
    scoreBreakdown,
    urgencyBucket:
      input.severity === "CRITICAL"
        ? ("IMMEDIATE_ACTION" as const)
        : ("DUE_TODAY" as const),
    status: "OPEN" as const,
    organizationId: actor.organizationId,
    branchId: actor.branchId,
    teamId: "team_control_tower",
    assigneeUserId: actor.userId,
    assigneeName: "Coordinator Desk (Tú)",
    subject: {
      entityType: "SHIPMENT" as const,
      entityId: input.shipmentId,
      referenceNumber: input.referenceNumber,
      shipmentId: input.shipmentId,
      customerName: input.customerName,
      customerTier: "STRATEGIC_VIP" as const,
      routeSummary: input.routeSummary,
      transportMode: input.transportMode,
    },
    shipmentHealth:
      input.severity === "CRITICAL"
        ? ("CRITICAL" as const)
        : ("AT_RISK" as const),
    slaSnapshot: {
      slaInstanceId: `sla_${input.milestoneCode.toLowerCase()}`,
      slaName: `Mitigación ${input.category} (${input.locationLocode})`,
      status: "AT_RISK" as const,
      deadlineAt: new Date(Date.now() + 120 * 60 * 1000).toISOString(),
      remainingMinutes: 120,
    },
    dataQualityGate:
      input.category === "DATA_QUALITY_BLOCK"
        ? ("BLOCKED" as const)
        : ("PASSED" as const),
    primaryAction: {
      commandName: input.actionCommandName,
      actionLabel: input.actionLabel,
      inputPlaceholder: "Plan de mitigación / evidencia de resolución...",
      defaultResolutionValue: input.defaultResolutionValue,
    },
    updatedAt: nowIso,
  };

  await db
    .insert(scmCockpitWorkItems)
    .values({
      workItemId,
      workItemType: cockpitItem.workItemType,
      title: cockpitItem.title,
      description: cockpitItem.description,
      attentionScore: cockpitItem.attentionScore,
      urgencyBucket: cockpitItem.urgencyBucket,
      status: "OPEN",
      organizationId: actor.organizationId,
      branchId: actor.branchId,
      teamId: cockpitItem.teamId,
      assigneeUserId: actor.userId,
      shipmentId: input.shipmentId,
      referenceNumber: input.referenceNumber,
      itemModelJson: JSON.stringify(cockpitItem),
      updatedAt: new Date(),
    })
    .onConflictDoNothing();

  await outboxBus.enqueueEvents([
    {
      eventId: `evt_${uuidv4()}`,
      eventType: "exception_mgmt.ExceptionDetected.v1",
      schemaVersion: 1,
      producerContext: "exception_mgmt",
      aggregateType: "Exception",
      aggregateId: exceptionId,
      aggregateVersion: 1,
      correlationId: uuidv4(),
      causationId: uuidv4(),
      actor,
      occurredAt: nowIso,
      payload: {
        exceptionId,
        dedupKey,
        shipmentId: input.shipmentId,
        referenceNumber: input.referenceNumber,
        category: input.category,
        severity: input.severity,
        title: input.title,
        summary: input.summary,
        milestoneCode: input.milestoneCode,
        locationLocode: input.locationLocode,
        occurrenceCount: 1,
        linkedWorkItemId: workItemId,
      },
    },
  ]);

  return {
    exceptionId,
    deduplicated: false,
    occurrenceCount: 1,
    severity: input.severity,
    linkedWorkItemId: workItemId,
  };
}

/**
 * Links N exceptions across shipments into a macro Incident (N:1).
 */
export async function promoteExceptionsToMacroIncident(
  input: {
    incidentNumber?: string;
    title: string;
    category:
      | "PORT_CONGESTION"
      | "VESSEL_SCHEDULE_DISRUPTION"
      | "CUSTOMS_SYSTEM_OUTAGE"
      | "WEATHER_DISRUPTION";
    severity: "HIGH" | "CRITICAL";
    affectedLocode: string;
    affectedVesselOrFlight?: string;
    exceptionIds: string[];
    summary: string;
  },
  actor: SecurityActorContext = DEFAULT_OPERATOR_ACTOR,
) {
  assertInvariant(
    input.exceptionIds && input.exceptionIds.length > 0,
    "exception_mgmt",
    "INCIDENT_REQUIRES_EXCEPTIONS",
    "At least one Exception ID is required to create or link a macro Incident",
  );

  const incidentId = `inc_${uuidv4().substring(0, 10)}`;
  const incidentNumber =
    input.incidentNumber || `INC-2026-${randomInt(1000, 10000)}`;
  const nowIso = new Date().toISOString();

  const impactedShipmentIds = new Set<string>();

  for (const excId of input.exceptionIds) {
    const rows = await db
      .select()
      .from(scmOperationalExceptions)
      .where(eq(scmOperationalExceptions.id, excId))
      .limit(1);

    if (rows.length > 0) {
      impactedShipmentIds.add(rows[0].shipmentId);
      await db
        .update(scmOperationalExceptions)
        .set({
          incidentId,
          incidentNumber,
        })
        .where(eq(scmOperationalExceptions.id, excId));
    }
  }

  const shipmentIdsArray = Array.from(impactedShipmentIds);

  await db.insert(scmOperationalIncidents).values({
    id: incidentId,
    incidentNumber,
    title: input.title,
    category: input.category,
    severity: input.severity,
    status: "ACTIVE",
    affectedLocode: input.affectedLocode,
    affectedVesselOrFlight: input.affectedVesselOrFlight || null,
    impactedShipmentIdsJson: JSON.stringify(shipmentIdsArray),
    summary: input.summary,
    organizationId: actor.organizationId,
    createdAt: new Date(),
    updatedAt: new Date(),
  });

  await outboxBus.enqueueEvents([
    {
      eventId: `evt_${uuidv4()}`,
      eventType: "exception_mgmt.IncidentCreated.v1",
      schemaVersion: 1,
      producerContext: "exception_mgmt",
      aggregateType: "Incident",
      aggregateId: incidentId,
      aggregateVersion: 1,
      correlationId: uuidv4(),
      causationId: uuidv4(),
      actor,
      occurredAt: nowIso,
      payload: {
        incidentId,
        incidentNumber,
        title: input.title,
        category: input.category,
        severity: input.severity,
        affectedLocode: input.affectedLocode,
        affectedVesselOrFlight: input.affectedVesselOrFlight,
        exceptionIds: input.exceptionIds,
        impactedShipmentIds: shipmentIdsArray,
        summary: input.summary,
      },
    },
  ]);

  await outboxBus.relayPendingEvents();

  return {
    incidentId,
    incidentNumber,
    title: input.title,
    category: input.category,
    severity: input.severity,
    affectedLocode: input.affectedLocode,
    impactedShipmentIds: shipmentIdsArray,
    linkedExceptionIds: input.exceptionIds,
  };
}
