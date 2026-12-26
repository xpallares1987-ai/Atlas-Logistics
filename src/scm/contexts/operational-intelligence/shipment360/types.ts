/**
 * @file types.ts
 * @description Read-model contract for the Shipment360 operational intelligence projection.
 * @module scm/contexts/operational-intelligence/shipment360/types
 * @see docs/architecture/README.md
 */

import { MilestoneItem } from "../../tracking-events/tracking-events.context.js";
import { QualityFinding } from "../../control-engines/control-engines.context.js";
import {
  WorkflowStateReadModel,
  DecisionEvaluationRecord,
} from "../../automation/workflow-rules.context.js";
import {
  DocumentReadModel,
  CustomsCaseReadModel,
} from "../../trade-consolidation/trade-consolidation.context.js";
import { ShipmentFinanceReadModel } from "../../finance-billing/finance-billing.context.js";
import type { ShipmentConsolidationSummary } from "../../../../modules/consolidations/consolidation-read.service.js";

export interface Shipment360ReadModel {
  shipmentId: string;
  referenceNumber: string;
  projectionVersion: number;
  lastUpdatedAt: string;

  header: {
    lifecycleState: string;
    executionPhase: string;
    closureState: string;
    serviceProduct: {
      mode: string;
      serviceType: string;
      incoterm: string;
      direction: string;
    };
    ownership: {
      organizationId: string;
      branchId: string;
      teamId: string;
      ownerUserId: string;
    };
    externalReferences: Array<{
      type: string;
      value: string;
      isPrimary: boolean;
    }>;
  };

  controlSummary: {
    health: {
      status: "ON_TRACK" | "AT_RISK" | "CRITICAL" | "BLOCKED";
      score: number;
      drivers: string[];
    };
    dataQuality: {
      activeStage?: string;
      score: number;
      gateStatus: "PASSED" | "WARN" | "BLOCKED";
      openFindingsCount: number;
      findings?: QualityFinding[];
    };
    sla?: Array<{
      slaId: string;
      slaCode: string;
      slaName: string;
      status: "ON_TRACK" | "AT_RISK" | "BREACHED" | "PAUSED" | "MET";
      originalDeadlineAt: string;
      effectiveDeadlineAt: string;
      pausedAt?: string | null;
      pauseReason?: string | null;
      accumulatedPausedMinutes: number;
      stopClockHistory: Array<Record<string, unknown>>;
    }>;
  };

  commercialContext: {
    customerAccount: { partyId: string; name: string };
    parties: Array<{
      role: string;
      partyId: string;
      partyName: string;
      locationCode?: string;
    }>;
    linkedOrders: Array<{
      orderId: string;
      orderNumber: string;
      relationType: string;
      allocatedPackages: number;
      allocatedWeightKg: number;
      allocatedVolumeCbm: number;
      orderStatus?: string;
    }>;
  };

  routing: {
    routePlanId: string | null;
    activeVersionNumber: number;
    versionHistoryCount: number;
    stops: Array<Record<string, unknown>>;
    legs: Array<Record<string, unknown>>;
  };

  cargoAndEquipment: {
    totals: {
      packagesCount: number;
      grossWeightKg: number;
      volumeCbm: number;
      chargeableWeightKg: number;
      hasDG: boolean;
      hasTemperatureControl: boolean;
    };
    cargoItems: Array<Record<string, unknown>>;
    equipment: Array<Record<string, unknown>>;
  };

  tracking?: {
    milestones: MilestoneItem[];
    recentEvents: Array<{
      eventId: string;
      eventCode: string;
      milestoneCode: string;
      locationLocode: string;
      sourceType: string;
      sourceTrustRank: number;
      timestampKind: string;
      eventTimestamp: string;
      summary: string;
    }>;
  };

  actionableItems?: {
    exceptions: Array<{
      exceptionId: string;
      dedupKey: string;
      category: string;
      severity: string;
      status: string;
      title: string;
      summary: string;
      milestoneCode: string;
      locationLocode: string;
      occurrenceCount: number;
      incidentId?: string | null;
      incidentNumber?: string | null;
      linkedWorkItemId?: string | null;
      lastOccurredAt: string;
    }>;
    incidents: Array<{
      incidentId: string;
      incidentNumber: string;
      title: string;
      category: string;
      severity: string;
      status: string;
      affectedLocode: string;
      affectedVesselOrFlight?: string | null;
      summary: string;
    }>;
  };

  workflowState?: WorkflowStateReadModel | null;
  decisionExplainability?: DecisionEvaluationRecord[];

  tradeAndConsolidation?: {
    consolidations: ShipmentConsolidationSummary[];
    documents: DocumentReadModel[];
    customsCases: CustomsCaseReadModel[];
  };

  finance?: ShipmentFinanceReadModel;

  activityTrail: Array<{
    eventId: string;
    eventType: string;
    occurredAt: string;
    producerContext: string;
  }>;
}
