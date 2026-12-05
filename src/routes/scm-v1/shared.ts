/**
 * @file shared.ts
 * @description OpenAPI tag, error responses and domain error mapping shared by the SCM v1 route modules.
 * @module @atlas/routes/scm-v1/shared
 */

import type { FastifyReply } from "fastify";
import {
  DomainInvariantError,
  AuthorizationAbacError,
} from "../../scm/kernel/primitives.js";
import { buildErrorResponses } from "../openapi.schemas.js";

export const SCM_TAG = ["SCM v1 Operational Kernel"] as const;
export const SCM_ERROR_RESPONSES = buildErrorResponses([
  400, 401, 403, 404, 422, 500,
]);

export function handleDomainError(error: unknown, reply: FastifyReply) {
  if (error instanceof DomainInvariantError) {
    return reply.code(422).send({
      error: "DOMAIN_INVARIANT_VIOLATION",
      boundedContext: error.boundedContext,
      code: error.code,
      message: error.message,
    });
  }
  if (error instanceof AuthorizationAbacError) {
    return reply.code(403).send({
      error: "ABAC_AUTHORIZATION_DENIED",
      message: error.message,
    });
  }
  const message = error instanceof Error ? error.message : "Unexpected error";
  return reply.code(500).send({
    error: "INTERNAL_ERROR",
    message,
  });
}
