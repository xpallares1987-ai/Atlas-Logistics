/**
 * @file operator-only.ts
 * @description Refuses tenant-bound callers on endpoints that expose the
 * operator's own books or infrastructure (treasury positions, EDI partner
 * profiles), which have no customer owner to scope by.
 * @module @atlas/api/lib/tenancy/operator-only
 * @see {@link docs/adr/0076-central-tenant-isolation-guard.md}
 */

import type { FastifyReply } from "fastify";
import { isTenantBoundCaller } from "./tenancy-context.js";

/**
 * Sends 403 `TENANT_ACCESS_DENIED` and returns true when the current caller
 * is bound to a single company. Operator staff and admins pass.
 */
export function refuseTenantBoundCaller(
  reply: FastifyReply,
  what: string,
): boolean {
  if (!isTenantBoundCaller()) return false;
  void reply.code(403).send({
    error: "Forbidden",
    code: "TENANT_ACCESS_DENIED",
    message: `${what} are only available to operator staff`,
  });
  return true;
}
