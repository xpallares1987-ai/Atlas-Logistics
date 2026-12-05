/**
 * @file projectors.ts
 * @description Outbox event subscribers updating the materialized Shipment360 projection.
 * @module scm/contexts/operational-intelligence/shipment360/projectors
 * @see docs/architecture/README.md
 */

import { eq } from "drizzle-orm";
import { db } from "../../../../db/index.js";
import { scmShipment360Views } from "../../../../db/schema/scm_foundation.js";
import { DomainEventEnvelope } from "../../../kernel/primitives.js";
import { outboxBus } from "../../../kernel/outbox-bus.js";
import {
  MilestoneItem,
  syncMilestonePlanFromRouteVersion,
} from "../../tracking-events/tracking-events.context.js";
import {
  QualityFinding,
  initializeSlaClocksForShipment,
  registerControlEnginesSubscribers,
} from "../../control-engines/control-engines.context.js";
import {
  DecisionEvaluationRecord,
  registerAutomationSubscribers,
} from "../../automation/workflow-rules.context.js";
import { Shipment360ReadModel } from "./types.js";

// ==== 1. PROJECTION MUTATION HELPER ====

async function updateProjectionForShipment(
  shipmentId: string,
  event: DomainEventEnvelope,
  mutator: (current: Shipment360ReadModel) => void,
): Promise<void> {
  const existing = await db
    .select()
    .from(scmShipment360Views)
    .where(eq(scmShipment360Views.shipmentId, shipmentId))
    .limit(1);

  if (existing.length === 0) return;

  const row = existing[0];
  const model: Shipment360ReadModel = JSON.parse(row.readModelJson);

  mutator(model);

  model.projectionVersion = row.projectionVersion + 1;
  model.lastUpdatedAt = new Date().toISOString();
  model.activityTrail.unshift({
    eventId: event.eventId,
    eventType: event.eventType,
    occurredAt: event.occurredAt,
    producerContext: event.producerContext,
  });

  await db
    .update(scmShipment360Views)
    .set({
      lifecycleState: model.header.lifecycleState,
      healthStatus: model.controlSummary.health.status,
      projectionVersion: model.projectionVersion,
      readModelJson: JSON.stringify(model),
      updatedAt: new Date(),
    })
    .where(eq(scmShipment360Views.shipmentId, shipmentId));
}

// ==== 2. OUTBOX PROJECTOR REGISTRATION ====

let projectorsRegistered = false;

/**
 * Registers idempotent outbox event handlers maintaining Shipment360 read models.
 */
export function registerShipment360Projectors(): void {
  if (projectorsRegistered) return;

  registerControlEnginesSubscribers();
  registerAutomationSubscribers();

  // 1. On ShipmentCreated -> Initialize the Shipment360ReadModel projection
  outboxBus.subscribe<{
    shipmentId: string;
    shipmentReference: string;
    lifecycleState: string;
    executionPhase: string;
    closureState: string;
    serviceMode: string;
    serviceType: string;
    incoterm: string;
    direction: string;
    organizationId: string;
    branchId: string;
    teamId: string;
    ownerUserId: string;
    externalRefs?: Shipment360ReadModel["header"]["externalReferences"];
    healthStatus?: Shipment360ReadModel["controlSummary"]["health"]["status"];
    healthScore?: number;
    customerAccountId: string;
    customerName: string;
    partyRoles?: Shipment360ReadModel["commercialContext"]["parties"];
    orderLinks?: Shipment360ReadModel["commercialContext"]["linkedOrders"];
  }>(
    "shipment_execution.ShipmentCreated.v1",
    "op_intelligence.Shipment360Projector.OnShipmentCreated",
    async (event) => {
      const p = event.payload;
      const nowIso = new Date().toISOString();

      const initialModel: Shipment360ReadModel = {
        shipmentId: p.shipmentId,
        referenceNumber: p.shipmentReference,
        projectionVersion: 1,
        lastUpdatedAt: nowIso,
        header: {
          lifecycleState: p.lifecycleState,
          executionPhase: p.executionPhase,
          closureState: p.closureState,
          serviceProduct: {
            mode: p.serviceMode,
            serviceType: p.serviceType,
            incoterm: p.incoterm,
            direction: p.direction,
          },
          ownership: {
            organizationId: p.organizationId,
            branchId: p.branchId,
            teamId: p.teamId,
            ownerUserId: p.ownerUserId,
          },
          externalReferences: p.externalRefs || [],
        },
        controlSummary: {
          health: {
            status: p.healthStatus || "ON_TRACK",
            score: p.healthScore ?? 100,
            drivers: [],
          },
          dataQuality: {
            activeStage: "BOOKING",
            score: 100,
            gateStatus: "PASSED",
            openFindingsCount: 0,
            findings: [],
          },
          sla: [],
        },
        commercialContext: {
          customerAccount: {
            partyId: p.customerAccountId,
            name: p.customerName,
          },
          parties: p.partyRoles || [],
          linkedOrders: p.orderLinks || [],
        },
        routing: {
          routePlanId: null,
          activeVersionNumber: 0,
          versionHistoryCount: 0,
          stops: [],
          legs: [],
        },
        cargoAndEquipment: {
          totals: {
            packagesCount: 0,
            grossWeightKg: 0,
            volumeCbm: 0,
            chargeableWeightKg: 0,
            hasDG: false,
            hasTemperatureControl: false,
          },
          cargoItems: [],
          equipment: [],
        },
        tracking: {
          milestones: [],
          recentEvents: [],
        },
        actionableItems: {
          exceptions: [],
          incidents: [],
        },
        activityTrail: [
          {
            eventId: event.eventId,
            eventType: event.eventType,
            occurredAt: event.occurredAt,
            producerContext: event.producerContext,
          },
        ],
      };

      await db
        .insert(scmShipment360Views)
        .values({
          shipmentId: p.shipmentId,
          referenceNumber: p.shipmentReference,
          organizationId: p.organizationId,
          branchId: p.branchId,
          customerAccountId: p.customerAccountId,
          lifecycleState: p.lifecycleState,
          healthStatus: p.healthStatus || "ON_TRACK",
          projectionVersion: 1,
          readModelJson: JSON.stringify(initialModel),
          updatedAt: new Date(),
        })
        .onConflictDoNothing();
    },
  );

  // 2. On OrderPartiallyFulfilled / OrderFulfilled -> Update linked order status in projection
  interface OrderFulfilmentPayload {
    shipmentId?: string;
    orderId: string;
    orderNumber: string;
    allocationType: string;
    allocatedPackages: number;
    allocatedWeightKg: number;
    orderStatus?: string;
  }

  const handleOrderFulfilmentEvent = async (
    event: DomainEventEnvelope<OrderFulfilmentPayload>,
  ) => {
    const p = event.payload;
    if (!p.shipmentId) return;
    await updateProjectionForShipment(p.shipmentId, event, (model) => {
      const existingOrder = model.commercialContext.linkedOrders.find(
        (o) => o.orderId === p.orderId,
      );
      if (existingOrder) {
        existingOrder.orderStatus = p.orderStatus;
      } else {
        model.commercialContext.linkedOrders.push({
          orderId: p.orderId,
          orderNumber: p.orderNumber,
          relationType: p.allocationType,
          allocatedPackages: p.allocatedPackages,
          allocatedWeightKg: p.allocatedWeightKg,
          allocatedVolumeCbm: 0,
          orderStatus: p.orderStatus,
        });
      }
    });
  };

  outboxBus.subscribe(
    "orders.OrderPartiallyFulfilled.v1",
    "op_intelligence.Shipment360Projector.OnOrderPartiallyFulfilled",
    handleOrderFulfilmentEvent,
  );
  outboxBus.subscribe(
    "orders.OrderFulfilled.v1",
    "op_intelligence.Shipment360Projector.OnOrderFulfilled",
    handleOrderFulfilmentEvent,
  );

  // 3. On RouteVersionPublished -> Update routing section + sync MilestonePlan + init SLA clocks
  outboxBus.subscribe<{
    shipmentId: string;
    routePlanId: string;
    versionNo: number;
    stops: Array<Record<string, unknown>>;
    legs: Array<Record<string, unknown>>;
  }>(
    "transport_planning.RouteVersionPublished.v1",
    "op_intelligence.Shipment360Projector.OnRouteVersionPublished",
    async (event) => {
      const p = event.payload;
      const milestones = await syncMilestonePlanFromRouteVersion(
        {
          shipmentId: p.shipmentId,
          versionNo: p.versionNo,
          stops: p.stops as Parameters<
            typeof syncMilestonePlanFromRouteVersion
          >[0]["stops"],
          legs: p.legs as Parameters<
            typeof syncMilestonePlanFromRouteVersion
          >[0]["legs"],
        },
        event.actor,
      );
      await initializeSlaClocksForShipment(
        {
          shipmentId: p.shipmentId,
          stops: p.stops as Parameters<
            typeof initializeSlaClocksForShipment
          >[0]["stops"],
          legs: p.legs as Parameters<
            typeof initializeSlaClocksForShipment
          >[0]["legs"],
        },
        event.actor,
      );

      await updateProjectionForShipment(p.shipmentId, event, (model) => {
        model.routing.routePlanId = p.routePlanId;
        model.routing.activeVersionNumber = p.versionNo;
        model.routing.versionHistoryCount += 1;
        model.routing.stops = p.stops;
        model.routing.legs = p.legs;
        model.tracking = model.tracking || { milestones: [], recentEvents: [] };
        model.tracking.milestones = milestones;
        if (model.header.lifecycleState === "CREATED") {
          model.header.lifecycleState = "PLANNED";
        }
      });
    },
  );

  // 4. On CargoDeclared -> Update cargo hierarchy & totals in projection
  outboxBus.subscribe<{
    shipmentId: string;
    cargoId: string;
    packages: unknown;
    totalPackages: number;
    totalGrossWeightKg: number;
    totalVolumeCbm: number;
    chargeableWeightKg: number;
    hasDangerousGoods?: boolean;
    hasTemperatureControl?: boolean;
  }>(
    "cargo_equipment.CargoDeclared.v1",
    "op_intelligence.Shipment360Projector.OnCargoDeclared",
    async (event) => {
      const p = event.payload;
      await updateProjectionForShipment(p.shipmentId, event, (model) => {
        model.cargoAndEquipment.cargoItems.push({
          cargoId: p.cargoId,
          packages: p.packages,
        });
        model.cargoAndEquipment.totals.packagesCount += p.totalPackages;
        model.cargoAndEquipment.totals.grossWeightKg += p.totalGrossWeightKg;
        model.cargoAndEquipment.totals.volumeCbm += p.totalVolumeCbm;
        model.cargoAndEquipment.totals.chargeableWeightKg +=
          p.chargeableWeightKg;
        if (p.hasDangerousGoods) {
          model.cargoAndEquipment.totals.hasDG = true;
        }
        if (p.hasTemperatureControl) {
          model.cargoAndEquipment.totals.hasTemperatureControl = true;
        }
      });
    },
  );

  // 5. On DangerousGoodsDeclared -> Flag risk driver in controlSummary
  outboxBus.subscribe<{ shipmentId: string }>(
    "cargo_equipment.DangerousGoodsDeclared.v1",
    "op_intelligence.Shipment360Projector.OnDangerousGoodsDeclared",
    async (event) => {
      const p = event.payload;
      await updateProjectionForShipment(p.shipmentId, event, (model) => {
        if (
          !model.controlSummary.health.drivers.includes(
            "DANGEROUS_GOODS_IMO_DECLARED",
          )
        ) {
          model.controlSummary.health.drivers.push(
            "DANGEROUS_GOODS_IMO_DECLARED",
          );
        }
      });
    },
  );

  // 6. On EquipmentAssigned -> Update equipment list in projection
  outboxBus.subscribe<{
    shipmentId: string;
    equipmentAssignmentId: string;
    equipmentNumber: string;
    isoTypeCode: string;
    equipmentCategory: string;
    seals: unknown;
    vgmWeightKg?: number;
    pickupPin?: string;
    status: string;
    cargoAllocations?: unknown;
  }>(
    "cargo_equipment.EquipmentAssigned.v1",
    "op_intelligence.Shipment360Projector.OnEquipmentAssigned",
    async (event) => {
      const p = event.payload;
      await updateProjectionForShipment(p.shipmentId, event, (model) => {
        model.cargoAndEquipment.equipment.push({
          equipmentAssignmentId: p.equipmentAssignmentId,
          unitNumber: p.equipmentNumber,
          isoType: p.isoTypeCode,
          category: p.equipmentCategory,
          seals: p.seals,
          vgmWeightKg: p.vgmWeightKg,
          pickupPin: p.pickupPin,
          status: p.status,
          cargoAllocations: p.cargoAllocations,
        });
      });
    },
  );

  // 7. On ShipmentDelivered / ShipmentClosed / ShipmentReopened
  outboxBus.subscribe<{
    shipmentId: string;
    lifecycleState: string;
    executionPhase: string;
    closureState: string;
  }>(
    "shipment_execution.ShipmentDelivered.v1",
    "op_intelligence.Shipment360Projector.OnShipmentDelivered",
    async (event) => {
      const p = event.payload;
      await updateProjectionForShipment(p.shipmentId, event, (model) => {
        model.header.lifecycleState = p.lifecycleState;
        model.header.executionPhase = p.executionPhase;
        model.header.closureState = p.closureState;
      });
    },
  );

  outboxBus.subscribe<{
    shipmentId: string;
    lifecycleState: string;
    closureState: string;
  }>(
    "shipment_execution.ShipmentClosed.v1",
    "op_intelligence.Shipment360Projector.OnShipmentClosed",
    async (event) => {
      const p = event.payload;
      await updateProjectionForShipment(p.shipmentId, event, (model) => {
        model.header.lifecycleState = p.lifecycleState;
        model.header.closureState = p.closureState;
      });
    },
  );

  outboxBus.subscribe<{
    shipmentId: string;
    lifecycleState: string;
    closureState: string;
  }>(
    "shipment_execution.ShipmentReopened.v1",
    "op_intelligence.Shipment360Projector.OnShipmentReopened",
    async (event) => {
      const p = event.payload;
      await updateProjectionForShipment(p.shipmentId, event, (model) => {
        model.header.lifecycleState = p.lifecycleState;
        model.header.closureState = p.closureState;
      });
    },
  );

  // 8. Slice 2 & 3 Projectors: Tracking Events, SLA Stop-Clock, Data Quality & Exceptions
  outboxBus.subscribe<{
    shipmentId: string;
    milestones?: MilestoneItem[];
    streamEventId: string;
    eventCode: string;
    milestoneCode: string;
    locationLocode: string;
    sourceType: string;
    sourceTrustRank: number;
    timestampKind: string;
    eventTimestamp: string;
    summary: string;
  }>(
    "tracking_events.TransportEventReceived.v1",
    "op_intelligence.Shipment360Projector.OnTransportEventReceived",
    async (event) => {
      const p = event.payload;
      await updateProjectionForShipment(p.shipmentId, event, (model) => {
        model.tracking = model.tracking || { milestones: [], recentEvents: [] };
        model.tracking.milestones = p.milestones || model.tracking.milestones;
        model.tracking.recentEvents.unshift({
          eventId: p.streamEventId,
          eventCode: p.eventCode,
          milestoneCode: p.milestoneCode,
          locationLocode: p.locationLocode,
          sourceType: p.sourceType,
          sourceTrustRank: p.sourceTrustRank,
          timestampKind: p.timestampKind,
          eventTimestamp: p.eventTimestamp,
          summary: p.summary,
        });
      });
    },
  );

  outboxBus.subscribe<{
    shipmentId: string;
    severity: string;
    category: string;
    milestoneCode: string;
  }>(
    "exception_mgmt.ExceptionDetected.v1",
    "op_intelligence.Shipment360Projector.OnExceptionDetected",
    async (event) => {
      const p = event.payload;
      await updateProjectionForShipment(p.shipmentId, event, (model) => {
        model.controlSummary.health.status =
          p.severity === "CRITICAL" ? "CRITICAL" : "AT_RISK";
        model.controlSummary.health.score = Math.max(
          25,
          model.controlSummary.health.score - 25,
        );
        const driverTag = `EXCEPTION_${p.category}_${p.milestoneCode}`;
        if (!model.controlSummary.health.drivers.includes(driverTag)) {
          model.controlSummary.health.drivers.push(driverTag);
        }
      });
    },
  );

  outboxBus.subscribe<{
    shipmentId: string;
    activeStage?: string;
    score: number;
    gateStatus: "PASSED" | "WARN" | "BLOCKED";
    openFindingsCount: number;
    findings?: QualityFinding[];
  }>(
    "data_quality.QualityAssessmentCompleted.v1",
    "op_intelligence.Shipment360Projector.OnQualityAssessmentCompleted",
    async (event) => {
      const p = event.payload;
      await updateProjectionForShipment(p.shipmentId, event, (model) => {
        model.controlSummary.dataQuality = {
          activeStage: p.activeStage,
          score: p.score,
          gateStatus: p.gateStatus,
          openFindingsCount: p.openFindingsCount,
          findings: p.findings,
        };
      });
    },
  );

  // 9. Slice 4 Projectors: Decision Table Explainability & Workflow Runtime State
  outboxBus.subscribe(
    "rules_decisions.DecisionEvaluated.v1",
    "op_intelligence.Shipment360Projector.OnDecisionEvaluated",
    async (event) => {
      const p = event.payload as DecisionEvaluationRecord;
      if (!p.shipmentId) return;
      await updateProjectionForShipment(p.shipmentId, event, (model) => {
        if (
          p.decisionKey === "DECISION_OPERATIONAL_ASSIGNMENT" &&
          p.outputSnapshot?.assignedTeamId
        ) {
          model.header.ownership.teamId = String(
            p.outputSnapshot.assignedTeamId,
          );
        }
      });
    },
  );

  outboxBus.subscribe<{ shipmentId?: string; state?: string }>(
    "workflow_runtime.WorkflowTokenAdvanced.v1",
    "op_intelligence.Shipment360Projector.OnWorkflowTokenAdvanced",
    async (event) => {
      const p = event.payload;
      if (!p.shipmentId) return;
      await updateProjectionForShipment(p.shipmentId, event, (model) => {
        if (p.state === "BLOCKED_AT_GATEWAY") {
          model.controlSummary.health.status = "BLOCKED";
        }
      });
    },
  );

  outboxBus.subscribe<{ shipmentId?: string }>(
    "workflow_runtime.ProcessStateChanged.v1",
    "op_intelligence.Shipment360Projector.OnProcessStateChanged",
    async (event) => {
      const p = event.payload;
      if (!p.shipmentId) return;
      await updateProjectionForShipment(p.shipmentId, event, () => {
        // Records event in activityTrail and increments projectionVersion
      });
    },
  );

  // 10. Slice 5 Projectors: Consolidation (House/Master), Versioned Documents & Multi-Procedure Customs
  outboxBus.subscribe<{
    shipmentId?: string;
    transportLegSequenceNo: number;
    consolidationId: string;
    consolidationReference: string;
    masterDocumentNumber: string;
    houseDocumentNumber: string;
    consolidationType: string;
  }>(
    "consolidation.ShipmentAddedToConsolidation.v1",
    "op_intelligence.Shipment360Projector.OnShipmentAddedToConsolidation",
    async (event) => {
      const p = event.payload;
      if (!p.shipmentId) return;
      await updateProjectionForShipment(p.shipmentId, event, (model) => {
        const targetLeg = model.routing.legs.find(
          (l) => l.sequenceNo === p.transportLegSequenceNo,
        );
        if (targetLeg) {
          targetLeg.consolidation = {
            consolidationId: p.consolidationId,
            consolidationReference: p.consolidationReference,
            masterDocumentNumber: p.masterDocumentNumber,
            houseDocumentNumber: p.houseDocumentNumber,
            consolidationType: p.consolidationType,
          };
        }
      });
    },
  );

  const handleSlice5ShipmentEvent = async (event: DomainEventEnvelope) => {
    const p = event.payload as { shipmentId?: string };
    if (!p?.shipmentId) return;
    await updateProjectionForShipment(p.shipmentId, event, () => {
      // Appends event to activityTrail and bumps projectionVersion
    });
  };

  outboxBus.subscribe(
    "document_mgmt.DocumentGenerated.v1",
    "op_intelligence.Shipment360Projector.OnDocumentGenerated",
    handleSlice5ShipmentEvent,
  );
  outboxBus.subscribe(
    "document_mgmt.DocumentApproved.v1",
    "op_intelligence.Shipment360Projector.OnDocumentApproved",
    handleSlice5ShipmentEvent,
  );
  outboxBus.subscribe(
    "document_mgmt.DocumentIssued.v1",
    "op_intelligence.Shipment360Projector.OnDocumentIssued",
    handleSlice5ShipmentEvent,
  );
  outboxBus.subscribe(
    "customs.CustomsCaseCreated.v1",
    "op_intelligence.Shipment360Projector.OnCustomsCaseCreated",
    handleSlice5ShipmentEvent,
  );
  outboxBus.subscribe(
    "customs.CustomsBlocked.v1",
    "op_intelligence.Shipment360Projector.OnCustomsBlocked",
    handleSlice5ShipmentEvent,
  );
  outboxBus.subscribe(
    "customs.CustomsReleased.v1",
    "op_intelligence.Shipment360Projector.OnCustomsReleased",
    handleSlice5ShipmentEvent,
  );

  // 11. Slice 6 Projectors: Operational Finance & Billing 3-Way Match
  outboxBus.subscribe(
    "op_finance.FinancialLineAdded.v1",
    "op_intelligence.Shipment360Projector.OnFinancialLineAdded",
    handleSlice5ShipmentEvent,
  );
  outboxBus.subscribe(
    "billing.InvoiceIssued.v1",
    "op_intelligence.Shipment360Projector.OnInvoiceIssued",
    handleSlice5ShipmentEvent,
  );
  outboxBus.subscribe(
    "billing.CreditNoteIssued.v1",
    "op_intelligence.Shipment360Projector.OnCreditNoteIssued",
    handleSlice5ShipmentEvent,
  );
  outboxBus.subscribe(
    "billing.PurchaseInvoiceMatched.v1",
    "op_intelligence.Shipment360Projector.OnPurchaseInvoiceMatched",
    handleSlice5ShipmentEvent,
  );
  outboxBus.subscribe(
    "billing.PurchaseInvoiceDisputed.v1",
    "op_intelligence.Shipment360Projector.OnPurchaseInvoiceDisputed",
    handleSlice5ShipmentEvent,
  );
  outboxBus.subscribe(
    "billing.PurchaseInvoiceVarianceApproved.v1",
    "op_intelligence.Shipment360Projector.OnPurchaseInvoiceVarianceApproved",
    handleSlice5ShipmentEvent,
  );

  projectorsRegistered = true;
}
