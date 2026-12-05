/**
 * @file runtime-instances.ts
 * @description Workflow runtime instantiation and task instance graph queries.
 * @module scm/contexts/workflow-engine/runtime-instances
 * @see docs/architecture/README.md
 */

import { v4 as uuidv4 } from "uuid";
import { eq } from "drizzle-orm";
import { db } from "../../../db/index.js";
import {
  scmWorkflowEngineDefinitionsV2 as scmWorkflowDefinitions,
  scmWorkflowEngineInstancesV2 as scmWorkflowInstances,
  scmWorkflowEngineTaskInstancesV2 as scmWorkflowTaskInstances,
} from "../../../db/schema/scm_workflow_engine_sqlite.js";
import {
  scmLogicalTasks,
  scmLogicalTaskDependencies,
  SubjectType,
} from "../../../db/schema/scm_entities_sqlite.js";
import {
  SecurityActorContext,
  DEFAULT_OPERATOR_ACTOR,
  assertInvariant,
} from "../../kernel/primitives.js";
import { outboxBus } from "../../kernel/outbox-bus.js";
import {
  WorkflowInstanceRecord,
  getWorkflowVersionWithDAG,
} from "./types-and-definitions.js";

// ==== 1. WORKFLOW INSTANTIATION & RUNTIME ====

/**
 * Instantiates a published workflow definition DAG into live task instances and dependencies.
 */
export async function instantiateWorkflow(
  input: {
    definitionKey?: string;
    workflowDefinitionId?: string;
    subjectType: SubjectType;
    subjectId: string;
    variables?: Record<string, unknown>;
  },
  actor: SecurityActorContext = DEFAULT_OPERATOR_ACTOR,
): Promise<WorkflowInstanceRecord> {
  // 1. Resolve active published workflow version
  let defId = input.workflowDefinitionId;
  if (!defId && input.definitionKey) {
    const d = await db
      .select()
      .from(scmWorkflowDefinitions)
      .where(eq(scmWorkflowDefinitions.definitionKey, input.definitionKey))
      .limit(1);
    if (d.length > 0) {
      defId = d[0].workflowDefinitionId;
    }
  }

  assertInvariant(
    Boolean(defId),
    "workflow_engine",
    "WORKFLOW_DEFINITION_NOT_SPECIFIED",
    `Could not resolve workflow definition for key '${input.definitionKey}'`,
  );

  const defRows = await db
    .select()
    .from(scmWorkflowDefinitions)
    .where(eq(scmWorkflowDefinitions.workflowDefinitionId, defId!))
    .limit(1);

  assertInvariant(
    defRows.length > 0 && Boolean(defRows[0].activeVersionId),
    "workflow_engine",
    "WORKFLOW_NO_ACTIVE_PUBLISHED_VERSION",
    `WorkflowDefinition '${defId}' has no published active version`,
  );

  const activeVersionId = defRows[0].activeVersionId!;
  const versionWithDag = await getWorkflowVersionWithDAG(activeVersionId);

  const instanceId = `wfi_${uuidv4()}`;
  const now = new Date();
  const nowIso = now.toISOString();

  const createdTasks: Array<{
    taskInstanceId: string;
    taskId: string;
    taskTypeCode: string;
    status: string;
  }> = [];

  // Atomic transaction: Create WorkflowInstance + TaskInstances + Tasks + Dependencies + Outbox Event
  await db.transaction(async (tx) => {
    // 1. Create WorkflowInstance
    await tx.insert(scmWorkflowInstances).values({
      instanceId,
      workflowDefinitionId: defId!,
      workflowVersionId: activeVersionId,
      subjectType: input.subjectType,
      subjectId: input.subjectId,
      status: "RUNNING",
      variablesJson: JSON.stringify(input.variables || {}),
      startedAt: nowIso,
      completedAt: null,
      version: 1,
    });

    // 2. Identify initial blocked tasks (any task that has an incoming dependency)
    const incomingTypes = new Set<string>(
      (versionWithDag.dependencies || []).map((d) => d.successorTaskTypeCode),
    );

    // Map: taskTypeCode -> taskId
    const taskTypeToId = new Map<string, string>();

    // 3. Instantiate concrete Tasks & TaskInstances
    for (const tdef of versionWithDag.tasks || []) {
      const taskId = `tsk_${uuidv4()}`;
      const taskInstanceId = `tinst_${uuidv4()}`;
      const isInitiallyBlocked = incomingTypes.has(tdef.taskTypeCode);
      const initialStatus = isInitiallyBlocked ? "BLOCKED" : "OPEN";

      taskTypeToId.set(tdef.taskTypeCode, taskId);

      // Persist in work_mgmt_tasks_v2
      await tx.insert(scmLogicalTasks).values({
        taskId,
        taskType: tdef.taskTypeCode,
        subjectType: input.subjectType,
        subjectId: input.subjectId,
        priority: tdef.defaultPriority,
        ownerUserId: null,
        ownerTeamId: tdef.defaultCandidateTeam || null,
        deadline: null,
        status: initialStatus,
        resultJson: null,
        createdAt: now,
        completedAt: null,
        version: 1,
      });

      // Persist in wf_engine_task_instances_v2
      await tx.insert(scmWorkflowTaskInstances).values({
        taskInstanceId,
        workflowInstanceId: instanceId,
        taskDefinitionId: tdef.taskDefinitionId,
        taskId,
        taskTypeCode: tdef.taskTypeCode,
        status: initialStatus,
        executionResultJson: null,
        startedAt: initialStatus === "OPEN" ? nowIso : null,
        completedAt: null,
      });

      createdTasks.push({
        taskInstanceId,
        taskId,
        taskTypeCode: tdef.taskTypeCode,
        status: initialStatus,
      });
    }

    // 4. Instantiate concrete Task Dependencies
    for (const depDef of versionWithDag.dependencies || []) {
      const predTaskId = taskTypeToId.get(depDef.predecessorTaskTypeCode);
      const succTaskId = taskTypeToId.get(depDef.successorTaskTypeCode);

      if (predTaskId && succTaskId) {
        await tx.insert(scmLogicalTaskDependencies).values({
          dependencyId: `tdep_${uuidv4()}`,
          predecessorTaskId: predTaskId,
          successorTaskId: succTaskId,
          dependencyType: depDef.dependencyType,
          status: "BLOCKING",
        });
      }
    }

    // 5. Enqueue Domain Event in Outbox
    await outboxBus.enqueueEvents(
      [
        {
          eventId: `evt_${uuidv4()}`,
          eventType: "workflow_engine.WorkflowInstanceStarted.v2",
          schemaVersion: 2,
          producerContext: "workflow_engine",
          aggregateType: "WorkflowInstance",
          aggregateId: instanceId,
          aggregateVersion: 1,
          correlationId: `corr_${uuidv4()}`,
          causationId: `cmd_instantiate_wf_${input.subjectId}`,
          actor,
          occurredAt: nowIso,
          payload: {
            instanceId,
            workflowDefinitionId: defId,
            workflowVersionId: activeVersionId,
            subjectType: input.subjectType,
            subjectId: input.subjectId,
            tasksCount: createdTasks.length,
          },
        },
      ],
      tx,
    );
  });

  await outboxBus.relayPendingEvents();

  return {
    instanceId,
    workflowDefinitionId: defId!,
    workflowVersionId: activeVersionId,
    subjectType: input.subjectType,
    subjectId: input.subjectId,
    status: "RUNNING",
    variables: input.variables || {},
    startedAt: nowIso,
    completedAt: null,
    version: 1,
    tasks: createdTasks,
  };
}

/**
 * Retrieves a workflow instance together with all instantiated task records.
 */
export async function getWorkflowInstanceById(
  instanceId: string,
): Promise<WorkflowInstanceRecord> {
  const instRows = await db
    .select()
    .from(scmWorkflowInstances)
    .where(eq(scmWorkflowInstances.instanceId, instanceId))
    .limit(1);

  assertInvariant(
    instRows.length > 0,
    "workflow_engine",
    "WORKFLOW_INSTANCE_NOT_FOUND",
    `WorkflowInstance '${instanceId}' not found`,
  );

  const inst = instRows[0];
  const taskRows = await db
    .select()
    .from(scmWorkflowTaskInstances)
    .where(eq(scmWorkflowTaskInstances.workflowInstanceId, instanceId));

  return {
    instanceId: inst.instanceId,
    workflowDefinitionId: inst.workflowDefinitionId,
    workflowVersionId: inst.workflowVersionId,
    subjectType: inst.subjectType as WorkflowInstanceRecord["subjectType"],
    subjectId: inst.subjectId,
    status: inst.status as WorkflowInstanceRecord["status"],
    variables: JSON.parse(inst.variablesJson),
    startedAt: inst.startedAt,
    completedAt: inst.completedAt,
    version: inst.version,
    tasks: taskRows.map((t) => ({
      taskInstanceId: t.taskInstanceId,
      taskId: t.taskId,
      taskTypeCode: t.taskTypeCode,
      status: t.status,
      startedAt: t.startedAt,
      completedAt: t.completedAt,
    })),
  };
}
