/**
 * @file route-rbac.ts
 * @description Central role policy for state-changing API requests (audit finding
 * H2, 2026-12-03). Route files may add stricter `requireRole` checks; this hook is
 * the floor every write passes through.
 *
 * 1. Sensitive domains (admin, money, customs, AI provider keys) need one of the
 *    listed roles. ADMIN / SYSTEM_ADMIN / SUPER_ADMIN always pass.
 * 2. External roles (customers, carriers, consignors, consignees, viewers) may
 *    only write to an explicit allowlist of self-service routes.
 * 3. A write by an authenticated caller with no role is refused.
 * @module @atlas/api/middleware/route-rbac
 * @see {@link docs/adr/0018-cross-tenant-security-and-jwt-rbac-contracts.md}
 */

import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from "fastify";
import { isRoleAuthorized } from "./roles.js";
import {
  normalizeRequestPathname,
  requiresGlobalApiAuth,
} from "./public-routes.js";

const WRITE_METHODS: ReadonlySet<string> = new Set([
  "POST",
  "PUT",
  "PATCH",
  "DELETE",
]);

export const EXTERNAL_ROLES: ReadonlySet<string> = new Set([
  "CUSTOMER",
  "CARRIER",
  "SUPPLIER",
  "CONSIGNOR",
  "CONSIGNEE",
  "VIEWER",
]);

interface WriteRule {
  /** Matches the path itself or anything under it (segment-bounded). */
  prefix: string;
  roles: readonly string[];
}

const MONEY = ["ACCOUNTING", "MANAGEMENT"] as const;
const CUSTOMS = ["CUSTOMS", "OPERATIONS", "COMPLIANCE"] as const;

/** Most specific prefix wins (sorted longest first below). */
export const SENSITIVE_WRITE_RULES: readonly WriteRule[] = [
  { prefix: "/admin", roles: ["ADMIN"] },
  { prefix: "/api/admin", roles: ["ADMIN"] },
  { prefix: "/api/ai/configure-key", roles: ["ADMIN"] },
  { prefix: "/api/ai/clear-cache", roles: ["ADMIN"] },
  { prefix: "/api/passkeys/policy", roles: ["ADMIN"] },
  { prefix: "/api/settings/company", roles: ["MANAGEMENT"] },
  { prefix: "/api/organization", roles: ["MANAGEMENT"] },
  { prefix: "/api/v1/organization", roles: ["MANAGEMENT"] },
  { prefix: "/api/erp-integrations", roles: [...MONEY, "OPERATIONS"] },
  { prefix: "/api/einvoicing", roles: ["COMPLIANCE", "OPERATIONS"] },
  { prefix: "/api/financial", roles: MONEY },
  { prefix: "/api/invoices", roles: MONEY },
  { prefix: "/api/treasury", roles: MONEY },
  { prefix: "/api/trade-finance", roles: MONEY },
  { prefix: "/api/air/clearing", roles: MONEY },
  { prefix: "/api/fueleu", roles: [...CUSTOMS, "MANAGEMENT"] },
  // These CBAM workflows have their own route-level role contracts.
  {
    prefix: "/api/cbam/certificates/surrenders",
    roles: ["ACCOUNTING", "COMPLIANCE"],
  },
  {
    prefix: "/api/cbam/definitive-settlement",
    roles: [
      "ESG_OFFICER",
      "CUSTOMS_BROKER",
      "FINANCE_MANAGER",
      "OPERATIONS_MANAGER",
    ],
  },
  { prefix: "/api/cbam", roles: [...CUSTOMS, "MANAGEMENT"] },
  { prefix: "/api/customs", roles: CUSTOMS },
  { prefix: "/api/customs-declarations", roles: CUSTOMS },
  { prefix: "/api/customs-warehouse", roles: CUSTOMS },
  { prefix: "/api/edi/shipments", roles: ["OPERATIONS", "CUSTOMS"] },
  {
    prefix: "/api/scm/disruptions/plans",
    roles: ["OPERATIONS", "MANAGEMENT"],
  },
].sort((a, b) => b.prefix.length - a.prefix.length);

/** Self-service writes open to external roles. */
export const EXTERNAL_WRITE_ALLOWLIST: readonly string[] = [
  "/api/auth",
  "/api/passkeys",
  "/api/settings/password",
  "/api/settings/profile",
  "/api/settings/notifications",
  "/api/events/ticket",
  "/api/bookings",
  "/api/quotes",
  "/api/rates",
  "/api/claims",
  "/api/documents",
  "/api/addresses",
  "/api/scm/purchase-orders",
  "/api/carbon-insetting",
  "/api/one-record",
  "/api/drayage",
  "/api/aeo-security",
  "/api/tracking/my-shipments",
  "/api/ai/chat",
];

/**
 * File progress writes open to external roles: reporting a milestone and
 * editing one leg of a file. Method- and path-specific, so DELETE, bulk and
 * order routes stay closed. The shipment-file service still enforces the file's
 * tenant and each segment's ownership before it writes.
 */
export const EXTERNAL_FILE_PROGRESS_WRITES: readonly {
  readonly method: string;
  readonly pattern: RegExp;
}[] = [
  { method: "POST", pattern: /^\/api\/files\/[^/]+\/milestones$/ },
  { method: "PATCH", pattern: /^\/api\/files\/[^/]+\/milestones\/[^/]+$/ },
  { method: "PATCH", pattern: /^\/api\/files\/[^/]+\/legs\/[^/]+$/ },
];

/** External roles that work on a file as a party (see ROLE_FILE_PARTIES in the frontend). */
const FILE_PARTY_PROGRESS_ROLES: ReadonlySet<string> = new Set([
  "CARRIER",
  "SUPPLIER",
  "FORWARDER",
  "TRADER",
  "CUSTOMS_BROKER",
]);

function isFileProgressWrite(
  pathname: string,
  normalizedRole: string,
  method: string | undefined,
): boolean {
  if (!method || !FILE_PARTY_PROGRESS_ROLES.has(normalizedRole)) return false;
  const verb = method.toUpperCase();
  return EXTERNAL_FILE_PROGRESS_WRITES.some(
    (rule) => rule.method === verb && rule.pattern.test(pathname),
  );
}

function underPrefix(pathname: string, prefix: string): boolean {
  return pathname === prefix || pathname.startsWith(`${prefix}/`);
}

export type RbacDecision =
  | { allowed: true }
  | { allowed: false; reason: string; requiredRoles?: readonly string[] };

/** Policy decision for one role (see `decideWriteAccess`). */
function decideForRole(
  pathname: string,
  normalizedRole: string,
  method?: string,
): RbacDecision {
  const rule = SENSITIVE_WRITE_RULES.find((r) =>
    underPrefix(pathname, r.prefix),
  );
  if (rule && !isRoleAuthorized(normalizedRole, [...rule.roles])) {
    return {
      allowed: false,
      reason: "INSUFFICIENT_ROLE",
      requiredRoles: rule.roles,
    };
  }

  if (
    EXTERNAL_ROLES.has(normalizedRole) &&
    !EXTERNAL_WRITE_ALLOWLIST.some((p) => underPrefix(pathname, p)) &&
    !isFileProgressWrite(pathname, normalizedRole, method)
  ) {
    return { allowed: false, reason: "EXTERNAL_ROLE_WRITE_DENIED" };
  }

  // File parties that are not external roles (forwarder, trader, customs
  // broker) may only make the progress writes on /api/files.
  if (
    FILE_PARTY_PROGRESS_ROLES.has(normalizedRole) &&
    underPrefix(pathname, "/api/files") &&
    !isFileProgressWrite(pathname, normalizedRole, method)
  ) {
    return { allowed: false, reason: "EXTERNAL_ROLE_WRITE_DENIED" };
  }

  return { allowed: true };
}

/**
 * Pure policy decision for a write to `pathname`. `role` may be one role or the
 * caller's role list; the write is allowed when any of the roles allows it.
 */
export function decideWriteAccess(
  pathname: string,
  role: string | readonly unknown[] | null | undefined,
  method?: string,
): RbacDecision {
  const roles = (Array.isArray(role) ? role : [role])
    .filter((r): r is string => typeof r === "string")
    .map((r) => r.trim().toUpperCase())
    .filter(Boolean);
  if (roles.length === 0) {
    return { allowed: false, reason: "MISSING_ROLE" };
  }
  let denied: RbacDecision = { allowed: false, reason: "MISSING_ROLE" };
  for (const r of roles) {
    const decision = decideForRole(pathname, r, method);
    if (decision.allowed) return decision;
    denied = decision;
  }
  return denied;
}

/**
 * Global preHandler: runs after authentication, on authenticated write requests.
 * Public routes (webhooks, login, vendor portal) authenticate themselves and are
 * left to their own checks.
 */
export async function routeRbacGuard(
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<FastifyReply | void> {
  if (!WRITE_METHODS.has(request.method.toUpperCase())) return;
  if (!requiresGlobalApiAuth(request.url)) return;
  if (!request.user) return; // the auth hook already answered 401

  const pathname = normalizeRequestPathname(request.url).toLowerCase();
  const user = request.user as { role?: unknown; roles?: unknown };
  const roles = [
    user.role,
    ...(Array.isArray(user.roles) ? (user.roles as unknown[]) : []),
  ];
  const decision = decideWriteAccess(pathname, roles, request.method);
  if (decision.allowed) return;

  return reply.code(403).send({
    error: "Forbidden: Insufficient permissions",
    code: decision.reason,
    ...(decision.requiredRoles
      ? { requiredRoles: decision.requiredRoles }
      : {}),
  });
}

/**
 * Registered after the tenant guard so that a cross-tenant request is still
 * reported as TENANT_ACCESS_DENIED; preHandler hooks run in registration order.
 */
const routeRbacPluginAsync: FastifyPluginAsync = async (fastify) => {
  fastify.addHook("preHandler", routeRbacGuard);
};

export const routeRbacPlugin = Object.assign(routeRbacPluginAsync, {
  [Symbol.for("skip-override")]: true,
});
