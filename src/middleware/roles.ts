/**
 * @file roles.ts
 * @description Role hierarchy aliases and the superuser-aware role check shared by
 * `requireRole` (auth.ts) and the central write-role floor (route-rbac.ts).
 * @module @atlas/api/middleware/roles
 * @see {@link docs/adr/0018-cross-tenant-security-and-jwt-rbac-contracts.md}
 */

export const ROLE_HIERARCHY_ALIASES: Record<string, string[]> = {
  OPERATIONS: [
    "OPERATIONS",
    "OPERATOR",
    "ROLE_OCEAN_OPERATOR",
    "ROLE_AIR_DISPATCHER",
    "ROLE_DRAYAGE_CONTROLLER",
  ],
  ACCOUNTING: [
    "ACCOUNTING",
    "FINANCE",
    "CONTROLLING",
    "TREASURY",
    "ROLE_FINANCIAL_CONTROLLER",
  ],
  CUSTOMS: ["CUSTOMS", "CUSTOMS_BROKER", "ROLE_CUSTOMS_DECLARANT"],
  COMPLIANCE: ["COMPLIANCE", "ESG_OFFICER", "ROLE_COMPLIANCE_OFFICER"],
  SALES: ["SALES", "COMMERCIAL", "ROLE_SALES_KEY_ACCOUNTS"],
  MANAGEMENT: ["MANAGEMENT", "DIRECTOR", "ROLE_BRANCH_DIRECTOR"],
  // A supplier of goods is the seller of the file: SUPPLIER gets SELLER access.
  SELLER: ["SELLER", "SUPPLIER"],
};

export function isRoleAuthorized(
  userRole: string | undefined | null,
  allowedRoles: string[],
): boolean {
  if (!userRole) return false;
  const normalizedUserRole = userRole.trim().toUpperCase();

  // 1. ADMIN Superuser bypass
  if (
    normalizedUserRole === "ADMIN" ||
    normalizedUserRole === "SYSTEM_ADMIN" ||
    normalizedUserRole === "SUPER_ADMIN"
  ) {
    return true;
  }

  // Normalize allowed roles
  const normalizedAllowed = allowedRoles.map((r) => r.trim().toUpperCase());

  // 2. Direct match
  if (normalizedAllowed.includes(normalizedUserRole)) {
    return true;
  }

  // 3. Hierarchy alias match
  for (const allowed of normalizedAllowed) {
    const aliases = ROLE_HIERARCHY_ALIASES[allowed];
    if (aliases && aliases.includes(normalizedUserRole)) {
      return true;
    }
  }

  return false;
}
