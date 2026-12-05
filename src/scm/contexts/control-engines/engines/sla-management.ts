/**
 * @file sla-management.ts
 * @description Reactive SLA clock initialization and Stop-Clock pause/resume handler
 * (`control-engines/engines/`).
 * @module @atlas/scm/contexts/control-engines/engines/sla-management
 */

import { v4 as uuidv4 } from "uuid";
import { eq, and } from "drizzle-orm";
import { db } from "../../../../db/index.js";
import { scmSlaInstances } from "../../../../db/schema/scm_foundation.js";
import {
  SecurityActorContext,
  DEFAULT_OPERATOR_ACTOR,
} from "../../../kernel/primitives.js";
import { outboxBus } from "../../../kernel/outbox-bus.js";
import {
  resolveModeFromLegs,
  resolvePreDepartureCutoffMilestone,
} from "../../../kernel/transport-mode.js";

export type DataQualityStage =
  | "BOOKING"
  | "PRE_DEPARTURE_EXPORT"
  | "CUSTOMS_CLEARANCE"
  | "BILLING_READY";

export interface QualityFinding {
  findingCode: string;
  stage: DataQualityStage;
  severity: "INFO" | "WARN" | "BLOCKING";
  fieldPath: string;
  message: string;
  remediationHint: string;
}

export interface StopClockEntry {
  action: "PAUSED" | "RESUMED";
  timestamp: string;
  reason: string;
  pausedDurationMinutes?: number;
  triggeredBy: string;
}

export interface SlaRouteStop {
  cutOffs?: {
    vgmCutOffAt?: string | null;
    gateInCutOffAt?: string | null;
  };
  [key: string]: unknown;
}

export interface SlaRouteLeg {
  mode?: string;
  transportMode?: string;
  plannedDepartureAt?: string | Date | null;
  plannedArrivalAt?: string | Date | null;
  [key: string]: unknown;
}

export async function initializeSlaClocksForShipment(
  payload: {
    shipmentId: string;
    stops: SlaRouteStop[];
    legs: SlaRouteLeg[];
  },
  actor: SecurityActorContext = DEFAULT_OPERATOR_ACTOR,
) {
  const existing = await db
    .select()
    .from(scmSlaInstances)
    .where(eq(scmSlaInstances.shipmentId, payload.shipmentId));

  if (existing.length > 0) return existing;

  const nowIso = new Date().toISOString();
  const firstStop = payload.stops[0];
  const firstLeg = payload.legs[0];
  const lastLeg = payload.legs[payload.legs.length - 1];
  const cutoffMeta = resolvePreDepartureCutoffMilestone(
    resolveModeFromLegs(payload.legs),
  );

  const vgmDeadline: string =
    (cutoffMeta.milestoneCode === "VGM_CUTOFF"
      ? firstStop?.cutOffs?.vgmCutOffAt
      : firstStop?.cutOffs?.gateInCutOffAt) ||
    (firstLeg?.plannedDepartureAt
      ? new Date(
          new Date(firstLeg.plannedDepartureAt).getTime() - 24 * 3600 * 1000,
        ).toISOString()
      : new Date(Date.now() + 24 * 3600 * 1000).toISOString());

  const transitDeadline: string =
    (typeof lastLeg?.plannedArrivalAt === "string"
      ? lastLeg.plannedArrivalAt
      : lastLeg?.plannedArrivalAt instanceof Date
        ? lastLeg.plannedArrivalAt.toISOString()
        : null) || new Date(Date.now() + 14 * 24 * 3600 * 1000).toISOString();

  const customsDeadline: string = new Date(
    new Date(transitDeadline).getTime() + 18 * 3600 * 1000,
  ).toISOString();

  const clocks = [
    {
      id: `sla_${uuidv4()}`,
      shipmentId: payload.shipmentId,
      slaCode: "SLA_PRE_DEPARTURE_CUTOFF",
      slaName: cutoffMeta.slaName,
      status: "ON_TRACK",
      startedAt: nowIso,
      originalDeadlineAt: vgmDeadline,
      effectiveDeadlineAt: vgmDeadline,
      pausedAt: null,
      pauseReason: null,
      accumulatedPausedMinutes: 0,
      stopClockHistoryJson: "[]",
      organizationId: actor.organizationId,
      branchId: actor.branchId,
      updatedAt: new Date(),
    },
    {
      id: `sla_${uuidv4()}`,
      shipmentId: payload.shipmentId,
      slaCode: "SLA_TRANSIT_PUNCTUALITY",
      slaName: "On-Time Arrival (OTA) Compromiso Cliente",
      status: "ON_TRACK",
      startedAt: nowIso,
      originalDeadlineAt: transitDeadline,
      effectiveDeadlineAt: transitDeadline,
      pausedAt: null,
      pauseReason: null,
      accumulatedPausedMinutes: 0,
      stopClockHistoryJson: "[]",
      organizationId: actor.organizationId,
      branchId: actor.branchId,
      updatedAt: new Date(),
    },
    {
      id: `sla_${uuidv4()}`,
      shipmentId: payload.shipmentId,
      slaCode: "SLA_CUSTOMS_RELEASE",
      slaName: "Ventana de Despacho Aduanero (Stop-Clock Eligible)",
      status: "ON_TRACK",
      startedAt: nowIso,
      originalDeadlineAt: customsDeadline,
      effectiveDeadlineAt: customsDeadline,
      pausedAt: null,
      pauseReason: null,
      accumulatedPausedMinutes: 0,
      stopClockHistoryJson: "[]",
      organizationId: actor.organizationId,
      branchId: actor.branchId,
      updatedAt: new Date(),
    },
  ];

  for (const c of clocks) {
    await db.insert(scmSlaInstances).values(c).onConflictDoNothing();
  }

  return clocks;
}

/**
 * Pauses or Resumes an SLA clock (Stop-Clock mechanism).
 * When resumed, extends `effectiveDeadlineAt` by the exact paused duration.
 */
export async function toggleSlaStopClock(
  input: {
    shipmentId: string;
    slaCode: string;
    action: "PAUSE" | "RESUME";
    reason: string;
    simulatedPauseMinutes?: number;
  },
  actor: SecurityActorContext = DEFAULT_OPERATOR_ACTOR,
) {
  const rows = await db
    .select()
    .from(scmSlaInstances)
    .where(
      and(
        eq(scmSlaInstances.shipmentId, input.shipmentId),
        eq(scmSlaInstances.slaCode, input.slaCode),
      ),
    )
    .limit(1);

  if (rows.length === 0) return null;
  const sla = rows[0];
  const history: StopClockEntry[] = JSON.parse(sla.stopClockHistoryJson);
  const nowIso = new Date().toISOString();

  if (input.action === "PAUSE" && sla.status !== "PAUSED") {
    history.unshift({
      action: "PAUSED",
      timestamp: nowIso,
      reason: input.reason,
      triggeredBy: actor.userId,
    });

    await db
      .update(scmSlaInstances)
      .set({
        status: "PAUSED",
        pausedAt: nowIso,
        pauseReason: input.reason,
        stopClockHistoryJson: JSON.stringify(history),
        updatedAt: new Date(),
      })
      .where(eq(scmSlaInstances.id, sla.id));

    await outboxBus.enqueueEvents([
      {
        eventId: `evt_${uuidv4()}`,
        eventType: "sla_mgmt.SLAPaused.v1",
        schemaVersion: 1,
        producerContext: "sla_mgmt",
        aggregateType: "SLAInstance",
        aggregateId: sla.id,
        aggregateVersion: 2,
        correlationId: uuidv4(),
        causationId: uuidv4(),
        actor,
        occurredAt: nowIso,
        payload: {
          slaId: sla.id,
          shipmentId: input.shipmentId,
          slaCode: input.slaCode,
          slaName: sla.slaName,
          status: "PAUSED",
          pauseReason: input.reason,
          pausedAt: nowIso,
        },
      },
    ]);

    return {
      ...sla,
      status: "PAUSED",
      pausedAt: nowIso,
      pauseReason: input.reason,
      stopClockHistory: history,
    };
  }

  if (input.action === "RESUME" && sla.status === "PAUSED") {
    const elapsedMinutes =
      input.simulatedPauseMinutes ??
      Math.max(
        15,
        Math.round(
          (Date.now() - new Date(sla.pausedAt || nowIso).getTime()) / 60000,
        ),
      );

    const newAccumulated = sla.accumulatedPausedMinutes + elapsedMinutes;
    const newEffectiveDeadline = new Date(
      new Date(sla.effectiveDeadlineAt).getTime() + elapsedMinutes * 60000,
    ).toISOString();

    history.unshift({
      action: "RESUMED",
      timestamp: nowIso,
      reason: input.reason,
      pausedDurationMinutes: elapsedMinutes,
      triggeredBy: actor.userId,
    });

    await db
      .update(scmSlaInstances)
      .set({
        status: "ON_TRACK",
        pausedAt: null,
        pauseReason: null,
        accumulatedPausedMinutes: newAccumulated,
        effectiveDeadlineAt: newEffectiveDeadline,
        stopClockHistoryJson: JSON.stringify(history),
        updatedAt: new Date(),
      })
      .where(eq(scmSlaInstances.id, sla.id));

    await outboxBus.enqueueEvents([
      {
        eventId: `evt_${uuidv4()}`,
        eventType: "sla_mgmt.SLAResumed.v1",
        schemaVersion: 1,
        producerContext: "sla_mgmt",
        aggregateType: "SLAInstance",
        aggregateId: sla.id,
        aggregateVersion: 3,
        correlationId: uuidv4(),
        causationId: uuidv4(),
        actor,
        occurredAt: nowIso,
        payload: {
          slaId: sla.id,
          shipmentId: input.shipmentId,
          slaCode: input.slaCode,
          slaName: sla.slaName,
          status: "ON_TRACK",
          addedMinutes: elapsedMinutes,
          accumulatedPausedMinutes: newAccumulated,
          effectiveDeadlineAt: newEffectiveDeadline,
        },
      },
    ]);

    return {
      ...sla,
      status: "ON_TRACK",
      pausedAt: null,
      pauseReason: null,
      accumulatedPausedMinutes: newAccumulated,
      effectiveDeadlineAt: newEffectiveDeadline,
      stopClockHistory: history,
    };
  }

  return sla;
}
