/**
 * @file definitions.ts
 * @description Canonical workflow topology, decision table interfaces, and deterministic
 * seeding routines for the SCM Automation context (`workflow-rules/`).
 * @module @atlas/scm/contexts/automation/workflow-rules/definitions
 */

import { db } from "../../../../db/index.js";
import {
  scmWorkflowDefinitions,
  scmDecisionDefinitions,
} from "../../../../db/schema/scm_foundation.js";
import { resolveTransportModeFamily } from "../../../kernel/transport-mode.js";

/**
 * Node 4 of the canonical freight process is the pre-departure weight/cut-off
 * checkpoint. Its wording is SOLAS VGM for Ocean only; Air and Ground receive
 * their own regulatory checkpoint text (the node id stays stable).
 */
export function resolveModeAwareNodeText(
  node: { nodeId: string; label: string; description: string },
  serviceMode?: string | null,
): { label: string; description: string } {
  if (node.nodeId !== "NODE_WAIT_VGM_GATEIN") {
    return { label: node.label, description: node.description };
  }
  const family = resolveTransportModeFamily(serviceMode);
  if (family === "AIR") {
    return {
      label: "4. Lodge-In & Security Screening (e-AWB)",
      description:
        "Espera aceptación en terminal aérea, peso tasable IATA y screening de seguridad (SPX). SOLAS VGM no aplica.",
    };
  }
  if (family === "ROAD") {
    return {
      label: "4. Carga de Vehículo & Peso Bruto / Ejes (e-CMR)",
      description:
        "Espera confirmación de carga, peso bruto vehicular y por eje, y emisión de e-CMR. SOLAS VGM no aplica.",
    };
  }
  return { label: node.label, description: node.description };
}

let automationDefsSeeded = false;

export type HitPolicy = "UNIQUE" | "FIRST" | "PRIORITY" | "COLLECT";

export interface DecisionRuleRow {
  rowId: string;
  priorityOrder: number;
  conditions: Record<string, unknown>;
  outputs: Record<string, unknown>;
  ruleAnnotation: string;
}

export interface DecisionEvaluationRecord {
  evaluationId: string;
  decisionKey: string;
  versionNumber: number;
  shipmentId: string;
  inputsSnapshot: Record<string, unknown>;
  matchedRowIds: string[];
  ruleAnnotations: string[];
  outputSnapshot: Record<string, unknown>;
  callerContext: string;
  correlationId: string;
  evaluatedAt: string;
}

export type WorkflowNodeType =
  | "START_EVENT"
  | "CALL_DECISION_RULE"
  | "HUMAN_TASK"
  | "EXCLUSIVE_GATEWAY"
  | "WAIT_FOR_DOMAIN_EVENT"
  | "SERVICE_COMMAND"
  | "END_EVENT";

export interface ActivityNodeDef {
  nodeId: string;
  sequenceOrder: number;
  nodeType: WorkflowNodeType;
  label: string;
  decisionKey?: string;
  expectedEventCode?: string;
  description: string;
}

export interface SequenceFlowDef {
  flowId: string;
  sourceNodeId: string;
  targetNodeId: string;
  conditionExpression?: string;
  isDefaultFlow?: boolean;
}

export interface WorkflowStateReadModel {
  processInstanceId: string;
  processKey: string;
  versionNumber: number;
  state:
    | "RUNNING"
    | "SUSPENDED"
    | "BLOCKED_AT_GATEWAY"
    | "COMPLETED"
    | "TERMINATED";
  currentNodeId: string;
  currentNodeLabel: string;
  blockingReason?: string | null;
  nodes: Array<{
    nodeId: string;
    sequenceOrder: number;
    nodeType: WorkflowNodeType;
    label: string;
    description: string;
    decisionKey?: string;
    status: "COMPLETED" | "ACTIVE" | "BLOCKED" | "PENDING";
  }>;
  availableUserCommands: string[];
  variablesSnapshot: Record<string, unknown>;
  updatedAt: string;
}

export const CANONICAL_WORKFLOW_NODES: ActivityNodeDef[] = [
  {
    nodeId: "NODE_START",
    sequenceOrder: 1,
    nodeType: "START_EVENT",
    label: "1. Apertura de Expediente",
    description: "Inicio del proceso operativo tras ShipmentCreated.",
  },
  {
    nodeId: "NODE_DECISION_ASSIGN",
    sequenceOrder: 2,
    nodeType: "CALL_DECISION_RULE",
    label: "2. Regla de Asignación Operativa",
    decisionKey: "DECISION_OPERATIONAL_ASSIGNMENT",
    description:
      "Evalúa Decision Table para asignar Mesa Especialista (HazMat / Reefer / Ocean / Air).",
  },
  {
    nodeId: "NODE_WAIT_ROUTE_CARGO",
    sequenceOrder: 3,
    nodeType: "WAIT_FOR_DOMAIN_EVENT",
    label: "3. Planificación de Ruta & Manifiesto Cargo",
    expectedEventCode: "RouteVersionPublished+CargoDeclared",
    description:
      "Espera publicación de RoutePlan (v1+) y declaración de jerarquía Cargo -> Packages -> Goods.",
  },
  {
    nodeId: "NODE_WAIT_VGM_GATEIN",
    sequenceOrder: 4,
    nodeType: "WAIT_FOR_DOMAIN_EVENT",
    label: "4. Gate-In & Certificación SOLAS VGM",
    expectedEventCode: "VGM_VERIFIED",
    description:
      "Espera confirmación física de Gate-In portuario y pesaje SOLAS VGM certificado.",
  },
  {
    nodeId: "NODE_GATEWAY_DQ_EXPORT",
    sequenceOrder: 5,
    nodeType: "EXCLUSIVE_GATEWAY",
    label: "5. Gateway Calidad (DQ Gate) & Regla Embarque",
    decisionKey: "DECISION_EXPORT_RELEASE_GATE",
    description:
      "Bloquea el avance si Data Quality Gate está en BLOCKED o falta aprobación obligatoria.",
  },
  {
    nodeId: "NODE_WAIT_CUSTOMS_RELEASE",
    sequenceOrder: 6,
    nodeType: "WAIT_FOR_DOMAIN_EVENT",
    label: "6. Despacho Aduanero & Levante",
    expectedEventCode: "CUSTOMS_RELEASED",
    description:
      "Espera levante aduanero (CUSTOMS_RELEASED) con gestión automática de Stop-Clock SLA.",
  },
  {
    nodeId: "NODE_END_CLOSURE_READY",
    sequenceOrder: 7,
    nodeType: "END_EVENT",
    label: "7. Entrega Final & Cierre Operativo",
    description:
      "Proceso completado y listo para liquidación financiera y cierre (ShipmentClosed).",
  },
];

export const CANONICAL_SEQUENCE_FLOWS: SequenceFlowDef[] = [
  {
    flowId: "FL-01",
    sourceNodeId: "NODE_START",
    targetNodeId: "NODE_DECISION_ASSIGN",
    isDefaultFlow: true,
  },
  {
    flowId: "FL-02",
    sourceNodeId: "NODE_DECISION_ASSIGN",
    targetNodeId: "NODE_WAIT_ROUTE_CARGO",
    isDefaultFlow: true,
  },
  {
    flowId: "FL-03",
    sourceNodeId: "NODE_WAIT_ROUTE_CARGO",
    targetNodeId: "NODE_WAIT_VGM_GATEIN",
    isDefaultFlow: true,
  },
  {
    flowId: "FL-04",
    sourceNodeId: "NODE_WAIT_VGM_GATEIN",
    targetNodeId: "NODE_GATEWAY_DQ_EXPORT",
    isDefaultFlow: true,
  },
  {
    flowId: "FL-05",
    sourceNodeId: "NODE_GATEWAY_DQ_EXPORT",
    targetNodeId: "NODE_WAIT_CUSTOMS_RELEASE",
    conditionExpression:
      "dataQualityGate != 'BLOCKED' && gateDecision != 'BLOCK_RELEASE'",
  },
  {
    flowId: "FL-06",
    sourceNodeId: "NODE_WAIT_CUSTOMS_RELEASE",
    targetNodeId: "NODE_END_CLOSURE_READY",
    isDefaultFlow: true,
  },
];

export async function ensureAutomationDefinitionsSeeded(): Promise<void> {
  if (automationDefsSeeded) return;

  const now = new Date();

  const assignRows: DecisionRuleRow[] = [
    {
      rowId: "R-ASSIGN-01",
      priorityOrder: 1,
      conditions: { hasDangerousGoods: true },
      outputs: {
        assignedTeamId: "team_dg_hazmat_desk",
        assignedRole: "HAZMAT_IMO_SPECIALIST",
        priorityTier: "CRITICAL_VIP",
        mandatoryChecklistCode: "CHK_IMDG_IATA_DGR",
      },
      ruleAnnotation:
        "Mercancía Peligrosa (IMO/ADR/DGR) detectada: asignación obligatoria a mesa especialista HazMat.",
    },
    {
      rowId: "R-ASSIGN-02",
      priorityOrder: 2,
      conditions: { hasTemperatureControl: true },
      outputs: {
        assignedTeamId: "team_reefer_pharma_desk",
        assignedRole: "COLD_CHAIN_COORDINATOR",
        priorityTier: "HIGH_PRIORITY",
        mandatoryChecklistCode: "CHK_ATP_REEFER_PRECOOL",
      },
      ruleAnnotation:
        "Carga con control de temperatura activa: asignación a mesa Cold Chain & Reefer.",
    },
    {
      rowId: "R-ASSIGN-03",
      priorityOrder: 3,
      conditions: { serviceMode: "SEA", direction: "IMPORT" },
      outputs: {
        assignedTeamId: "team_ocean_import_bcn",
        assignedRole: "OCEAN_IMPORT_TRAFFIC",
        priorityTier: "STANDARD",
        mandatoryChecklistCode: "CHK_FCL_IMPORT_MANIFEST",
      },
      ruleAnnotation:
        "Tráfico Marítimo de Importación estándar asignado a Ocean Import Desk.",
    },
    {
      rowId: "R-ASSIGN-04",
      priorityOrder: 4,
      conditions: { serviceMode: "AIR" },
      outputs: {
        assignedTeamId: "team_airfreight_ops",
        assignedRole: "AIR_OPERATIONS_AGENT",
        priorityTier: "HIGH_PRIORITY",
        mandatoryChecklistCode: "CHK_AWB_SECURITY_SPX",
      },
      ruleAnnotation:
        "Tráfico Aéreo asignado a Airfreight Desk con control de seguridad SPX.",
    },
    {
      rowId: "R-ASSIGN-DEFAULT",
      priorityOrder: 99,
      conditions: {},
      outputs: {
        assignedTeamId: "team_multimodal_ops",
        assignedRole: "OPERATIONS_COORDINATOR",
        priorityTier: "STANDARD",
        mandatoryChecklistCode: "CHK_GENERAL_CARGO",
      },
      ruleAnnotation:
        "Regla fallback por defecto: coordinación operativa general multimodal.",
    },
  ];

  await db
    .insert(scmDecisionDefinitions)
    .values({
      id: "ddef_operational_assignment_v1",
      decisionKey: "DECISION_OPERATIONAL_ASSIGNMENT",
      title: "Matriz de Asignación de Equipo Operativo y Checklist",
      description:
        "Determina automáticamente el equipo propietario, rol especialista y checklist obligatorio según modo, dirección y naturaleza de la mercancía (DG / Reefer).",
      versionNumber: 1,
      status: "ACTIVE",
      hitPolicy: "FIRST",
      inputColumnsJson: JSON.stringify([
        { fieldName: "serviceMode", dataType: "ENUM" },
        { fieldName: "direction", dataType: "ENUM" },
        { fieldName: "hasDangerousGoods", dataType: "BOOLEAN" },
        { fieldName: "hasTemperatureControl", dataType: "BOOLEAN" },
      ]),
      outputColumnsJson: JSON.stringify([
        { fieldName: "assignedTeamId", dataType: "STRING" },
        { fieldName: "assignedRole", dataType: "STRING" },
        { fieldName: "priorityTier", dataType: "ENUM" },
        { fieldName: "mandatoryChecklistCode", dataType: "STRING" },
      ]),
      rulesRowsJson: JSON.stringify(assignRows),
      updatedAt: now,
    })
    .onConflictDoNothing();

  const gateRows: DecisionRuleRow[] = [
    {
      rowId: "R-GATE-01",
      priorityOrder: 1,
      conditions: { dataQualityGate: "BLOCKED" },
      outputs: {
        gateDecision: "BLOCK_RELEASE",
        requiredApproval: "DATA_QUALITY_REMEDIATION",
        reason:
          "Data Quality Gate en estado BLOCKED impide cruzar el Gateway de liberación.",
      },
      ruleAnnotation:
        "Bloqueo estricto si existen hallazgos BLOCKING en la evaluación de Data Quality.",
    },
    {
      rowId: "R-GATE-02",
      priorityOrder: 2,
      conditions: { vgmVerified: false },
      outputs: {
        gateDecision: "BLOCK_RELEASE",
        requiredApproval: "SOLAS_VGM_CERTIFICATION",
        reason:
          "Normativa SOLAS: prohibido autorizar embarque sin pesaje VGM verificado.",
      },
      ruleAnnotation:
        "Bloqueo normativo SOLAS por ausencia de certificación VGM.",
    },
    {
      rowId: "R-GATE-03",
      priorityOrder: 3,
      conditions: { hasDangerousGoods: true },
      outputs: {
        gateDecision: "REQUIRE_HAZMAT_SIGN_OFF",
        requiredApproval: "IMDG_DANGEROUS_GOODS_APPROVAL",
        reason:
          "Mercancía IMO declarada: exige validación de Declaración de Mercancías Peligrosas (DGD).",
      },
      ruleAnnotation:
        "Añade requisito de aprobación documental IMDG cuando el expediente contiene carga DG.",
    },
    {
      rowId: "R-GATE-04",
      priorityOrder: 4,
      conditions: { dataQualityGate: "PASSED", vgmVerified: true },
      outputs: {
        gateDecision: "ALLOW_RELEASE",
        requiredApproval: "AUTO_GREEN_GATEWAY",
        reason:
          "Calidad de datos al 100% y SOLAS VGM verificado: paso de Gateway autorizado.",
      },
      ruleAnnotation:
        "Autorización automática de Gateway cuando DQ Gate = PASSED y VGM = true.",
    },
  ];

  await db
    .insert(scmDecisionDefinitions)
    .values({
      id: "ddef_export_release_gate_v1",
      decisionKey: "DECISION_EXPORT_RELEASE_GATE",
      title: "Tabla de Decisión de Control de Gateway Operativo & Calidad",
      description:
        "Evalúa en modo COLLECT todos los requisitos normativos (Data Quality Gate, SOLAS VGM, Mercancías Peligrosas) antes de permitir el avance del Workflow.",
      versionNumber: 1,
      status: "ACTIVE",
      hitPolicy: "COLLECT",
      inputColumnsJson: JSON.stringify([
        { fieldName: "dataQualityGate", dataType: "ENUM" },
        { fieldName: "vgmVerified", dataType: "BOOLEAN" },
        { fieldName: "hasDangerousGoods", dataType: "BOOLEAN" },
        { fieldName: "incoterm", dataType: "STRING" },
      ]),
      outputColumnsJson: JSON.stringify([
        { fieldName: "gateDecision", dataType: "ENUM" },
        { fieldName: "requiredApproval", dataType: "STRING" },
        { fieldName: "reason", dataType: "STRING" },
      ]),
      rulesRowsJson: JSON.stringify(gateRows),
      updatedAt: now,
    })
    .onConflictDoNothing();

  await db
    .insert(scmWorkflowDefinitions)
    .values({
      id: "wfdef_freight_execution_v1",
      processKey: "PROCESS_FREIGHT_EXECUTION",
      versionNumber: 1,
      name: "Orquestación Estándar End-to-End de Expediente SCM (BPMN-like v1)",
      status: "ACTIVE",
      nodesJson: JSON.stringify(CANONICAL_WORKFLOW_NODES),
      sequenceFlowsJson: JSON.stringify(CANONICAL_SEQUENCE_FLOWS),
      createdAt: now,
    })
    .onConflictDoNothing();

  automationDefsSeeded = true;
}
