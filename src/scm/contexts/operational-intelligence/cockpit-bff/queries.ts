/**
 * @file queries.ts
 * @description BFF query APIs over the projected read models (Shipment 360 views, cockpit items, summary).
 * Part of operations-cockpit-bff.context.ts, which re-exports this module's public API.
 */

import { eq, and, desc, like, sql } from "drizzle-orm";
import { db } from "../../../../db/index.js";
import {
  scmOperationalShipment360ViewsV2,
  scmOperationalCockpitWorkItemsV2,
} from "../../../../db/schema/scm_operational_bff_sqlite.js";
import { scmOperationalExceptionsV2 } from "../../../../db/schema/scm_operational_intelligence_sqlite.js";
import { scmWorkflowEngineInstancesV2 } from "../../../../db/schema/scm_workflow_engine_sqlite.js";
import type {
  OperationalShipment360View,
  OperationalCockpitWorkItem,
  CockpitSummaryMetrics,
} from "./types.js";
import {
  refreshShipmentProjections,
  registerOperationalBffSubscribers,
} from "./projection-persistence.js";

// ============================================================================
// BFF QUERY APIS (EXPOSING PROJECTED READ MODELS)
// ============================================================================

export async function getShipment360View(
  shipmentId: string,
): Promise<OperationalShipment360View> {
  registerOperationalBffSubscribers();

  let rows = await db
    .select()
    .from(scmOperationalShipment360ViewsV2)
    .where(eq(scmOperationalShipment360ViewsV2.shipmentId, shipmentId))
    .limit(1);

  if (rows.length === 0) {
    rows = await db
      .select()
      .from(scmOperationalShipment360ViewsV2)
      .where(eq(scmOperationalShipment360ViewsV2.shipmentReference, shipmentId))
      .limit(1);
  }

  if (rows.length === 0 && !shipmentId.startsWith("shp_")) {
    rows = await db
      .select()
      .from(scmOperationalShipment360ViewsV2)
      .where(
        eq(scmOperationalShipment360ViewsV2.shipmentId, `shp_${shipmentId}`),
      )
      .limit(1);
  }

  if (rows.length > 0) {
    return JSON.parse(rows[0].viewJson) as OperationalShipment360View;
  }

  // Resilient read-through fallback if not yet projected
  return refreshShipmentProjections(shipmentId);
}

export async function listShipment360Views(params?: {
  lifecycle?: string;
  serviceType?: string;
  healthStatus?: string;
  search?: string;
  limit?: number;
  offset?: number;
}): Promise<{ total: number; items: OperationalShipment360View[] }> {
  registerOperationalBffSubscribers();

  const query = db.select().from(scmOperationalShipment360ViewsV2);
  const conditions = [];

  if (params?.lifecycle) {
    conditions.push(
      eq(scmOperationalShipment360ViewsV2.lifecycle, params.lifecycle),
    );
  }
  if (params?.serviceType) {
    conditions.push(
      eq(scmOperationalShipment360ViewsV2.serviceType, params.serviceType),
    );
  }
  if (params?.healthStatus) {
    conditions.push(
      eq(scmOperationalShipment360ViewsV2.healthStatus, params.healthStatus),
    );
  }
  if (params?.search) {
    conditions.push(
      like(
        scmOperationalShipment360ViewsV2.shipmentReference,
        `%${params.search}%`,
      ),
    );
  }

  const rows =
    conditions.length > 0
      ? await query
          .where(and(...conditions))
          .orderBy(desc(scmOperationalShipment360ViewsV2.updatedAt))
      : await query.orderBy(desc(scmOperationalShipment360ViewsV2.updatedAt));

  const items = rows.map(
    (r) => JSON.parse(r.viewJson) as OperationalShipment360View,
  );
  return {
    total: items.length,
    items,
  };
}

export async function listOperationsCockpitItems(params?: {
  status?: "OPEN" | "BLOCKED" | "COMPLETED" | "IN_REVIEW" | "ALL";
  urgencyBucket?: string;
  priority?: string;
  shipmentId?: string;
  search?: string;
  branchId?: string;
  departmentId?: string;
}): Promise<{ total: number; items: OperationalCockpitWorkItem[] }> {
  registerOperationalBffSubscribers();

  const query = db.select().from(scmOperationalCockpitWorkItemsV2);
  const conditions = [];

  if (params?.status && params.status !== "ALL") {
    conditions.push(eq(scmOperationalCockpitWorkItemsV2.status, params.status));
  } else if (!params?.status) {
    // Default to OPEN & non-completed items
    conditions.push(
      sql`${scmOperationalCockpitWorkItemsV2.status} IN ('OPEN', 'IN_REVIEW')`,
    );
  }

  if (params?.urgencyBucket) {
    conditions.push(
      eq(scmOperationalCockpitWorkItemsV2.urgencyBucket, params.urgencyBucket),
    );
  }
  if (params?.priority) {
    conditions.push(
      eq(scmOperationalCockpitWorkItemsV2.priority, params.priority),
    );
  }
  if (params?.shipmentId) {
    conditions.push(
      eq(scmOperationalCockpitWorkItemsV2.shipmentId, params.shipmentId),
    );
  }
  if (params?.search) {
    conditions.push(
      sql`(${scmOperationalCockpitWorkItemsV2.shipmentReference} LIKE ${`%${params.search}%`} OR ${scmOperationalCockpitWorkItemsV2.taskTypeCode} LIKE ${`%${params.search}%`} OR ${scmOperationalCockpitWorkItemsV2.title} LIKE ${`%${params.search}%`})`,
    );
  }

  const rows =
    conditions.length > 0
      ? await query
          .where(and(...conditions))
          .orderBy(
            desc(scmOperationalCockpitWorkItemsV2.attentionScore),
            desc(scmOperationalCockpitWorkItemsV2.priority),
            scmOperationalCockpitWorkItemsV2.updatedAt,
          )
      : await query.orderBy(
          desc(scmOperationalCockpitWorkItemsV2.attentionScore),
          desc(scmOperationalCockpitWorkItemsV2.priority),
          scmOperationalCockpitWorkItemsV2.updatedAt,
        );

  let items = rows.map(
    (r) => JSON.parse(r.itemJson) as OperationalCockpitWorkItem,
  );

  // Station Filter (supports branchId e.g. "stn_esbcn_01" or stationCode e.g. "BCN-OCEAN")
  if (params?.branchId && params.branchId !== "ALL") {
    const target = params.branchId.toLowerCase().trim();
    items = items.filter((i) => {
      const bId = (i.branchId || "").toLowerCase();
      const sCode = (i.stationCode || "").toLowerCase();
      return bId === target || sCode === target;
    });
  }

  // Department Filter
  if (params?.departmentId && params.departmentId !== "ALL") {
    const targetDept = params.departmentId.toUpperCase().trim();
    items = items.filter((i) => {
      const dept = (i.departmentId || "").toUpperCase();
      return dept === targetDept || dept.includes(targetDept);
    });
  }

  return {
    total: items.length,
    items,
  };
}

export async function getCockpitSummary(query?: {
  branchId?: string;
  departmentId?: string;
}): Promise<CockpitSummaryMetrics> {
  const allRows = await db.select().from(scmOperationalCockpitWorkItemsV2);
  let allItems = allRows.map(
    (r) => JSON.parse(r.itemJson) as OperationalCockpitWorkItem,
  );

  // Station Filter
  if (query?.branchId && query.branchId !== "ALL") {
    const target = query.branchId.toLowerCase().trim();
    allItems = allItems.filter((i) => {
      const bId = (i.branchId || "").toLowerCase();
      const sCode = (i.stationCode || "").toLowerCase();
      return bId === target || sCode === target;
    });
  }

  // Department Filter
  if (query?.departmentId && query.departmentId !== "ALL") {
    const targetDept = query.departmentId.toUpperCase().trim();
    allItems = allItems.filter((i) => {
      const dept = (i.departmentId || "").toUpperCase();
      return dept === targetDept || dept.includes(targetDept);
    });
  }

  const totalTasks = allItems.length;
  const openActionableCount = allItems.filter(
    (i) => (i.status === "OPEN" || i.status === "IN_REVIEW") && !i.isBlocked,
  ).length;
  const blockedCount = allItems.filter(
    (i) => Boolean(i.isBlocked) && i.status !== "COMPLETED",
  ).length;
  const completedCount = allItems.filter(
    (i) => i.status === "COMPLETED",
  ).length;
  const criticalUrgencyCount = allItems.filter(
    (i) => i.urgencyBucket === "IMMEDIATE_ACTION",
  ).length;
  const dueTodayCount = allItems.filter(
    (i) => i.urgencyBucket === "DUE_TODAY",
  ).length;

  const wfInstances = await db.select().from(scmWorkflowEngineInstancesV2);
  const activeWorkflowsCount = wfInstances.filter(
    (w) => w.status === "RUNNING",
  ).length;
  const completedWorkflowsCount = wfInstances.filter(
    (w) => w.status === "COMPLETED",
  ).length;

  const allExceptions = await db.select().from(scmOperationalExceptionsV2);
  const activeExceptionsCount = allExceptions.filter(
    (e) => e.status !== "RESOLVED" && e.status !== "WAIVED",
  ).length;

  return {
    totalTasks,
    openActionableCount,
    blockedCount,
    completedCount,
    criticalUrgencyCount,
    dueTodayCount,
    activeWorkflowsCount,
    completedWorkflowsCount,
    activeExceptionsCount,
  };
}
