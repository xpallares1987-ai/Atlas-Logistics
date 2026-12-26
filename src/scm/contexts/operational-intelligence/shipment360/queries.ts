/**
 * @file queries.ts
 * @description Read-model enrichment and ABAC-scoped retrieval for Shipment360 projections.
 * @module scm/contexts/operational-intelligence/shipment360/queries
 * @see docs/architecture/README.md
 */

import { eq, desc } from "drizzle-orm";
import { db } from "../../../../db/index.js";
import {
  scmShipment360Views,
  scmMilestonePlans,
  scmTrackingEventsStream,
  scmSlaInstances,
  scmQualityAssessments,
  scmOperationalExceptions,
  scmOperationalIncidents,
} from "../../../../db/schema/scm_foundation.js";
import {
  SecurityActorContext,
  assertAbacScope,
  assertInvariant,
  DEFAULT_OPERATOR_ACTOR,
} from "../../../kernel/primitives.js";
import { MilestoneItem } from "../../tracking-events/tracking-events.context.js";
import {
  getWorkflowStateForShipment,
  getDecisionEvaluationsForShipment,
} from "../../automation/workflow-rules.context.js";
import {
  getDocumentsForShipment,
  getCustomsCasesForShipment,
} from "../../trade-consolidation/trade-consolidation.context.js";
import { getShipmentFinanceReadModel } from "../../finance-billing/finance-billing.context.js";
import { listConsolidationsForShipment } from "../../../../modules/consolidations/consolidation-read.service.js";
import { Shipment360ReadModel } from "./types.js";
import { registerShipment360Projectors } from "./projectors.js";

// ==== 1. SHIPMENT 360 ENRICHMENT ====

/**
 * Hydrates a stored Shipment360 projection with live relational operational details.
 */
export async function enrichShipment360Model(
  model: Shipment360ReadModel,
): Promise<Shipment360ReadModel> {
  const shipmentId = model.shipmentId;

  const [
    milestonePlanRows,
    eventRows,
    slaRows,
    dqRows,
    exceptionRows,
    incidentRows,
    workflowState,
    decisionExplainability,
    consolidations,
    documents,
    customsCases,
    finance,
  ] = await Promise.all([
    db
      .select()
      .from(scmMilestonePlans)
      .where(eq(scmMilestonePlans.shipmentId, shipmentId))
      .limit(1),
    db
      .select()
      .from(scmTrackingEventsStream)
      .where(eq(scmTrackingEventsStream.shipmentId, shipmentId))
      .orderBy(desc(scmTrackingEventsStream.recordedAt))
      .limit(20),
    db
      .select()
      .from(scmSlaInstances)
      .where(eq(scmSlaInstances.shipmentId, shipmentId)),
    db
      .select()
      .from(scmQualityAssessments)
      .where(eq(scmQualityAssessments.shipmentId, shipmentId))
      .limit(1),
    db
      .select()
      .from(scmOperationalExceptions)
      .where(eq(scmOperationalExceptions.shipmentId, shipmentId)),
    db.select().from(scmOperationalIncidents),
    getWorkflowStateForShipment(shipmentId),
    getDecisionEvaluationsForShipment(shipmentId),
    listConsolidationsForShipment(shipmentId),
    getDocumentsForShipment(shipmentId),
    getCustomsCasesForShipment(shipmentId),
    getShipmentFinanceReadModel(shipmentId),
  ]);

  const milestones: MilestoneItem[] =
    milestonePlanRows.length > 0
      ? JSON.parse(milestonePlanRows[0].milestonesJson)
      : model.tracking?.milestones || [];

  model.tracking = {
    milestones,
    recentEvents: eventRows.map((r) => ({
      eventId: r.eventId,
      eventCode: r.eventCode,
      milestoneCode: r.milestoneCode,
      locationLocode: r.locationLocode,
      sourceType: r.sourceType,
      sourceTrustRank: r.sourceTrustRank,
      timestampKind: r.timestampKind,
      eventTimestamp: r.eventTimestamp,
      summary: r.summary,
    })),
  };

  model.controlSummary.sla = slaRows.map((s) => ({
    slaId: s.id,
    slaCode: s.slaCode,
    slaName: s.slaName,
    status: s.status as "ON_TRACK" | "AT_RISK" | "BREACHED" | "MET" | "PAUSED",
    originalDeadlineAt: s.originalDeadlineAt,
    effectiveDeadlineAt: s.effectiveDeadlineAt,
    pausedAt: s.pausedAt,
    pauseReason: s.pauseReason,
    accumulatedPausedMinutes: s.accumulatedPausedMinutes,
    stopClockHistory: JSON.parse(s.stopClockHistoryJson),
  }));

  if (dqRows.length > 0) {
    const dq = dqRows[0];
    model.controlSummary.dataQuality = {
      activeStage: dq.activeStage,
      score: dq.score,
      gateStatus: (dq.gateStatus === "BLOCKED"
        ? "BLOCKED"
        : dq.gateStatus === "WARN"
          ? "WARN"
          : "PASSED") as "PASSED" | "WARN" | "BLOCKED",
      openFindingsCount: dq.blockingFindingsCount + dq.warningFindingsCount,
      findings: JSON.parse(dq.findingsJson),
    };
  }

  const matchingIncidents = incidentRows.filter((inc) => {
    const ids: string[] = JSON.parse(inc.impactedShipmentIdsJson);
    return ids.includes(shipmentId);
  });

  model.actionableItems = {
    exceptions: exceptionRows.map((e) => ({
      exceptionId: e.id,
      dedupKey: e.dedupKey,
      category: e.category,
      severity: e.severity,
      status: e.status,
      title: e.title,
      summary: e.summary,
      milestoneCode: e.milestoneCode,
      locationLocode: e.locationLocode,
      occurrenceCount: e.occurrenceCount,
      incidentId: e.incidentId,
      incidentNumber: e.incidentNumber,
      linkedWorkItemId: e.linkedWorkItemId,
      lastOccurredAt: e.lastOccurredAt,
    })),
    incidents: matchingIncidents.map((inc) => ({
      incidentId: inc.id,
      incidentNumber: inc.incidentNumber,
      title: inc.title,
      category: inc.category,
      severity: inc.severity,
      status: inc.status,
      affectedLocode: inc.affectedLocode,
      affectedVesselOrFlight: inc.affectedVesselOrFlight,
      summary: inc.summary,
    })),
  };

  model.workflowState = workflowState;
  model.decisionExplainability = decisionExplainability;
  if (workflowState?.variablesSnapshot?.assignedTeamId) {
    model.header.ownership.teamId = String(
      workflowState.variablesSnapshot.assignedTeamId,
    );
  }

  model.tradeAndConsolidation = {
    consolidations,
    documents,
    customsCases,
  };

  model.finance = finance;

  return model;
}

// ==== 2. SHIPMENT 360 QUERY ====

/**
 * Retrieves an ABAC-verified Shipment360 read model enriched with cross-context projections.
 */
export async function getShipment360ReadModel(
  shipmentId: string,
  actor: SecurityActorContext = DEFAULT_OPERATOR_ACTOR,
): Promise<Shipment360ReadModel> {
  registerShipment360Projectors();

  const rows = await db
    .select()
    .from(scmShipment360Views)
    .where(eq(scmShipment360Views.shipmentId, shipmentId))
    .limit(1);

  assertInvariant(
    rows.length > 0,
    "operational_intelligence",
    "SHIPMENT_360_PROJECTION_NOT_FOUND",
    `Shipment360ReadModel for '${shipmentId}' not found`,
  );

  const row = rows[0];
  assertAbacScope(actor, row.organizationId, row.branchId);

  const parsed = JSON.parse(row.readModelJson) as Shipment360ReadModel;
  return enrichShipment360Model(parsed);
}
