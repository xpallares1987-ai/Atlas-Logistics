/**
 * @file types.ts
 * @description Read models, attention scoring algorithm, and UN/LOCODE station
 * gateway mapping for the Operations Cockpit projector.
 * @module @atlas/scm/contexts/operational-intelligence/operations-cockpit/types
 * @see {@link docs/adr/0020-modular-frontend-decomposition-and-naming-standards.md}
 */

// ============================================================================
// 1. OPERATIONS COCKPIT READ MODELS & ATTENTION SCORING
// ============================================================================

export interface AttentionScoreBreakdown {
  slaScore: number; // Weight 35%
  healthScore: number; // Weight 25%
  severityScore: number; // Weight 20%
  commercialTierScore: number; // Weight 10%
  workflowGateScore: number; // Weight 10%
  totalAttentionScore: number; // 0..100
}

export interface OperationsCockpitItemReadModel {
  workItemId: string;
  workItemType:
    "HUMAN_TASK" | "APPROVAL" | "REVIEW" | "FOLLOW_UP" | "ACTIVE_EXCEPTION";
  title: string;
  description: string;
  attentionScore: number;
  scoreBreakdown: AttentionScoreBreakdown;
  urgencyBucket: "IMMEDIATE_ACTION" | "DUE_TODAY" | "AT_RISK" | "UPCOMING";
  status: "OPEN" | "COMPLETED";

  organizationId: string;
  branchId: string;
  teamId: string;
  assigneeUserId: string | null;
  assigneeName: string;

  subject: {
    entityType: "SHIPMENT" | "ORDER" | "DOCUMENT" | "CUSTOMS_CASE" | "INVOICE";
    entityId: string;
    referenceNumber: string;
    shipmentId: string;
    customerName: string;
    customerTier: "STRATEGIC_VIP" | "ENTERPRISE" | "STANDARD";
    routeSummary: string;
    transportMode: "SEA" | "AIR" | "ROAD" | "RAIL" | "MULTIMODAL";
  };

  shipmentHealth: "ON_TRACK" | "AT_RISK" | "CRITICAL" | "BLOCKED";
  slaSnapshot: {
    slaInstanceId: string;
    slaName: string;
    status: "ON_TRACK" | "AT_RISK" | "BREACHED" | "PAUSED";
    deadlineAt: string;
    remainingMinutes: number;
  };
  dataQualityGate: "PASSED" | "WARN" | "BLOCKED";

  primaryAction: {
    commandName: string;
    actionLabel: string;
    inputPlaceholder: string;
    defaultResolutionValue: string;
  };

  resolution?: {
    resolvedBy: string;
    resolvedAt: string;
    notes: string;
    appliedValue?: string;
  };
  updatedAt: string;
}

/**
 * Computes weighted 0-100 attention priority score for Smart Work Queue sorting.
 */
export function calculateAttentionScore(params: {
  slaScore: number;
  healthScore: number;
  severityScore: number;
  commercialTierScore: number;
  workflowGateScore: number;
}): AttentionScoreBreakdown {
  const total = Math.round(
    0.35 * params.slaScore +
      0.25 * params.healthScore +
      0.2 * params.severityScore +
      0.1 * params.commercialTierScore +
      0.1 * params.workflowGateScore,
  );
  return {
    ...params,
    totalAttentionScore: Math.min(100, Math.max(0, total)),
  };
}

// ============================================================================
// 2. STATION CONTEXT & UN/LOCODE GATEWAY MAPPING
// ============================================================================

export const UNLOCODE_STATION_MAP: Record<string, string> = {
  ESBCN: "stn_esbcn_01",
  BCN: "stn_esbcn_01",
  ESVLC: "stn_esvlc_01",
  VLC: "stn_esvlc_01",
  ESMAD: "stn_esmad_01",
  MAD: "stn_esmad_01",
  NLRTM: "stn_nlrtm_01",
  RTM: "stn_nlrtm_01",
  DEHAM: "stn_deham_01",
  HAM: "stn_deham_01",
  BEANR: "stn_beanr_01",
  ANR: "stn_beanr_01",
  SGSIN: "stn_sgsin_01",
  SIN: "stn_sgsin_01",
  CNSHA: "stn_cnsha_01",
  SHA: "stn_cnsha_01",
  USNYC: "stn_usnyc_01",
  NYC: "stn_usnyc_01",
  USMIA: "stn_usmia_01",
  MIA: "stn_usmia_01",
};

/**
 * Resolves the governing operational station ID for a cockpit work item.
 */
export function resolveItemStationId(
  item: OperationsCockpitItemReadModel,
): string {
  if (item.branchId && item.branchId.startsWith("stn_")) {
    return item.branchId;
  }
  if (item.branchId === "branch_bcn_01") {
    return "stn_esbcn_01";
  }

  // Infer from route summary (e.g. "CNSHA -> ESBCN" or "ESBCN -> USNYC")
  const route = (item.subject?.routeSummary || "").toUpperCase();
  for (const [code, stationId] of Object.entries(UNLOCODE_STATION_MAP)) {
    if (route.includes(code)) {
      return stationId;
    }
  }

  // Default fallback to Barcelona Port Ocean Gateway
  return "stn_esbcn_01";
}
