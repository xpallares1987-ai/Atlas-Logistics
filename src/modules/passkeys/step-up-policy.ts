/**
 * @file step-up-policy.ts
 * @description Per-tenant step-up security policy read model: the stored
 * `tenant_security_policies` row as a `StepUpSecurityPolicy`, falling back to
 * `DEFAULT_STEP_UP_POLICY` when the tenant has none.
 * @module @atlas/api/modules/passkeys/step-up-policy
 * @see src/modules/passkeys/passkeys.routes.ts
 */
import { eq } from "drizzle-orm";
import {
  DEFAULT_STEP_UP_POLICY,
  type StepUpSecurityPolicy,
} from "@atlas/shared";
import { db } from "../../db/index.js";
import { tenantSecurityPolicies } from "../../db/schema/index.js";

// ============================================================================
// 1. POLICY READ MODEL
// ============================================================================

/** A stored policy row as its DTO; no row means the defaults. */
export function toPolicyDto(
  row?: typeof tenantSecurityPolicies.$inferSelect,
): StepUpSecurityPolicy {
  if (!row) return { ...DEFAULT_STEP_UP_POLICY };
  return {
    requirePasskeyForCustomsClearance: row.requirePasskeyForCustomsClearance,
    requirePasskeyForEblRelease: row.requirePasskeyForEblRelease,
    requirePasskeyForHighValuePayouts: row.requirePasskeyForHighValuePayouts,
    payoutThresholdEur: row.payoutThresholdEur,
  };
}

/** The tenant's step-up policy, or `DEFAULT_STEP_UP_POLICY` without a row. */
export async function getStepUpPolicy(
  companyId: string,
): Promise<StepUpSecurityPolicy> {
  const [row] = await db
    .select()
    .from(tenantSecurityPolicies)
    .where(eq(tenantSecurityPolicies.companyId, companyId))
    .limit(1);
  return toPolicyDto(row);
}
