/**
 * @file operations-cockpit.projector.ts
 * @description Operations Cockpit CQRS query and in-situ execution projector,
 * re-exporting read models, scoring helpers, and demo seeding from `operations-cockpit/`.
 * @module @atlas/scm/contexts/operational-intelligence/operations-cockpit
 * @see {@link docs/adr/0020-modular-frontend-decomposition-and-naming-standards.md}
 */

import { v4 as uuidv4 } from "uuid";
import { desc, eq } from "drizzle-orm";
import { db } from "../../../db/index.js";
import {
  scmCockpitWorkItems,
  scmOperationalExceptions,
  scmShipment360Views,
} from "../../../db/schema/scm_foundation.js";
import {
  type SecurityActorContext,
  DEFAULT_OPERATOR_ACTOR,
  assertAbacScope,
  assertInvariant,
} from "../../kernel/primitives.js";
import { outboxBus } from "../../kernel/outbox-bus.js";
import {
  type Shipment360ReadModel,
  enrichShipment360Model,
} from "./shipment360.projector.js";
import { ensureScmDemoSeedData } from "./operations-cockpit/demo-seed.js";
import {
  type OperationsCockpitItemReadModel,
  resolveItemStationId,
} from "./operations-cockpit/types.js";

export type {
  AttentionScoreBreakdown,
  OperationsCockpitItemReadModel,
} from "./operations-cockpit/types.js";

export {
  calculateAttentionScore,
  resolveItemStationId,
  UNLOCODE_STATION_MAP,
} from "./operations-cockpit/types.js";

export { ensureScmDemoSeedData } from "./operations-cockpit/demo-seed.js";

// ============================================================================
// 1. OPERATIONS COCKPIT QUERIES & IN-SITU EXECUTION
// ============================================================================

/**
 * Lists Operations Cockpit work items scoped by organization, station, urgency, and search.
 */
export async function listOperationsCockpitItems(
  filters: {
    status?: "OPEN" | "COMPLETED" | "ALL";
    urgencyBucket?: string;
    search?: string;
    branchId?: string;
    departmentId?: string;
  } = {},
  actor: SecurityActorContext = DEFAULT_OPERATOR_ACTOR,
) {
  await ensureScmDemoSeedData();

  const rows = await db
    .select()
    .from(scmCockpitWorkItems)
    .orderBy(desc(scmCockpitWorkItems.attentionScore));

  const allItems: OperationsCockpitItemReadModel[] = rows
    .filter((r) => r.organizationId === actor.organizationId)
    .map((r) => JSON.parse(r.itemModelJson));

  // Determine station-scoped baseline items for counts and filtering
  const scopedItems =
    filters.branchId && filters.branchId !== "ALL"
      ? allItems.filter(
          (i) =>
            resolveItemStationId(i) === filters.branchId ||
            i.branchId === filters.branchId,
        )
      : allItems;

  const statusFilter = filters.status || "OPEN";
  let filtered = scopedItems.filter((item) =>
    statusFilter === "ALL" ? true : item.status === statusFilter,
  );

  if (filters.urgencyBucket && filters.urgencyBucket !== "ALL") {
    if (filters.urgencyBucket === "DATA_QUALITY_BLOCKED") {
      filtered = filtered.filter((i) => i.dataQualityGate === "BLOCKED");
    } else if (filters.urgencyBucket === "APPROVALS") {
      filtered = filtered.filter((i) => i.workItemType === "APPROVAL");
    } else {
      filtered = filtered.filter(
        (i) => i.urgencyBucket === filters.urgencyBucket,
      );
    }
  }

  if (filters.departmentId && filters.departmentId !== "ALL") {
    filtered = filtered.filter((i) => i.teamId === filters.departmentId);
  }

  if (filters.search && filters.search.trim()) {
    const q = filters.search.toLowerCase();
    filtered = filtered.filter(
      (i) =>
        i.title.toLowerCase().includes(q) ||
        i.subject.referenceNumber.toLowerCase().includes(q) ||
        i.subject.customerName.toLowerCase().includes(q) ||
        i.subject.routeSummary.toLowerCase().includes(q),
    );
  }

  const openItems = scopedItems.filter((i) => i.status === "OPEN");
  const completedItems = scopedItems.filter((i) => i.status === "COMPLETED");

  return {
    summary: {
      totalOpen: openItems.length,
      immediateActionCount: openItems.filter(
        (i) => i.urgencyBucket === "IMMEDIATE_ACTION",
      ).length,
      dueTodayCount: openItems.filter((i) => i.urgencyBucket === "DUE_TODAY")
        .length,
      dataQualityBlockedCount: openItems.filter(
        (i) => i.dataQualityGate === "BLOCKED",
      ).length,
      approvalsCount: openItems.filter((i) => i.workItemType === "APPROVAL")
        .length,
      completedTodayCount: completedItems.length,
    },
    items: filtered,
  };
}

/**
 * Executes a Smart Work Queue item in situ, resolving linked exceptions and updating Shipment 360.
 */
export async function executeCockpitWorkItem(
  workItemId: string,
  input: {
    resolutionNotes?: string;
    appliedValue?: string;
  },
  actor: SecurityActorContext = DEFAULT_OPERATOR_ACTOR,
): Promise<{
  completedItem: OperationsCockpitItemReadModel;
  updatedShipment360: Shipment360ReadModel | null;
}> {
  await ensureScmDemoSeedData();

  const rows = await db
    .select()
    .from(scmCockpitWorkItems)
    .where(eq(scmCockpitWorkItems.workItemId, workItemId))
    .limit(1);

  assertInvariant(
    rows.length > 0,
    "work_management",
    "WORK_ITEM_NOT_FOUND",
    `Work item '${workItemId}' not found in Smart Work Queue`,
  );

  const row = rows[0];
  assertAbacScope(actor, row.organizationId, row.branchId);

  const item: OperationsCockpitItemReadModel = JSON.parse(row.itemModelJson);
  const nowIso = new Date().toISOString();

  item.status = "COMPLETED";
  item.dataQualityGate = "PASSED";
  item.shipmentHealth = "ON_TRACK";
  item.slaSnapshot.status = "ON_TRACK";
  item.resolution = {
    resolvedBy: actor.userId,
    resolvedAt: nowIso,
    notes:
      input.resolutionNotes ||
      item.primaryAction.defaultResolutionValue ||
      "Resolved via Smart Work Queue in-situ execution",
    appliedValue: input.appliedValue,
  };
  item.updatedAt = nowIso;

  await db
    .update(scmCockpitWorkItems)
    .set({
      status: "COMPLETED",
      itemModelJson: JSON.stringify(item),
      updatedAt: new Date(),
    })
    .where(eq(scmCockpitWorkItems.workItemId, workItemId));

  // If this workItemId was linked to an operational exception, resolve it automatically
  await db
    .update(scmOperationalExceptions)
    .set({
      status: "RESOLVED",
      resolvedAt: nowIso,
    })
    .where(eq(scmOperationalExceptions.linkedWorkItemId, workItemId));

  // Emit domain event to Outbox and update Shipment360ReadModel if linked to a shipment
  let updatedShipment360: Shipment360ReadModel | null = null;

  if (item.subject.shipmentId) {
    const viewRows = await db
      .select()
      .from(scmShipment360Views)
      .where(eq(scmShipment360Views.shipmentId, item.subject.shipmentId))
      .limit(1);

    if (viewRows.length > 0) {
      const viewRow = viewRows[0];
      const model: Shipment360ReadModel = JSON.parse(viewRow.readModelJson);

      model.controlSummary.health.status = "ON_TRACK";
      model.controlSummary.health.score = Math.min(
        100,
        model.controlSummary.health.score + 15,
      );
      model.controlSummary.dataQuality.gateStatus = "PASSED";
      model.controlSummary.dataQuality.score = 100;
      model.projectionVersion = viewRow.projectionVersion + 1;
      model.lastUpdatedAt = nowIso;
      model.activityTrail.unshift({
        eventId: `evt_${uuidv4().substring(0, 8)}`,
        eventType: `${item.primaryAction.commandName}.Completed.v1`,
        occurredAt: nowIso,
        producerContext: "work_management",
      });

      await db
        .update(scmShipment360Views)
        .set({
          healthStatus: "ON_TRACK",
          projectionVersion: model.projectionVersion,
          readModelJson: JSON.stringify(model),
          updatedAt: new Date(),
        })
        .where(eq(scmShipment360Views.shipmentId, item.subject.shipmentId));

      updatedShipment360 = await enrichShipment360Model(model);
    }
  }

  await outboxBus.enqueueEvents([
    {
      eventId: `evt_${uuidv4()}`,
      eventType: "work_management.TaskCompletedInSitu.v1",
      schemaVersion: 1,
      producerContext: "work_management",
      aggregateType: "Task",
      aggregateId: workItemId,
      aggregateVersion: 2,
      correlationId: uuidv4(),
      causationId: uuidv4(),
      actor,
      occurredAt: nowIso,
      payload: {
        workItemId,
        commandExecuted: item.primaryAction.commandName,
        shipmentId: item.subject.shipmentId,
        referenceNumber: item.subject.referenceNumber,
        resolution: item.resolution,
      },
    },
  ]);
  await outboxBus.relayPendingEvents();

  return { completedItem: item, updatedShipment360 };
}

/**
 * Lists Shipment 360 read models scoped to the caller's organization.
 */
export async function listShipment360ReadModels(
  actor: SecurityActorContext = DEFAULT_OPERATOR_ACTOR,
): Promise<Shipment360ReadModel[]> {
  await ensureScmDemoSeedData();

  const rows = await db
    .select()
    .from(scmShipment360Views)
    .orderBy(desc(scmShipment360Views.updatedAt));

  const models = rows
    .filter((r) => r.organizationId === actor.organizationId)
    .map((r) => JSON.parse(r.readModelJson) as Shipment360ReadModel);

  return Promise.all(models.map((m) => enrichShipment360Model(m)));
}
