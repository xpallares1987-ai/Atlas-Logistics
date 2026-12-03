/**
 * @file request-actor.ts
 * @description Builds the SCM security actor (who did it, for which organization)
 * from the authenticated request, so audit trails and outbox events name the real
 * user instead of a fixed default operator.
 * @module @atlas/api/lib/request-actor
 */

import type { FastifyRequest } from "fastify";
import {
  AuthorizationAbacError,
  DEFAULT_OPERATOR_ACTOR,
  type SecurityActorContext,
} from "../scm/kernel/primitives.js";

export function actorFromRequest(
  request: FastifyRequest,
): SecurityActorContext {
  if (request.user && request.user.id) {
    const rawRoles = (request.user as Record<string, unknown>).roles;
    const roles = Array.isArray(rawRoles)
      ? rawRoles.map((r) => String(r).trim()).filter(Boolean)
      : [String(request.user.role || "USER").trim()];
    const orgId =
      request.user.companyId ||
      (request.user.organizationId as string | undefined) ||
      "";
    return {
      userId: request.user.id,
      organizationId: orgId,
      legalEntityId: DEFAULT_OPERATOR_ACTOR.legalEntityId,
      branchId:
        request.stationContext?.stationId ||
        (process.env.NODE_ENV === "test"
          ? (request.headers["x-branch-id"] as string)
          : undefined) ||
        DEFAULT_OPERATOR_ACTOR.branchId,
      departmentId: DEFAULT_OPERATOR_ACTOR.departmentId,
      teamIds: DEFAULT_OPERATOR_ACTOR.teamIds,
      roles,
    };
  }

  if (process.env.NODE_ENV === "test") {
    const headers = request.headers;
    const orgId =
      (headers["x-org-id"] as string) ||
      (headers["x-organization-id"] as string) ||
      DEFAULT_OPERATOR_ACTOR.organizationId;
    const branchId =
      (headers["x-branch-id"] as string) || DEFAULT_OPERATOR_ACTOR.branchId;
    const userId =
      (headers["x-user-id"] as string) || DEFAULT_OPERATOR_ACTOR.userId;
    const rolesHeader = headers["x-roles"] as string | undefined;
    const roles = rolesHeader
      ? rolesHeader.split(",").map((r) => r.trim())
      : DEFAULT_OPERATOR_ACTOR.roles;

    return {
      userId,
      organizationId: orgId,
      legalEntityId: DEFAULT_OPERATOR_ACTOR.legalEntityId,
      branchId,
      departmentId: DEFAULT_OPERATOR_ACTOR.departmentId,
      teamIds: DEFAULT_OPERATOR_ACTOR.teamIds,
      roles,
    };
  }

  throw new AuthorizationAbacError(
    "Authentication required: verified user session is missing.",
  );
}

/** Actor for a vendor acting through a portal magic access token. */
export function vendorPortalActor(vendor: {
  vendorCompanyId: string;
  tokenRecord?: { id: string } | null;
}): SecurityActorContext {
  return {
    userId: vendor.tokenRecord?.id
      ? `vendor_token:${vendor.tokenRecord.id}`
      : `vendor:${vendor.vendorCompanyId}`,
    organizationId: vendor.vendorCompanyId,
    legalEntityId: DEFAULT_OPERATOR_ACTOR.legalEntityId,
    branchId: DEFAULT_OPERATOR_ACTOR.branchId,
    departmentId: DEFAULT_OPERATOR_ACTOR.departmentId,
    teamIds: [],
    roles: ["VENDOR"],
  };
}
