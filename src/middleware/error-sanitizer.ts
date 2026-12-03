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

const MAX_LOGGED_DETAIL_LENGTH = 500;

/**
 * Extracts only the diagnostic text fields (`error`, `message`, `code`) of a 5xx
 * JSON body for the server log. Any other field (records, user or tenant data)
 * is dropped, and each kept value is truncated.
 */
export function summarizeErrorPayload(
  payload: string,
): Record<string, string> | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(payload);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object") return null;
  const summary: Record<string, string> = {};
  for (const key of ["error", "message", "code"] as const) {
    const value = (parsed as Record<string, unknown>)[key];
    if (typeof value === "string" || typeof value === "number") {
      summary[key] = String(value).slice(0, MAX_LOGGED_DETAIL_LENGTH);
    }
  }
  return summary;
}

export async function sanitizeServerErrorsHook(
  request: FastifyRequest,
  reply: FastifyReply,
  payload: unknown,
): Promise<unknown> {
  if (reply.statusCode >= 500 && typeof payload === "string") {
    request.log.error(
      {
        statusCode: reply.statusCode,
        requestId: String(request.id),
        detail: summarizeErrorPayload(payload),
      },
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
