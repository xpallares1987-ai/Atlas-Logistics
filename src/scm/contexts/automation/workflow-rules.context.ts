/**
 * @file workflow-rules.context.ts
 * @description Barrel re-exporting definitions, decision-table evaluation, and workflow runtime
 * orchestration for the SCM Automation context (`workflow-rules/`).
 * @module @atlas/scm/contexts/automation/workflow-rules
 */

export type {
  HitPolicy,
  DecisionRuleRow,
  DecisionEvaluationRecord,
  WorkflowNodeType,
  ActivityNodeDef,
  SequenceFlowDef,
  WorkflowStateReadModel,
} from "./workflow-rules/definitions.js";

export {
  CANONICAL_WORKFLOW_NODES,
  CANONICAL_SEQUENCE_FLOWS,
  ensureAutomationDefinitionsSeeded,
  resolveModeAwareNodeText,
} from "./workflow-rules/definitions.js";

export {
  evaluateDecisionTable,
  publishDecisionTableVersion,
  listDecisionDefinitions,
  getDecisionEvaluationsForShipment,
} from "./workflow-rules/decision-tables.js";

export {
  initializeWorkflowForShipment,
  buildWorkflowStateReadModel,
  getWorkflowStateForShipment,
  toggleWorkflowInstanceState,
  advanceWorkflowTokenForShipment,
  registerAutomationSubscribers,
} from "./workflow-rules/workflow-runtime.js";
