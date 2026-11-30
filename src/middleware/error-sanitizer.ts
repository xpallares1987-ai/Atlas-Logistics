/**
 * @file error-sanitizer.ts
 * @description In production, 5xx responses never carry internal details
 * (SQL statements, stack traces, driver messages) back to the client.
 * The full error stays in the server log, correlated by request id.
 * @module @atlas/api/middleware/error-sanitizer
 */

import type { FastifyReply, FastifyRequest } from "fastify";

export const GENERIC_SERVER_ERROR = "Internal Server Error";

/** Rewrites a JSON 5xx payload to a generic body that keeps only the request id. */
export function sanitizeServerErrorPayload(
  statusCode: number,
  contentType: unknown,
  payload: unknown,
  requestId: string,
): unknown {
  if (statusCode < 500 || typeof payload !== "string") return payload;
  if (
    typeof contentType !== "string" ||
    !contentType.includes("application/json")
  ) {
    return payload;
  }
  return JSON.stringify({
    statusCode,
    error: GENERIC_SERVER_ERROR,
    message: GENERIC_SERVER_ERROR,
    requestId,
  });
}

export async function sanitizeServerErrorsHook(
  request: FastifyRequest,
  reply: FastifyReply,
  payload: unknown,
): Promise<unknown> {
  if (reply.statusCode >= 500 && typeof payload === "string") {
    request.log.error(
      { statusCode: reply.statusCode, body: payload.slice(0, 2000) },
      "5xx response sanitized before sending",
    );
  }
  return sanitizeServerErrorPayload(
    reply.statusCode,
    reply.getHeader("content-type"),
    payload,
    String(request.id),
  );
}
