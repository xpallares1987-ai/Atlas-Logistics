/**
 * @file worker.ts
 * @description Zero-cost Cloudflare Worker edge proxy routing Static Assets (SPA) and forwarding
 * segment-bounded API/WebSocket/probe paths to the sovereign workstation Fastify backend published
 * over Tailscale Funnel, authenticated via mandatory `X-Atlas-Origin-Secret` injection.
 * @module @atlas/cloudflare/worker
 * @see {@link docs/deployment/cloudflare-workers-spa.md}
 */

// ============================================================================
// 1. TYPES & ENVIRONMENT BINDINGS (WINTERCG FETCH CONTRACT)
// ============================================================================

export const ORIGIN_SECRET_HEADER = "X-Atlas-Origin-Secret";
export const ATLAS_CLIENT_IP_HEADER = "X-Atlas-Client-Ip";
export const ATLAS_FORWARDED_HOST_HEADER = "X-Atlas-Forwarded-Host";

export type FetchLike = (
  input: RequestInfo | URL,
  init?: RequestInit,
) => Promise<Response>;

export interface WorkerFetcher {
  fetch: FetchLike;
}

export interface AtlasWorkerEnv {
  ASSETS: WorkerFetcher;
  /** Stable HTTPS Tailscale Funnel origin URL (e.g. `https://<host>.<tailnet>.ts.net`). */
  ORIGIN_BASE_URL?: string;
  /** Shared Worker-to-Fastify authentication secret injected as `X-Atlas-Origin-Secret`. */
  ATLAS_ORIGIN_SECRET?: string;
}

// ============================================================================
// 2. PATH CLASSIFICATION, ORIGIN URL VALIDATION & HEADER NORMALIZATION
// ============================================================================

const EXACT_BACKEND_PATHS: ReadonlySet<string> = new Set([
  "/api",
  "/ws",
  "/health",
  "/healthz",
  "/ready",
  "/readyz",
]);

const LOOPBACK_HOSTS: ReadonlySet<string> = new Set([
  "127.0.0.1",
  "localhost",
  "[::1]",
]);

/**
 * Determines whether a request pathname targets the Fastify backend rather than
 * static SPA assets. Enforces strict segment boundaries so SPA routes such as
 * `/apiary`, `/workshop`, or `/health-check` fall through to `ASSETS`.
 */
export function isBackendProxyPath(pathname: string): boolean {
  if (EXACT_BACKEND_PATHS.has(pathname)) {
    return true;
  }
  return pathname.startsWith("/api/") || pathname.startsWith("/ws/");
}

/**
 * Validates and normalizes `ORIGIN_BASE_URL` to a bare origin `URL`.
 *
 * Security invariant: requires `https:` so `X-Atlas-Origin-Secret` never travels
 * in cleartext over the Internet (allowing `http:` strictly on loopback hosts for
 * local `wrangler dev` testing), and rejects embedded URL credentials.
 */
export function parseOriginBaseUrl(rawUrl?: string): URL | null {
  const trimmed = rawUrl?.trim();
  if (!trimmed) {
    return null;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.username || parsed.password) {
      return null;
    }
    const isHttps = parsed.protocol === "https:";
    const isLoopbackHttp =
      parsed.protocol === "http:" &&
      LOOPBACK_HOSTS.has(parsed.hostname.toLowerCase());
    if (!isHttps && !isLoopbackHttp) {
      return null;
    }
    return new URL(parsed.origin);
  } catch {
    return null;
  }
}

/**
 * Clones an incoming request targeting `originBase`, stripping any client-forged
 * `X-Atlas-*` headers, injecting `X-Atlas-Origin-Secret`, removing `Host` so Fetch
 * binds TLS SNI + HTTP `Host` to the Funnel hostname, and normalizing `X-Forwarded-*`.
 */
export function buildBackendForwardedRequest(
  request: Request,
  originBase: URL,
  originSecret: string,
): Request {
  const incomingUrl = new URL(request.url);
  const targetUrl = new URL(
    `${incomingUrl.pathname}${incomingUrl.search}`,
    originBase,
  );

  const headers = new Headers(request.headers);

  // Strip incoming `Host` so `fetch()` sets `Host` to the Funnel target host,
  // and scrub any caller-forged `X-Atlas-*` authentication/metadata headers.
  headers.delete("Host");
  headers.delete(ORIGIN_SECRET_HEADER);
  headers.delete(ATLAS_CLIENT_IP_HEADER);
  headers.delete(ATLAS_FORWARDED_HOST_HEADER);

  headers.set(ORIGIN_SECRET_HEADER, originSecret);

  const isSecureScheme =
    incomingUrl.protocol === "https:" || incomingUrl.protocol === "wss:";
  headers.set("X-Forwarded-Proto", isSecureScheme ? "https" : "http");
  headers.set("X-Forwarded-Host", incomingUrl.host);
  headers.set(ATLAS_FORWARDED_HOST_HEADER, incomingUrl.host);

  const cfConnectingIp = request.headers.get("cf-connecting-ip")?.trim();
  if (cfConnectingIp) {
    headers.set("X-Forwarded-For", cfConnectingIp);
    headers.set(ATLAS_CLIENT_IP_HEADER, cfConnectingIp);
  } else {
    headers.delete("X-Forwarded-For");
  }

  const hasBody =
    request.body !== null &&
    request.method !== "GET" &&
    request.method !== "HEAD";

  const init: RequestInit & { duplex?: "half" } = {
    method: request.method,
    headers,
    redirect: "manual",
    ...(hasBody ? { body: request.body, duplex: "half" } : {}),
  };

  return new Request(targetUrl.toString(), init);
}

// ============================================================================
// 3. DETERMINISTIC 503 DEGRADATION & LOG SANITIZATION
// ============================================================================

function buildServiceUnavailableResponse(
  code: "SOVEREIGN_ORIGIN_UNCONFIGURED" | "SOVEREIGN_ORIGIN_OFFLINE",
  message: string,
): Response {
  return new Response(
    JSON.stringify({
      statusCode: 503,
      error: "Service Unavailable",
      code,
      message,
    }),
    {
      status: 503,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-store",
      },
    },
  );
}

function sanitizeUpstreamErrorMessage(
  err: unknown,
  originHost: string,
  originSecret: string,
): string {
  if (!(err instanceof Error)) {
    return "Upstream fetch failed";
  }
  let msg = err.message;
  if (originSecret) {
    msg = msg.split(originSecret).join("[REDACTED]");
  }
  if (originHost) {
    msg = msg.split(originHost).join("[ORIGIN]");
  }
  return msg
    .slice(0, 200)
    .replace(
      /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi,
      "[UUID]",
    );
}

/**
 * Tailscale Funnel's reverse proxy returns non-JSON 502/504 responses when
 * `tailscaled` is running on the workstation while Fastify (`127.0.0.1:3001`)
 * is stopped. Normalize those gateway responses into the clean JSON 503 contract.
 */
function isFunnelGatewayOfflineResponse(response: Response): boolean {
  if (response.status !== 502 && response.status !== 504) {
    return false;
  }
  const contentType = response.headers.get("content-type")?.toLowerCase() ?? "";
  return !contentType.includes("application/json");
}

// ============================================================================
// 4. WORKER FETCH ENTRYPOINT
// ============================================================================

export async function handleWorkerFetch(
  request: Request,
  env: AtlasWorkerEnv,
  fetchImpl: FetchLike = fetch,
): Promise<Response> {
  const url = new URL(request.url);

  if (!isBackendProxyPath(url.pathname)) {
    return env.ASSETS.fetch(request);
  }

  const originBase = parseOriginBaseUrl(env.ORIGIN_BASE_URL);
  const originSecret = env.ATLAS_ORIGIN_SECRET?.trim() ?? "";

  if (!originBase || !originSecret) {
    return buildServiceUnavailableResponse(
      "SOVEREIGN_ORIGIN_UNCONFIGURED",
      "Sovereign Funnel origin (ORIGIN_BASE_URL and ATLAS_ORIGIN_SECRET) is not configured.",
    );
  }

  const forwardedRequest = buildBackendForwardedRequest(
    request,
    originBase,
    originSecret,
  );

  try {
    const response = await fetchImpl(forwardedRequest);
    if (isFunnelGatewayOfflineResponse(response)) {
      return buildServiceUnavailableResponse(
        "SOVEREIGN_ORIGIN_OFFLINE",
        "Sovereign local backend is currently offline.",
      );
    }
    return response;
  } catch (err: unknown) {
    console.error(
      JSON.stringify({
        event: "funnel_upstream_unreachable",
        method: request.method,
        path: url.pathname,
        errorName: err instanceof Error ? err.name : "UnknownError",
        errorMessage: sanitizeUpstreamErrorMessage(
          err,
          originBase.host,
          originSecret,
        ),
      }),
    );
    return buildServiceUnavailableResponse(
      "SOVEREIGN_ORIGIN_OFFLINE",
      "Sovereign local backend is currently offline.",
    );
  }
}

export default {
  async fetch(request: Request, env: AtlasWorkerEnv): Promise<Response> {
    return handleWorkerFetch(request, env);
  },
};
