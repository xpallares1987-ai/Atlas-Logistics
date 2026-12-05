/**
 * @file workflow-engine.context.ts
 * @description Barrel re-exporting Workflow Engine definitions, runtime instances, and seed specifications.
 * @module scm/contexts/workflow-engine
 * @see docs/architecture/README.md
 */

export type {
  WorkflowDefinitionRecord,
  WorkflowVersionRecord,
  TaskDefinitionRecord,
  DependencyDefinitionRecord,
  WorkflowInstanceRecord,
} from "./types-and-definitions.js";
export {
  assertVersionIsDAG,
  createWorkflowDefinition,
  createWorkflowDefinitionVersion,
  addTaskDefinitionToVersion,
  addDependencyDefinitionToVersion,
  publishWorkflowDefinitionVersion,
  getWorkflowVersionWithDAG,
  listWorkflowDefinitions,
} from "./types-and-definitions.js";

export {
  instantiateWorkflow,
  getWorkflowInstanceById,
} from "./runtime-instances.js";

export type { StandardWorkflowSeedSpec } from "./seed-specs.js";
export {
  STANDARD_WORKFLOW_SEED_SPECS,
  seedStandardWorkflowDefinitions,
} from "./seed-specs.js";
