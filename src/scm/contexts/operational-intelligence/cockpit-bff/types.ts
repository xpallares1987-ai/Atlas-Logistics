/**
 * @file types.ts
 * @description Read model types for the operations cockpit BFF (Shipment 360, work items, summary, timeline, projection health).
 * Part of operations-cockpit-bff.context.ts, which re-exports this module's public API.
 */

import {
  OperationalShipmentRecord,
  OperationalRoutePlanRecord,
} from "../../operational-core/operational-core.context.js";
import { OperationalExceptionRecord } from "../operational-exceptions.context.js";

// ============================================================================
// READ MODEL TYPES (CQRS Projections for UI / BFF)
// ============================================================================

export interface TaskActionMetadata {
  command: string;
  actionLabel: string;
  inputFields: Array<{
    name: string;
    label: string;
    type: "string" | "number" | "boolean";
    required: boolean;
  }>;
}

export interface OperationalSignal {
  signalId: string;
  signalType:
    | "BLOCKING_EXCEPTION"
    | "SLA_RISK"
    | "TASK_BLOCKED"
    | "ROUTE_DEVIATION"
    | "WORKFLOW_HALTED";
  severity: "CRITICAL" | "MAJOR" | "WARNING" | "INFO";
  title: string;
  explanation: string;
  source: string;
  createdAt: string;
}

export interface ExplainabilityModel {
  isBlocked: boolean;
  blockReasons: string[];
  slaStatus: "ON_TRACK" | "AT_RISK" | "BREACHED";
  slaRiskExplanation?: string;
  activeWorkflowKey?: string;
  recommendedAction: {
    actionKey: string;
    title: string;
    description: string;
    actionType: "COMPLETE_TASK" | "RESOLVE_EXCEPTION" | "INSPECT_ROUTE";
    targetId: string;
    isBlocking: boolean;
  };
  attentionScoreBreakdown: Array<{
    factor: string;
    points: number;
    explanation: string;
  }>;
}

export interface OperationalShipment360View {
  shipmentId: string;
  shipmentReference: string;
  serviceType: string;
  lifecycle: string;
  closureStatus: string;
  customerPartyId: string | null;

  // Backward compatibility top-level properties for existing tests
  shipment: OperationalShipmentRecord;
  routePlan: OperationalRoutePlanRecord | null;
  milestonePlan: {
    milestonePlanId: string;
    status: string;
    milestones: Array<Record<string, unknown>>;
  } | null;

  workflow: {
    instanceId: string;
    definitionCode: string;
    versionNumber: number;
    status: string;
    progressPercentage: number;
  } | null;

  tasks: Array<{
    taskId: string;
    taskType: string;
    title: string;
    priority: string;
    status: string;
    isBlocked: boolean;
    dependencies: Array<{
      predecessorTaskId: string;
      status: string;
    }>;
    primaryAction?: TaskActionMetadata;
  }>;

  exceptions: OperationalExceptionRecord[];
  signals: OperationalSignal[];

  health: {
    status: "ON_TRACK" | "AT_RISK" | "CRITICAL";
    score: number;
    blockers: string[];
  };

  explainability: ExplainabilityModel;

  metrics: {
    totalTasks: number;
    openTasks: number;
    blockedTasks: number;
    completedTasks: number;
    progressPercentage: number;
    activeExceptionsCount?: number;
  };

  projectionVersion: number;
  lastUpdatedAt: string;
}

export interface OperationalCockpitWorkItem {
  workItemId: string;
  taskId: string;
  shipmentId: string;
  shipmentReference: string;
  serviceType: string;
  taskTypeCode: string;
  title: string;
  description: string;
  priority: "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";
  status: "OPEN" | "BLOCKED" | "COMPLETED" | "IN_REVIEW";
  isBlocked: boolean;
  blockedByTasks: string[];
  urgencyBucket: "IMMEDIATE_ACTION" | "DUE_TODAY" | "UPCOMING" | "BLOCKED";
  attentionScore: number;
  scoreBreakdown?: Array<{
    factor: string;
    points: number;
    explanation: string;
  }>;
  itemType?: "TASK" | "EXCEPTION";
  branchId?: string | null;
  stationCode?: string | null;
  departmentId?: string | null;
  workflowInfo?: {
    instanceId: string;
    definitionCode: string;
    versionNumber: number;
    status: string;
  };
  primaryAction: TaskActionMetadata;
  updatedAt: string;
}

export interface CockpitSummaryMetrics {
  totalTasks: number;
  openActionableCount: number;
  blockedCount: number;
  completedCount: number;
  criticalUrgencyCount: number;
  dueTodayCount: number;
  activeWorkflowsCount: number;
  completedWorkflowsCount: number;
  activeExceptionsCount?: number;
}

export interface OperationalTimelineEvent {
  timelineId: string;
  timestamp: string;
  eventType: string;
  source: "OUTBOX" | "EXCEPTION" | "TELEMETRY" | "WORKFLOW";
  category:
    "LIFECYCLE" | "PLANNING" | "WORKFLOW" | "TASK" | "EXCEPTION" | "TELEMETRY";
  title: string;
  description: string;
  actor: string;
  payload: Record<string, unknown>;
}

export interface ProjectionsHealthReport {
  status: "HEALTHY" | "DEGRADED" | "OUT_OF_SYNC";
  outboxMetrics: {
    pendingCount: number;
    processingCount: number;
    processedCount: number;
    failedCount: number;
    dlqCount: number;
  };
  projectionMetrics: {
    shipment360Count: number;
    cockpitItemsCount: number;
    exceptionsCount: number;
  };
  projectorLagMs: number;
  lastProcessedEventTimestamp: string | null;
  lastOutboxEventTimestamp: string | null;
}
