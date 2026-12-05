/**
 * @file attention-score.ts
 * @description Attention score and urgency computation with explainability.
 * Part of operations-cockpit-bff.context.ts, which re-exports this module's public API.
 */

// ============================================================================
// ATTENTION SCORE & URGENCY COMPUTATION (TRANSPARENT EXPLAINABILITY)
// ============================================================================

export function computeAttentionScoreAndUrgency(
  target: {
    itemType?: "TASK" | "EXCEPTION";
    status: string;
    isBlocked: boolean;
    priority: string;
    deadline?: string | null;
    hasBlockingException?: boolean;
  },
  serviceType: string,
): {
  attentionScore: number;
  urgencyBucket: "IMMEDIATE_ACTION" | "DUE_TODAY" | "UPCOMING" | "BLOCKED";
  scoreBreakdown: Array<{
    factor: string;
    points: number;
    explanation: string;
  }>;
} {
  const scoreBreakdown: Array<{
    factor: string;
    points: number;
    explanation: string;
  }> = [];

  if (
    target.status === "COMPLETED" ||
    target.status === "RESOLVED" ||
    target.status === "WAIVED"
  ) {
    scoreBreakdown.push({
      factor: "ITEM_COMPLETED",
      points: 0,
      explanation: "Item has been successfully completed or resolved",
    });
    return { attentionScore: 0, urgencyBucket: "UPCOMING", scoreBreakdown };
  }

  if (target.isBlocked || target.status === "BLOCKED") {
    scoreBreakdown.push({
      factor: "BLOCKED_PREREQUISITE",
      points: 15,
      explanation:
        "Execution blocked pending completion of prerequisite dependencies",
    });
    return { attentionScore: 15, urgencyBucket: "BLOCKED", scoreBreakdown };
  }

  let totalScore = 40;
  scoreBreakdown.push({
    factor: "BASE_WEIGHT",
    points: 40,
    explanation: "Base operational attention allocation",
  });

  // Priority weight
  if (target.priority === "CRITICAL") {
    totalScore += 45;
    scoreBreakdown.push({
      factor: "PRIORITY_CRITICAL",
      points: 45,
      explanation: "Item priority designated as CRITICAL",
    });
  } else if (target.priority === "HIGH" || target.priority === "MAJOR") {
    totalScore += 30;
    scoreBreakdown.push({
      factor: target.priority === "MAJOR" ? "PRIORITY_MAJOR" : "PRIORITY_HIGH",
      points: 30,
      explanation: `Item priority designated as ${target.priority}`,
    });
  } else if (target.priority === "MEDIUM" || target.priority === "MINOR") {
    totalScore += 15;
    scoreBreakdown.push({
      factor:
        target.priority === "MINOR" ? "PRIORITY_MINOR" : "PRIORITY_MEDIUM",
      points: 15,
      explanation: `Item priority designated as ${target.priority}`,
    });
  } else if (target.priority === "LOW" || target.priority === "INFO") {
    scoreBreakdown.push({
      factor: target.priority === "INFO" ? "PRIORITY_INFO" : "PRIORITY_LOW",
      points: 0,
      explanation: `Item priority designated as ${target.priority}`,
    });
  }

  // Service Type
  if (serviceType === "AIR_EXPEDITE") {
    totalScore += 10;
    scoreBreakdown.push({
      factor: "SERVICE_AIR_EXPEDITE",
      points: 10,
      explanation: "Time-critical air freight transit",
    });
  } else if (serviceType === "OCEAN_FCL") {
    totalScore += 5;
    scoreBreakdown.push({
      factor: "SERVICE_OCEAN_FCL",
      points: 5,
      explanation: "Maritime container tracking milestones",
    });
  }

  // Active blocking exception on shipment
  if (target.hasBlockingException) {
    totalScore += 20;
    scoreBreakdown.push({
      factor: "BLOCKING_EXCEPTION_IMPACT",
      points: 20,
      explanation:
        "Shipment has active operational blocking exception requiring resolution",
    });
  }

  if (target.itemType === "EXCEPTION") {
    totalScore += 15;
    scoreBreakdown.push({
      factor: "EXCEPTION_WORK_ITEM",
      points: 15,
      explanation:
        "Direct operational exception work item requiring immediate clearance",
    });
  }

  const finalScore = Math.min(100, Math.max(0, totalScore));

  let urgency: "IMMEDIATE_ACTION" | "DUE_TODAY" | "UPCOMING" = "UPCOMING";
  if (target.priority === "CRITICAL" || finalScore >= 80) {
    urgency = "IMMEDIATE_ACTION";
  } else if (target.priority === "HIGH" || finalScore >= 65) {
    urgency = "DUE_TODAY";
  }

  return {
    attentionScore: finalScore,
    urgencyBucket: urgency,
    scoreBreakdown,
  };
}
