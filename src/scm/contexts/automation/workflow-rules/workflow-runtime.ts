/**
 * @file workflow-runtime.ts
 * @description Headless workflow token progression runtime and reactive outbox event subscribers
 * (`workflow-rules/`).
 * @module @atlas/scm/contexts/automation/workflow-rules/workflow-runtime
 */

import { v4 as uuidv4 } from "uuid";
import { eq } from "drizzle-orm";
import { db } from "../../../../db/index.js";
import {
  scmWorkflowInstances,
  scmShipments,
  scmCargos,
  scmEquipmentAssignments,
  scmQualityAssessments,
  scmMilestonePlans,
} from "../../../../db/schema/scm_foundation.js";
import {
  SecurityActorContext,
  DEFAULT_OPERATOR_ACTOR,
  assertInvariant,
} from "../../../kernel/primitives.js";
import { outboxBus } from "../../../kernel/outbox-bus.js";
import { isSolasVgmApplicable } from "../../../kernel/transport-mode.js";
import {
  CANONICAL_WORKFLOW_NODES,
  ensureAutomationDefinitionsSeeded,
  resolveModeAwareNodeText,
  type DecisionEvaluationRecord,
  type WorkflowStateReadModel,
} from "./definitions.js";
import {
  evaluateDecisionTable,
  getDecisionEvaluationsForShipment,
} from "./decision-tables.js";

let automationSubscribersRegistered = false;

/**
 * Initializes a BPMN-like `ProcessInstance` for a Shipment, executes NODE_START
 * and NODE_DECISION_ASSIGN (`DECISION_OPERATIONAL_ASSIGNMENT`), and parks the active
 * token at `NODE_WAIT_ROUTE_CARGO`.
 */
export async function initializeWorkflowForShipment(
  params: {
    shipmentId: string;
    referenceNumber: string;
    serviceMode: string;
    direction: string;
    incoterm: string;
    organizationId: string;
    branchId: string;
    hasDangerousGoods?: boolean;
    hasTemperatureControl?: boolean;
  },
  actor: SecurityActorContext = DEFAULT_OPERATOR_ACTOR,
): Promise<WorkflowStateReadModel> {
  await ensureAutomationDefinitionsSeeded();

  const existing = await db
    .select()
    .from(scmWorkflowInstances)
    .where(eq(scmWorkflowInstances.shipmentId, params.shipmentId))
    .limit(1);

  if (existing.length > 0) {
    return buildWorkflowStateReadModel(existing[0]);
  }

  const evalRecord = await evaluateDecisionTable(
    {
      decisionKey: "DECISION_OPERATIONAL_ASSIGNMENT",
      shipmentId: params.shipmentId,
      inputs: {
        serviceMode: params.serviceMode,
        direction: params.direction,
        hasDangerousGoods: Boolean(params.hasDangerousGoods),
        hasTemperatureControl: Boolean(params.hasTemperatureControl),
      },
      callerContext: "workflow_runtime.NODE_DECISION_ASSIGN",
    },
    actor,
  );

  if (evalRecord.outputSnapshot.assignedTeamId) {
    await db
      .update(scmShipments)
      .set({
        teamId: String(evalRecord.outputSnapshot.assignedTeamId),
        updatedAt: new Date(),
      })
      .where(eq(scmShipments.id, params.shipmentId));
  }

  const instanceId = `wfi_${uuidv4()}`;
  const now = new Date();
  const completedNodeIds = ["NODE_START", "NODE_DECISION_ASSIGN"];
  const currentNodeId = "NODE_WAIT_ROUTE_CARGO";

  const variablesSnapshot = {
    serviceMode: params.serviceMode,
    direction: params.direction,
    incoterm: params.incoterm,
    hasDangerousGoods: Boolean(params.hasDangerousGoods),
    hasTemperatureControl: Boolean(params.hasTemperatureControl),
    assignedTeamId: evalRecord.outputSnapshot.assignedTeamId,
    assignedRole: evalRecord.outputSnapshot.assignedRole,
    mandatoryChecklistCode: evalRecord.outputSnapshot.mandatoryChecklistCode,
    routePublished: false,
    cargoDeclared: false,
    vgmApplicable: isSolasVgmApplicable(params.serviceMode),
    vgmVerified: !isSolasVgmApplicable(params.serviceMode),
    dataQualityGate: "PASSED",
    customsReleased: false,
  };

  await db
    .insert(scmWorkflowInstances)
    .values({
      id: instanceId,
      processDefinitionId: "wfdef_freight_execution_v1",
      processKey: "PROCESS_FREIGHT_EXECUTION",
      versionNumber: 1,
      shipmentId: params.shipmentId,
      referenceNumber: params.referenceNumber,
      state: "RUNNING",
      currentNodeId,
      activeTokensJson: JSON.stringify([
        {
          tokenId: `tok_${uuidv4()}`,
          nodeId: currentNodeId,
          state: "ACTIVE",
          enteredAt: now.toISOString(),
        },
      ]),
      completedNodeIdsJson: JSON.stringify(completedNodeIds),
      variablesSnapshotJson: JSON.stringify(variablesSnapshot),
      blockingReason: null,
      organizationId: params.organizationId,
      branchId: params.branchId,
      version: 1,
      startedAt: now,
      updatedAt: now,
    })
    .onConflictDoNothing();

  const createdRow = (
    await db
      .select()
      .from(scmWorkflowInstances)
      .where(eq(scmWorkflowInstances.shipmentId, params.shipmentId))
      .limit(1)
  )[0];

  return buildWorkflowStateReadModel(createdRow);
}

export function buildWorkflowStateReadModel(
  row: typeof scmWorkflowInstances.$inferSelect,
): WorkflowStateReadModel {
  const completedIds: string[] = JSON.parse(row.completedNodeIdsJson || "[]");
  const variables: Record<string, unknown> = JSON.parse(
    row.variablesSnapshotJson || "{}",
  );
  const serviceMode =
    typeof variables.serviceMode === "string" ? variables.serviceMode : null;

  const nodes = CANONICAL_WORKFLOW_NODES.map((n) => {
    let status: "COMPLETED" | "ACTIVE" | "BLOCKED" | "PENDING" = "PENDING";
    if (completedIds.includes(n.nodeId)) {
      status = "COMPLETED";
    } else if (row.currentNodeId === n.nodeId) {
      status =
        row.state === "BLOCKED_AT_GATEWAY"
          ? "BLOCKED"
          : row.state === "COMPLETED"
            ? "COMPLETED"
            : "ACTIVE";
    }
    return {
      nodeId: n.nodeId,
      sequenceOrder: n.sequenceOrder,
      nodeType: n.nodeType,
      ...resolveModeAwareNodeText(n, serviceMode),
      decisionKey: n.decisionKey,
      status,
    };
  });

  const currentNodeDef =
    CANONICAL_WORKFLOW_NODES.find((n) => n.nodeId === row.currentNodeId) ||
    CANONICAL_WORKFLOW_NODES[0];
  const currentNode = {
    ...currentNodeDef,
    ...resolveModeAwareNodeText(currentNodeDef, serviceMode),
  };

  const availableUserCommands: string[] = ["EvaluateDecisionTables"];
  if (row.state === "SUSPENDED") {
    availableUserCommands.push("ResumeWorkflow");
  } else if (row.state !== "COMPLETED") {
    availableUserCommands.push("AdvanceWorkflowToken", "SuspendWorkflow");
  }

  return {
    processInstanceId: row.id,
    processKey: row.processKey,
    versionNumber: row.versionNumber,
    state: row.state as WorkflowStateReadModel["state"],
    currentNodeId: row.currentNodeId,
    currentNodeLabel: currentNode.label,
    blockingReason: row.blockingReason,
    nodes,
    availableUserCommands,
    variablesSnapshot: variables,
    updatedAt: row.updatedAt.toISOString(),
  };
}

export async function getWorkflowStateForShipment(
  shipmentId: string,
): Promise<WorkflowStateReadModel | null> {
  await ensureAutomationDefinitionsSeeded();

  const rows = await db
    .select()
    .from(scmWorkflowInstances)
    .where(eq(scmWorkflowInstances.shipmentId, shipmentId))
    .limit(1);

  if (rows.length > 0) {
    return buildWorkflowStateReadModel(rows[0]);
  }

  const shpRows = await db
    .select()
    .from(scmShipments)
    .where(eq(scmShipments.id, shipmentId))
    .limit(1);

  if (shpRows.length === 0) return null;
  const shp = shpRows[0];

  return initializeWorkflowForShipment({
    shipmentId: shp.id,
    referenceNumber: shp.shipmentReference,
    serviceMode: shp.serviceMode,
    direction: shp.direction,
    incoterm: shp.incoterm,
    organizationId: shp.organizationId,
    branchId: shp.branchId,
  });
}

/**
 * Suspends or Resumes a `ProcessInstance`.
 * Invariant: A SUSPENDED process instance freezes all tokens until resumed.
 */
export async function toggleWorkflowInstanceState(
  input: {
    shipmentId: string;
    action: "SUSPEND" | "RESUME";
    reason?: string;
  },
  actor: SecurityActorContext = DEFAULT_OPERATOR_ACTOR,
): Promise<WorkflowStateReadModel> {
  await ensureAutomationDefinitionsSeeded();
  await getWorkflowStateForShipment(input.shipmentId);

  const rows = await db
    .select()
    .from(scmWorkflowInstances)
    .where(eq(scmWorkflowInstances.shipmentId, input.shipmentId))
    .limit(1);

  assertInvariant(
    rows.length > 0,
    "workflow_runtime",
    "WORKFLOW_INSTANCE_NOT_FOUND",
    `Workflow instance for shipment '${input.shipmentId}' not found`,
  );

  const instance = rows[0];
  const nextState = input.action === "SUSPEND" ? "SUSPENDED" : "RUNNING";

  await db
    .update(scmWorkflowInstances)
    .set({
      state: nextState,
      blockingReason:
        input.action === "SUSPEND"
          ? input.reason || "Suspendido manualmente por operador"
          : null,
      version: instance.version + 1,
      updatedAt: new Date(),
    })
    .where(eq(scmWorkflowInstances.id, instance.id));

  await outboxBus.enqueueEvents([
    {
      eventId: `evt_${uuidv4()}`,
      eventType: "workflow_runtime.ProcessStateChanged.v1",
      schemaVersion: 1,
      producerContext: "workflow_runtime",
      aggregateType: "ProcessInstance",
      aggregateId: instance.id,
      aggregateVersion: instance.version + 1,
      correlationId: `corr_${uuidv4()}`,
      causationId: `cmd_wf_${input.action.toLowerCase()}`,
      actor,
      occurredAt: new Date().toISOString(),
      payload: {
        processInstanceId: instance.id,
        shipmentId: input.shipmentId,
        previousState: instance.state,
        newState: nextState,
        reason: input.reason || null,
      },
    },
  ]);

  await outboxBus.relayPendingEvents();

  const updated = (
    await db
      .select()
      .from(scmWorkflowInstances)
      .where(eq(scmWorkflowInstances.id, instance.id))
      .limit(1)
  )[0];

  return buildWorkflowStateReadModel(updated);
}

/**
 * Evaluates and advances the active token of a Shipment's `ProcessInstance`.
 */
export async function advanceWorkflowTokenForShipment(
  input: {
    shipmentId: string;
    triggerReason?: string;
    strictGateAssertion?: boolean;
  },
  actor: SecurityActorContext = DEFAULT_OPERATOR_ACTOR,
): Promise<{
  workflowState: WorkflowStateReadModel;
  latestEvaluations: DecisionEvaluationRecord[];
}> {
  await ensureAutomationDefinitionsSeeded();
  await getWorkflowStateForShipment(input.shipmentId);

  const [instanceRows, shpRows, cargoRows, equipRows, dqRows, msRows] =
    await Promise.all([
      db
        .select()
        .from(scmWorkflowInstances)
        .where(eq(scmWorkflowInstances.shipmentId, input.shipmentId))
        .limit(1),
      db
        .select()
        .from(scmShipments)
        .where(eq(scmShipments.id, input.shipmentId))
        .limit(1),
      db
        .select()
        .from(scmCargos)
        .where(eq(scmCargos.shipmentId, input.shipmentId)),
      db
        .select()
        .from(scmEquipmentAssignments)
        .where(eq(scmEquipmentAssignments.shipmentId, input.shipmentId)),
      db
        .select()
        .from(scmQualityAssessments)
        .where(eq(scmQualityAssessments.shipmentId, input.shipmentId))
        .limit(1),
      db
        .select()
        .from(scmMilestonePlans)
        .where(eq(scmMilestonePlans.shipmentId, input.shipmentId))
        .limit(1),
    ]);

  assertInvariant(
    instanceRows.length > 0 && shpRows.length > 0,
    "workflow_runtime",
    "WORKFLOW_INSTANCE_NOT_FOUND",
    `ProcessInstance for shipment '${input.shipmentId}' not found`,
  );

  const instance = instanceRows[0];
  const shp = shpRows[0];

  if (input.strictGateAssertion) {
    assertInvariant(
      instance.state !== "SUSPENDED",
      "workflow_runtime",
      "WORKFLOW_INSTANCE_SUSPENDED",
      `ProcessInstance '${instance.id}' is SUSPENDED and cannot advance tokens until resumed`,
    );
  } else if (instance.state === "SUSPENDED") {
    return {
      workflowState: buildWorkflowStateReadModel(instance),
      latestEvaluations: await getDecisionEvaluationsForShipment(
        input.shipmentId,
      ),
    };
  }

  const completedIds: string[] = JSON.parse(
    instance.completedNodeIdsJson || "[]",
  );
  const variables: Record<string, unknown> = JSON.parse(
    instance.variablesSnapshotJson || "{}",
  );

  const hasDG = cargoRows.some((c) => Boolean(c.hasDangerousGoods));
  const hasTemp = cargoRows.some((c) => Boolean(c.hasTemperatureControl));
  const hasCargo = cargoRows.length > 0;
  const hasRoute = msRows.length > 0;

  const milestones: Array<{ milestoneCode?: string; status?: string }> =
    msRows.length > 0 ? JSON.parse(msRows[0].milestonesJson) : [];
  const vgmMilestoneDone = milestones.some(
    (m) => m.milestoneCode === "VGM_CUTOFF" && m.status === "COMPLETED",
  );
  const vgmFromEquip = equipRows.some((e) => (e.vgmWeightKg || 0) > 0);
  const vgmApplicable = isSolasVgmApplicable(shp.serviceMode);
  const vgmVerified = !vgmApplicable || vgmMilestoneDone || vgmFromEquip;

  const customsReleased = milestones.some(
    (m) => m.milestoneCode === "CUSTOMS_CLEARANCE" && m.status === "COMPLETED",
  );

  const dqGateStatus = dqRows.length > 0 ? dqRows[0].gateStatus : "PASSED";

  variables.hasDangerousGoods = hasDG;
  variables.hasTemperatureControl = hasTemp;
  variables.routePublished = hasRoute;
  variables.cargoDeclared = hasCargo;
  variables.vgmVerified = vgmVerified;
  variables.vgmApplicable = vgmApplicable;
  variables.dataQualityGate = dqGateStatus;
  variables.customsReleased = customsReleased;

  const assignEval = await evaluateDecisionTable(
    {
      decisionKey: "DECISION_OPERATIONAL_ASSIGNMENT",
      shipmentId: input.shipmentId,
      inputs: {
        serviceMode: shp.serviceMode,
        direction: shp.direction,
        hasDangerousGoods: hasDG,
        hasTemperatureControl: hasTemp,
      },
      callerContext:
        input.triggerReason || "workflow_runtime.TokenEvaluationStep",
    },
    actor,
  );

  variables.assignedTeamId = assignEval.outputSnapshot.assignedTeamId;
  variables.assignedRole = assignEval.outputSnapshot.assignedRole;
  variables.mandatoryChecklistCode =
    assignEval.outputSnapshot.mandatoryChecklistCode;

  if (
    assignEval.outputSnapshot.assignedTeamId &&
    assignEval.outputSnapshot.assignedTeamId !== shp.teamId
  ) {
    await db
      .update(scmShipments)
      .set({
        teamId: String(assignEval.outputSnapshot.assignedTeamId),
        updatedAt: new Date(),
      })
      .where(eq(scmShipments.id, shp.id));
  }

  const markCompleted = (nodeId: string) => {
    if (!completedIds.includes(nodeId)) {
      completedIds.push(nodeId);
    }
  };

  markCompleted("NODE_START");
  markCompleted("NODE_DECISION_ASSIGN");

  let nextNodeId = instance.currentNodeId;
  let nextState:
    | "RUNNING"
    | "SUSPENDED"
    | "BLOCKED_AT_GATEWAY"
    | "COMPLETED"
    | "TERMINATED" = "RUNNING";
  let blockingReason: string | null = null;

  if (hasRoute && hasCargo) {
    markCompleted("NODE_WAIT_ROUTE_CARGO");
    nextNodeId = "NODE_WAIT_VGM_GATEIN";
  } else {
    nextNodeId = "NODE_WAIT_ROUTE_CARGO";
  }

  if (
    (completedIds.includes("NODE_WAIT_ROUTE_CARGO") && vgmVerified) ||
    input.strictGateAssertion
  ) {
    if (vgmVerified) {
      markCompleted("NODE_WAIT_VGM_GATEIN");
    }
    nextNodeId = "NODE_GATEWAY_DQ_EXPORT";

    const gateEval = await evaluateDecisionTable(
      {
        decisionKey: "DECISION_EXPORT_RELEASE_GATE",
        shipmentId: input.shipmentId,
        inputs: {
          dataQualityGate: dqGateStatus,
          vgmVerified,
          hasDangerousGoods: hasDG,
          incoterm: shp.incoterm,
        },
        callerContext: "workflow_runtime.NODE_GATEWAY_DQ_EXPORT",
      },
      actor,
    );

    const overallDecision = gateEval.outputSnapshot.overallGateDecision;
    variables.lastGatewayDecision = overallDecision;
    variables.requiredApprovals = gateEval.outputSnapshot.requiredApprovals;

    if (dqGateStatus === "BLOCKED" || overallDecision === "BLOCK_RELEASE") {
      nextState = "BLOCKED_AT_GATEWAY";
      const reasons: string[] =
        (gateEval.outputSnapshot.reasons as string[]) || [];
      blockingReason =
        reasons[0] ||
        `Gateway bloqueado por DataQuality (${dqGateStatus}) o falta de VGM.`;

      await db
        .update(scmWorkflowInstances)
        .set({
          state: nextState,
          currentNodeId: "NODE_GATEWAY_DQ_EXPORT",
          completedNodeIdsJson: JSON.stringify(completedIds),
          variablesSnapshotJson: JSON.stringify(variables),
          blockingReason,
          version: instance.version + 1,
          updatedAt: new Date(),
        })
        .where(eq(scmWorkflowInstances.id, instance.id));

      if (input.strictGateAssertion) {
        assertInvariant(
          false,
          "workflow_runtime",
          "WORKFLOW_GATEWAY_BLOCKED_BY_DQ_OR_RULE",
          blockingReason,
        );
      }
    } else {
      markCompleted("NODE_GATEWAY_DQ_EXPORT");
      nextNodeId = "NODE_WAIT_CUSTOMS_RELEASE";
      nextState = "RUNNING";
      blockingReason = null;
    }
  }

  if (
    completedIds.includes("NODE_GATEWAY_DQ_EXPORT") &&
    (customsReleased || shp.closureState === "CLOSED")
  ) {
    markCompleted("NODE_WAIT_CUSTOMS_RELEASE");
    markCompleted("NODE_END_CLOSURE_READY");
    nextNodeId = "NODE_END_CLOSURE_READY";
    nextState = "COMPLETED";
  }

  const now = new Date();
  await db
    .update(scmWorkflowInstances)
    .set({
      state: nextState,
      currentNodeId: nextNodeId,
      activeTokensJson: JSON.stringify([
        {
          tokenId: `tok_${uuidv4()}`,
          nodeId: nextNodeId,
          state: nextState === "COMPLETED" ? "COMPLETED" : "ACTIVE",
          enteredAt: now.toISOString(),
        },
      ]),
      completedNodeIdsJson: JSON.stringify(completedIds),
      variablesSnapshotJson: JSON.stringify(variables),
      blockingReason,
      version: instance.version + 1,
      updatedAt: now,
      completedAt: nextState === "COMPLETED" ? now : null,
    })
    .where(eq(scmWorkflowInstances.id, instance.id));

  await outboxBus.enqueueEvents([
    {
      eventId: `evt_${uuidv4()}`,
      eventType: "workflow_runtime.WorkflowTokenAdvanced.v1",
      schemaVersion: 1,
      producerContext: "workflow_runtime",
      aggregateType: "ProcessInstance",
      aggregateId: instance.id,
      aggregateVersion: instance.version + 1,
      correlationId: `corr_${uuidv4()}`,
      causationId: input.triggerReason || "workflow_advance",
      actor,
      occurredAt: now.toISOString(),
      payload: {
        processInstanceId: instance.id,
        shipmentId: input.shipmentId,
        currentNodeId: nextNodeId,
        state: nextState,
        blockingReason,
        completedNodeIds: completedIds,
      },
    },
  ]);

  const updatedRow = (
    await db
      .select()
      .from(scmWorkflowInstances)
      .where(eq(scmWorkflowInstances.id, instance.id))
      .limit(1)
  )[0];

  return {
    workflowState: buildWorkflowStateReadModel(updatedRow),
    latestEvaluations: await getDecisionEvaluationsForShipment(
      input.shipmentId,
    ),
  };
}

export function registerAutomationSubscribers(): void {
  if (automationSubscribersRegistered) return;

  outboxBus.subscribe<{
    shipmentId: string;
    shipmentReference: string;
    serviceMode: string;
    direction: string;
    incoterm: string;
    organizationId: string;
    branchId: string;
  }>(
    "shipment_execution.ShipmentCreated.v1",
    "workflow_runtime.OnShipmentCreated",
    async (event) => {
      const p = event.payload;
      await initializeWorkflowForShipment(
        {
          shipmentId: p.shipmentId,
          referenceNumber: p.shipmentReference,
          serviceMode: p.serviceMode,
          direction: p.direction,
          incoterm: p.incoterm,
          organizationId: p.organizationId,
          branchId: p.branchId,
        },
        event.actor,
      );
    },
  );

  outboxBus.subscribe<{ shipmentId: string }>(
    "transport_planning.RouteVersionPublished.v1",
    "workflow_runtime.OnRouteVersionPublished",
    async (event) => {
      const p = event.payload;
      await advanceWorkflowTokenForShipment(
        {
          shipmentId: p.shipmentId,
          triggerReason: "transport_planning.RouteVersionPublished.v1",
        },
        event.actor,
      );
    },
  );

  outboxBus.subscribe<{ shipmentId: string }>(
    "cargo_equipment.CargoDeclared.v1",
    "workflow_runtime.OnCargoDeclared",
    async (event) => {
      const p = event.payload;
      await advanceWorkflowTokenForShipment(
        {
          shipmentId: p.shipmentId,
          triggerReason: "cargo_equipment.CargoDeclared.v1",
        },
        event.actor,
      );
    },
  );

  outboxBus.subscribe<{ shipmentId: string }>(
    "cargo_equipment.EquipmentAssigned.v1",
    "workflow_runtime.OnEquipmentAssigned",
    async (event) => {
      const p = event.payload;
      await advanceWorkflowTokenForShipment(
        {
          shipmentId: p.shipmentId,
          triggerReason: "cargo_equipment.EquipmentAssigned.v1",
        },
        event.actor,
      );
    },
  );

  outboxBus.subscribe<{ shipmentId: string; eventCode: string }>(
    "tracking_events.TransportEventReceived.v1",
    "workflow_runtime.OnTransportEventReceived",
    async (event) => {
      const p = event.payload;
      await advanceWorkflowTokenForShipment(
        {
          shipmentId: p.shipmentId,
          triggerReason: `tracking_events.${p.eventCode}`,
        },
        event.actor,
      );
    },
  );

  outboxBus.subscribe<{ shipmentId: string; activeStage: string }>(
    "data_quality.QualityAssessmentCompleted.v1",
    "workflow_runtime.OnQualityAssessmentCompleted",
    async (event) => {
      const p = event.payload;
      await advanceWorkflowTokenForShipment(
        {
          shipmentId: p.shipmentId,
          triggerReason: `data_quality.QualityAssessmentCompleted.${p.activeStage}`,
        },
        event.actor,
      );
    },
  );

  outboxBus.subscribe<{ shipmentId: string }>(
    "shipment_execution.ShipmentClosed.v1",
    "workflow_runtime.OnShipmentClosed",
    async (event) => {
      const p = event.payload;
      await advanceWorkflowTokenForShipment(
        {
          shipmentId: p.shipmentId,
          triggerReason: "shipment_execution.ShipmentClosed.v1",
        },
        event.actor,
      );
    },
  );

  automationSubscribersRegistered = true;
}
