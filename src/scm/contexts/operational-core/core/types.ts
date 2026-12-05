/**
 * @file types.ts
 * @description Core domain interfaces and read-model contracts for Operational Core
 * shipments, route plans, tasks, and outbox audit trails (`operational-core/core/`).
 * @module @atlas/scm/contexts/operational-core/core/types
 */

import type { SecurityActorContext } from "../../../kernel/primitives.js";

export interface OperationalShipmentRecord {
  shipmentId: string;
  shipmentReference: string;
  serviceType: string;
  owningOrganizationId: string;
  lifecycle: string;
  closureStatus: string;
  references: Array<{
    referenceId: string;
    type: string;
    value: string;
    source: string;
    isPrimary: boolean;
  }>;
  partyRoles: Array<{
    shipmentPartyRoleId: string;
    partyId: string;
    role: string;
  }>;
  assignments: Array<{
    assignmentId: string;
    assignmentType: string;
    teamId?: string | null;
    userId?: string | null;
  }>;
  version: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface OperationalRoutePlanRecord {
  routePlanId: string;
  shipmentId: string;
  versionNumber: number;
  status: string;
  changeReason: string;
  stops: Array<{
    stopId: string;
    sequence: number;
    locationId: string;
    stopType: string;
    plannedArrival?: string | null;
    plannedDeparture?: string | null;
  }>;
  legs: Array<{
    legId: string;
    sequence: number;
    originLocationId: string;
    destinationLocationId: string;
    transportMode: string;
    plannedDeparture: string;
    plannedArrival: string;
  }>;
}

export interface Shipment360OperationalModel {
  shipment: OperationalShipmentRecord;
  routePlan?: OperationalRoutePlanRecord | null;
  milestonePlan?: {
    milestonePlanId: string;
    status: string;
    milestones: Array<{
      milestoneId: string;
      milestoneType: string;
      sequence: number;
      locationId?: string | null;
      plannedAt?: string | null;
      status: string;
    }>;
  } | null;
  tasks: Array<{
    taskId: string;
    taskType: string;
    priority: string;
    status: string;
    isBlocked: boolean;
    dependencies: Array<{
      predecessorTaskId: string;
      status: string;
    }>;
  }>;
}

export interface OperationalAuditStep {
  stepIndex: number;
  stage:
    | "SHIPMENT_CREATED"
    | "ROUTE_PLANNED"
    | "MILESTONES_GENERATED"
    | "WORKFLOW_STARTED"
    | "TASKS_GENERATED"
    | "TASK_COMPLETED"
    | "TASK_UNBLOCKED"
    | "WORKFLOW_COMPLETED";
  eventType: string;
  eventId: string;
  aggregateType: string;
  aggregateId: string;
  correlationId: string;
  causationId: string;
  actor: SecurityActorContext;
  occurredAt: string;
  description: string;
  details: Record<string, unknown>;
}
