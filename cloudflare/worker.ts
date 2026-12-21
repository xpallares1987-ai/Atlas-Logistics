/**
 * @file worker.ts
 * @description Zero-cost Cloudflare Worker edge proxy routing Static Assets (SPA) and forwarding
 * segment-bounded API/WebSocket/probe paths to the sovereign local Fastify backend over Workers VPC.
 * @module @atlas/cloudflare/worker
 * @see {@link docs/superpowers/specs/2026-12-21-cloudflare-workers-vpc-tunnel-design.md}
 */

// ============================================================================
// 1. TYPES & ENVIRONMENT BINDINGS (WINTERCG FETCH CONTRACT)
// ============================================================================

export interface WorkerFetcher {
  fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response>;
}

export interface AtlasWorkerEnv {
  ASSETS: WorkerFetcher;
  ATLAS_BACKEND?: WorkerFetcher;
}

// ============================================================================
// 2. PATH CLASSIFICATION & PROXY HEADER NORMALIZATION
// ============================================================================

const EXACT_BACKEND_PATHS: ReadonlySet<string> = new Set([
  "/api",
  "/ws",
  "/health",
  "/healthz",
  "/ready",
  "/readyz",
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
 * Clones an incoming request with normalized reverse-proxy headers suitable for
 * Fastify running behind `cloudflared` with `TRUST_PROXY=loopback`.
 *
 * Security invariant: overwrites `X-Forwarded-For` with `CF-Connecting-IP` when
 * present and strips any client-supplied `X-Forwarded-For` when absent.
 */
export function buildBackendForwardedRequest(request: Request): Request {
  const url = new URL(request.url);
  const headers = new Headers(request.headers);

  const isSecureScheme = url.protocol === "https:" || url.protocol === "wss:";
  headers.set("X-Forwarded-Proto", isSecureScheme ? "https" : "http");
  headers.set("X-Forwarded-Host", request.headers.get("host") || url.host);

  const cfConnectingIp = request.headers.get("cf-connecting-ip")?.trim();
  if (cfConnectingIp) {
    headers.set("X-Forwarded-For", cfConnectingIp);
  } else {
    headers.delete("X-Forwarded-For");
  }

  // Workers VPC HTTP service (`--http-port 3001`) requires an `http:` URL scheme
  // to establish a plaintext tunnel-to-loopback hop while keeping `Host` intact.
  const targetUrl = new URL(request.url);
  targetUrl.protocol = "http:";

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
// 3. DETERMINISTIC 503 DEGRADATION RESPONSES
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

// ============================================================================
// 4. WORKER FETCH ENTRYPOINT
// ============================================================================

export default {
  async fetch(request: Request, env: AtlasWorkerEnv): Promise<Response> {
    const url = new URL(request.url);

    if (!isBackendProxyPath(url.pathname)) {
      return env.ASSETS.fetch(request);
    }

    if (!env.ATLAS_BACKEND) {
      return buildServiceUnavailableResponse(
        "SOVEREIGN_ORIGIN_UNCONFIGURED",
        "Workers VPC service binding (ATLAS_BACKEND) is not configured.",
      );
    }

    const forwardedRequest = buildBackendForwardedRequest(request);

    try {
      return await env.ATLAS_BACKEND.fetch(forwardedRequest);
    } catch (err: unknown) {
      const sanitizedMessage =
        err instanceof Error
          ? err.message
              .slice(0, 200)
              .replace(
                /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi,
                "[UUID]",
              )
          : "Upstream fetch failed";
      console.error(
        JSON.stringify({
          event: "vpc_upstream_unreachable",
          method: request.method,
          path: url.pathname,
          errorName: err instanceof Error ? err.name : "UnknownError",
          errorMessage: sanitizedMessage,
        }),
      );
      return buildServiceUnavailableResponse(
        "SOVEREIGN_ORIGIN_OFFLINE",
        "Sovereign local backend is currently offline.",
      );
    }
  },
};
