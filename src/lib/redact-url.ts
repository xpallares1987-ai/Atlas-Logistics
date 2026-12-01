/**
 * @file redact-url.ts
 * @description Scrubs credentials carried in query strings (e.g. the SSE `?ticket=`)
 * before a URL is written to logs or trace attributes. Pino's key-based redaction
 * cannot reach a token embedded inside a URL string.
 * @module @atlas/api/lib/redact-url
 * @see {@link docs/adr/0069-sse-ticket-authentication-contract.md}
 */

const SENSITIVE_QUERY_PARAMS = ["ticket", "token", "access_token"];

const SENSITIVE_PARAM_PATTERN = new RegExp(
  `([?&](?:${SENSITIVE_QUERY_PARAMS.join("|")})=)[^&#]*`,
  "gi",
);

/** Returns `url` with the values of sensitive query parameters replaced by `[REDACTED]`. */
export function redactUrlSecrets(url: string | undefined): string | undefined {
  if (!url || !url.includes("?")) return url;
  return url.replace(SENSITIVE_PARAM_PATTERN, "$1[REDACTED]");
}
