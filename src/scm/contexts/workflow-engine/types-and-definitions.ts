/**
 * @file types-and-definitions.ts
 * @description Workflow definition, versioning, DAG validation, and publication commands.
 * @module scm/contexts/workflow-engine/types-and-definitions
 * @see docs/architecture/README.md
 */

import { v4 as uuidv4 } from "uuid";
import { and, eq, desc } from "drizzle-orm";
import { db } from "../../../db/index.js";
import {
  scmWorkflowEngineDefinitionsV2 as scmWorkflowDefinitions,
  scmWorkflowEngineDefinitionVersionsV2 as scmWorkflowDefinitionVersions,
  scmWorkflowEngineTaskDefinitionsV2 as scmWorkflowTaskDefinitions,
  scmWorkflowEngineDependencyDefinitionsV2 as scmWorkflowDependencyDefinitions,
} from "../../../db/schema/scm_workflow_engine_sqlite.js";
import { SubjectType } from "../../../db/schema/scm_entities_sqlite.js";
import {
  DomainInvariantError,
  SecurityActorContext,
  DEFAULT_OPERATOR_ACTOR,
  assertInvariant,
} from "../../kernel/primitives.js";
import { outboxBus } from "../../kernel/outbox-bus.js";

// ==== 1. WORKFLOW ENGINE DOMAIN TYPES ====

export interface WorkflowDefinitionRecord {
  workflowDefinitionId: string;
  definitionKey: string;
  name: string;
  description?: string | null;
  category: string;
  serviceMode: string;
  status: string;
  activeVersionId?: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface WorkflowVersionRecord {
  workflowVersionId: string;
  workflowDefinitionId: string;
  versionNumber: number;
  status: string;
  triggerEventType: string;
  matchCondition: Record<string, unknown>;
  publishedAt?: string | null;
  createdBy: string;
  createdAt: Date;
  tasks?: TaskDefinitionRecord[];
  dependencies?: DependencyDefinitionRecord[];
}

export interface TaskDefinitionRecord {
  taskDefinitionId: string;
  workflowVersionId: string;
  taskTypeCode: string;
  title: string;
  description?: string | null;
  defaultPriority: "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";
  defaultCandidateRole?: string | null;
  defaultCandidateTeam?: string | null;
  slaDurationMinutes?: number | null;
  requiredInputKeys: string[];
  isMilestoneTrigger: boolean;
  sequenceHint: number;
}

export interface DependencyDefinitionRecord {
  dependencyDefinitionId: string;
  workflowVersionId: string;
  predecessorTaskTypeCode: string;
  successorTaskTypeCode: string;
  dependencyType: "FINISH_TO_START" | "EVENT_REQUIRED" | "APPROVAL_REQUIRED";
  conditionJson?: string | null;
}

export interface WorkflowInstanceRecord {
  instanceId: string;
  workflowDefinitionId: string;
  workflowVersionId: string;
  subjectType: SubjectType;
  subjectId: string;
  status: "PENDING" | "RUNNING" | "SUSPENDED" | "COMPLETED" | "CANCELLED";
  variables: Record<string, unknown>;
  startedAt: string;
  completedAt?: string | null;
  version: number;
  tasks: Array<{
    taskInstanceId: string;
    taskId: string;
    taskTypeCode: string;
    status: string;
    startedAt?: string | null;
    completedAt?: string | null;
  }>;
}

// ==== 2. DAG VALIDATION ====

/**
 * Validates that all dependency definitions within a version form a strict DAG (no directed cycles).
 */
export async function assertVersionIsDAG(versionId: string): Promise<void> {
  const deps = await db
    .select()
    .from(scmWorkflowDependencyDefinitions)
    .where(eq(scmWorkflowDependencyDefinitions.workflowVersionId, versionId));

  const adj = new Map<string, string[]>();
  const nodes = new Set<string>();

  for (const dep of deps) {
    nodes.add(dep.predecessorTaskTypeCode);
    nodes.add(dep.successorTaskTypeCode);

    // Immediate self cycle
    assertInvariant(
      dep.predecessorTaskTypeCode !== dep.successorTaskTypeCode,
      "workflow_engine",
      "WORKFLOW_DAG_SELF_CYCLE",
      `Task type '${dep.predecessorTaskTypeCode}' cannot depend on itself`,
    );

    const list = adj.get(dep.predecessorTaskTypeCode) || [];
    list.push(dep.successorTaskTypeCode);
    adj.set(dep.predecessorTaskTypeCode, list);
  }

  // BFS / DFS cycle detection for each node
  for (const startNode of nodes) {
    const queue = [...(adj.get(startNode) || [])];
    const visited = new Set<string>(queue);

    while (queue.length > 0) {
      const curr = queue.shift()!;
      if (curr === startNode) {
        throw new DomainInvariantError(
          "workflow_engine",
          "WORKFLOW_DAG_CYCLE_DETECTED",
          `Cycle detected in Workflow Definition Version '${versionId}': Node '${startNode}' is reachable from its own successors. Workflow definitions must be strict DAGs.`,
        );
      }
      const nexts = adj.get(curr) || [];
      for (const n of nexts) {
        if (!visited.has(n)) {
          visited.add(n);
          queue.push(n);
        }
      }
    }
  }
}

// ==== 3. WORKFLOW DEFINITION CRUD & VERSIONING ====

/**
 * Creates a workflow definition or returns the existing record for the given key.
 */
export async function createWorkflowDefinition(
  input: {
    definitionKey: string;
    name: string;
    description?: string;
    category: string;
    serviceMode?: string;
  },
  _actor: SecurityActorContext = DEFAULT_OPERATOR_ACTOR,
): Promise<WorkflowDefinitionRecord> {
  const existing = await db
    .select()
    .from(scmWorkflowDefinitions)
    .where(eq(scmWorkflowDefinitions.definitionKey, input.definitionKey))
    .limit(1);

  if (existing.length > 0) {
    const row = existing[0];
    return {
      ...row,
      createdAt: new Date(row.createdAt),
      updatedAt: new Date(row.updatedAt),
    };
  }

  const workflowDefinitionId = `wfd_${uuidv4()}`;
  const now = new Date();

  const record = {
    workflowDefinitionId,
    definitionKey: input.definitionKey,
    name: input.name,
    description: input.description || null,
    category: input.category,
    serviceMode: input.serviceMode || "ALL",
    status: "ACTIVE",
    activeVersionId: null,
    createdAt: now,
    updatedAt: now,
  };

  await db.insert(scmWorkflowDefinitions).values({
    ...record,
    createdAt: now,
    updatedAt: now,
  });

  return record;
}

/**
 * Creates a new incremental DRAFT version under an existing workflow definition.
 */
export async function createWorkflowDefinitionVersion(
  input: {
    workflowDefinitionId: string;
    triggerEventType?: string;
    matchCondition?: Record<string, unknown>;
  },
  actor: SecurityActorContext = DEFAULT_OPERATOR_ACTOR,
): Promise<WorkflowVersionRecord> {
  const defRows = await db
    .select()
    .from(scmWorkflowDefinitions)
    .where(
      eq(
        scmWorkflowDefinitions.workflowDefinitionId,
        input.workflowDefinitionId,
      ),
    )
    .limit(1);

  assertInvariant(
    defRows.length > 0,
    "workflow_engine",
    "WORKFLOW_DEFINITION_NOT_FOUND",
    `WorkflowDefinition '${input.workflowDefinitionId}' not found`,
  );

  const existingVersions = await db
    .select()
    .from(scmWorkflowDefinitionVersions)
    .where(
      eq(
        scmWorkflowDefinitionVersions.workflowDefinitionId,
        input.workflowDefinitionId,
      ),
    )
    .orderBy(desc(scmWorkflowDefinitionVersions.versionNumber));

  const nextVersionNumber =
    existingVersions.length > 0 ? existingVersions[0].versionNumber + 1 : 1;
  const workflowVersionId = `wfver_${uuidv4()}`;
  const now = new Date();

  const record: WorkflowVersionRecord = {
    workflowVersionId,
    workflowDefinitionId: input.workflowDefinitionId,
    versionNumber: nextVersionNumber,
    status: "DRAFT",
    triggerEventType:
      input.triggerEventType || "transport_planning.RoutePlanned.v2",
    matchCondition: input.matchCondition || {},
    publishedAt: null,
    createdBy: actor.userId,
    createdAt: now,
    tasks: [],
    dependencies: [],
  };

  await db.insert(scmWorkflowDefinitionVersions).values({
    workflowVersionId,
    workflowDefinitionId: input.workflowDefinitionId,
    versionNumber: nextVersionNumber,
    status: "DRAFT",
    triggerEventType: record.triggerEventType,
    matchConditionJson: JSON.stringify(record.matchCondition),
    publishedAt: null,
    createdBy: actor.userId,
    createdAt: now,
  });

  return record;
}

/**
 * Adds a task template node to a mutable DRAFT workflow definition version.
 */
export async function addTaskDefinitionToVersion(
  input: {
    workflowVersionId: string;
    taskTypeCode: string;
    title: string;
    description?: string;
    defaultPriority?: "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";
    defaultCandidateRole?: string;
    defaultCandidateTeam?: string;
    slaDurationMinutes?: number;
    requiredInputKeys?: string[];
    isMilestoneTrigger?: boolean;
    sequenceHint?: number;
  },
  _actor: SecurityActorContext = DEFAULT_OPERATOR_ACTOR,
): Promise<TaskDefinitionRecord> {
  const verRows = await db
    .select()
    .from(scmWorkflowDefinitionVersions)
    .where(
      eq(
        scmWorkflowDefinitionVersions.workflowVersionId,
        input.workflowVersionId,
      ),
    )
    .limit(1);

  assertInvariant(
    verRows.length > 0,
    "workflow_engine",
    "WORKFLOW_VERSION_NOT_FOUND",
    `WorkflowVersion '${input.workflowVersionId}' not found`,
  );

  // Invariant: PUBLISHED or SUPERSEDED versions are strictly immutable
  assertInvariant(
    verRows[0].status === "DRAFT",
    "workflow_engine",
    "WORKFLOW_VERSION_IMMUTABLE",
    `Cannot add task: WorkflowVersion '${input.workflowVersionId}' is in status '${verRows[0].status}' and cannot be modified.`,
  );

  const taskDefinitionId = `tdef_${uuidv4()}`;
  const record: TaskDefinitionRecord = {
    taskDefinitionId,
    workflowVersionId: input.workflowVersionId,
    taskTypeCode: input.taskTypeCode,
    title: input.title,
    description: input.description || null,
    defaultPriority: input.defaultPriority || "MEDIUM",
    defaultCandidateRole: input.defaultCandidateRole || null,
    defaultCandidateTeam: input.defaultCandidateTeam || null,
    slaDurationMinutes: input.slaDurationMinutes || 480,
    requiredInputKeys: input.requiredInputKeys || [],
    isMilestoneTrigger: Boolean(input.isMilestoneTrigger),
    sequenceHint: input.sequenceHint || 1,
  };

  await db.insert(scmWorkflowTaskDefinitions).values({
    taskDefinitionId,
    workflowVersionId: input.workflowVersionId,
    taskTypeCode: input.taskTypeCode,
    title: input.title,
    description: input.description || null,
    defaultPriority: record.defaultPriority,
    defaultCandidateRole: record.defaultCandidateRole,
    defaultCandidateTeam: record.defaultCandidateTeam,
    slaDurationMinutes: record.slaDurationMinutes,
    requiredInputKeysJson: JSON.stringify(record.requiredInputKeys),
    isMilestoneTrigger: record.isMilestoneTrigger ? 1 : 0,
    sequenceHint: record.sequenceHint,
  });

  return record;
}

/**
 * Adds a directed dependency edge to a DRAFT workflow version and verifies DAG acyclicity.
 */
export async function addDependencyDefinitionToVersion(
  input: {
    workflowVersionId: string;
    predecessorTaskTypeCode: string;
    successorTaskTypeCode: string;
    dependencyType?: "FINISH_TO_START" | "EVENT_REQUIRED" | "APPROVAL_REQUIRED";
    conditionJson?: string;
  },
  _actor: SecurityActorContext = DEFAULT_OPERATOR_ACTOR,
): Promise<DependencyDefinitionRecord> {
  const verRows = await db
    .select()
    .from(scmWorkflowDefinitionVersions)
    .where(
      eq(
        scmWorkflowDefinitionVersions.workflowVersionId,
        input.workflowVersionId,
      ),
    )
    .limit(1);

  assertInvariant(
    verRows.length > 0,
    "workflow_engine",
    "WORKFLOW_VERSION_NOT_FOUND",
    `WorkflowVersion '${input.workflowVersionId}' not found`,
  );

  assertInvariant(
    verRows[0].status === "DRAFT",
    "workflow_engine",
    "WORKFLOW_VERSION_IMMUTABLE",
    `Cannot add dependency: WorkflowVersion '${input.workflowVersionId}' is in status '${verRows[0].status}' and cannot be modified.`,
  );

  const dependencyDefinitionId = `depdef_${uuidv4()}`;
  const record: DependencyDefinitionRecord = {
    dependencyDefinitionId,
    workflowVersionId: input.workflowVersionId,
    predecessorTaskTypeCode: input.predecessorTaskTypeCode,
    successorTaskTypeCode: input.successorTaskTypeCode,
    dependencyType: input.dependencyType || "FINISH_TO_START",
    conditionJson: input.conditionJson || null,
  };

  await db.insert(scmWorkflowDependencyDefinitions).values({
    dependencyDefinitionId,
    workflowVersionId: input.workflowVersionId,
    predecessorTaskTypeCode: input.predecessorTaskTypeCode,
    successorTaskTypeCode: input.successorTaskTypeCode,
    dependencyType: record.dependencyType,
    conditionJson: record.conditionJson,
  });

  // Verify that adding this edge did not introduce a cycle into the draft version
  await assertVersionIsDAG(input.workflowVersionId);

  return record;
}

/**
 * Publishes a validated workflow version, superseding prior published versions atomically.
 */
export async function publishWorkflowDefinitionVersion(
  versionId: string,
  actor: SecurityActorContext = DEFAULT_OPERATOR_ACTOR,
): Promise<WorkflowVersionRecord> {
  const verRows = await db
    .select()
    .from(scmWorkflowDefinitionVersions)
    .where(eq(scmWorkflowDefinitionVersions.workflowVersionId, versionId))
    .limit(1);

  assertInvariant(
    verRows.length > 0,
    "workflow_engine",
    "WORKFLOW_VERSION_NOT_FOUND",
    `WorkflowVersion '${versionId}' not found`,
  );

  const version = verRows[0];
  if (version.status === "PUBLISHED") {
    return getWorkflowVersionWithDAG(versionId);
  }

  // 1. Verify DAG integrity before publication
  await assertVersionIsDAG(versionId);

  // 2. Verify it has at least one task definition
  const tasks = await db
    .select()
    .from(scmWorkflowTaskDefinitions)
    .where(eq(scmWorkflowTaskDefinitions.workflowVersionId, versionId));

  assertInvariant(
    tasks.length > 0,
    "workflow_engine",
    "WORKFLOW_EMPTY_TASKS",
    `Cannot publish WorkflowVersion '${versionId}': version has no task definitions`,
  );

  const nowIso = new Date().toISOString();

  // 3. Mark previous published versions as SUPERSEDED and set this one to PUBLISHED
  await db.transaction(async (tx) => {
    await tx
      .update(scmWorkflowDefinitionVersions)
      .set({ status: "SUPERSEDED" })
      .where(
        and(
          eq(
            scmWorkflowDefinitionVersions.workflowDefinitionId,
            version.workflowDefinitionId,
          ),
          eq(scmWorkflowDefinitionVersions.status, "PUBLISHED"),
        ),
      );

    await tx
      .update(scmWorkflowDefinitionVersions)
      .set({
        status: "PUBLISHED",
        publishedAt: nowIso,
      })
      .where(eq(scmWorkflowDefinitionVersions.workflowVersionId, versionId));

    await tx
      .update(scmWorkflowDefinitions)
      .set({
        activeVersionId: versionId,
        updatedAt: new Date(),
      })
      .where(
        eq(
          scmWorkflowDefinitions.workflowDefinitionId,
          version.workflowDefinitionId,
        ),
      );

    // Enqueue Domain Event
    await outboxBus.enqueueEvents(
      [
        {
          eventId: `evt_${uuidv4()}`,
          eventType: "workflow_engine.WorkflowDefinitionPublished.v2",
          schemaVersion: 2,
          producerContext: "workflow_engine",
          aggregateType: "WorkflowDefinition",
          aggregateId: version.workflowDefinitionId,
          aggregateVersion: version.versionNumber,
          correlationId: `corr_${uuidv4()}`,
          causationId: `cmd_publish_version_${versionId}`,
          actor,
          occurredAt: nowIso,
          payload: {
            workflowDefinitionId: version.workflowDefinitionId,
            workflowVersionId: versionId,
            versionNumber: version.versionNumber,
            taskCount: tasks.length,
          },
        },
      ],
      tx,
    );
  });

  await outboxBus.relayPendingEvents();

  return getWorkflowVersionWithDAG(versionId);
}

/**
 * Loads a workflow definition version along with its ordered task nodes and dependency edges.
 */
export async function getWorkflowVersionWithDAG(
  versionId: string,
): Promise<WorkflowVersionRecord> {
  const verRows = await db
    .select()
    .from(scmWorkflowDefinitionVersions)
    .where(eq(scmWorkflowDefinitionVersions.workflowVersionId, versionId))
    .limit(1);

  assertInvariant(
    verRows.length > 0,
    "workflow_engine",
    "WORKFLOW_VERSION_NOT_FOUND",
    `WorkflowVersion '${versionId}' not found`,
  );

  const ver = verRows[0];
  const [tasks, deps] = await Promise.all([
    db
      .select()
      .from(scmWorkflowTaskDefinitions)
      .where(eq(scmWorkflowTaskDefinitions.workflowVersionId, versionId))
      .orderBy(scmWorkflowTaskDefinitions.sequenceHint),
    db
      .select()
      .from(scmWorkflowDependencyDefinitions)
      .where(eq(scmWorkflowDependencyDefinitions.workflowVersionId, versionId)),
  ]);

  return {
    workflowVersionId: ver.workflowVersionId,
    workflowDefinitionId: ver.workflowDefinitionId,
    versionNumber: ver.versionNumber,
    status: ver.status,
    triggerEventType: ver.triggerEventType,
    matchCondition: JSON.parse(ver.matchConditionJson),
    publishedAt: ver.publishedAt,
    createdBy: ver.createdBy,
    createdAt: new Date(ver.createdAt),
    tasks: tasks.map((t) => ({
      taskDefinitionId: t.taskDefinitionId,
      workflowVersionId: t.workflowVersionId,
      taskTypeCode: t.taskTypeCode,
      title: t.title,
      description: t.description,
      defaultPriority:
        t.defaultPriority as TaskDefinitionRecord["defaultPriority"],
      defaultCandidateRole: t.defaultCandidateRole,
      defaultCandidateTeam: t.defaultCandidateTeam,
      slaDurationMinutes: t.slaDurationMinutes,
      requiredInputKeys: JSON.parse(t.requiredInputKeysJson),
      isMilestoneTrigger: Boolean(t.isMilestoneTrigger),
      sequenceHint: t.sequenceHint,
    })),
    dependencies: deps.map((d) => ({
      dependencyDefinitionId: d.dependencyDefinitionId,
      workflowVersionId: d.workflowVersionId,
      predecessorTaskTypeCode: d.predecessorTaskTypeCode,
      successorTaskTypeCode: d.successorTaskTypeCode,
      dependencyType:
        d.dependencyType as DependencyDefinitionRecord["dependencyType"],
      conditionJson: d.conditionJson,
    })),
  };
}

/**
 * Lists all registered workflow definitions ordered alphabetically by name.
 */
export async function listWorkflowDefinitions(): Promise<
  WorkflowDefinitionRecord[]
> {
  const rows = await db
    .select()
    .from(scmWorkflowDefinitions)
    .orderBy(scmWorkflowDefinitions.name);

  return rows.map((r) => ({
    ...r,
    createdAt: new Date(r.createdAt),
    updatedAt: new Date(r.updatedAt),
  }));
}
