/**
 * @file redact-url.ts
 * @description Scrubs credentials carried in query strings (e.g. the SSE `?ticket=`)
 * before a URL is written to logs or trace attributes. Pino's key-based redaction
 * cannot reach a token embedded inside a URL string.
 * @module @atlas/api/lib/redact-url
 * @see {@link docs/adr/0074-sse-ticket-authentication-contract.md}
 */

const SENSITIVE_QUERY_PARAMS = new Set(["ticket", "token", "access_token"]);

function decodedKey(rawKey: string): string {
  try {
    return decodeURIComponent(rawKey.replace(/\+/g, " ")).trim().toLowerCase();
  } catch {
    // Undecodable key: treat as sensitive rather than risk logging a credential.
    return "ticket";
  }
}

/**
 * Returns `url` with the values of sensitive query parameters replaced by
 * `[REDACTED]`. Parameter names are compared after percent-decoding, the same
 * way the router reads them, so `?%74icket=` is redacted too.
 */
export function redactUrlSecrets(url: string | undefined): string | undefined {
  if (!url) return url;
  const queryStart = url.indexOf("?");
  if (queryStart === -1) return url;
  const hashStart = url.indexOf("#", queryStart);
  const queryEnd = hashStart === -1 ? url.length : hashStart;
  const query = url.slice(queryStart + 1, queryEnd);

  const redacted = query
    .split("&")
    .map((pair) => {
      const eq = pair.indexOf("=");
      const rawKey = eq === -1 ? pair : pair.slice(0, eq);
      if (!SENSITIVE_QUERY_PARAMS.has(decodedKey(rawKey))) return pair;
      return `${rawKey}=[REDACTED]`;
    })
    .join("&");

  return url.slice(0, queryStart + 1) + redacted + url.slice(queryEnd);
}
