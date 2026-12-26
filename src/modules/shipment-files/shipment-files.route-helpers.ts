/**
 * @file shipment-files.route-helpers.ts
 * @description Shared HTTP helpers of the /api/files routes: the OpenAPI tag
 * and error responses, the caller built from the authenticated user, Zod
 * parsing that answers 400, and the responder that maps FileDomainError to
 * `{ error, message }`. Used by the file routes and the legs routes.
 * @module @atlas/modules/shipment-files/route-helpers
 * @see docs/adr/0091-role-aware-door-to-door-shipment-file.md
 * @see docs/adr/0092-file-legs-documents-consolidations.md
 */
import type { FastifyReply, FastifyRequest } from "fastify";
import type { z } from "zod";
import { resolveTenantFromRequest } from "../../lib/tenancy/tenancy-context.js";
import {
  buildErrorResponses,
  buildParamsSchema,
  getErrorMessage,
} from "../../routes/openapi.schemas.js";
import { FileDomainError, type FileCaller } from "./shipment-files.schemas.js";

// ==== 1. OPENAPI ====

export const FILES_TAG = ["Shipment Files"] as const;
export const ERRORS = buildErrorResponses([
  400, 401, 403, 404, 409, 413, 422, 500,
]);
export const ID_PARAMS = buildParamsSchema({ id: "Shipment file id." });

// ==== 2. REQUEST HELPERS ====

/**
 * Builds the service caller from the authenticated user, as other tenant
 * routes do. Null when the request carries no user id (m2): the outbox actor
 * must never be built with an empty id.
 */
export function callerOf(request: FastifyRequest): FileCaller | null {
  const tenant = resolveTenantFromRequest(request);
  if (!tenant.userId) return null;
  return {
    userId: tenant.userId,
    companyId: tenant.organizationId,
    role: tenant.role ?? "USER",
    isSuperAdmin: Boolean(tenant.isSuperAdmin),
  };
}

/** Parses with Zod; sends 400 and returns undefined when invalid. */
export function parseOrReply<S extends z.ZodType>(
  validator: S,
  value: unknown,
  reply: FastifyReply,
): z.infer<S> | undefined {
  const parsed = validator.safeParse(value ?? {});
  if (parsed.success) return parsed.data;
  void reply.code(400).send({
    error: "VALIDATION_ERROR",
    message: "Invalid request",
    details: parsed.error.issues,
  });
  return undefined;
}

/**
 * Resolves the caller (401 without a user id), runs a service call and maps
 * FileDomainError to its status and code. Any other error is logged and
 * answered with a generic 500 that never echoes the raw error text (m1).
 */
export async function respond<T>(
  request: FastifyRequest,
  reply: FastifyReply,
  status: 200 | 201,
  run: (caller: FileCaller) => Promise<T>,
): Promise<FastifyReply> {
  const caller = callerOf(request);
  if (!caller) {
    return reply
      .code(401)
      .send({ error: "UNAUTHORIZED", message: "Authentication required" });
  }
  try {
    return reply.code(status).send(await run(caller));
  } catch (err: unknown) {
    if (err instanceof FileDomainError) {
      return reply.code(err.status).send({
        error: err.code,
        message: getErrorMessage(err),
        ...(err.details ? { details: err.details } : {}),
      });
    }
    request.log.error({ err }, "shipment file request failed");
    return reply
      .code(500)
      .send({ error: "INTERNAL_ERROR", message: "Internal server error" });
  }
}
