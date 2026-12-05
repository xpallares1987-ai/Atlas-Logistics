/**
 * @file decision-tables.ts
 * @description Deterministic DMN-style decision table evaluator, publisher, and query helpers
 * with append-only audit explainability logs (`workflow-rules/`).
 * @module @atlas/scm/contexts/automation/workflow-rules/decision-tables
 */

import { v4 as uuidv4 } from "uuid";
import { eq, desc } from "drizzle-orm";
import { db } from "../../../../db/index.js";
import {
  scmDecisionDefinitions,
  scmDecisionEvaluationLogs,
} from "../../../../db/schema/scm_foundation.js";
import {
  SecurityActorContext,
  DEFAULT_OPERATOR_ACTOR,
  assertInvariant,
} from "../../../kernel/primitives.js";
import { outboxBus } from "../../../kernel/outbox-bus.js";
import {
  ensureAutomationDefinitionsSeeded,
  type DecisionEvaluationRecord,
  type DecisionRuleRow,
  type HitPolicy,
} from "./definitions.js";

function rowMatchesInputs(
  conditions: Record<string, unknown>,
  inputs: Record<string, unknown>,
): boolean {
  for (const [key, expectedVal] of Object.entries(conditions)) {
    if (expectedVal === "*" || expectedVal === undefined) continue;
    if (inputs[key] !== expectedVal) {
      return false;
    }
  }
  return true;
}

/**
 * Evaluates a versioned Decision Table (`DecisionDefinition`) deterministically
 * and writes an append-only `DecisionEvaluationRecord` for 100% Audit Explainability.
 */
export async function evaluateDecisionTable(
  input: {
    decisionKey: string;
    shipmentId: string;
    inputs: Record<string, unknown>;
    callerContext?: string;
    correlationId?: string;
  },
  actor: SecurityActorContext = DEFAULT_OPERATOR_ACTOR,
): Promise<DecisionEvaluationRecord> {
  await ensureAutomationDefinitionsSeeded();

  const defs = await db
    .select()
    .from(scmDecisionDefinitions)
    .where(eq(scmDecisionDefinitions.decisionKey, input.decisionKey))
    .limit(1);

  assertInvariant(
    defs.length > 0,
    "rules_decisions",
    "DECISION_DEFINITION_NOT_FOUND",
    `DecisionDefinition '${input.decisionKey}' not found`,
  );

  const def = defs[0];
  assertInvariant(
    def.status === "ACTIVE",
    "rules_decisions",
    "DECISION_DEFINITION_NOT_ACTIVE",
    `DecisionDefinition '${input.decisionKey}' is not ACTIVE`,
  );

  const rows: DecisionRuleRow[] = JSON.parse(def.rulesRowsJson);
  const sortedRows = [...rows].sort(
    (a, b) => a.priorityOrder - b.priorityOrder,
  );

  const matchedRows = sortedRows.filter((r) =>
    rowMatchesInputs(r.conditions, input.inputs),
  );

  assertInvariant(
    matchedRows.length > 0,
    "rules_decisions",
    "DECISION_NO_MATCHING_RULE_ROW",
    `No rule row matched in DecisionTable '${input.decisionKey}' for inputs ${JSON.stringify(input.inputs)}`,
  );

  const hitPolicy = def.hitPolicy as HitPolicy;
  const selectedRows =
    hitPolicy === "FIRST" || hitPolicy === "PRIORITY" || hitPolicy === "UNIQUE"
      ? [matchedRows[0]]
      : matchedRows;

  let outputSnapshot: Record<string, unknown> = {};
  if (hitPolicy === "COLLECT") {
    const gateDecisions = selectedRows.map((r) => r.outputs.gateDecision);
    const overallGateDecision = gateDecisions.includes("BLOCK_RELEASE")
      ? "BLOCK_RELEASE"
      : gateDecisions.includes("REQUIRE_HAZMAT_SIGN_OFF")
        ? "REQUIRE_HAZMAT_SIGN_OFF"
        : "ALLOW_RELEASE";

    outputSnapshot = {
      overallGateDecision,
      requiredApprovals: selectedRows.map((r) => r.outputs.requiredApproval),
      reasons: selectedRows.map((r) => r.outputs.reason),
      collectedOutputs: selectedRows.map((r) => r.outputs),
    };
  } else {
    outputSnapshot = { ...selectedRows[0].outputs };
  }

  const evaluationId = `deval_${uuidv4()}`;
  const correlationId = input.correlationId || `corr_${uuidv4()}`;
  const evaluatedAt = new Date().toISOString();
  const matchedRowIds = selectedRows.map((r) => r.rowId);
  const ruleAnnotations = selectedRows.map((r) => r.ruleAnnotation);
  const callerContext = input.callerContext || "WORKFLOW_OR_MANUAL_INVOCATION";

  await db.insert(scmDecisionEvaluationLogs).values({
    evaluationId,
    decisionKey: def.decisionKey,
    versionNumber: def.versionNumber,
    shipmentId: input.shipmentId,
    inputsSnapshotJson: JSON.stringify(input.inputs),
    matchedRowIdsJson: JSON.stringify(matchedRowIds),
    ruleAnnotationsJson: JSON.stringify(ruleAnnotations),
    outputSnapshotJson: JSON.stringify(outputSnapshot),
    callerContext,
    correlationId,
    evaluatedAt,
  });

  const record: DecisionEvaluationRecord = {
    evaluationId,
    decisionKey: def.decisionKey,
    versionNumber: def.versionNumber,
    shipmentId: input.shipmentId,
    inputsSnapshot: input.inputs,
    matchedRowIds,
    ruleAnnotations,
    outputSnapshot,
    callerContext,
    correlationId,
    evaluatedAt,
  };

  await outboxBus.enqueueEvents([
    {
      eventId: `evt_${uuidv4()}`,
      eventType: "rules_decisions.DecisionEvaluated.v1",
      schemaVersion: 1,
      producerContext: "rules_decisions",
      aggregateType: "DecisionEvaluationRecord",
      aggregateId: evaluationId,
      aggregateVersion: 1,
      correlationId,
      causationId: correlationId,
      actor,
      occurredAt: evaluatedAt,
      payload: record,
    },
  ]);

  return record;
}

export async function publishDecisionTableVersion(
  input: {
    decisionKey: string;
    title: string;
    description?: string;
    hitPolicy: HitPolicy;
    rulesRows: DecisionRuleRow[];
  },
  actor: SecurityActorContext = DEFAULT_OPERATOR_ACTOR,
) {
  await ensureAutomationDefinitionsSeeded();

  assertInvariant(
    Array.isArray(input.rulesRows) && input.rulesRows.length > 0,
    "rules_decisions",
    "DECISION_EMPTY_RULES_ROWS",
    "A published DecisionDefinition must contain at least one rule row",
  );

  assertInvariant(
    ["UNIQUE", "FIRST", "PRIORITY", "COLLECT"].includes(input.hitPolicy),
    "rules_decisions",
    "DECISION_INVALID_HIT_POLICY",
    `Unsupported hitPolicy '${input.hitPolicy}'`,
  );

  const existing = await db
    .select()
    .from(scmDecisionDefinitions)
    .where(eq(scmDecisionDefinitions.decisionKey, input.decisionKey))
    .limit(1);

  const now = new Date();
  let nextVersion = 1;

  if (existing.length > 0) {
    nextVersion = existing[0].versionNumber + 1;
    await db
      .update(scmDecisionDefinitions)
      .set({
        title: input.title,
        description: input.description || existing[0].description,
        versionNumber: nextVersion,
        hitPolicy: input.hitPolicy,
        rulesRowsJson: JSON.stringify(input.rulesRows),
        updatedAt: now,
      })
      .where(eq(scmDecisionDefinitions.decisionKey, input.decisionKey));
  } else {
    await db.insert(scmDecisionDefinitions).values({
      id: `ddef_${uuidv4()}`,
      decisionKey: input.decisionKey,
      title: input.title,
      description: input.description || "",
      versionNumber: 1,
      status: "ACTIVE",
      hitPolicy: input.hitPolicy,
      inputColumnsJson: "[]",
      outputColumnsJson: "[]",
      rulesRowsJson: JSON.stringify(input.rulesRows),
      updatedAt: now,
    });
  }

  return {
    decisionKey: input.decisionKey,
    versionNumber: nextVersion,
    hitPolicy: input.hitPolicy,
    rulesCount: input.rulesRows.length,
    updatedBy: actor.userId,
  };
}

export async function listDecisionDefinitions() {
  await ensureAutomationDefinitionsSeeded();
  const rows = await db.select().from(scmDecisionDefinitions);
  return rows.map((r) => ({
    id: r.id,
    decisionKey: r.decisionKey,
    title: r.title,
    description: r.description,
    versionNumber: r.versionNumber,
    status: r.status,
    hitPolicy: r.hitPolicy,
    inputColumns: JSON.parse(r.inputColumnsJson),
    outputColumns: JSON.parse(r.outputColumnsJson),
    rulesRows: JSON.parse(r.rulesRowsJson),
    updatedAt: r.updatedAt.toISOString(),
  }));
}

export async function getDecisionEvaluationsForShipment(
  shipmentId: string,
): Promise<DecisionEvaluationRecord[]> {
  await ensureAutomationDefinitionsSeeded();
  const rows = await db
    .select()
    .from(scmDecisionEvaluationLogs)
    .where(eq(scmDecisionEvaluationLogs.shipmentId, shipmentId))
    .orderBy(desc(scmDecisionEvaluationLogs.evaluatedAt))
    .limit(25);

  return rows.map((r) => ({
    evaluationId: r.evaluationId,
    decisionKey: r.decisionKey,
    versionNumber: r.versionNumber,
    shipmentId: r.shipmentId,
    inputsSnapshot: JSON.parse(r.inputsSnapshotJson),
    matchedRowIds: JSON.parse(r.matchedRowIdsJson),
    ruleAnnotations: JSON.parse(r.ruleAnnotationsJson),
    outputSnapshot: JSON.parse(r.outputSnapshotJson),
    callerContext: r.callerContext,
    correlationId: r.correlationId,
    evaluatedAt: r.evaluatedAt,
  }));
}
