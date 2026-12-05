/**
 * @file consolidation.ts
 * @description Many-to-many House/Master consolidation context commands and queries.
 * @module scm/contexts/trade-consolidation/consolidation
 * @see docs/architecture/README.md
 */

import crypto from "crypto";
import { v4 as uuidv4 } from "uuid";
import { eq, desc } from "drizzle-orm";
import { db } from "../../../db/index.js";
import {
  scmConsolidations,
  scmShipments,
} from "../../../db/schema/scm_foundation.js";
import {
  SecurityActorContext,
  DEFAULT_OPERATOR_ACTOR,
  assertInvariant,
} from "../../kernel/primitives.js";
import { outboxBus } from "../../kernel/outbox-bus.js";

// ==== 1. CONSOLIDATION TYPES ====

export interface ConsolidationMember {
  membershipId: string;
  shipmentId: string;
  shipmentReference: string;
  transportLegSequenceNo: number;
  houseDocumentNumber: string;
  allocatedPackages: number;
  allocatedWeightKg: number;
  allocatedVolumeCbm: number;
  stuffingStatus: "PLANNED" | "STUFFED" | "UNSTUFFED";
  joinedAt: string;
}

export interface ConsolidationReadModel {
  consolidationId: string;
  consolidationReference: string;
  consolidationType:
    | "LCL_CONSOLE"
    | "AIR_CONSOLE"
    | "ROAD_GROUPAGE"
    | "BUYERS_CONSOLIDATION";
  mode: string;
  originLocode: string;
  destinationLocode: string;
  carrierName: string;
  vesselOrFlight?: string | null;
  voyageNumber?: string | null;
  masterDocumentNumber: string;
  maxCapacityWeightKg: number;
  maxCapacityVolumeCbm: number;
  allocatedWeightKg: number;
  allocatedVolumeCbm: number;
  weightUtilizationPercent: number;
  volumeUtilizationPercent: number;
  status: string;
  members: ConsolidationMember[];
  equipmentIds: string[];
  updatedAt: string;
}

// ==== 2. ROW MAPPER ====

function mapConsolidationRow(
  row: typeof scmConsolidations.$inferSelect,
): ConsolidationReadModel {
  const members: ConsolidationMember[] = JSON.parse(row.membersJson || "[]");
  const equipmentIds: string[] = JSON.parse(row.equipmentIdsJson || "[]");
  const weightUtilizationPercent =
    row.maxCapacityWeightKg > 0
      ? Math.round((row.allocatedWeightKg / row.maxCapacityWeightKg) * 100)
      : 0;
  const volumeUtilizationPercent =
    row.maxCapacityVolumeCbm > 0
      ? Math.round((row.allocatedVolumeCbm / row.maxCapacityVolumeCbm) * 100)
      : 0;

  return {
    consolidationId: row.id,
    consolidationReference: row.consolidationReference,
    consolidationType:
      row.consolidationType as ConsolidationReadModel["consolidationType"],
    mode: row.mode,
    originLocode: row.originLocode,
    destinationLocode: row.destinationLocode,
    carrierName: row.carrierName,
    vesselOrFlight: row.vesselOrFlight,
    voyageNumber: row.voyageNumber,
    masterDocumentNumber: row.masterDocumentNumber,
    maxCapacityWeightKg: row.maxCapacityWeightKg,
    maxCapacityVolumeCbm: row.maxCapacityVolumeCbm,
    allocatedWeightKg: row.allocatedWeightKg,
    allocatedVolumeCbm: row.allocatedVolumeCbm,
    weightUtilizationPercent,
    volumeUtilizationPercent,
    status: row.status,
    members,
    equipmentIds,
    updatedAt: row.updatedAt.toISOString(),
  };
}

// ==== 3. COMMANDS & QUERIES ====

/**
 * Creates a master consolidation container/console with validated corridor and capacity bounds.
 */
export async function createConsolidation(
  input: {
    consolidationReference?: string;
    consolidationType?:
      | "LCL_CONSOLE"
      | "AIR_CONSOLE"
      | "ROAD_GROUPAGE"
      | "BUYERS_CONSOLIDATION";
    mode: string;
    originLocode: string;
    destinationLocode: string;
    carrierName: string;
    vesselOrFlight?: string;
    voyageNumber?: string;
    masterDocumentNumber: string;
    maxCapacityWeightKg?: number;
    maxCapacityVolumeCbm?: number;
    equipmentIds?: string[];
  },
  actor: SecurityActorContext = DEFAULT_OPERATOR_ACTOR,
): Promise<ConsolidationReadModel> {
  const maxWeight = input.maxCapacityWeightKg ?? 26000;
  const maxVolume = input.maxCapacityVolumeCbm ?? 68;

  assertInvariant(
    maxWeight > 0 && maxVolume > 0,
    "consolidation",
    "CONSOLIDATION_INVALID_CAPACITY",
    "Consolidation maxCapacityWeightKg and maxCapacityVolumeCbm must be > 0",
  );

  assertInvariant(
    Boolean(input.originLocode) &&
      Boolean(input.destinationLocode) &&
      input.originLocode !== input.destinationLocode,
    "consolidation",
    "CONSOLIDATION_INVALID_CORRIDOR",
    "Consolidation requires distinct originLocode and destinationLocode",
  );

  const id = `cns_${uuidv4()}`;
  const randomSuffix = crypto.randomInt(1000, 10000);
  const consolidationReference =
    input.consolidationReference || `CNS-2026-${randomSuffix}`;
  const now = new Date();

  await db.insert(scmConsolidations).values({
    id,
    consolidationReference,
    consolidationType: input.consolidationType || "LCL_CONSOLE",
    mode: input.mode,
    originLocode: input.originLocode,
    destinationLocode: input.destinationLocode,
    carrierName: input.carrierName,
    vesselOrFlight: input.vesselOrFlight || null,
    voyageNumber: input.voyageNumber || null,
    masterDocumentNumber: input.masterDocumentNumber,
    maxCapacityWeightKg: maxWeight,
    maxCapacityVolumeCbm: maxVolume,
    allocatedWeightKg: 0,
    allocatedVolumeCbm: 0,
    status: "OPEN_FOR_STUFFING",
    membersJson: "[]",
    equipmentIdsJson: JSON.stringify(input.equipmentIds || []),
    organizationId: actor.organizationId,
    branchId: actor.branchId,
    version: 1,
    createdAt: now,
    updatedAt: now,
  });

  const row = (
    await db
      .select()
      .from(scmConsolidations)
      .where(eq(scmConsolidations.id, id))
      .limit(1)
  )[0];

  const model = mapConsolidationRow(row);

  await outboxBus.enqueueEvents([
    {
      eventId: `evt_${uuidv4()}`,
      eventType: "consolidation.ConsolidationCreated.v1",
      schemaVersion: 1,
      producerContext: "consolidation",
      aggregateType: "Consolidation",
      aggregateId: id,
      aggregateVersion: 1,
      correlationId: `corr_${uuidv4()}`,
      causationId: `cmd_create_consolidation`,
      actor,
      occurredAt: now.toISOString(),
      payload: model,
    },
  ]);

  await outboxBus.relayPendingEvents();
  return model;
}

/**
 * Adds or updates a house shipment allocation inside an open master consolidation.
 */
export async function addShipmentToConsolidation(
  input: {
    consolidationId: string;
    shipmentId: string;
    transportLegSequenceNo?: number;
    legMode?: string;
    legOriginLocode?: string;
    legDestinationLocode?: string;
    houseDocumentNumber: string;
    allocatedPackages: number;
    allocatedWeightKg: number;
    allocatedVolumeCbm: number;
  },
  actor: SecurityActorContext = DEFAULT_OPERATOR_ACTOR,
): Promise<ConsolidationReadModel> {
  const [cnsRows, shpRows] = await Promise.all([
    db
      .select()
      .from(scmConsolidations)
      .where(eq(scmConsolidations.id, input.consolidationId))
      .limit(1),
    db
      .select()
      .from(scmShipments)
      .where(eq(scmShipments.id, input.shipmentId))
      .limit(1),
  ]);

  assertInvariant(
    cnsRows.length > 0,
    "consolidation",
    "CONSOLIDATION_NOT_FOUND",
    `Consolidation '${input.consolidationId}' not found`,
  );
  assertInvariant(
    shpRows.length > 0,
    "consolidation",
    "SHIPMENT_NOT_FOUND",
    `Shipment '${input.shipmentId}' not found`,
  );

  const cns = cnsRows[0];
  const shp = shpRows[0];

  // Invariant 1: Manifest Lock Guard
  assertInvariant(
    !["LOCKED_MANIFEST", "DEPARTED", "CLOSED"].includes(cns.status),
    "consolidation",
    "CONSOLIDATION_LOCKED_FOR_CHANGES",
    `Consolidation '${cns.consolidationReference}' is in status '${cns.status}' and cannot accept new House shipments`,
  );

  // Invariant 2: Mode & Corridor Match Guard
  const checkMode = input.legMode || shp.serviceMode;
  const checkOrigin = input.legOriginLocode || shp.originLocationId;
  const checkDest = input.legDestinationLocode || shp.destinationLocationId;

  assertInvariant(
    checkMode === cns.mode &&
      checkOrigin === cns.originLocode &&
      checkDest === cns.destinationLocode,
    "consolidation",
    "CONSOLIDATION_CORRIDOR_OR_MODE_MISMATCH",
    `House leg (${checkMode} ${checkOrigin}->${checkDest}) does not match Master Consolidation (${cns.mode} ${cns.originLocode}->${cns.destinationLocode})`,
  );

  // Invariant 3: Capacity Guard
  const nextWeight = cns.allocatedWeightKg + input.allocatedWeightKg;
  const nextVolume = cns.allocatedVolumeCbm + input.allocatedVolumeCbm;

  assertInvariant(
    nextWeight <= cns.maxCapacityWeightKg &&
      nextVolume <= cns.maxCapacityVolumeCbm,
    "consolidation",
    "CONSOLIDATION_CAPACITY_EXCEEDED",
    `Adding ${input.allocatedWeightKg} kg / ${input.allocatedVolumeCbm} m³ exceeds Master capacity (${cns.maxCapacityWeightKg} kg / ${cns.maxCapacityVolumeCbm} m³)`,
  );

  const members: ConsolidationMember[] = JSON.parse(cns.membersJson || "[]");
  const existingIdx = members.findIndex(
    (m) =>
      m.shipmentId === input.shipmentId &&
      m.transportLegSequenceNo === (input.transportLegSequenceNo || 1),
  );

  const newMember: ConsolidationMember = {
    membershipId: `cmem_${uuidv4()}`,
    shipmentId: input.shipmentId,
    shipmentReference: shp.shipmentReference,
    transportLegSequenceNo: input.transportLegSequenceNo || 1,
    houseDocumentNumber: input.houseDocumentNumber,
    allocatedPackages: input.allocatedPackages,
    allocatedWeightKg: input.allocatedWeightKg,
    allocatedVolumeCbm: input.allocatedVolumeCbm,
    stuffingStatus: "STUFFED",
    joinedAt: new Date().toISOString(),
  };

  if (existingIdx >= 0) {
    members[existingIdx] = newMember;
  } else {
    members.push(newMember);
  }

  const totalWeight = members.reduce((acc, m) => acc + m.allocatedWeightKg, 0);
  const totalVolume = members.reduce((acc, m) => acc + m.allocatedVolumeCbm, 0);
  const now = new Date();

  await db
    .update(scmConsolidations)
    .set({
      allocatedWeightKg: totalWeight,
      allocatedVolumeCbm: totalVolume,
      membersJson: JSON.stringify(members),
      version: cns.version + 1,
      updatedAt: now,
    })
    .where(eq(scmConsolidations.id, cns.id));

  const updatedRow = (
    await db
      .select()
      .from(scmConsolidations)
      .where(eq(scmConsolidations.id, cns.id))
      .limit(1)
  )[0];
  const model = mapConsolidationRow(updatedRow);

  await outboxBus.enqueueEvents([
    {
      eventId: `evt_${uuidv4()}`,
      eventType: "consolidation.ShipmentAddedToConsolidation.v1",
      schemaVersion: 1,
      producerContext: "consolidation",
      aggregateType: "Consolidation",
      aggregateId: cns.id,
      aggregateVersion: cns.version + 1,
      correlationId: `corr_${uuidv4()}`,
      causationId: `cmd_add_shipment_to_consolidation`,
      actor,
      occurredAt: now.toISOString(),
      payload: {
        consolidationId: cns.id,
        consolidationReference: cns.consolidationReference,
        masterDocumentNumber: cns.masterDocumentNumber,
        consolidationType: cns.consolidationType,
        shipmentId: input.shipmentId,
        shipmentReference: shp.shipmentReference,
        transportLegSequenceNo: newMember.transportLegSequenceNo,
        houseDocumentNumber: input.houseDocumentNumber,
        allocatedWeightKg: input.allocatedWeightKg,
        allocatedVolumeCbm: input.allocatedVolumeCbm,
      },
    },
  ]);

  await outboxBus.relayPendingEvents();
  return model;
}

/**
 * Transitions a consolidation manifest to LOCKED_MANIFEST or CLOSED.
 */
export async function lockOrCloseConsolidation(
  input: {
    consolidationId: string;
    targetStatus: "LOCKED_MANIFEST" | "CLOSED";
  },
  actor: SecurityActorContext = DEFAULT_OPERATOR_ACTOR,
): Promise<ConsolidationReadModel> {
  const rows = await db
    .select()
    .from(scmConsolidations)
    .where(eq(scmConsolidations.id, input.consolidationId))
    .limit(1);

  assertInvariant(
    rows.length > 0,
    "consolidation",
    "CONSOLIDATION_NOT_FOUND",
    `Consolidation '${input.consolidationId}' not found`,
  );

  const cns = rows[0];
  const now = new Date();

  await db
    .update(scmConsolidations)
    .set({
      status: input.targetStatus,
      version: cns.version + 1,
      updatedAt: now,
    })
    .where(eq(scmConsolidations.id, cns.id));

  const updated = (
    await db
      .select()
      .from(scmConsolidations)
      .where(eq(scmConsolidations.id, cns.id))
      .limit(1)
  )[0];
  const model = mapConsolidationRow(updated);

  await outboxBus.enqueueEvents([
    {
      eventId: `evt_${uuidv4()}`,
      eventType: "consolidation.ConsolidationClosed.v1",
      schemaVersion: 1,
      producerContext: "consolidation",
      aggregateType: "Consolidation",
      aggregateId: cns.id,
      aggregateVersion: cns.version + 1,
      correlationId: `corr_${uuidv4()}`,
      causationId: `cmd_lock_consolidation`,
      actor,
      occurredAt: now.toISOString(),
      payload: model,
    },
  ]);

  await outboxBus.relayPendingEvents();
  return model;
}

/**
 * Lists all consolidations that include the specified shipment.
 */
export async function getConsolidationsForShipment(
  shipmentId: string,
): Promise<ConsolidationReadModel[]> {
  const allRows = await db
    .select()
    .from(scmConsolidations)
    .orderBy(desc(scmConsolidations.updatedAt));

  return allRows
    .map(mapConsolidationRow)
    .filter((c) => c.members.some((m) => m.shipmentId === shipmentId));
}

/**
 * Lists all consolidations ordered by most recently updated.
 */
export async function listConsolidations(): Promise<ConsolidationReadModel[]> {
  const rows = await db
    .select()
    .from(scmConsolidations)
    .orderBy(desc(scmConsolidations.updatedAt));
  return rows.map(mapConsolidationRow);
}
