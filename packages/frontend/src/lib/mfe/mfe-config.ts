/**
 * @file mfe-config.ts
 * @description Dynamic Micro-Frontend URL resolution and probing with timeout resilience.
 */

export const MFE_CONFIG = {
  warehouse: {
    name: "warehouse",
    // Development default: the local MFE dev server (plain HTTP on
    // loopback). In production there is no remote yet (see ADR 0081), so
    // getMfeRemoteUrl returns "" and the host uses the local fallback.
    defaultUrl: "http://127.0.0.1:5175/assets/remoteEntry.js",
    envKey: "VITE_MFE_WAREHOUSE_URL",
  },
  rates: {
    name: "rates",
    defaultUrl: "http://127.0.0.1:5176/assets/remoteEntry.js",
    envKey: "VITE_MFE_RATES_URL",
  },
  dashboard: {
    name: "dashboard",
    defaultUrl: "http://127.0.0.1:5174/assets/remoteEntry.js",
    envKey: "VITE_MFE_DASHBOARD_URL",
  },
};

export function getMfeRemoteUrl(mfeKey: keyof typeof MFE_CONFIG): string {
  const item = MFE_CONFIG[mfeKey];
  if (!item) return "";
  const fromEnv =
    (import.meta.env && import.meta.env[item.envKey]) || "";
  if (fromEnv) return fromEnv;
  // No deployed remote in production yet: loopback defaults would point at
  // the end user's own machine, so report "no remote" and let the caller
  // fall back to the local workspace package.
  if (import.meta.env?.MODE === "production") return "";
  return item.defaultUrl;
}

// Cache probe results to prevent spamming unreachable local endpoints
const probeCache = new Map<string, { reachable: boolean; timestamp: number }>();
const CACHE_TTL_MS = 30000; // 30 seconds

/**
 * True when a parsed URL hostname is a loopback host. Decided from the
 * parsed hostname only: a raw-URL substring check would wrongly accept
 * hosts such as "http://evil.example/127.0.0.1/x.js" as loopback (CWE-20).
 */
function isLoopbackHostname(hostname: string): boolean {
  if (
    hostname === "localhost" ||
    hostname === "127.0.0.1" ||
    hostname === "::1" ||
    hostname === "[::1]"
  ) {
    return true;
  }
  const octets = hostname.split(".");
  return (
    octets.length === 4 &&
    octets[0] === "127" &&
    octets.slice(1).every((octet) => /^\d{1,3}$/.test(octet))
  );
}

/**
 * Checks if a remoteEntry endpoint is reachable within the specified timeout.
 * HTTPS is strictly required for non-local remotes to prevent insecure
 * script loading (CWE-829). Plain HTTP is allowed only to a loopback host
 * in development, where the MFE dev servers serve without TLS (see
 * ADR 0081). Loopback is decided from the parsed URL hostname, never from
 * a substring of the raw URL, so a hostile host cannot smuggle "127.0.0.1"
 * or "localhost" in its path to bypass the check (CWE-20).
 * The request itself fetches only the reconstructed URL built from the
 * validated parsed components (scheme, host, path): any query string,
 * fragment or embedded credentials in the input are dropped, so the probe
 * goes exactly to the endpoint the guards below validated. The response
 * body is never read or executed, only the status is used as a
 * reachability signal; the federation runtime loads remoteEntry.js itself
 * (with local fallback on failure).
 */
export async function probeRemoteEndpoint(
  url: string,
  timeoutMs: number = 2000,
): Promise<boolean> {
  if (!url || typeof url !== "string") {
    return false;
  }

  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    probeCache.set(url, { reachable: false, timestamp: Date.now() });
    return false;
  }

  const isLoopbackHost = isLoopbackHostname(parsed.hostname);
  const isStandaloneEnabled =
    import.meta.env?.VITE_ENABLE_MFE_STANDALONE === "true";
  const isDevelopment = import.meta.env?.MODE === "development";
  const isTest =
    import.meta.env?.MODE === "test" ||
    (typeof process !== "undefined" && process.env?.NODE_ENV === "test");
  // Plain HTTP is allowed only to a loopback host in development, test or
  // standalone mode (the MFE dev servers serve without TLS, see ADR 0081).
  // Every other remote must use HTTPS; any other scheme is rejected.
  const httpLoopbackAllowed =
    parsed.protocol === "http:" &&
    isLoopbackHost &&
    (isDevelopment || isStandaloneEnabled || isTest);
  if (parsed.protocol !== "https:" && !httpLoopbackAllowed) {
    probeCache.set(url, { reachable: false, timestamp: Date.now() });
    return false;
  }
  // Loopback remotes are only probed when explicitly enabled or in
  // development/test; in production a loopback URL would target the end
  // user's own machine.
  if (isLoopbackHost && !isStandaloneEnabled && !isDevelopment && !isTest) {
    probeCache.set(url, { reachable: false, timestamp: Date.now() });
    return false;
  }

  if (!isTest) {
    const cached = probeCache.get(url);
    if (cached && Date.now() - cached.timestamp < CACHE_TTL_MS) {
      return cached.reachable;
    }
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

  try {
    // Fetch the reconstructed URL built from the validated parsed
    // components (scheme, host including port, path) instead of the raw
    // input string, so the request goes exactly to the endpoint the guards
    // above validated: query strings, fragments and embedded credentials
    // are stripped and cannot smuggle a different destination into the
    // probe (CWE-20/CWE-829).
    const probeUrl = `${parsed.protocol}//${parsed.host}${parsed.pathname}`;
    const response = await fetch(probeUrl, {
      method: "GET",
      signal: controller.signal,
    });
    clearTimeout(timeoutId);
    const isReachable = response.ok || response.status === 200;
    probeCache.set(url, { reachable: isReachable, timestamp: Date.now() });
    return isReachable;
  } catch {
    clearTimeout(timeoutId);
    probeCache.set(url, { reachable: false, timestamp: Date.now() });
    return false;
  }
}
